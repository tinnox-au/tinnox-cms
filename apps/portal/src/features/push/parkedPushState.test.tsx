/**
 * A parked screen's push state at the places outside the push dialog that show the push plan
 * (docs/licence-parked-screens-design.md section 3.9): the screen page's content card, the
 * playlist editor's push card and the result of assigning a playlist. Each reads "Parked", never
 * "Blocked": nothing is wrong with the content. Each case fails if its place goes back.
 */
import type {
  DisplayDto,
  PlaylistDto,
  PlaylistSummaryDto,
  PushPlanResponse,
} from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { api } from '../../api/index.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { PARKED_PUSH_PRESENTATION } from '../../lib/screenStatusPush.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { ContentCard } from '../displays/detail/ContentCard.tsx';
import { WithScreenDrafts } from '../displays/detail/screenDrafts.test-support.tsx';
import { PushCard, usePushCardAssign } from '../playlists/editor/PushCard.tsx';
import { AssignToScreens } from '../playlists/list/AssignToScreens.tsx';
import { PushContext, type PushContextValue } from './PushContext.tsx';

// Every endpoint is a mock; each test answers the ones it reads.
vi.mock('../../api/index.ts', () => {
  const endpoints = new Map<string | symbol, ReturnType<typeof vi.fn>>();
  return {
    api: new Proxy(
      {},
      {
        get: (_target, name) => {
          let endpoint = endpoints.get(name);
          if (endpoint === undefined) {
            endpoint = vi.fn();
            endpoints.set(name, endpoint);
          }
          return endpoint;
        },
      },
    ),
  };
});

afterEach(() => {
  vi.resetAllMocks();
});

const T = '2026-12-13T03:00:00.000Z';

function display(n: number, name: string): DisplayDto {
  return {
    id: ID(n),
    siteId: ID(9),
    name,
    description: null,
    canvas: { width: 1920, height: 1080 },
    contentRect: null,
    defaultFit: 'contain',
    rotation: 0,
    workingHours: null,
    alertOfflineMinutes: 30,
    alertBackOnline: true,
    route: 'browser',
    player: null,
    tagIds: [],
    assignedPlaylist: { id: ID(8), name: 'Foyer loop' },
    assignedSchedule: null,
    assignedLayout: null,
    createdAt: T,
    updatedAt: T,
  };
}

const LOBBY = display(1, 'Lobby');

/** Lobby, parked, with Foyer loop assigned: blocked by `screen_parked` alone. */
const PLAN: PushPlanResponse = {
  items: [
    {
      display: { id: LOBBY.id, name: LOBBY.name },
      playlist: { id: ID(8), name: 'Foyer loop' },
      schedule: null,
      layout: null,
      state: 'blocked',
      issues: [{ path: 'playlist', code: 'screen_parked', message: 'This screen is parked.' }],
      lastPushedAt: T,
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

function Frame({ children }: { readonly children: ReactNode }) {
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

const SUMMARY: PlaylistSummaryDto = {
  id: ID(8),
  name: 'Foyer loop',
  description: null,
  itemCount: 2,
  totalDurationMs: 20_000,
  kinds: ['image'],
  previewMediaIds: [],
  assignedDisplayCount: 0,
  createdAt: T,
  updatedAt: T,
};

function PushCardHost() {
  const assign = usePushCardAssign(PLAYLIST);
  return <PushCard playlist={PLAYLIST} dirty={false} assign={assign} />;
}

describe('a parked screen outside the push dialog (parked screens, section 3.9)', () => {
  it('reads Parked on the screen page, with a sentence about the push', async () => {
    const screen = await render(
      <Frame>
        <WithScreenDrafts display={LOBBY} readOnly={false}>
          {(drafts) => (
            <ContentCard
              display={LOBBY}
              assigned={{ status: 'loading' }}
              onReloadAssigned={() => undefined}
              form={drafts.content}
            />
          )}
        </WithScreenDrafts>
      </Frame>,
    );
    const pill = screen.getByTestId('screen-detail-push-state');
    await expect.element(pill).toHaveTextContent('Parked');
    await expect.element(pill).toHaveAttribute('data-parked', 'true');
    await expect.element(screen.getByText(PARKED_PUSH_PRESENTATION.detail)).toBeVisible();
    expect(screen.getByText('Blocked').query()).toBeNull();
  });

  it('reads Parked in the playlist editor, and the summary counts it as parked', async () => {
    const screen = await render(
      <Frame>
        <PushCardHost />
      </Frame>,
    );
    await expect
      .element(screen.getByText('1 screen has this playlist assigned. 1 is parked.'))
      .toBeVisible();
    const pill = screen.getByTestId('shared-push-state');
    await expect.element(pill).toHaveTextContent('Parked');
    await expect.element(pill).toHaveAttribute('data-parked', 'true');
    expect(screen.getByText('Blocked').query()).toBeNull();
  });

  it('reads Parked in the result of assigning the playlist to a parked screen', async () => {
    // Lobby had nothing assigned before; the plan after the assignment parks it.
    vi.mocked(api.listDisplays).mockResolvedValue([{ ...LOBBY, assignedPlaylist: null }]);
    vi.mocked(api.listDisplayStatuses).mockResolvedValue([]);
    vi.mocked(api.patchDisplay).mockResolvedValue(LOBBY);
    const screen = await render(
      <Frame>
        <AssignToScreens
          playlist={SUMMARY}
          onClose={() => undefined}
          onAssigned={() => undefined}
        />
      </Frame>,
    );
    await screen.getByRole('checkbox', { name: /Lobby/ }).click();
    await screen.getByRole('button', { name: 'Assign to 1 screen' }).click();
    const row = screen.getByTestId(`playlists-assign-row-${LOBBY.id}`);
    await expect.element(row.getByTestId('shared-push-state')).toHaveTextContent('Parked');
    await expect
      .element(row.getByTestId('shared-push-state'))
      .toHaveAttribute('data-parked', 'true');
  });
});
