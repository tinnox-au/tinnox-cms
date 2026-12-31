/**
 * A parked screen's push state at the places outside the push dialog that show the push plan
 * (docs/licence-parked-screens-design.md section 3.9): the screen page's content card, the
 * content step of the add-screen wizard, the playlist editor's push card and the result of
 * assigning a playlist. Each reads "Parked", never "Blocked": no fix of the content helps.
 * Each case fails if its place goes back. And its colour, in the push dialog and on the dashboard
 * too.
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
import { ContentStep } from '../displays/wizard/ContentStep.tsx';
import { useWizardDrafts } from '../displays/wizard/useWizardDrafts.ts';
import { PushCard } from '../playlists/editor/PushCard.tsx';
import { AssignToScreens } from '../shared/AssignToScreens.tsx';
import { useAssignToScreens } from '../shared/useAssignToScreens.ts';
import { PushCard as DashboardPushCard } from '../dashboard/PushCard.tsx';
import { PushContext, type PushContextValue } from './PushContext.tsx';
import { PushDialog } from './PushDialog.tsx';
import '../../styles/index.css';
import '../dashboard/dashboard.css';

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
  previewFit: null,
  assignedDisplayCount: 0,
  createdAt: T,
  updatedAt: T,
};

function PushCardHost() {
  const assign = useAssignToScreens('playlist', PLAYLIST.id);
  return <PushCard playlist={PLAYLIST} dirty={false} assign={assign} />;
}

const nothing = () => undefined;

function ContentStepHost() {
  const drafts = useWizardDrafts({
    displayId: LOBBY.id,
    display: LOBBY,
    onlySiteId: null,
    onCreated: nothing,
    onSaved: nothing,
    onAssigned: nothing,
    onClaimed: nothing,
    onReread: nothing,
    readOnly: false,
  });
  return (
    <ContentStep
      display={LOBBY}
      form={drafts.content}
      focusHeading={false}
      onBack={nothing}
      onFinish={nothing}
    />
  );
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

  it('reads Parked in the content step of the add-screen wizard', async () => {
    vi.mocked(api.listPlaylists).mockResolvedValue([SUMMARY]);
    const screen = await render(
      <Frame>
        <ContentStepHost />
      </Frame>,
    );
    const pill = screen.getByTestId('screen-wizard-push-state');
    await expect.element(pill).toHaveTextContent('Parked');
    await expect.element(pill).toHaveAttribute('data-parked', 'true');
    expect(screen.getByText('Blocked').query()).toBeNull();
    // Nothing in the playlist would unpark the screen, so it is not sent there.
    expect(screen.getByTestId('screen-wizard-open-playlist').query()).toBeNull();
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
    vi.mocked(api.listTags).mockResolvedValue([]);
    vi.mocked(api.getPushPlan).mockResolvedValue({ items: [], pendingCount: 0 });
    vi.mocked(api.patchDisplay).mockResolvedValue(LOBBY);
    const screen = await render(
      <Frame>
        <AssignToScreens
          kind="playlist"
          item={SUMMARY}
          onClose={() => undefined}
          onAssigned={() => undefined}
        />
      </Frame>,
    );
    await screen.getByRole('checkbox', { name: /Lobby/ }).click();
    await screen.getByRole('button', { name: 'Assign only' }).click();
    const row = screen.getByTestId(`playlists-assign-row-${LOBBY.id}`);
    await expect.element(row.getByTestId('shared-push-state')).toHaveTextContent('Parked');
    await expect
      .element(row.getByTestId('shared-push-state'))
      .toHaveAttribute('data-parked', 'true');
    // Lobby does have a change waiting: it cannot be pushed.
    await expect
      .element(screen.getByTestId('playlists-assign-nothing-waiting'))
      .toHaveTextContent(
        'None of these screens has changes that can be pushed now. Push to screens says why for each one.',
      );
  });
});

describe('the colours of a parked screen (parked screens, section 3.9)', () => {
  /** What a token of the design system computes to here. */
  function token(name: string): string {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  }
  const one = (selector: string): Element => {
    const found = document.querySelector(selector);
    if (found === null) throw new Error(`nothing matches ${selector}`);
    return found;
  };

  it('are the warning tone of its badge in the push dialog, never the danger of Blocked', async () => {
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
    await expect.element(screen.getByTestId('push-row-issues')).toBeVisible();
    expect(getComputedStyle(one('.tx-push-row__lead')).color).toBe(token('--warn'));
    const reason = getComputedStyle(one('.tx-push-row__issues'));
    expect(reason.color).toBe(token('--warn'));
    expect(reason.backgroundColor).toBe(token('--warn-bg'));
  });

  it('are the same in the playlist editor and on the dashboard', async () => {
    const editor = await render(
      <Frame>
        <PushCardHost />
      </Frame>,
    );
    await expect.element(editor.getByTestId('shared-push-state')).toBeVisible();
    const reason = getComputedStyle(one('.tx-playlist-editor-push__issues'));
    expect(reason.color).toBe(token('--warn'));
    expect(reason.backgroundColor).toBe(token('--warn-bg'));
    await editor.unmount();

    const dashboard = await render(
      <Frame>
        <DashboardPushCard statuses={null} />
      </Frame>,
    );
    await expect.element(dashboard.getByTestId('dashboard-push-parked')).toBeVisible();
    expect(getComputedStyle(one('[data-testid="dashboard-push-parked"] > svg')).color).toBe(
      token('--warn'),
    );
  });
});
