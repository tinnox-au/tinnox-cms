import type {
  DeliveryStatusView,
  DisplayDto,
  LicenceSummary,
  PlaylistSummaryDto,
  Role,
  TagDto,
} from '@tinnox/contracts';
import { useMemo, useState, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { type Locator, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError, errorFromResponse, type ClientErrorCode } from '../../../api/client.ts';
import { parkedStatus, playlist } from '../../../dialogScans.test-support.tsx';
import { heldReads } from '../../../hooks/heldReads.test-support.ts';
import { useLoad } from '../../../hooks/useLoad.ts';
import {
  ACTIVE_LICENCE,
  LOCKED_LICENCE,
  WithSession,
} from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { ScreensList } from './ScreensList.tsx';
import { useScreensData, type ScreensData } from './useScreensData.ts';

const { patchDisplay, deleteDisplay, getDisplay, listPlaylists, listTags, revokePlayer } =
  vi.hoisted(() => ({
    revokePlayer: vi.fn<(id: string) => Promise<unknown>>(),
    patchDisplay: vi.fn<(id: string, patch: unknown) => Promise<DisplayDto>>(),
    deleteDisplay: vi.fn<(id: string) => Promise<void>>(),
    getDisplay: vi.fn<(id: string) => Promise<DisplayDto>>(),
    listPlaylists: vi.fn<() => Promise<PlaylistSummaryDto[]>>(),
    listTags: vi.fn<() => Promise<TagDto[]>>(),
  }));
vi.mock('../../../api/index.ts', () => ({
  api: { patchDisplay, deleteDisplay, getDisplay, listPlaylists, listTags, revokePlayer },
}));
vi.mock('./useScreensData.ts', () => ({ useScreensData: vi.fn() }));
vi.mock('../../../shell/Page.tsx', () => ({
  Page: ({
    title,
    subtitle,
    actions,
    children,
  }: {
    readonly title: string;
    readonly subtitle?: ReactNode;
    readonly actions?: ReactNode;
    readonly children: ReactNode;
  }) => (
    <main>
      <h1>{title}</h1>
      {subtitle}
      {actions}
      {children}
    </main>
  ),
}));

const mockedScreensData = vi.mocked(useScreensData);

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = '2026-11-14T03:00:00.000Z';

function display(n: number, change: Partial<DisplayDto> = {}): DisplayDto {
  return {
    id: ID(n),
    siteId: ID(900),
    name: `Screen ${String(n)}`,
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
    assignedPlaylist: null,
    assignedSchedule: null,
    assignedLayout: null,
    createdAt: T,
    updatedAt: T,
    ...change,
  };
}

// The list's copy: a playlist, no schedule. "No playlist" is then a change worth sending.
const LOBBY = display(1, { name: 'Lobby', assignedPlaylist: { id: ID(20), name: 'Loop' } });

const refreshPush = vi.fn<() => void>();
const openPush = vi.fn<PushContextValue['openDialog']>();

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: refreshPush,
  openDialog: openPush,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

function screensData(displays: DisplayDto[]): ScreensData {
  return {
    displays: { status: 'ready', data: displays, refreshError: null, fetchedAt: 0 },
    sites: { status: 'ready', data: [], refreshError: null, fetchedAt: 0 },
    statuses: { status: 'ready', data: [], refreshError: null, fetchedAt: 0 },
    reloadDisplays: () => undefined,
    reloadSites: () => undefined,
    reloadStatuses: () => undefined,
    mergeDisplays: () => undefined,
  };
}

// What the next list read answers; reloadDisplays serves it, as useLoad would.
let served: DisplayDto[] = [];
// True holds the next read until the test calls `landRead`; else it answers in the same render.
let holdRead = false;
let landRead: () => void = () => undefined;
const reloadDisplays = vi.fn<() => void>();
const reloadStatuses = vi.fn<() => void>();

function useServedScreens(): ScreensData {
  const [list, setList] = useState(served);
  return {
    ...screensData(list),
    reloadDisplays: () => {
      reloadDisplays();
      const next = served;
      if (!holdRead) setList(next);
      else
        landRead = () => {
          setList(next);
        };
    },
    reloadStatuses,
  };
}

function listPage(role: Role, licence?: LicenceSummary, address = '/') {
  return (
    <MemoryRouter initialEntries={[address]}>
      <WithSession role={role} {...(licence === undefined ? {} : { licence })}>
        <ToastProvider>
          <PushContext value={PUSH}>
            <ScreensList />
          </PushContext>
        </ToastProvider>
      </WithSession>
    </MemoryRouter>
  );
}

const renderList = (role: Role, licence?: LicenceSummary) => render(listPage(role, licence));

async function unassignFromLobby() {
  const screen = await renderList('owner');
  await screen.getByRole('button', { name: 'Actions for Lobby' }).click();
  await screen.getByRole('menuitem', { name: 'Assign content' }).click();
  await screen.getByRole('radio', { name: /No playlist/ }).click();
  await screen.getByRole('button', { name: 'Assign playlist' }).click();
  expect(patchDisplay).toHaveBeenCalledTimes(1);
  expect(patchDisplay).toHaveBeenCalledWith(LOBBY.id, { assignedPlaylistId: null });
  return { screen, toasts: screen.getByRole('region', { name: 'Notifications' }) };
}

beforeEach(() => {
  mockedScreensData.mockReturnValue(screensData([LOBBY]));
  listPlaylists.mockResolvedValue([]);
  listTags.mockResolvedValue([]);
  // After a delete's 404 the dialog reads the screen: gone, unless a test says otherwise.
  getDisplay.mockRejectedValue(
    new ApiRequestError({ status: 404, code: 'not_found', message: 'Gone.', fromApi: true }),
  );
});

afterEach(() => {
  vi.resetAllMocks();
});

describe('ScreensList: the count with a status filter', () => {
  it.each(['ready', 'error'])(
    'waits for the statuses (%s) before announcing a count',
    async (result) => {
      const displays = heldReads<DisplayDto[]>();
      const statuses = heldReads<DeliveryStatusView[]>();
      mockedScreensData.mockImplementation(function useHeldScreens() {
        const list = useLoad(displays.read);
        const reports = useLoad(statuses.read);
        return {
          ...screensData([]),
          displays: list.state,
          statuses: reports.state,
          reloadStatuses: reports.reload,
        };
      });
      const screen = await render(listPage('owner', undefined, '/screens?status=attention'));
      const count = screen.getByTestId('screens-count').element();
      expect(count.getAttribute('aria-live')).toBe('polite');
      const texts = [count.textContent];
      const observer = new MutationObserver(() => texts.push(count.textContent));
      observer.observe(count, { childList: true, characterData: true, subtree: true });
      onTestFinished(() => observer.disconnect());

      const rows = [LOBBY, display(2)];
      displays.live()[0]!.answer(rows);
      await expect.element(screen.getByTestId('screens-add')).toBeVisible();
      expect(texts).toEqual(['Loading screens']);
      if (result === 'error') {
        statuses.live()[0]!.fail(new Error('offline'));
        await expect.element(screen.getByText('Status is not known')).toBeVisible();
        expect(texts).toEqual(['Loading screens', '2 screens']);
      } else {
        statuses
          .live()[0]!
          .answer([
            { ...parkedStatus(LOBBY.id), summary: 'stale', stale: true },
            parkedStatus(ID(2)),
          ]);
        await expect.element(screen.getByRole('link', { name: 'Lobby' })).toBeVisible();
        await screen.getByTestId('screens-refresh').click();
        statuses.live()[0]!.fail(new Error('offline'));
        await expect.element(screen.getByTestId('screens-status-stale')).toBeVisible();
        expect(texts).toEqual(['Loading screens', '1 of 2 screens, as each player last reported.']);
      }
    },
  );
});

describe('ScreensList: "No playlist" for one screen', () => {
  it('says the screen now has a schedule when one was assigned elsewhere meanwhile', async () => {
    patchDisplay.mockResolvedValue({
      ...LOBBY,
      assignedPlaylist: null,
      assignedSchedule: {
        id: ID(30),
        name: 'Shop week',
        defaultPlaylist: { id: ID(20), name: 'Loop' },
      },
    });
    const { toasts } = await unassignFromLobby();

    // The message and its detail share one text block, so the message is matched in the stack.
    await expect
      .element(
        toasts.getByText(
          'Its schedule stays assigned. To remove it, use "Remove content" on the screen\'s page.',
        ),
      )
      .toBeVisible();
    expect(toasts.element().textContent).toContain('Lobby now has a schedule');
    expect(toasts.element().textContent).not.toContain('Playlist unassigned from Lobby');
  });

  it('says the screen now has a layout when one was assigned elsewhere meanwhile', async () => {
    patchDisplay.mockResolvedValue({
      ...LOBBY,
      assignedPlaylist: null,
      assignedLayout: {
        id: ID(40),
        name: 'Foyer band',
        mainPlaylist: { id: ID(20), name: 'Loop' },
      },
    });
    const { toasts } = await unassignFromLobby();

    await expect
      .element(
        toasts.getByText(
          'Its layout stays assigned. To remove it, use "Remove content" on the screen\'s page.',
        ),
      )
      .toBeVisible();
    expect(toasts.element().textContent).toContain('Lobby now has a layout');
  });

  it('shows the usual success toast when the screen still has no schedule', async () => {
    patchDisplay.mockResolvedValue({ ...LOBBY, assignedPlaylist: null });
    const { toasts } = await unassignFromLobby();

    await expect
      .element(toasts.getByText('The screen keeps what it was last given.'))
      .toBeVisible();
    expect(toasts.element().textContent).toContain('Playlist unassigned from Lobby');
    expect(toasts.element().textContent).not.toContain('now has a schedule');
  });
});

describe('ScreensList: "Assign content" pushes in one press (CMS-268)', () => {
  const MENU = playlist(21);
  const HAS_MENU = { assignedPlaylist: { id: MENU.id, name: MENU.name } };
  const HAS_22 = { assignedPlaylist: { id: playlist(22).id, name: 'Playlist 22' } };
  const GIVEN = { assignedPlaylistId: MENU.id };
  const [A, B, C] = [display(1), display(2, HAS_MENU), display(3)];
  const ALL = [A.id, B.id, C.id];
  const ASKED = { only: ALL, preselect: ALL, send: { kind: 'playlist', id: MENU.id } };
  const refused = () =>
    new ApiRequestError({ status: 409, code: 'conflict', message: 'Busy.', fromApi: true });
  const lost = () =>
    new ApiRequestError({
      status: 0,
      code: 'network_error',
      message: 'The server could not be reached.',
      fromApi: false,
    });
  /** The screen as stored after the PATCH: what was asked for, and only for a known screen. */
  const answer = (id: string, patch: unknown) => {
    const n = ALL.indexOf(id) + 1;
    const { assignedPlaylistId } = patch as { readonly assignedPlaylistId: string };
    const given = [playlist(21), playlist(22), playlist(23)].find(
      (one) => one.id === assignedPlaylistId,
    );
    return n === 0 || given === undefined
      ? Promise.reject(new Error(`No answer for ${id}`))
      : Promise.resolve(display(n, { assignedPlaylist: { id: given.id, name: given.name } }));
  };

  /** Ticks every screen and opens "Assign content" of the selection bar. */
  async function assignToAll(displays: DisplayDto[]) {
    served = displays;
    mockedScreensData.mockImplementation(useServedScreens);
    listPlaylists.mockResolvedValue([MENU, playlist(22), { ...playlist(23), itemCount: 0 }]);
    patchDisplay.mockImplementation(answer);
    const screen = await renderList('owner');
    await screen.getByRole('checkbox', { name: /all/i }).first().click();
    await screen.getByTestId('screens-bulk-assign').click();
    return screen;
  }

  it('assigns to the screens that lack it, then pushes to all that were chosen', async () => {
    const screen = await assignToAll([
      {
        ...A,
        assignedLayout: { id: ID(4), name: 'Split', mainPlaylist: { id: ID(8), name: 'Loop' } },
      },
      B,
      C,
    ]);
    const picker = screen.getByRole('dialog', { name: 'What should these 3 screens show?' });
    await expect
      .element(picker)
      .toMatchTextContent(
        /Each screen gets the playlist you choose.*A screen that has a schedule or a layout gets this playlist instead\./,
      );
    await picker.getByRole('radio', { name: /Playlist 21/ }).click();
    await picker.getByRole('button', { name: 'Push to 3 screens' }).click();
    await expect.poll(() => openPush.mock.calls).toEqual([[ASKED]]);
    expect(patchDisplay.mock.calls).toEqual([
      [A.id, GIVEN],
      [C.id, GIVEN],
    ]);
    await expect.element(picker).not.toBeInTheDocument();
    // Screen 2 was not assigned, only believed to have it: the list is read again.
    expect(reloadDisplays).toHaveBeenCalledOnce();
    // The push dialog says what happened: no message beside it.
    expect(screen.getByText(/until you push/).elements()).toHaveLength(0);
  });

  it('pushes a playlist that every chosen screen has: its latest changes', async () => {
    const screen = await assignToAll([display(1, HAS_MENU), B, display(3, HAS_MENU)]);
    await expect.element(screen.getByRole('radio', { name: /Playlist 21/ })).toBeChecked();
    await expect
      .element(screen.getByRole('button', { name: 'Assign only' }))
      .toHaveAttribute('aria-disabled', 'true');
    await screen.getByRole('button', { name: 'Push to 3 screens' }).click();
    await expect.poll(() => openPush.mock.calls).toEqual([[ASKED]]);
    expect(patchDisplay).not.toHaveBeenCalled();
  });

  it('offers nothing for an empty playlist that every chosen screen has', async () => {
    const EMPTY = { assignedPlaylist: { id: playlist(23).id, name: 'Playlist 23' } };
    const screen = await assignToAll([display(1, EMPTY), display(2, EMPTY)]);
    await expect
      .element(screen.getByRole('radio', { name: /Playlist 23 Every chosen screen has/ }))
      .toBeDisabled();
  });

  it('"Assign only" pushes nothing', async () => {
    const screen = await assignToAll([A, B, C]);
    await screen.getByRole('radio', { name: /Playlist 21/ }).click();
    await screen.getByRole('button', { name: 'Assign only' }).click();
    await expect
      .element(screen.getByText('Nothing changes on a screen until you push.', { exact: true }))
      .toBeVisible();
    expect(patchDisplay.mock.calls).toEqual([
      [A.id, GIVEN],
      [C.id, GIVEN],
    ]);
    expect(openPush).not.toHaveBeenCalled();
  });

  it('pushes nothing while a screen was refused; trying again only assigns, and says so', async () => {
    const screen = await assignToAll([A, B, C]);
    patchDisplay.mockImplementation((id, patch) =>
      id === C.id ? Promise.reject(refused()) : answer(id, patch),
    );
    await screen.getByRole('radio', { name: /Playlist 21/ }).click();
    await screen.getByRole('button', { name: 'Push to 3 screens' }).click();
    const notice = screen.getByTestId('screens-assign-failures');
    await expect
      .element(notice)
      .toMatchTextContent(
        /Playlist 21 was assigned to 1 screen\. Nothing changes on the screen until you push\./,
      );
    expect(openPush).not.toHaveBeenCalled();

    patchDisplay.mockClear();
    patchDisplay.mockImplementation(answer);
    await notice.getByRole('button', { name: 'Try again' }).click();
    await expect
      .element(screen.getByText('Nothing changes on a screen until you push.', { exact: true }))
      .toBeVisible();
    expect(patchDisplay.mock.calls).toEqual([[C.id, GIVEN]]);
    await expect.element(notice).not.toBeInTheDocument();
    expect(openPush).not.toHaveBeenCalled();
  });

  it('holds "No playlist" while a search hides it', async () => {
    const screen = await assignToAll([B]);
    await screen.getByRole('radio', { name: /No playlist/ }).click();
    const confirm = screen.getByTestId('screens-assign-confirm');
    await expect.element(confirm).not.toHaveAttribute('aria-disabled');
    await screen.getByRole('searchbox', { name: 'Search playlists' }).fill('Playlist 22');
    await expect.element(confirm).toHaveAttribute('aria-disabled', 'true');
  });

  it('says that nothing was pushed when no screen could be assigned', async () => {
    const screen = await assignToAll([A, B, display(3, HAS_MENU)]);
    patchDisplay.mockRejectedValue(refused());
    await screen.getByRole('radio', { name: /Playlist 21/ }).click();
    await screen.getByRole('button', { name: 'Push to 3 screens' }).click();
    await expect
      .element(screen.getByTestId('screens-assign-failures'))
      .toMatchTextContent(/No screen was changed\. Nothing was pushed\./);
    expect(openPush).not.toHaveBeenCalled();
  });

  it('for one screen, shows a refusal in the dialog and pushes nothing', async () => {
    const screen = await assignToAll([A]);
    patchDisplay.mockRejectedValue(refused());
    await screen.getByRole('radio', { name: /Playlist 21/ }).click();
    await screen.getByRole('button', { name: 'Push to this screen' }).click();
    await expect.element(screen.getByText('The playlist was not assigned')).toBeVisible();
    expect(openPush).not.toHaveBeenCalled();
    expect(reloadDisplays).not.toHaveBeenCalled();
  });

  it('for one screen whose answer was lost, says so on the page, and never that it is unchanged', async () => {
    const screen = await assignToAll([A]);
    patchDisplay.mockRejectedValue(lost());
    await screen.getByRole('radio', { name: /Playlist 21/ }).click();
    await screen.getByRole('button', { name: 'Push to this screen' }).click();
    const notice = screen.getByTestId('screens-assign-failures');
    await expect
      .element(notice)
      .toMatchTextContent(
        /Some changes could not be confirmed.*Nothing was pushed\. ?Screen 1: could not be confirmed/,
      );
    await expect.element(notice).not.toMatchTextContent(/No screen was changed/);
    await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
    expect(reloadDisplays).toHaveBeenCalledOnce();

    // Refused when tried again: the first try may still have changed it.
    patchDisplay.mockRejectedValue(refused());
    await notice.getByRole('button', { name: 'Try again' }).click();
    await expect.element(notice).toMatchTextContent(/Nothing was pushed\. ?Screen 1: Busy\./);
    await expect.element(notice).not.toMatchTextContent(/No screen was changed/);
    expect(openPush).not.toHaveBeenCalled();
  });

  it('assigns by what the list has now, not by what it had when the picker opened', async () => {
    holdRead = true;
    try {
      const screen = await assignToAll([display(1, HAS_MENU)]);
      patchDisplay.mockRejectedValue(lost());
      // The change did arrive: the coming read says that the screen has Playlist 22.
      served = [display(1, HAS_22)];
      await screen.getByRole('radio', { name: /Playlist 22/ }).click();
      await screen.getByRole('button', { name: 'Push to this screen' }).click();
      await expect.element(screen.getByTestId('screens-assign-failures')).toBeVisible();
      await screen.getByTestId('screens-bulk-assign').click();
      // Not known until the list was read again: nothing is ticked.
      const menu = screen.getByRole('radio', { name: /Playlist 21/ });
      await expect.element(menu).not.toBeChecked();
      await menu.click();

      landRead();
      patchDisplay.mockReset();
      patchDisplay.mockImplementation(answer);
      await expect
        .element(screen.getByRole('button', { name: 'Assign only' }))
        .not.toHaveAttribute('aria-disabled');
      await screen.getByRole('button', { name: 'Push to this screen' }).click();
      await expect
        .poll(() => openPush.mock.calls)
        .toEqual([[{ ...ASKED, only: [A.id], preselect: [A.id] }]]);
      expect(patchDisplay.mock.calls).toEqual([[A.id, GIVEN]]);
    } finally {
      holdRead = false;
      landRead = () => undefined;
    }
  });

  it.each([
    ['No playlist', 'Assign playlist', A, null],
    ['Playlist 21', 'Assign only', display(1, HAS_MENU), MENU.id],
  ])(
    'sends "%s" to a screen whose last answer was lost, although the list still says it has that',
    async (name, button, before, sent) => {
      holdRead = true;
      try {
        const screen = await assignToAll([before]);
        patchDisplay.mockRejectedValue(lost());
        await screen.getByRole('radio', { name: /Playlist 22/ }).click();
        await screen.getByRole('button', { name: 'Assign only' }).click();
        await expect.element(screen.getByTestId('screens-assign-failures')).toBeVisible();

        patchDisplay.mockReset();
        patchDisplay.mockResolvedValue(before);
        await screen.getByTestId('screens-bulk-assign').click();
        await expect
          .element(screen.getByTestId('screens-assign-confirm'))
          .toHaveAttribute('aria-disabled', 'true');
        await screen.getByRole('radio', { name: new RegExp(name) }).click();
        await screen.getByRole('button', { name: button }).click();
        await expect
          .poll(() => patchDisplay.mock.calls)
          .toEqual([[A.id, { assignedPlaylistId: sent }]]);
      } finally {
        holdRead = false;
        landRead = () => undefined;
      }
    },
  );

  it('says that a schedule stays when "No playlist" went through only when tried again', async () => {
    const screen = await assignToAll([display(1, HAS_MENU)]);
    patchDisplay.mockRejectedValueOnce(lost());
    const week = { id: ID(30), name: 'Shop week', defaultPlaylist: { id: ID(20), name: 'Loop' } };
    patchDisplay.mockResolvedValue(display(1, { assignedSchedule: week }));
    await screen.getByRole('radio', { name: /No playlist/ }).click();
    await screen.getByRole('button', { name: 'Assign playlist' }).click();
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByText(/Screen 1 now has a schedule/)).toBeVisible();
    expect(screen.getByText(/unassigned/).elements()).toHaveLength(0);
  });

  it('says that nothing was pushed, and why, when the licence ended while it was assigned', async () => {
    const screen = await assignToAll([A, B, C]);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    patchDisplay.mockImplementation((id, patch) => held.then(() => answer(id, patch)));
    await screen.getByRole('radio', { name: /Playlist 21/ }).click();
    await screen.getByRole('button', { name: 'Push to 3 screens' }).click();
    await expect.poll(() => patchDisplay.mock.calls).toHaveLength(1);
    await screen.rerender(listPage('owner', LOCKED_LICENCE));
    release();
    await expect
      .element(
        // Screen 2 was not sent: only the list says that it has it.
        screen.getByText(/Playlist 21 assigned to 2 screens.*Nothing was pushed: your role or/),
      )
      .toBeVisible();
    expect(openPush).not.toHaveBeenCalled();
  });
});

describe('ScreensList: what each role is offered', () => {
  it('returns focus to the ticked row when Clear removes the selection bar', async () => {
    const screen = await renderList('editor');
    await screen.getByRole('checkbox', { name: 'Select Lobby' }).click();
    const bar = screen.getByRole('region', { name: 'Selected screens' });
    await bar.getByRole('button', { name: 'Clear' }).click();
    await expect.element(bar).not.toBeInTheDocument();
    await expect.element(screen.getByRole('checkbox', { name: 'Select Lobby' })).toHaveFocus();
  });

  it('offers an Owner "Add screen", the row menu and selection', async () => {
    const screen = await renderList('owner');
    await expect.element(screen.getByRole('link', { name: 'Add screen' })).toBeVisible();
    await expect.element(screen.getByRole('button', { name: 'Actions for Lobby' })).toBeVisible();
    await expect.element(screen.getByRole('checkbox', { name: 'Select Lobby' })).toBeVisible();
  });

  it('tells a Viewer with no screens that an editor adds them, with no button', async () => {
    mockedScreensData.mockReturnValue(screensData([]));
    const screen = await renderList('viewer');
    await expect.element(screen.getByText('An editor adds screens.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Add screen' }).query()).toBeNull();
  });

  it('shows a Viewer the screens with no "Add screen", no row menu and no selection', async () => {
    const screen = await renderList('viewer');
    await expect.element(screen.getByRole('link', { name: 'Lobby' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Add screen' }).query()).toBeNull();
    expect(screen.getByRole('button', { name: 'Actions for Lobby' }).query()).toBeNull();
    expect(screen.getByRole('checkbox').query()).toBeNull();
  });
});

describe('ScreensList: deleting a screen', () => {
  // Its own id: LOBBY is display(1), and the two are served together.
  const ONE = display(1, { id: ID(101) });
  const TWO = display(2);
  const THREE = display(3);

  const serve = (displays: DisplayDto[]) => {
    served = displays;
    mockedScreensData.mockImplementation(useServedScreens);
  };

  it.each(['owner', 'editor'] as const)(
    'offers %s "Delete" in the row menu of a screen with no player',
    async (role) => {
      const screen = await renderList(role);
      await screen.getByRole('button', { name: 'Actions for Lobby' }).click();
      await expect.element(screen.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
    },
  );

  it('deletes after the confirm, then reads the list, the statuses and the push plan again', async () => {
    serve([LOBBY, ONE]);
    deleteDisplay.mockResolvedValue();
    const screen = await renderList('editor');
    await screen.getByRole('button', { name: 'Actions for Lobby' }).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    const dialog = screen.getByTestId('screens-delete-dialog');
    await expect.element(dialog.getByRole('heading', { name: 'Delete Lobby?' })).toBeVisible();
    expect(deleteDisplay).not.toHaveBeenCalled();

    served = [ONE];
    await screen.getByTestId('screens-delete-dialog-confirm').click();
    await expect.element(dialog).not.toBeVisible();
    expect(deleteDisplay).toHaveBeenCalledExactlyOnceWith(LOBBY.id);
    expect(reloadDisplays).toHaveBeenCalledTimes(1);
    expect(reloadStatuses).toHaveBeenCalledTimes(1);
    expect(refreshPush).toHaveBeenCalledTimes(1);
    await expect
      .element(screen.getByRole('region', { name: 'Notifications' }).getByText('Lobby deleted'))
      .toBeVisible();
    expect(screen.getByRole('link', { name: 'Lobby' }).query()).toBeNull();
  });

  it('shows a refusal in the dialog and removes nothing', async () => {
    serve([LOBBY]);
    deleteDisplay.mockRejectedValue(
      new ApiRequestError({
        status: 403,
        code: 'forbidden',
        message: 'Your role does not allow this.',
        fromApi: true,
      }),
    );
    const screen = await renderList('owner');
    await screen.getByRole('button', { name: 'Actions for Lobby' }).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await screen.getByTestId('screens-delete-dialog-confirm').click();

    const dialog = screen.getByTestId('screens-delete-dialog');
    await expect.element(dialog.getByText('The screen was not deleted')).toBeVisible();
    await expect.element(dialog.getByText(/Your role does not allow this\./)).toBeVisible();
    await expect.element(dialog.getByText('forbidden', { exact: true })).toBeVisible();
    expect(reloadDisplays).not.toHaveBeenCalled();
    expect(refreshPush).not.toHaveBeenCalled();

    await screen.getByTestId('screens-delete-dialog-cancel').click();
    await expect.element(dialog).not.toBeVisible();
    await expect.element(screen.getByRole('link', { name: 'Lobby' })).toBeVisible();
    expect(screen.getByText('Lobby deleted').query()).toBeNull();
  });

  it('treats a 404 as already deleted: closes, reads the list again and says so', async () => {
    serve([LOBBY, ONE]);
    deleteDisplay.mockRejectedValue(
      new ApiRequestError({
        status: 404,
        code: 'not_found',
        message: 'The screen was not found.',
        fromApi: true,
      }),
    );
    const screen = await renderList('owner');
    await screen.getByRole('button', { name: 'Actions for Lobby' }).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    served = [ONE];
    await screen.getByTestId('screens-delete-dialog-confirm').click();

    await expect.element(screen.getByTestId('screens-delete-dialog')).not.toBeVisible();
    expect(reloadDisplays).toHaveBeenCalledTimes(1);
    expect(reloadStatuses).toHaveBeenCalledTimes(1);
    expect(refreshPush).toHaveBeenCalledTimes(1);
    await expect
      .element(
        screen
          .getByRole('region', { name: 'Notifications' })
          .getByText('Lobby was already deleted'),
      )
      .toBeVisible();
    expect(screen.getByText('Lobby deleted').query()).toBeNull();
  });

  it('SDC-02: when the answer is lost, says the delete could not be confirmed, reads everything again and stays open; deleting again settles it', async () => {
    serve([LOBBY, ONE]);
    deleteDisplay
      .mockRejectedValueOnce(
        new ApiRequestError({
          status: 0,
          code: 'network_error',
          message: 'The server could not be reached.',
          fromApi: false,
        }),
      )
      .mockRejectedValueOnce(
        new ApiRequestError({
          status: 404,
          code: 'not_found',
          message: 'The screen was not found.',
          fromApi: true,
        }),
      );
    const screen = await renderList('owner');
    await screen.getByRole('button', { name: 'Actions for Lobby' }).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    // The server did delete it; only its answer was lost.
    served = [ONE];
    await screen.getByTestId('screens-delete-dialog-confirm').click();

    const dialog = screen.getByTestId('screens-delete-dialog');
    await expect.element(dialog.getByText('The delete could not be confirmed')).toBeVisible();
    await expect
      .element(
        dialog.getByText('The list is being read again; check it before you try again.', {
          exact: false,
        }),
      )
      .toBeVisible();
    await expect.element(dialog.getByText('network_error', { exact: true })).toBeVisible();
    expect(dialog.getByText('The screen was not deleted').query()).toBeNull();
    expect(reloadDisplays).toHaveBeenCalledTimes(1);
    expect(reloadStatuses).toHaveBeenCalledTimes(1);
    expect(refreshPush).toHaveBeenCalledTimes(1);
    await expect.element(screen.getByRole('link', { name: 'Lobby' })).not.toBeInTheDocument();
    expect(screen.getByText('Lobby deleted').query()).toBeNull();

    // Deleting again: a 404 now reads as already deleted.
    await screen.getByTestId('screens-delete-dialog-confirm').click();
    await expect.element(dialog).not.toBeVisible();
    expect(deleteDisplay.mock.calls).toEqual([[LOBBY.id], [LOBBY.id]]);
    await expect
      .element(
        screen
          .getByRole('region', { name: 'Notifications' })
          .getByText('Lobby was already deleted'),
      )
      .toBeVisible();
  });

  it("R2-01, R2-02: a 429 on deleting again shows the server's words, and the lost answer stays in view", async () => {
    serve([LOBBY]);
    deleteDisplay
      .mockRejectedValueOnce(
        new ApiRequestError({
          status: 0,
          code: 'network_error',
          message: 'The server could not be reached.',
          fromApi: false,
        }),
      )
      .mockRejectedValueOnce(
        new ApiRequestError({
          status: 429,
          code: 'rate_limited',
          message: 'Too many requests. Try again in 1 minute.',
          fromApi: true,
        }),
      );
    const screen = await renderList('owner');
    await screen.getByRole('button', { name: 'Actions for Lobby' }).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await screen.getByTestId('screens-delete-dialog-confirm').click();
    const dialog = screen.getByTestId('screens-delete-dialog');
    await expect.element(dialog.getByText('network_error', { exact: true })).toBeVisible();

    await screen.getByTestId('screens-delete-dialog-confirm').click();
    await expect.element(dialog.getByText('Deleting it again was refused')).toBeVisible();
    await expect
      .element(dialog.getByText(/Too many requests\. Try again in 1 minute\./))
      .toBeVisible();
    await expect.element(dialog.getByText('The delete could not be confirmed')).toBeVisible();
    expect(dialog.getByText('The screen was not deleted').query()).toBeNull();
    expect(reloadDisplays).toHaveBeenCalledTimes(2);
  });

  it('#7: a 404 while the screen is still there (an API without the route) is not "already deleted"', async () => {
    serve([LOBBY]);
    deleteDisplay.mockRejectedValue(
      new ApiRequestError({
        status: 404,
        code: 'not_found',
        message: 'There is nothing at this address.',
        fromApi: true,
      }),
    );
    getDisplay.mockResolvedValue(LOBBY);
    const screen = await renderList('owner');
    await screen.getByRole('button', { name: 'Actions for Lobby' }).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await screen.getByTestId('screens-delete-dialog-confirm').click();

    const dialog = screen.getByTestId('screens-delete-dialog');
    await expect.element(dialog.getByText('The screen was not deleted')).toBeVisible();
    await expect.element(dialog.getByText(/There is nothing at this address\./)).toBeVisible();
    expect(getDisplay).toHaveBeenCalledExactlyOnceWith(LOBBY.id);
    expect(reloadDisplays).not.toHaveBeenCalled();
    expect(screen.getByText('Lobby was already deleted').query()).toBeNull();
  });

  it("SDC-01: a 404 that is not the API's own is not read as already deleted", async () => {
    serve([LOBBY]);
    deleteDisplay.mockRejectedValue(errorFromResponse(404, '<html>Not Found</html>', null));
    const screen = await renderList('owner');
    await screen.getByRole('button', { name: 'Actions for Lobby' }).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await screen.getByTestId('screens-delete-dialog-confirm').click();

    const dialog = screen.getByTestId('screens-delete-dialog');
    await expect.element(dialog.getByText('The delete could not be confirmed')).toBeVisible();
    await expect.element(dialog.getByText('invalid_response', { exact: true })).toBeVisible();
    expect(reloadDisplays).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Lobby was already deleted').query()).toBeNull();
  });

  it('says what happens to the player only when one is paired', async () => {
    const paired = display(4, {
      name: 'Hall',
      player: { registrationId: ID(800), registeredAt: '2026-11-20T00:00:00.000Z' },
    });
    serve([LOBBY, paired]);
    const screen = await renderList('owner');
    const dialog = screen.getByTestId('screens-delete-dialog');

    await screen.getByRole('button', { name: 'Actions for Hall' }).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await expect.element(dialog.getByText(/This player was unregistered/)).toBeVisible();
    expect(dialog.getByText(/pairing code accepted for it/).query()).toBeNull();
    await screen.getByTestId('screens-delete-dialog-cancel').click();
    await expect.element(dialog).not.toBeVisible();

    await screen.getByRole('button', { name: 'Actions for Lobby' }).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await expect.element(dialog.getByText(/pairing code accepted for it/)).toBeVisible();
    expect(dialog.getByText(/This player was unregistered/).query()).toBeNull();
  });

  it('EAX-14: puts focus on the next screen after a delete, else the previous one, else Add screen', async () => {
    serve([ONE, TWO, THREE]);
    deleteDisplay.mockResolvedValue();
    const screen = await renderList('owner');
    const dialog = screen.getByTestId('screens-delete-dialog');
    const remove = async (which: DisplayDto, after: DisplayDto[]) => {
      await screen.getByRole('button', { name: `Actions for ${which.name}` }).click();
      await screen.getByRole('menuitem', { name: 'Delete' }).click();
      served = after;
      await screen.getByTestId('screens-delete-dialog-confirm').click();
      await expect.element(dialog).not.toBeVisible();
    };
    await remove(TWO, [ONE, THREE]);
    await expect
      .element(screen.getByRole('button', { name: 'Actions for Screen 3' }))
      .toHaveFocus();
    await remove(THREE, [ONE]);
    await expect
      .element(screen.getByRole('button', { name: 'Actions for Screen 1' }))
      .toHaveFocus();
    await remove(ONE, []);
    await expect.element(screen.getByTestId('screens-add')).toHaveFocus();
  });

  it('EAX-14: Escape and Cancel put focus back on the row menu that asked', async () => {
    serve([ONE, TWO]);
    const screen = await renderList('owner');
    const dialog = screen.getByTestId('screens-delete-dialog');
    const actions = screen.getByRole('button', { name: 'Actions for Screen 2' });

    await actions.click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    const cancel = screen.getByTestId('screens-delete-dialog-cancel');
    await expect.element(cancel).toHaveFocus();
    await userEvent.type(cancel, '{Escape}');
    await expect.element(dialog).not.toBeVisible();
    await expect.element(actions).toHaveFocus();

    await actions.click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await cancel.click();
    await expect.element(dialog).not.toBeVisible();
    await expect.element(actions).toHaveFocus();
    expect(deleteDisplay).not.toHaveBeenCalled();
  });
});

describe('ScreensList: deleting the selected screens', () => {
  const ONE = display(1);
  const TWO = display(2);
  const THREE = display(3);
  const FOUR = display(4);
  const PLAYER = { registrationId: ID(800), registeredAt: '2026-11-20T00:00:00.000Z' };

  const serve = (displays: DisplayDto[]) => {
    served = displays;
    mockedScreensData.mockImplementation(useServedScreens);
  };

  const refusal = (status: number, code: ClientErrorCode, message: string) =>
    new ApiRequestError({ status, code, message, fromApi: true });

  async function tick(screen: Awaited<ReturnType<typeof renderList>>, ...names: string[]) {
    for (const name of names) {
      await screen.getByRole('checkbox', { name: `Select ${name}` }).click();
    }
  }

  it.each(['owner', 'editor'] as const)(
    'offers %s "Delete" in the selection bar once screens are ticked',
    async (role) => {
      serve([ONE, TWO]);
      const screen = await renderList(role);
      await expect.element(screen.getByRole('link', { name: 'Screen 1' })).toBeVisible();
      expect(screen.getByTestId('screens-bulk-delete').query()).toBeNull();

      await tick(screen, 'Screen 1');
      const bar = screen.getByRole('region', { name: 'Selected screens' });
      await expect.element(bar.getByTestId('screens-bulk-delete')).toBeVisible();
      await expect.element(bar.getByTestId('screens-bulk-delete')).toHaveTextContent('Delete');
    },
  );

  it('offers a Viewer no selection and so no bulk delete', async () => {
    serve([ONE, TWO]);
    const screen = await renderList('viewer');
    await expect.element(screen.getByRole('link', { name: 'Screen 1' })).toBeVisible();
    expect(screen.getByRole('checkbox').query()).toBeNull();
    expect(screen.getByRole('region', { name: 'Selected screens' }).query()).toBeNull();
    expect(screen.getByTestId('screens-bulk-delete').query()).toBeNull();
  });

  it('deletes one screen after another in list order, then reads everything again and clears them from the selection', async () => {
    serve([ONE, TWO, THREE]);
    const resolvers: (() => void)[] = [];
    deleteDisplay.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const screen = await renderList('owner');
    // Ticked out of order: the requests still follow the list.
    await tick(screen, 'Screen 2', 'Screen 1');
    await screen.getByTestId('screens-bulk-delete').click();

    const dialog = screen.getByTestId('screens-bulk-delete-dialog');
    await expect.element(screen.getByRole('heading', { name: 'Delete 2 screens?' })).toBeVisible();
    await expect
      .element(dialog.getByText('These 2 screens are removed for good.', { exact: false }))
      .toBeVisible();
    const confirm = screen.getByTestId('screens-bulk-delete-confirm');
    await expect.element(confirm).toHaveTextContent('Delete 2 screens');
    expect(deleteDisplay).not.toHaveBeenCalled();

    served = [THREE];
    await confirm.click();
    const progress = screen.getByTestId('screens-bulk-delete-progress');
    await expect.element(progress).toHaveTextContent('Deleting 1 of 2');
    // Never two at once.
    expect(deleteDisplay).toHaveBeenCalledTimes(1);
    expect(deleteDisplay).toHaveBeenLastCalledWith(ONE.id);

    resolvers[0]?.();
    await expect.element(progress).toHaveTextContent('Deleting 2 of 2');
    expect(deleteDisplay).toHaveBeenCalledTimes(2);
    expect(deleteDisplay).toHaveBeenLastCalledWith(TWO.id);
    expect(reloadDisplays).not.toHaveBeenCalled();

    resolvers[1]?.();
    await expect.element(dialog).not.toBeVisible();
    expect(deleteDisplay.mock.calls).toEqual([[ONE.id], [TWO.id]]);
    expect(reloadDisplays).toHaveBeenCalledTimes(1);
    expect(reloadStatuses).toHaveBeenCalledTimes(1);
    expect(refreshPush).toHaveBeenCalledTimes(1);
    await expect
      .element(screen.getByRole('region', { name: 'Notifications' }).getByText('2 screens deleted'))
      .toBeVisible();
    expect(screen.getByRole('region', { name: 'Selected screens' }).query()).toBeNull();
    expect(screen.getByRole('link', { name: 'Screen 1' }).query()).toBeNull();
    expect(screen.getByRole('link', { name: 'Screen 2' }).query()).toBeNull();
    await expect
      .element(screen.getByRole('checkbox', { name: 'Select Screen 3' }))
      .not.toBeChecked();
  });

  it('asks about one ticked screen by name', async () => {
    serve([ONE, TWO]);
    deleteDisplay.mockResolvedValue();
    const screen = await renderList('editor');
    await tick(screen, 'Screen 2');
    await screen.getByTestId('screens-bulk-delete').click();

    const dialog = screen.getByTestId('screens-bulk-delete-dialog');
    await expect
      .element(screen.getByRole('heading', { name: 'Delete this screen?' }))
      .toBeVisible();
    await expect
      .element(
        dialog.getByText('Screen 2 is removed for good. Its history stays in the activity log.'),
      )
      .toBeVisible();
    await expect.element(dialog.getByRole('strong')).toHaveTextContent('Screen 2');
    expect(dialog.getByRole('list', { name: 'Screens to delete' }).query()).toBeNull();
    await expect
      .element(screen.getByTestId('screens-bulk-delete-confirm'))
      .toHaveTextContent('Delete screen');

    served = [ONE];
    await screen.getByTestId('screens-bulk-delete-confirm').click();
    await expect.element(dialog).not.toBeVisible();
    expect(deleteDisplay).toHaveBeenCalledExactlyOnceWith(TWO.id);
    await expect
      .element(screen.getByRole('region', { name: 'Notifications' }).getByText('Screen 2 deleted'))
      .toBeVisible();
  });

  it('lists the screens, marks those with a paired player and says what happens to it', async () => {
    const hall = display(5, { name: 'Hall', player: PLAYER });
    const room = display(6, { name: 'Room', player: PLAYER });
    serve([hall, room, ONE]);
    const screen = await renderList('owner');
    const dialog = screen.getByTestId('screens-bulk-delete-dialog');
    const names = dialog.getByRole('list', { name: 'Screens to delete' });

    // One of the two has a player.
    await tick(screen, 'Hall', 'Screen 1');
    await screen.getByTestId('screens-bulk-delete').click();
    await expect.element(names).toBeVisible();
    expect(
      names
        .getByRole('listitem')
        .elements()
        .map((item) => item.textContent),
    ).toEqual(['HallPlayer paired', 'Screen 1']);
    await expect
      .element(
        dialog.getByText(
          'The player paired with 1 of them loses access immediately. When it next reports it shows “This player was unregistered”, and it must be reset there before it can be paired again. A player that is not reporting keeps showing what it has cached until then.',
        ),
      )
      .toBeVisible();
    await expect
      .element(
        dialog.getByText(
          'Any pairing code accepted for them that no player has collected yet stops working.',
        ),
      )
      .toBeVisible();
    await screen.getByTestId('screens-bulk-delete-cancel').click();
    await expect.element(dialog).not.toBeVisible();

    // Both have a player: no pairing codes to speak of.
    await tick(screen, 'Screen 1', 'Room');
    await screen.getByTestId('screens-bulk-delete').click();
    await expect.element(names).toBeVisible();
    expect(
      names
        .getByRole('listitem')
        .elements()
        .map((item) => item.textContent),
    ).toEqual(['HallPlayer paired', 'RoomPlayer paired']);
    await expect
      .element(
        dialog.getByText(/^The players paired with them lose access immediately\. When each next/),
      )
      .toBeVisible();
    expect(dialog.getByText(/pairing code accepted/).query()).toBeNull();
    expect(deleteDisplay).not.toHaveBeenCalled();
  });

  it('keeps a failure in the dialog with its reason, and "Try again" repeats only that one', async () => {
    serve([ONE, TWO, THREE]);
    deleteDisplay
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(refusal(403, 'forbidden', 'Your role does not allow this.'))
      .mockResolvedValueOnce();
    const screen = await renderList('owner');
    await tick(screen, 'Screen 1', 'Screen 2');
    await screen.getByTestId('screens-bulk-delete').click();
    served = [TWO, THREE];
    await screen.getByTestId('screens-bulk-delete-confirm').click();

    const dialog = screen.getByTestId('screens-bulk-delete-dialog');
    await expect
      .element(screen.getByRole('heading', { name: '1 of 2 screens was not deleted' }))
      .toBeVisible();
    await expect.element(dialog.getByText('1 screen was deleted.')).toBeVisible();
    const failures = screen.getByTestId('screens-bulk-delete-failures');
    expect(failures.getByRole('listitem').elements()).toHaveLength(1);
    await expect
      .element(failures.getByRole('listitem'))
      .toHaveTextContent('Screen 2: Your role does not allow this. forbidden');
    await expect
      .element(screen.getByTestId('screens-bulk-delete-cancel'))
      .toHaveTextContent('Close');
    expect(screen.getByTestId('screens-bulk-delete-confirm').query()).toBeNull();
    // What was deleted has left the list and the selection; the failure stays ticked.
    expect(reloadDisplays).toHaveBeenCalledTimes(1);
    expect(reloadStatuses).toHaveBeenCalledTimes(1);
    expect(refreshPush).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'Screen 1' }).query()).toBeNull();
    await expect.element(screen.getByRole('checkbox', { name: 'Select Screen 2' })).toBeChecked();
    expect(screen.getByText('2 screens deleted').query()).toBeNull();

    served = [THREE];
    const retry = screen.getByTestId('screens-bulk-delete-retry');
    await expect.element(retry).toHaveTextContent('Try again');
    await retry.click();
    await expect.element(dialog).not.toBeVisible();
    expect(deleteDisplay.mock.calls).toEqual([[ONE.id], [TWO.id], [TWO.id]]);
    expect(reloadDisplays).toHaveBeenCalledTimes(2);
    expect(reloadStatuses).toHaveBeenCalledTimes(2);
    expect(refreshPush).toHaveBeenCalledTimes(2);
    await expect
      .element(screen.getByRole('region', { name: 'Notifications' }).getByText('2 screens deleted'))
      .toBeVisible();
    expect(screen.getByRole('region', { name: 'Selected screens' }).query()).toBeNull();
  });

  it('counts a screen the server no longer finds (404) as deleted and says so', async () => {
    serve([ONE, TWO, THREE]);
    deleteDisplay
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(refusal(404, 'not_found', 'The screen was not found.'));
    const screen = await renderList('owner');
    await tick(screen, 'Screen 1', 'Screen 2');
    await screen.getByTestId('screens-bulk-delete').click();
    served = [THREE];
    await screen.getByTestId('screens-bulk-delete-confirm').click();

    await expect.element(screen.getByTestId('screens-bulk-delete-dialog')).not.toBeVisible();
    expect(deleteDisplay).toHaveBeenCalledTimes(2);
    expect(reloadDisplays).toHaveBeenCalledTimes(1);
    expect(reloadStatuses).toHaveBeenCalledTimes(1);
    expect(refreshPush).toHaveBeenCalledTimes(1);
    await expect
      .element(
        screen
          .getByRole('region', { name: 'Notifications' })
          .getByText('2 screens deleted; 1 of them already was'),
      )
      .toBeVisible();
    expect(screen.getByRole('region', { name: 'Selected screens' }).query()).toBeNull();
  });

  it('SDC-02: says which deletes could not be confirmed, with their codes, and reads the list again', async () => {
    serve([ONE, TWO, THREE]);
    deleteDisplay
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(
        new ApiRequestError({
          status: 0,
          code: 'network_error',
          message: 'The server could not be reached.',
          fromApi: false,
        }),
      )
      .mockRejectedValueOnce(refusal(403, 'forbidden', 'Your role does not allow this.'));
    const screen = await renderList('owner');
    await tick(screen, 'Screen 1', 'Screen 2', 'Screen 3');
    await screen.getByTestId('screens-bulk-delete').click();
    served = [TWO, THREE];
    await screen.getByTestId('screens-bulk-delete-confirm').click();

    const dialog = screen.getByTestId('screens-bulk-delete-dialog');
    await expect
      .element(screen.getByRole('heading', { name: 'Not every delete could be confirmed' }))
      .toBeVisible();
    const failures = screen.getByTestId('screens-bulk-delete-failures');
    expect(
      failures
        .getByRole('listitem')
        .elements()
        .map((item) => item.textContent),
    ).toEqual([
      'Screen 2: The server may or may not have deleted it. network_error',
      'Screen 3: Your role does not allow this. forbidden',
    ]);
    await expect.element(dialog.getByText('1 screen was deleted.')).toBeVisible();
    await expect
      .element(dialog.getByText('The list is being read again; check it before you try again.'))
      .toBeVisible();
    expect(reloadDisplays).toHaveBeenCalledTimes(1);
    expect(reloadStatuses).toHaveBeenCalledTimes(1);
    expect(refreshPush).toHaveBeenCalledTimes(1);
  });

  it('R2-01: a retry refused after a lost answer keeps that screen unconfirmed', async () => {
    serve([ONE, TWO]);
    deleteDisplay
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(
        new ApiRequestError({
          status: 0,
          code: 'network_error',
          message: 'The server could not be reached.',
          fromApi: false,
        }),
      )
      .mockRejectedValueOnce(refusal(403, 'forbidden', 'Your role does not allow this.'));
    const screen = await renderList('owner');
    await tick(screen, 'Screen 1', 'Screen 2');
    await screen.getByTestId('screens-bulk-delete').click();
    served = [TWO];
    await screen.getByTestId('screens-bulk-delete-confirm').click();
    // (A 429 never gets here: the bulk run waits it out and sends the delete again.)
    await screen.getByTestId('screens-bulk-delete-retry').click();

    await expect
      .poll(() => screen.getByTestId('screens-bulk-delete-failures').element().textContent)
      .toBe(
        'Screen 2: The server may or may not have deleted it. Your role does not allow this. forbidden',
      );
    await expect
      .element(screen.getByRole('heading', { name: 'Not every delete could be confirmed' }))
      .toBeVisible();
    expect(reloadDisplays).toHaveBeenCalledTimes(2);
  });

  it('SDC-02: for one screen, says the delete could not be confirmed', async () => {
    serve([ONE, TWO]);
    deleteDisplay.mockRejectedValue(
      refusal(500, 'commit_outcome_unknown', 'The change may have been saved.'),
    );
    const screen = await renderList('owner');
    await tick(screen, 'Screen 2');
    await screen.getByTestId('screens-bulk-delete').click();
    await screen.getByTestId('screens-bulk-delete-confirm').click();

    await expect
      .element(screen.getByRole('heading', { name: 'The delete could not be confirmed' }))
      .toBeVisible();
    await expect
      .element(screen.getByTestId('screens-bulk-delete-failures').getByRole('listitem'))
      .toHaveTextContent(
        'Screen 2: The server may or may not have deleted it. commit_outcome_unknown',
      );
    expect(screen.getByText(/was not deleted/).query()).toBeNull();
    expect(reloadDisplays).toHaveBeenCalledTimes(1);
  });

  it('SDG-07: a keyboard retry that fails again leaves focus on "Try again"', async () => {
    serve([ONE, TWO]);
    deleteDisplay.mockRejectedValue(refusal(403, 'forbidden', 'Your role does not allow this.'));
    const screen = await renderList('owner');
    await tick(screen, 'Screen 1', 'Screen 2');
    await screen.getByTestId('screens-bulk-delete').click();
    await screen.getByTestId('screens-bulk-delete-confirm').click();
    await expect
      .element(screen.getByRole('heading', { name: 'None of the 2 screens were deleted' }))
      .toBeVisible();

    const retry = screen.getByTestId('screens-bulk-delete-retry');
    // Focuses it, then presses Enter.
    await userEvent.type(retry, '{Enter}');
    await expect.poll(() => deleteDisplay.mock.calls.length).toBe(4);
    await expect.element(retry).not.toHaveAttribute('aria-busy');
    // Past the frame in which focus used to move to Close.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await expect.element(retry).toHaveFocus();
  });

  it('EAX-14: puts focus on the first remaining screen after a bulk delete', async () => {
    serve([ONE, TWO, THREE, FOUR]);
    deleteDisplay.mockResolvedValue();
    const screen = await renderList('owner');
    await tick(screen, 'Screen 2', 'Screen 3');
    await screen.getByTestId('screens-bulk-delete').click();
    served = [ONE, FOUR];
    await screen.getByTestId('screens-bulk-delete-confirm').click();
    await expect.element(screen.getByTestId('screens-bulk-delete-dialog')).not.toBeVisible();
    // The first remaining row from the top, not the row after the deleted ones.
    await expect
      .element(screen.getByRole('button', { name: 'Actions for Screen 1' }))
      .toHaveFocus();
  });

  it('EAX-14: after deleting every screen, puts focus on Add screen', async () => {
    serve([ONE, TWO]);
    deleteDisplay.mockResolvedValue();
    const screen = await renderList('owner');
    await tick(screen, 'Screen 1', 'Screen 2');
    await screen.getByTestId('screens-bulk-delete').click();
    served = [];
    await screen.getByTestId('screens-bulk-delete-confirm').click();
    await expect.element(screen.getByTestId('screens-bulk-delete-dialog')).not.toBeVisible();
    await expect
      .element(screen.getByRole('region', { name: 'Notifications' }).getByText('2 screens deleted'))
      .toBeVisible();
    await expect.element(screen.getByTestId('screens-add')).toHaveFocus();
  });

  it('EAX-14: after deleting every screen, puts focus on Add screen once the slower list read lands', async () => {
    serve([ONE, TWO]);
    deleteDisplay.mockResolvedValue();
    holdRead = true;
    try {
      const screen = await renderList('owner');
      await tick(screen, 'Screen 1', 'Screen 2');
      await screen.getByTestId('screens-bulk-delete').click();
      served = [];
      await screen.getByTestId('screens-bulk-delete-confirm').click();
      await expect.element(screen.getByTestId('screens-bulk-delete-dialog')).not.toBeVisible();
      // While the read is out, the old rows stay and focus goes to the filter row's Add screen.
      const header = screen.getByTestId('screens-add');
      await expect.element(header).toHaveFocus();
      const before = header.element();

      // The read lands: the empty state replaces the table and that button with its own.
      landRead();
      await expect.element(screen.getByText('No screens yet')).toBeVisible();
      expect(before.isConnected).toBe(false);
      await expect.element(screen.getByTestId('screens-add')).toHaveFocus();
    } finally {
      holdRead = false;
      landRead = () => undefined;
    }
  });

  it("EAX-14: Escape and Cancel put focus back on the bar's Delete", async () => {
    serve([ONE, TWO]);
    const screen = await renderList('owner');
    const dialog = screen.getByTestId('screens-bulk-delete-dialog');
    await tick(screen, 'Screen 1', 'Screen 2');
    const remove = screen.getByTestId('screens-bulk-delete');

    await remove.click();
    const cancel = screen.getByTestId('screens-bulk-delete-cancel');
    await expect.element(cancel).toHaveFocus();
    await userEvent.type(cancel, '{Escape}');
    await expect.element(dialog).not.toBeVisible();
    await expect.element(remove).toHaveFocus();

    await remove.click();
    await cancel.click();
    await expect.element(dialog).not.toBeVisible();
    await expect.element(remove).toHaveFocus();
    expect(deleteDisplay).not.toHaveBeenCalled();
    // Nothing deleted: the selection stays.
    await expect.element(screen.getByRole('checkbox', { name: 'Select Screen 1' })).toBeChecked();
    await expect.element(screen.getByRole('checkbox', { name: 'Select Screen 2' })).toBeChecked();
  });
});

describe('ScreensList: parked screens (docs/licence-parked-screens-design.md sections 3.9 and 3.10)', () => {
  const AT = '2027-03-02T13:00:00.000Z';
  const view = (displayId: string, change: Partial<DeliveryStatusView>): DeliveryStatusView => ({
    displayId,
    paired: true,
    registrationId: ID(700),
    desired: null,
    downloaded: null,
    active: null,
    playerState: null,
    staging: null,
    lastHeartbeatAt: null,
    stale: true,
    staleAfterSeconds: 60,
    errors: [],
    summary: 'nothing_published',
    parked: false,
    parkedFrom: null,
    holdFrom: null,
    playerSoftware: null,
    reportedSound: null,
    asOf: T,
    ...change,
  });
  const CAFE = display(2, { name: 'Café' });
  const FOYER = display(3, { name: 'Foyer' });
  /** 3 in use on 2 licences, with a drop to 1 announced: Foyer parked, Café parked from 3 March. */
  const LICENCE: LicenceSummary = {
    ...ACTIVE_LICENCE,
    screens: { limit: 2, inUse: 3, drop: { at: AT, limit: 1 } },
  };

  beforeEach(() => {
    mockedScreensData.mockReturnValue({
      ...screensData([LOBBY, CAFE, FOYER]),
      statuses: {
        status: 'ready',
        data: [
          view(LOBBY.id, {}),
          view(CAFE.id, { parkedFrom: AT }),
          view(FOYER.id, { parked: true }),
        ],
        refreshError: null,
        fetchedAt: 0,
      },
    });
  });

  it('marks a parked screen and one a coming drop will park, and leaves the others alone', async () => {
    const screen = await renderList('owner', LICENCE);
    const pills = screen.getByTestId('screens-licence-pills');
    await expect.element(pills.first()).toBeVisible();
    expect(pills.all().map((pill) => pill.element().textContent)).toEqual([
      'Parked from 3 Mar',
      'ParkedIt shows a holding screen 30 days after we e-mail that it is parked. Nothing new can be pushed to it while more screens are connected than licensed.',
    ]);
    expect(pills.all().map((pill) => pill.element().getAttribute('data-parked'))).toEqual([
      'soon',
      'true',
    ]);
  });

  it('says to an Owner which screens are parked and which will be, and what to do', async () => {
    const owner = await renderList('owner', LICENCE);
    await expect
      .element(owner.getByTestId('screens-over-limit'))
      .toHaveTextContent(
        'Screens parked3 screens are connected and this organisation has 2 screen licences. The screen added last is parked: it keeps playing what it has, and nothing new can be pushed to it. It shows a holding screen 30 days after we e-mail that it is parked. No other screen can be paired. Disconnect screens that are no longer used to unpark the others. Or ask TINNOX for more licences.',
      );
    await expect
      .element(owner.getByTestId('screens-parking-soon'))
      .toHaveTextContent(
        'Fewer screen licences soonFrom 3 March 2027 this organisation will have 1 screen licence, and 3 screens are connected. If nothing changes, one more screen will be parked: Café from 3 March 2027. It will keep playing what it has, but nothing new can be pushed to it. It shows a holding screen 30 days after we e-mail that it is parked. Disconnect screens that are no longer used before then to keep the others live. Or ask TINNOX to keep more licences.',
      );
  });

  it('says to a Viewer only which screens will be parked', async () => {
    const viewer = await renderList('viewer', LICENCE);
    await expect
      .element(viewer.getByTestId('screens-parking-soon'))
      .toHaveTextContent(
        'Fewer screen licences soonFrom 3 March 2027 this organisation will have 1 screen licence, and 3 screens are connected. If nothing changes, one more screen will be parked: Café from 3 March 2027. It will keep playing what it has, but nothing new can be pushed to it. It shows a holding screen 30 days after we e-mail that it is parked.',
      );
    expect(viewer.getByTestId('screens-parking-soon').element().textContent).not.toContain(
      'Disconnect',
    );
  });

  it('counts the parked screens that show the holding screen, and marks each held or soon held', async () => {
    const H = '2028-07-31T14:00:00.000Z';
    const AFTER = '2028-08-05T00:00:00.000Z';
    mockedScreensData.mockReturnValue({
      ...screensData([LOBBY, CAFE, FOYER]),
      statuses: {
        status: 'ready',
        data: [
          view(LOBBY.id, { summary: 'stale', stale: true, holdFrom: H, asOf: AFTER }),
          view(CAFE.id, { parked: true, holdFrom: '2028-09-01T14:00:00.000Z', asOf: AFTER }),
          view(FOYER.id, { parked: true, summary: 'held', holdFrom: H, asOf: AFTER }),
        ],
        refreshError: null,
        fetchedAt: 0,
      },
    });
    const screen = await renderList('viewer', LICENCE);
    await expect
      .element(screen.getByTestId('screens-over-limit'))
      .toMatchTextContent(
        /The screen added last is parked: nothing new can be pushed to it, and it shows a holding screen now\. No other screen can be paired\.$/,
      );
    const pills = screen.getByTestId('screens-licence-pills');
    await expect.element(pills.first()).toBeVisible();
    // In the list's order, by name: Café, Foyer, Lobby.
    expect(pills.all().map((pill) => pill.element().textContent)).toEqual([
      'ParkedIt shows a holding screen 30 days after we e-mail that it is parked. Nothing new can be pushed to it while more screens are connected than licensed.Holding screen from 2 Sept',
      'ParkedNothing new can be pushed to it while more screens are connected than licensed.',
      'HeldA player paired to this screen gets a holding screen instead of its content.',
    ]);
    expect(pills.all().map((pill) => pill.element().getAttribute('data-held'))).toEqual([
      'soon',
      'true',
      'true',
    ]);
  });

  it('says Held, then Parked, of a parked and held screen whose player does not report', async () => {
    const H = '2028-07-31T19:00:00.000Z';
    mockedScreensData.mockReturnValue({
      ...screensData([FOYER]),
      statuses: {
        status: 'ready',
        data: [
          view(FOYER.id, {
            parked: true,
            summary: 'stale',
            stale: true,
            holdFrom: H,
            asOf: '2028-08-05T00:00:00.000Z',
          }),
        ],
        refreshError: null,
        fetchedAt: 0,
      },
    });
    const screen = await renderList('viewer', LICENCE);
    const pills = screen.getByTestId('screens-licence-pills');
    await expect.element(pills).toBeVisible();
    expect(pills.element().textContent).toBe(
      'HeldA player paired to this screen gets a holding screen instead of its content.ParkedNothing new can be pushed to it while more screens are connected than licensed.',
    );
  });

  it('still says that screens are parked and will be when the list could not be loaded', async () => {
    mockedScreensData.mockReturnValue({
      ...screensData([]),
      displays: { status: 'error', error: new Error('offline') },
      statuses: {
        status: 'ready',
        data: [
          view(FOYER.id, {
            parked: true,
            summary: 'held',
            holdFrom: '2028-07-31T19:00:00.000Z',
            asOf: '2028-08-05T00:00:00.000Z',
          }),
        ],
        refreshError: null,
        fetchedAt: 0,
      },
    });
    const screen = await renderList('viewer', LICENCE);
    await expect.element(screen.getByText('The screens could not be loaded')).toBeVisible();
    // The statuses were read, so the notice knows that the parked screen is held.
    await expect
      .element(screen.getByTestId('screens-over-limit'))
      .toMatchTextContent(/it shows a holding screen now/);
    await expect.element(screen.getByTestId('screens-parking-soon')).toBeVisible();
  });

  it('gives the count without names when the statuses could not be loaded', async () => {
    mockedScreensData.mockReturnValue({
      ...screensData([LOBBY, CAFE, FOYER]),
      statuses: { status: 'error', error: new Error('offline') },
    });
    const viewer = await renderList('viewer', LICENCE);
    await expect
      .element(viewer.getByTestId('screens-parking-soon'))
      .toHaveTextContent(
        'Fewer screen licences soonFrom 3 March 2027 this organisation will have 1 screen licence, and 3 screens are connected. If nothing changes, one more screen will be parked. It will keep playing what it has, but nothing new can be pushed to it. It shows a holding screen 30 days after we e-mail that it is parked.',
      );
    // And no count of held screens, which only the statuses give.
    await expect
      .element(viewer.getByTestId('screens-over-limit'))
      .toMatchTextContent(/it is parked\. No other screen can be paired\.$/);
  });
});

describe('ScreensList: refreshes while a row menu is open (CMS-310)', () => {
  const report = (n: number, summary: DeliveryStatusView['summary']): DeliveryStatusView => ({
    ...parkedStatus(ID(n)),
    parked: false,
    paired: summary !== 'unpaired',
    stale: summary === 'stale',
    summary,
  });
  const attention = [report(1, 'stale'), report(2, 'stale'), report(3, 'stale')];
  const filtered = '/screens?status=attention';
  const original = ['Screen 1', 'Screen 2', 'Screen 3'];

  // Like useLoad, keep the arrays between answers. Clicking Refresh would dismiss the menu.
  async function polling(
    views: DeliveryStatusView[],
    address = '/screens',
    displays = [display(1), display(2), display(3)],
  ) {
    let answer!: (statuses: DeliveryStatusView[], displays?: DisplayDto[]) => void;
    mockedScreensData.mockImplementation(function usePollingScreens() {
      const [data, setData] = useState<ScreensData>(() => ({
        ...screensData(displays),
        statuses: { status: 'ready', data: views, refreshError: null, fetchedAt: 0 },
        reloadDisplays,
      }));
      answer = (statuses, displays) => {
        setData((current) => ({
          ...current,
          displays: displays === undefined ? current.displays : screensData(displays).displays,
          statuses: { status: 'ready', data: [...statuses], refreshError: null, fetchedAt: 0 },
        }));
      };
      return data;
    });
    const screen = await render(listPage('owner', undefined, address));
    const actions = (n: number) => screen.getByRole('button', { name: `Actions for Screen ${n}` });
    const order = () =>
      screen
        .getByRole('link', { name: /^Screen / })
        .elements()
        .map((link) => link.textContent);
    return { screen, answer, actions, order };
  }

  const changed = [report(1, 'in_sync'), report(2, 'updating'), report(3, 'in_sync')];
  const reordered = ['Screen 2', 'Screen 1', 'Screen 3'];

  async function sorted(view = 'list') {
    const page = await polling([report(1, 'stale'), report(2, 'updating'), report(3, 'in_sync')]);
    const { screen, actions, answer, order } = page;
    await screen.getByRole('button', { name: 'Status', exact: true }).click();
    if (view === 'grid') await screen.getByRole('radio', { name: 'Grid' }).click();
    expect(order()).toEqual(original);
    await actions(2).click();
    answer(changed);
    const first = screen.getByTestId(`screens-${view === 'grid' ? 'tile' : 'row'}-${ID(1)}`);
    await expect.element(first.getByTestId('screens-status')).toMatchTextContent(/In sync/);
    return page;
  }

  it.each(['list', 'grid'])(
    'updates statuses in place in the %s until the answer after Escape',
    async (view) => {
      const { screen, actions, answer, order } = await sorted(view);
      expect(order()).toEqual(original);
      await expect
        .element(screen.getByRole('menu', { name: 'Actions for Screen 2' }))
        .toBeVisible();
      await userEvent.type(screen.getByRole('menu'), '{Escape}', { skipClick: true });
      await expect.element(screen.getByRole('menu')).not.toBeInTheDocument();
      await expect.element(actions(2)).toHaveFocus();
      expect(order()).toEqual(original);
      answer(changed);
      await expect.poll(order).toEqual(reordered);
    },
  );

  it('keeps a row that left the filter with its new status and counts only matches', async () => {
    const { screen, actions, answer, order } = await polling(attention, filtered);
    await actions(2).click();
    const next = [report(1, 'in_sync'), report(2, 'stale'), report(3, 'stale')];
    answer(next);
    await expect.element(screen.getByTestId('screens-count')).toMatchTextContent(/2 of 3 screens/);
    expect(order()).toEqual(original);
    await expect.element(screen.getByTestId(`screens-row-${ID(1)}`)).toMatchTextContent(/In sync/);
    await userEvent.type(screen.getByRole('menu'), '{Escape}', { skipClick: true });
    answer(next);
    await expect.poll(order).toEqual(['Screen 2', 'Screen 3']);
  });

  it('keeps the grid and its open menu even when no screen still matches', async () => {
    const { screen, actions, answer, order } = await polling(attention, filtered + '&view=grid');
    await actions(2).click();
    answer(changed);
    await expect.element(screen.getByTestId('screens-count')).toMatchTextContent(/0 of 3 screens/);
    expect(order()).toEqual(original);
    await expect.element(screen.getByRole('menu')).toBeVisible();
    await userEvent.type(screen.getByRole('menu'), '{Escape}', { skipClick: true });
    answer(changed);
    await expect.element(screen.getByText('No screen matches')).toBeVisible();
  });

  it('defers removals and additions above the menu when the list is read again', async () => {
    const { screen, actions, answer, order } = await polling(attention);
    await actions(2).click();
    const next = [report(0, 'stale'), report(2, 'in_sync'), report(3, 'stale')];
    answer(next, [display(0), display(2), display(3)]);
    await expect.element(screen.getByTestId(`screens-row-${ID(2)}`)).toMatchTextContent(/In sync/);
    // No old report with a new age for a screen that is gone.
    await expect
      .element(screen.getByTestId(`screens-row-${ID(1)}`))
      .toMatchTextContent(/Status not loaded/);
    expect(order()).toEqual(original);
    await userEvent.type(screen.getByRole('menu'), '{Escape}', { skipClick: true });
    answer(next);
    await expect.poll(order).toEqual(['Screen 0', 'Screen 2', 'Screen 3']);
  });

  it('releases the rows when the empty state removes an open menu', async () => {
    const { screen, actions, answer, order } = await polling(attention);
    await actions(2).click();
    answer([], []);
    await expect.element(screen.getByTestId('screens-empty')).toBeVisible();
    answer([report(4, 'stale')], [display(4)]);
    await expect.poll(order).toEqual(['Screen 4']);
  });

  it.each([true, false])('keeps the menu items as opened with paired = %s', async (paired) => {
    const statuses = (on: boolean) => [
      report(1, 'stale'),
      report(2, on ? 'in_sync' : 'unpaired'),
      report(3, 'stale'),
    ];
    const { screen, actions, answer } = await polling(statuses(paired));
    const items = () =>
      screen
        .getByRole('menuitem')
        .elements()
        .map((item) => item.textContent);
    await actions(2).click();
    const before = items();
    expect(before.includes('Revoke player')).toBe(paired);
    answer(statuses(!paired));
    await expect
      .element(screen.getByTestId(`screens-row-${ID(2)}`))
      .toMatchTextContent(paired ? /Not paired/ : /In sync/);
    expect(items()).toEqual(before);
    await userEvent.type(screen.getByRole('menu'), '{Escape}', { skipClick: true });
    await actions(2).click();
    expect(items().includes('Revoke player')).toBe(!paired);
  });

  it('ticks the intended row on the closing press and keeps the order until the next answer', async () => {
    const { screen, answer, order } = await sorted();
    const box = screen.getByRole('checkbox', { name: 'Select Screen 1' });
    await box.click();
    await expect.element(box).toBeChecked();
    await expect.element(screen.getByRole('menu')).not.toBeInTheDocument();
    // Long enough for a quick second click, which must land on the same row.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(order()).toEqual(original);
    answer(changed);
    await expect.poll(order).toEqual(reordered);
  });

  it('sorts at once when the press on the column header closes the menu', async () => {
    const { screen, order } = await sorted();
    await screen.getByRole('button', { name: 'Status', exact: true }).click();
    await expect.poll(order).toEqual(['Screen 1', 'Screen 3', 'Screen 2']);
  });

  // A click without a pointerdown leaves the menu open, like a filter that Back brings back.
  const clickOnly = (target: Locator) => {
    (target.element() as HTMLElement).click();
  };

  it('applies a filter at once if it changes while the menu is open, then keeps its rows', async () => {
    const { screen, answer, order } = await sorted();
    clickOnly(screen.getByTestId('screens-status-updating').getByRole('button'));
    await expect.poll(order).toEqual(['Screen 2']);
    answer([report(1, 'updating'), report(2, 'in_sync'), report(3, 'in_sync')]);
    await expect.element(screen.getByTestId(`screens-row-${ID(2)}`)).toMatchTextContent(/In sync/);
    expect(order()).toEqual(['Screen 2']);
    await expect.element(screen.getByRole('menu')).toBeVisible();
  });

  it('keeps the rows when the tag they are filtered by was deleted elsewhere', async () => {
    const tag: TagDto = {
      id: ID(50),
      name: 'Lifts',
      colour: 'teal',
      scope: 'display',
      usageCount: 2,
    };
    listTags.mockResolvedValue([tag]);
    const tagged = [display(1), display(2, { tagIds: [tag.id] }), display(3, { tagIds: [tag.id] })];
    const { screen, actions, answer, order } = await polling(attention, '/screens', tagged);
    const chip = screen.getByRole('button', { name: 'Lifts' });
    await chip.click();
    await expect.poll(order).toEqual(['Screen 2', 'Screen 3']);

    let answerTags!: (tags: TagDto[]) => void;
    listTags.mockReturnValue(new Promise((resolve) => (answerTags = resolve)));
    await screen.getByTestId('screens-refresh').click();
    await actions(3).click();
    answerTags([]);
    await expect.element(chip).not.toBeInTheDocument();
    await expect.element(screen.getByRole('menu')).toBeVisible();
    expect(order()).toEqual(['Screen 2', 'Screen 3']);
    await userEvent.type(screen.getByRole('menu'), '{Escape}', { skipClick: true });
    answer(attention);
    await expect.poll(order).toEqual(original);
  });

  it('keeps the rows while one of two open menus is left', async () => {
    const { screen, actions, answer, order } = await sorted();
    clickOnly(actions(1));
    await expect.poll(() => screen.getByRole('menu').elements().length).toBe(2);
    await userEvent.type(screen.getByRole('menu', { name: 'Actions for Screen 1' }), '{Escape}', {
      skipClick: true,
    });
    await expect.poll(() => screen.getByRole('menu').elements().length).toBe(1);
    answer([report(1, 'in_sync'), report(2, 'error'), report(3, 'in_sync')]);
    await expect.element(screen.getByTestId(`screens-row-${ID(2)}`)).toMatchTextContent(/Error/);
    expect(order()).toEqual(original);
  });

  it.each(['list', 'grid'])(
    'takes a %s row that no longer matches out of the selection',
    async (view) => {
      const { screen, actions, answer, order } = await polling(
        attention,
        `${filtered}&view=${view}`,
      );
      const box = (n: number) => screen.getByRole('checkbox', { name: `Select Screen ${n}` });
      await box(1).click();
      await actions(2).click();
      answer([report(1, 'in_sync'), report(2, 'stale'), report(3, 'stale')]);
      await expect.element(box(1)).not.toBeInTheDocument();
      const bar = screen.getByRole('region', { name: 'Selected screens' });
      await expect.element(bar).not.toBeInTheDocument();
      expect(order()).toEqual(original);
      if (view === 'grid') return;
      const all = screen.getByRole('checkbox', { name: 'Select all rows on this page' });
      await all.click();
      await expect.element(all).toBeChecked();
      await expect.element(box(2)).toBeChecked();
      await all.click();
      await expect.element(all).not.toBeChecked();
      await expect.element(box(2)).not.toBeChecked();
      expect(order()).toEqual(original);
    },
  );

  it('opens another row menu without moving rows until the answer after that menu closes', async () => {
    const { screen, actions, answer, order } = await sorted();
    await actions(1).click();
    await expect.element(screen.getByRole('menu', { name: 'Actions for Screen 1' })).toBeVisible();
    expect(order()).toEqual(original);
    const next = [report(1, 'in_sync'), report(2, 'error'), report(3, 'in_sync')];
    answer(next);
    await expect.element(screen.getByTestId(`screens-row-${ID(2)}`)).toMatchTextContent(/Error/);
    expect(order()).toEqual(original);
    await userEvent.type(screen.getByRole('menu'), '{Escape}', { skipClick: true });
    expect(order()).toEqual(original);
    answer(next);
    await expect.poll(order).toEqual(reordered);
  });

  it('returns focus to the next visible row after deleting a screen that left the filter', async () => {
    const { screen, actions, answer } = await polling(attention, filtered);
    deleteDisplay.mockResolvedValue();
    reloadDisplays.mockImplementation(() => {
      answer([report(1, 'stale'), report(3, 'stale')], [display(1), display(3)]);
    });
    await actions(2).click();
    answer([report(1, 'stale'), report(2, 'in_sync'), report(3, 'stale')]);
    await expect.element(screen.getByTestId('screens-count')).toMatchTextContent(/2 of 3 screens/);
    expect(actions(2).query()?.getAttribute('aria-expanded')).toBe('true');
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await screen.getByTestId('screens-delete-dialog-confirm').click();
    await expect.element(actions(3)).toHaveFocus();
    expect(deleteDisplay).toHaveBeenCalledExactlyOnceWith(ID(2));
  });
});

describe('ScreensList: notices above the list while a row menu is open (CMS-316)', () => {
  const offline = new Error('offline');
  const DROP = { at: '2027-03-02T13:00:00.000Z', limit: 1 };
  const over: LicenceSummary = {
    ...ACTIVE_LICENCE,
    screens: { limit: 2, inUse: 3, drop: null },
  };
  const coming: LicenceSummary = {
    ...ACTIVE_LICENCE,
    screens: { limit: 3, inUse: 3, drop: DROP },
  };
  const ready = screensData([display(1), display(2), display(3)]);
  const STALE = { ...ready.statuses, refreshError: offline } as ScreensData['statuses'];

  interface Given {
    readonly data?: Partial<ScreensData>;
    readonly licence?: LicenceSummary;
    readonly planError?: unknown;
  }

  /** The list, and `give`, which changes what it is given without a press in the page. */
  async function openList(start: Given = {}, address = '/') {
    // The second after a menu has closed passes only when a test advances it, or while an
    // `expect.element` or `expect.poll` has to try again.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    let give!: (next: Given) => void;
    let given!: ScreensData;
    mockedScreensData.mockImplementation(() => given);
    function Host() {
      const [state, setState] = useState(start);
      give = (next) => {
        setState((current) => ({
          ...current,
          ...next,
          data: { ...current.data, ...next.data },
        }));
      };
      // One object per answer, as in the page: the list is worked out again only for a new one.
      given = useMemo(() => ({ ...ready, ...state.data }), [state.data]);
      const push = { ...PUSH, planError: state.planError ?? null };
      return (
        <MemoryRouter initialEntries={[address]}>
          <WithSession role="owner" licence={state.licence ?? ACTIVE_LICENCE}>
            <ToastProvider>
              <PushContext value={push}>
                <ScreensList />
              </PushContext>
            </ToastProvider>
          </WithSession>
        </MemoryRouter>
      );
    }
    const screen = await render(<Host />);
    const actions = (n: number) => screen.getByRole('button', { name: `Actions for Screen ${n}` });
    await expect.element(actions(2)).toBeVisible();
    const top = () => actions(2).element().getBoundingClientRect().top;
    const escape = () => userEvent.type(screen.getByRole('menu'), '{Escape}', { skipClick: true });
    return { screen, give, actions, top, escape };
  }

  const settled = () =>
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  it.each<[string, Given, Given]>([
    [
      'The list could not be refreshed',
      {},
      {
        data: { displays: { ...ready.displays, refreshError: offline } as ScreensData['displays'] },
      },
    ],
    ['The status could not be refreshed', {}, { data: { statuses: STALE } }],
    [
      'The status of the screens could not be loaded',
      { data: { statuses: { status: 'loading' } } },
      { data: { statuses: { status: 'error', error: offline } } },
    ],
    [
      'The sites could not be loaded',
      { data: { sites: { status: 'loading' } } },
      { data: { sites: { status: 'error', error: offline } } },
    ],
    ['The push state could not be read', {}, { planError: offline }],
    ['Screens parked', {}, { licence: over }],
    [
      'Fewer screen licences soon',
      {
        data: {
          statuses: {
            ...ready.statuses,
            data: [{ ...parkedStatus(ID(3)), parked: false, parkedFrom: DROP.at }],
          } as ScreensData['statuses'],
        },
      },
      { licence: coming },
    ],
  ])('holds back "%s" until the menu has closed', async (title, start, next) => {
    const { screen, give, actions, top, escape } = await openList(start);
    await actions(2).click();
    const before = top();
    give(next);
    await settled();
    expect(screen.getByText(title).query()).toBeNull();
    expect(top()).toBe(before);
    await expect.element(screen.getByRole('menu')).toBeVisible();

    await escape();
    await expect.element(screen.getByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByText(title).query()).toBeNull();
    vi.advanceTimersByTime(1_000);
    await expect.element(screen.getByText(title)).toBeVisible();
  });

  it.each(['list', 'grid'])(
    'keeps a notice that is over until the menu has closed (%s)',
    async (view) => {
      const { screen, give, actions, top, escape } = await openList(
        { data: { statuses: STALE } },
        `/?view=${view}`,
      );
      const notice = screen.getByTestId('screens-status-stale');
      await actions(2).click();
      const before = top();
      give({ data: { statuses: ready.statuses } });
      await settled();
      expect(notice.query()).not.toBeNull();
      expect(top()).toBe(before);
      // A wrapper would be one more child of the stack, with a gap of its own for ever.
      expect(notice.element().parentElement?.classList.contains('tx-screens')).toBe(true);
      await escape();
      vi.advanceTimersByTime(1_000);
      await expect.element(notice).not.toBeInTheDocument();
    },
  );

  it('lands the closing press where it was aimed, and shows the notice though no read succeeds', async () => {
    const { screen, give, actions, top } = await openList();
    const notice = screen.getByTestId('screens-status-stale');
    const box = screen.getByRole('checkbox', { name: 'Select Screen 1' });
    await actions(2).click();
    const before = top();
    give({ data: { statuses: STALE } });
    await settled();
    // A hand holds the button about this long: whatever pointerdown sets off has time to move the row.
    await box.click({ delay: 100 });
    expect((box.element() as HTMLInputElement).checked).toBe(true);
    await expect.element(screen.getByRole('menu')).not.toBeInTheDocument();
    // A quick second click must land on the same row too.
    vi.advanceTimersByTime(500);
    await settled();
    expect(notice.query()).toBeNull();
    expect(top()).toBe(before);
    vi.advanceTimersByTime(500);
    await expect.element(notice).toBeVisible();
  });

  it('holds a notice back from one row menu to the next', async () => {
    // Without the stylesheet an open menu stands in the middle of the window: in a taller one it
    // does not cover the button of the next row.
    await page.viewport(414, 1_400);
    onTestFinished(() => page.viewport(414, 896));
    const { screen, give, actions, escape } = await openList();
    const notice = screen.getByTestId('screens-status-stale');
    await actions(2).click();
    give({ data: { statuses: STALE } });
    await settled();
    await actions(1).click();
    await expect.element(screen.getByRole('menu', { name: 'Actions for Screen 1' })).toBeVisible();
    vi.advanceTimersByTime(5_000);
    await settled();
    expect(notice.query()).toBeNull();

    // Switch again at 0 ms. Screen 1's timer would expire at 1,000 ms, but Screen 2
    // closes at 500 ms, so its closing press must be protected until 1,500 ms.
    await actions(2).click();
    await settled();
    expect(screen.getByRole('menu', { name: 'Actions for Screen 2' }).query()).not.toBeNull();
    vi.advanceTimersByTime(500);
    await escape();
    vi.advanceTimersByTime(600);
    await settled();
    expect(notice.query()).toBeNull();
    vi.advanceTimersByTime(300);
    await settled();
    expect(notice.query()).toBeNull();
    vi.advanceTimersByTime(101);
    await settled();
    expect(notice.query()).not.toBeNull();
  });

  it("shows the notice of the person's own action at once", async () => {
    listPlaylists.mockResolvedValue([playlist(21)]);
    patchDisplay.mockRejectedValue(
      new ApiRequestError({
        status: 0,
        code: 'network_error',
        message: 'The server could not be reached.',
        fromApi: false,
      }),
    );
    const { screen, give, actions } = await openList();
    await actions(2).click();
    give({ data: { statuses: STALE } });
    await screen.getByRole('menuitem', { name: 'Assign content' }).click();
    await screen.getByRole('radio', { name: /Playlist 21/ }).click();
    await screen.getByRole('button', { name: 'Assign only' }).click();
    await expect.element(screen.getByTestId('screens-assign-failures')).toBeVisible();
    expect(screen.getByTestId('screens-status-stale').query()).toBeNull();
  });

  it('keeps the tag filter as it was while the tags are still to come', async () => {
    let fail!: (error: Error) => void;
    listTags.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    const { screen, actions, escape } = await openList();
    await actions(2).click();
    fail(offline);
    await settled();
    expect(screen.getByText('Loading tags').query()).not.toBeNull();
    expect(screen.getByText('The tags could not be loaded.').query()).toBeNull();
    await escape();
    await expect.element(screen.getByRole('menu')).not.toBeInTheDocument();
    vi.advanceTimersByTime(900);
    await settled();
    expect(screen.getByText('The tags could not be loaded.').query()).toBeNull();
    vi.advanceTimersByTime(100);
    await expect.element(screen.getByText('The tags could not be loaded.')).toBeVisible();
  });

  it.each([
    ['result', ['The status could not be refreshed', 'Screen 2']],
    ['refusal', ['The player of Screen 2 was not revoked']],
  ])("shows the %s of the person's own revoke at once", async (answer, notices) => {
    if (answer === 'result') {
      revokePlayer.mockResolvedValue({ revokedRegistrationId: ID(5), cancelledPairingCount: 0 });
    } else {
      revokePlayer.mockRejectedValue(
        new ApiRequestError({ status: 409, code: 'conflict', message: 'Not now.', fromApi: true }),
      );
    }
    const paired = { ...parkedStatus(ID(2)), parked: false };
    const { screen, give, actions } = await openList({
      data: { statuses: { ...ready.statuses, data: [paired] } as ScreensData['statuses'] },
    });
    await actions(2).click();
    give({ data: { statuses: { ...STALE, data: [paired] } as ScreensData['statuses'] } });
    await screen.getByRole('menuitem', { name: 'Revoke player' }).click();
    const dialog = screen.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Revoke player' }).click();
    // No `expect.element` here: it would let the time of the hold pass.
    await settled();
    const titles = [...document.querySelectorAll('.tx-banner__title')].map((e) => e.textContent);
    expect(titles).toEqual(notices);
  });

  it('shows what waits at once when the person presses Refresh', async () => {
    const { screen, give, actions } = await openList();
    await actions(2).click();
    give({ data: { statuses: STALE } });
    await settled();
    await screen.getByRole('button', { name: 'Refresh' }).click();
    // No `expect.element` here: it would let the time of the hold pass.
    await settled();
    expect(screen.getByTestId('screens-status-stale').query()).not.toBeNull();
  });

  it('keeps the status chips as they were while the first statuses are still to come', async () => {
    const { screen, give, actions, escape } = await openList({
      data: { statuses: { status: 'loading' } },
    });
    const all = screen.getByTestId('screens-status-all');
    await actions(2).click();
    give({ data: { statuses: ready.statuses } });
    await settled();
    expect(all.element().textContent).toBe('All');
    await escape();
    vi.advanceTimersByTime(1_000);
    await expect.poll(() => all.element().textContent).toBe('All, 3');
  });

  it('keeps a notice that came before the menu opened', async () => {
    const { screen, give, actions, top } = await openList();
    const notice = screen.getByTestId('screens-status-stale');
    give({ data: { statuses: STALE } });
    await expect.element(notice).toBeVisible();
    const before = top();
    await actions(2).click();
    await settled();
    expect(notice.query()).not.toBeNull();
    expect(top()).toBe(before);
  });

  it('holds a notice back while one of two open menus is left, and a second after both', async () => {
    const { screen, give, actions } = await openList();
    const notice = screen.getByTestId('screens-status-stale');
    // Without a pointerdown, as an assistive tool presses, the first menu stays open.
    const clickOnly = (button: Locator) => {
      (button.element() as HTMLElement).click();
    };
    const close = async (n: number) => {
      const menu = screen.getByRole('menu', { name: `Actions for Screen ${n}` });
      (menu.element() as HTMLElement).focus();
      await userEvent.type(menu, '{Escape}', { skipClick: true });
      await settled();
      expect(menu.query()).toBeNull();
    };
    await actions(2).click();
    clickOnly(actions(1));
    await settled();
    expect(screen.getByRole('menu').elements()).toHaveLength(2);
    give({ data: { statuses: STALE } });
    await close(1);
    vi.advanceTimersByTime(5_000);
    clickOnly(screen.getByRole('button', { name: 'Refresh' }));
    await settled();
    expect(notice.query()).toBeNull();

    clickOnly(actions(1));
    await settled();
    await close(1);
    vi.advanceTimersByTime(500);
    await close(2);
    vi.advanceTimersByTime(900);
    await settled();
    expect(notice.query()).toBeNull();
    vi.advanceTimersByTime(101);
    await settled();
    expect(notice.query()).not.toBeNull();
  });

  const withStatuses = (data: readonly DeliveryStatusView[]): Given => ({
    data: { statuses: { ...ready.statuses, data } as ScreensData['statuses'] },
  });
  const soon = (n: number) => ({ ...parkedStatus(ID(n)), parked: false, parkedFrom: DROP.at });
  it.each<[string, string, Given, Given]>([
    [
      'Screens parked',
      'screens-over-limit',
      { licence: over, ...withStatuses([parkedStatus(ID(3))]) },
      withStatuses([
        {
          ...parkedStatus(ID(3)),
          holdFrom: '2026-01-01T00:00:00.000Z',
          asOf: '2027-01-01T00:00:00.000Z',
        },
      ]),
    ],
    [
      'Fewer screen licences soon',
      'screens-parking-soon',
      { licence: coming, ...withStatuses([soon(3)]) },
      withStatuses([soon(1), soon(3)]),
    ],
  ])('keeps the words of "%s" when the statuses name more', async (_title, id, start, next) => {
    const { screen, give, actions, escape } = await openList(start);
    const words = () => screen.getByTestId(id).element().textContent;
    await actions(2).click();
    const before = words();
    give(next);
    await settled();
    expect(screen.getByRole('menu').query()).not.toBeNull();
    expect(words()).toBe(before);
    await escape();
    vi.advanceTimersByTime(1_001);
    await settled();
    expect(words()).not.toBe(before);
  });

  it('keeps the counts on the status chips, which one more digit can wrap', async () => {
    const stale = [1, 2, 3].map((n) => ({
      ...parkedStatus(ID(n)),
      parked: false,
      summary: 'stale' as const,
      stale: true,
    }));
    const { screen, give, actions, escape } = await openList(withStatuses(stale));
    const counts = () =>
      ['all', 'attention'].map(
        (one) => screen.getByTestId(`screens-status-${one}`).element().textContent,
      );
    await actions(2).click();
    give({
      data: {
        displays: { ...ready.displays, data: [display(1), display(2)] } as ScreensData['displays'],
        statuses: ready.statuses,
      },
    });
    await settled();
    expect(counts()).toEqual(['All, 3', 'Needs attention, 3']);
    await escape();
    vi.advanceTimersByTime(1_001);
    await settled();
    expect(counts()).toEqual(['All, 2', 'Needs attention, 0']);
  });

  it('shows a later answer about the tags at once', async () => {
    listTags.mockRejectedValue(offline);
    const { screen, actions } = await openList();
    await expect.element(screen.getByText('The tags could not be loaded.')).toBeVisible();
    listTags.mockResolvedValue([
      { id: ID(50), name: 'Lifts', colour: 'teal', scope: 'display', usageCount: 2 },
    ]);
    await actions(2).click();
    // This press closes the menu.
    await screen.getByRole('button', { name: 'Try again' }).click();
    await settled();
    expect(screen.getByRole('button', { name: 'Lifts' }).query()).not.toBeNull();
  });
});
