/**
 * The portal's plain reasons for the two web publish codes (CMS-18, `pushIssueText`) and for a map
 * a screen cannot show (CMS-117), and where an issue of a layout in a schedule is (CMS-203), at each of the three places a push issue is shown: the push dialog, the playlist editor's push card and the
 * screen page's content card. Each case fails if its place goes back to the server's sentence.
 */
import type { DisplayDto, PushPlanResponse, PlaylistDto } from '@tinnox/contracts';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { pushIssueText } from '../../lib/screenStatusPush.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { ContentCard } from '../displays/detail/ContentCard.tsx';
import { WithScreenDrafts } from '../displays/detail/screenDrafts.test-support.tsx';
import { PushCard } from '../playlists/editor/PushCard.tsx';
import { useAssignToScreens } from '../shared/useAssignToScreens.ts';
import { PushContext, type PushContextValue } from './PushContext.tsx';
import { PushDialog } from './PushDialog.tsx';

vi.mock('../../api/index.ts', () => ({ api: {} }));

const T = '2026-12-13T03:00:00.000Z';
const SERVER = 'The server’s own sentence.';
const NOT_ENABLED = pushIssueText({ code: 'web_pages_not_enabled', message: SERVER });
const TWO_ZONES = pushIssueText({ code: 'web_in_more_than_one_zone', message: SERVER });
const NO_MAPS = pushIssueText({ code: 'wayfinding_not_enabled', message: SERVER });

const MISSING = {
  path: 'events[4].layout',
  code: 'layout_missing',
  message: 'A layout of this schedule no longer exists.',
} as const;
const GONE = 'Event 5: A layout of this schedule no longer exists.';

const PLAN: PushPlanResponse = {
  items: [
    {
      display: { id: ID(1), name: 'Lobby' },
      playlist: { id: ID(8), name: 'Foyer loop' },
      schedule: null,
      layout: null,
      state: 'blocked',
      issues: [
        { path: 'items[0]', code: 'web_pages_not_enabled', message: SERVER },
        { path: 'layout', code: 'web_in_more_than_one_zone', message: SERVER },
        { path: 'items[1]', code: 'wayfinding_not_enabled', message: SERVER },
        MISSING,
      ],
      lastPushedAt: null,
    },
  ],
  pendingCount: 0,
};

const PUSH: PushContextValue = {
  plan: PLAN,
  planError: null,
  pendingCount: 0,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

const PLAYLIST: PlaylistDto = {
  id: ID(8),
  name: 'Foyer loop',
  description: null,
  items: [],
  transition: 'cut',
  shuffle: false,
  createdAt: T,
  updatedAt: T,
};

const DISPLAY: DisplayDto = {
  id: ID(1),
  siteId: ID(9),
  name: 'Lobby',
  description: null,
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  defaultFit: 'contain',
  rotation: 0,
  workingHours: null,
  alertOfflineMinutes: 30,
  alertBackOnline: true,
  sound: { muted: true, volume: 50 },
  route: 'browser',
  player: null,
  tagIds: [],
  assignedPlaylist: { id: ID(8), name: 'Foyer loop' },
  assignedSchedule: null,
  assignedLayout: null,
  createdAt: T,
  updatedAt: T,
};

function Frame({ children }: { readonly children: React.ReactNode }) {
  return (
    <MemoryRouter>
      <WithSession role="owner">
        <ToastProvider>
          <PushContext value={PUSH}>{children}</PushContext>
        </ToastProvider>
      </WithSession>
    </MemoryRouter>
  );
}

function PushCardHost() {
  const assign = useAssignToScreens('playlist', PLAYLIST.id);
  return <PushCard playlist={PLAYLIST} dirty={false} assign={assign} />;
}

async function expectPlainReasons(screen: Awaited<ReturnType<typeof render>>) {
  await expect.element(screen.getByText(NOT_ENABLED, { exact: false })).toBeVisible();
  await expect.element(screen.getByText(TWO_ZONES, { exact: false })).toBeVisible();
  await expect.element(screen.getByText(NO_MAPS, { exact: false })).toBeVisible();
  // An issue of a layout in a schedule says which event (CMS-203).
  await expect.element(screen.getByText(GONE, { exact: false })).toBeVisible();
  expect(screen.getByText(SERVER, { exact: false }).query()).toBeNull();
}

describe('the plain reasons for the web and map publish codes', () => {
  it('are not the server’s sentence', () => {
    expect(NOT_ENABLED).not.toBe(SERVER);
    expect(TWO_ZONES).not.toBe(SERVER);
    expect(NO_MAPS).toMatch(/^Maps cannot be shown on this screen yet: /);
  });

  it('show in the push dialog', async () => {
    const screen = await render(
      <Frame>
        <PushDialog
          open
          onClose={() => undefined}
          plan={PLAN}
          planLoadedAt={Date.parse(T)}
          planError={null}
          reload={() => Promise.resolve()}
        />
      </Frame>,
    );
    await expectPlainReasons(screen);
  });

  it('show in the playlist editor’s push card', async () => {
    const screen = await render(
      <Frame>
        <PushCardHost />
      </Frame>,
    );
    await expectPlainReasons(screen);
  });

  it('show on the screen page’s content card', async () => {
    const screen = await render(
      <Frame>
        <WithScreenDrafts display={DISPLAY} readOnly={false}>
          {(drafts) => (
            <ContentCard
              display={DISPLAY}
              assigned={{ status: 'loading' }}
              onReloadAssigned={() => undefined}
              form={drafts.content}
            />
          )}
        </WithScreenDrafts>
      </Frame>,
    );
    await expectPlainReasons(screen);
  });
});
