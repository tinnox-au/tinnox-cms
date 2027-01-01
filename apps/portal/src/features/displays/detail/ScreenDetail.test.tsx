import type * as Contracts from '@tinnox/contracts';
import type {
  DeliveryStatusView,
  DisplayDto,
  LayoutDto,
  PlaylistDto,
  Role,
  TagDto,
} from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { expectAccessible, usePortalDocument } from '../../../a11y.test-support.ts';
import { ApiRequestError } from '../../../api/client.ts';
import type { PortalPlaylistSummary } from '../../../api/playlistSummary.ts';
import { heldReads } from '../../../hooks/heldReads.test-support.ts';
import { NewBuildNotice } from '../../../shell/NewBuildNotice.tsx';
import { NoticeStrip } from '../../../shell/NoticeStrip.tsx';
import { LicenceBanner } from '../../../shell/LicenceBanner.tsx';
import {
  WithSession,
  ACTIVE_LICENCE,
  OVER_LIMIT_LICENCE,
} from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { ScreenDetail } from './ScreenDetail.tsx';
import '../../../styles/index.css';

const {
  getDisplayStatus,
  listTags,
  deleteDisplay,
  getDisplay,
  getPlaylist,
  getLayout,
  listPlaylists,
} = vi.hoisted(() => ({
  getDisplayStatus: vi.fn<() => Promise<DeliveryStatusView>>(),
  listTags: vi.fn<() => Promise<TagDto[]>>(),
  deleteDisplay: vi.fn<(id: string) => Promise<void>>(),
  getDisplay: vi.fn<(id: string) => Promise<unknown>>(),
  getPlaylist: vi.fn<(id: string) => Promise<PlaylistDto>>(),
  getLayout: vi.fn<(id: string) => Promise<LayoutDto>>(),
  listPlaylists: vi.fn<() => Promise<PortalPlaylistSummary[]>>(),
}));
vi.mock('../../../api/index.ts', () => ({
  api: {
    getDisplayStatus,
    listTags,
    deleteDisplay,
    getDisplay,
    getPlaylist,
    getLayout,
    listPlaylists,
  },
}));
// No server answers here: a white picture stands in for each thumbnail, named by its media id.
vi.mock('@tinnox/contracts', async (original) => {
  const actual = await original<typeof Contracts>();
  const picture = (id: string) =>
    `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='9'%3E%3Crect width='16' height='9' fill='white'/%3E%3C/svg%3E#${id}`;
  return {
    ...actual,
    ROUTES: { ...actual.ROUTES, mediaThumbnail: picture, mediaPreview: picture },
  };
});
// The page frame needs the whole shell; the test reads what the page hands it, and the frame
// keeps the leave protection of the real one.
vi.mock('../../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = '2026-11-14T03:00:00.000Z';

const DISPLAY: DisplayDto = {
  id: ID(1),
  siteId: ID(900),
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
  assignedPlaylist: null,
  assignedSchedule: null,
  assignedLayout: null,
  createdAt: T,
  updatedAt: T,
};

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

// The latest status of a screen with a player that has not reported yet.
const PAIRED_STATUS: DeliveryStatusView = {
  displayId: DISPLAY.id,
  paired: true,
  registrationId: ID(800),
  desired: null,
  downloaded: null,
  active: null,
  playerState: null,
  staging: null,
  lastHeartbeatAt: null,
  stale: true,
  staleAfterSeconds: 90,
  errors: [],
  summary: 'awaiting_player',
  parked: false,
  parkedFrom: null,
  holdFrom: null,
  playerSoftware: null,
  reportedSound: null,
  asOf: T,
};

async function renderDetail(
  role: Role,
  options: {
    readonly status?: DeliveryStatusView | Promise<DeliveryStatusView>;
    readonly notice?: React.ReactNode;
    readonly onReload?: () => void;
    readonly tags?: TagDto[];
    readonly display?: DisplayDto;
  } = {},
) {
  // Without one the status stays loading: the menu does not wait for it.
  if (options.status === undefined) getDisplayStatus.mockReturnValue(new Promise(() => undefined));
  else getDisplayStatus.mockReturnValue(Promise.resolve(options.status));
  listTags.mockResolvedValue(options.tags ?? []);
  const router = createMemoryRouter(
    [
      {
        path: '/screens/:id',
        element: (
          <>
            {options.notice}
            <ScreenDetail
              data={{ display: options.display ?? DISPLAY, site: null }}
              refreshError={null}
              back={{ to: '/screens', label: 'All screens' }}
              onReload={options.onReload ?? (() => undefined)}
              onChanged={() => undefined}
            />
          </>
        ),
      },
      { path: '/screens', element: <p>The screens list</p> },
    ],
    { initialEntries: [`/screens/${DISPLAY.id}`] },
  );
  const view = (push = PUSH, licence = ACTIVE_LICENCE) => (
    <WithSession role={role} licence={licence}>
      <ToastProvider>
        <PushContext value={push}>
          <main>
            <RouterProvider router={router} />
          </main>
        </PushContext>
      </ToastProvider>
    </WithSession>
  );
  const screen = await render(view());
  return { screen, router, view };
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('ScreenDetail: discarding changes', () => {
  it.each(['details', 'canvas', 'tags', 'working-hours', 'alerts'])(
    'keeps focus on the %s form when Discard disappears',
    async (form) => {
      const { screen } = await renderDetail('editor', {
        tags: [{ id: ID(20), scope: 'display', name: 'Level 1', colour: 'teal', usageCount: 0 }],
      });
      switch (form) {
        case 'details':
          await screen.getByTestId('screen-detail-name').fill('Foyer');
          break;
        case 'canvas':
          await screen.getByRole('tab', { name: 'Canvas' }).click();
          await screen.getByTestId('screen-detail-canvas-width').fill('1280');
          break;
        case 'tags':
          await screen.getByRole('tab', { name: 'Tags' }).click();
          await screen.getByRole('option', { name: 'Level 1' }).click();
          break;
        case 'working-hours':
          await screen.getByRole('tab', { name: 'Working hours' }).click();
          await screen.getByTestId('screen-detail-always-on').click();
          break;
        case 'alerts':
          await screen.getByRole('tab', { name: 'Alerts' }).click();
          await screen.getByTestId('screen-detail-alert-back').click();
          break;
      }
      const discard = screen.getByRole('button', { name: /^Discard/ });
      await discard.click();
      await expect.element(discard).not.toBeInTheDocument();
      await expect.element(screen.getByTestId(`screen-detail-${form}-save`)).toHaveFocus();
    },
  );

  it('leaves focus in the field when typing the old name back takes Discard away', async () => {
    const { screen } = await renderDetail('editor');
    const name = screen.getByTestId('screen-detail-name');
    const old = (name.element() as HTMLInputElement).value;
    await name.fill('Foyer');
    const discard = screen.getByRole('button', { name: /^Discard/ });
    await expect.element(discard).toBeVisible();
    await name.fill(old);
    await expect.element(discard).not.toBeInTheDocument();
    await expect.element(name).toHaveFocus();
  });
});

describe('ScreenDetail: "Delete screen"', () => {
  it('deletes from the menu after the confirm, leaving unsaved edits behind without asking', async () => {
    deleteDisplay.mockResolvedValue();
    const { screen, router } = await renderDetail('editor');
    // An unsaved edit: the leave guard would otherwise ask before going to the list.
    const name = screen.getByTestId('screen-detail-name');
    await userEvent.type(name, ' hall');
    await expect.element(screen.getByTestId('screen-detail-unsaved')).toBeVisible();

    await screen.getByRole('button', { name: 'More actions for Lobby' }).click();
    await screen.getByRole('menuitem', { name: 'Delete screen' }).click();
    const dialog = screen.getByTestId('screens-delete-dialog');
    await expect.element(dialog.getByRole('heading', { name: 'Delete Lobby?' })).toBeVisible();
    expect(deleteDisplay).not.toHaveBeenCalled();

    await screen.getByTestId('screens-delete-dialog-confirm').click();
    await expect.element(screen.getByText('The screens list')).toBeVisible();
    expect(router.state.location.pathname).toBe('/screens');
    expect(deleteDisplay).toHaveBeenCalledExactlyOnceWith(DISPLAY.id);
    expect(refreshPush).toHaveBeenCalledTimes(1);
    await expect.element(screen.getByTestId('leave-dialog')).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole('region', { name: 'Notifications' }).getByText('Lobby deleted'))
      .toBeVisible();
  });

  it('SDC-06: says what happens to the player when only the latest status says one is paired', async () => {
    // The screen was read before the pairing; the 5 s status has seen it since.
    const { screen } = await renderDetail('owner', { status: PAIRED_STATUS });
    await expect.element(screen.getByTestId('status-headline')).toBeVisible();
    await screen.getByRole('button', { name: 'More actions for Lobby' }).click();
    await screen.getByRole('menuitem', { name: 'Delete screen' }).click();
    const dialog = screen.getByTestId('screens-delete-dialog');
    await expect.element(dialog.getByText(/This player was unregistered/)).toBeVisible();
    expect(dialog.getByText(/pairing code accepted for it/).query()).toBeNull();
  });

  it('SDC-02: when the answer is lost, stays open and reads the screen and its status again', async () => {
    deleteDisplay.mockRejectedValue(
      new ApiRequestError({
        status: 0,
        code: 'network_error',
        message: 'The server could not be reached.',
        fromApi: false,
      }),
    );
    const onReload = vi.fn<() => void>();
    const { screen, router } = await renderDetail('editor', { status: PAIRED_STATUS, onReload });
    await expect.element(screen.getByTestId('status-headline')).toBeVisible();
    const statusReads = getDisplayStatus.mock.calls.length;
    await screen.getByRole('button', { name: 'More actions for Lobby' }).click();
    await screen.getByRole('menuitem', { name: 'Delete screen' }).click();
    await screen.getByTestId('screens-delete-dialog-confirm').click();

    const dialog = screen.getByTestId('screens-delete-dialog');
    await expect.element(dialog.getByText('The delete could not be confirmed')).toBeVisible();
    await expect
      .element(
        dialog.getByText('The page is being read again; check it before you try again.', {
          exact: false,
        }),
      )
      .toBeVisible();
    expect(onReload).toHaveBeenCalledTimes(1);
    await expect.poll(() => getDisplayStatus.mock.calls.length).toBeGreaterThan(statusReads);
    expect(refreshPush).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe(`/screens/${DISPLAY.id}`);
  });

  it('is offered after the separator, beside "Revoke player", to an Owner', async () => {
    const { screen } = await renderDetail('owner');
    await screen.getByRole('button', { name: 'More actions for Lobby' }).click();
    const menu = screen.getByRole('menu').element();
    const items = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')];
    expect(
      items.map((item) => (item.getAttribute('role') === 'separator' ? '---' : item.textContent)),
    ).toEqual([
      'Refresh status',
      'Pair player',
      '---',
      'Revoke player, Not paired',
      'Delete screen',
    ]);
  });

  it('is not offered to a Viewer', async () => {
    const { screen } = await renderDetail('viewer');
    await screen.getByRole('button', { name: 'More actions for Lobby' }).click();
    await expect.element(screen.getByRole('menuitem', { name: 'Refresh status' })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: 'Delete screen' }).query()).toBeNull();
    expect(screen.getByRole('separator').query()).toBeNull();
  });
});

describe('ScreenDetail: "Push to this screen" (CMS-268)', () => {
  it('sends what the page shows as assigned in one press, and reads the screen again', async () => {
    getPlaylist.mockReturnValue(new Promise(() => undefined));
    const onReload = vi.fn<() => void>();
    const content = { id: ID(20), name: 'Weekdays' };
    const defaultPlaylist = { id: ID(21), name: 'Loop' };
    const { screen } = await renderDetail('owner', {
      display: { ...DISPLAY, assignedSchedule: { ...content, defaultPlaylist } },
      onReload,
    });
    await screen.getByTestId('screen-detail-push').click();
    expect(openPush.mock.calls).toEqual([
      [
        {
          only: [DISPLAY.id],
          preselect: [DISPLAY.id],
          send: { kind: 'schedule', ...content },
        },
      ],
    ]);
    expect(onReload).toHaveBeenCalledOnce();
  });

  it('asks for no push while nothing is assigned: the push dialog says so', async () => {
    const { screen } = await renderDetail('owner');
    await screen.getByTestId('screen-detail-push').click();
    expect(openPush.mock.calls).toEqual([[{ only: [DISPLAY.id], preselect: [DISPLAY.id] }]]);
  });
});

describe('ScreenDetail: the playback report link (CMS-16, section 8.1)', () => {
  it('opens the playback report filtered to this screen, for every role with report.read', async () => {
    for (const role of ['viewer', 'owner'] as const) {
      const { screen } = await renderDetail(role);
      const link = screen.getByTestId('editor-page-actions').getByRole('link', {
        name: 'Playback report',
      });
      await expect.element(link).toHaveAttribute('href', `/reports/playback?screen=${DISPLAY.id}`);
      await screen.unmount();
    }
  });
});

describe('ScreenDetail: the preview of a layout (CMS-256)', () => {
  const named = (n: number, name: string) => ({ id: ID(n), name });
  const MENU: PlaylistDto = {
    ...named(20, 'Menu'),
    description: null,
    items: [],
    transition: 'cut',
    shuffle: false,
    createdAt: T,
    updatedAt: T,
  };
  /** Playlist `n` with the picture of `media`, or with an app and no picture. */
  const summary = (n: number, name: string, media: number | null, more = {}) =>
    ({
      ...named(n, name),
      description: null,
      itemCount: 1,
      totalDurationMs: 10_000,
      kinds: [media === null ? 'app' : 'image'],
      previewMediaIds: media === null ? [] : [ID(media)],
      previewFit: null,
      assignedDisplayCount: 0,
      createdAt: T,
      updatedAt: T,
      ...more,
    }) satisfies PortalPlaylistSummary;
  const LAYOUT: LayoutDto = {
    ...named(40, 'Foyer'),
    description: null,
    zones: [
      { playlist: named(20, 'Menu'), name: null, x: 0, y: 0, width: 5000, height: 8000 },
      { playlist: named(21, 'Offers'), name: 'Side', x: 5000, y: 0, width: 5000, height: 8000 },
      { playlist: named(22, 'Clock'), name: null, x: 0, y: 8000, width: 10_000, height: 2000 },
    ],
    assignedDisplayCount: 1,
    scheduleCount: 0,
    createdAt: T,
    updatedAt: T,
  };
  const LAID_OUT: DisplayDto = {
    ...DISPLAY,
    contentRect: { x: 0, y: 0, width: 1920, height: 540 },
    defaultFit: 'cover',
    assignedLayout: { ...named(40, 'Foyer'), mainPlaylist: named(20, 'Menu') },
  };
  const answers = () => {
    getPlaylist.mockResolvedValue(MENU);
    getLayout.mockResolvedValue(LAYOUT);
    listPlaylists.mockResolvedValue([
      summary(20, 'Menu', 11),
      summary(21, 'Offers', 12, { previewFit: 'contain' }),
      summary(22, 'Clock', null),
    ]);
  };

  const openChangeWhileLoading = async () => {
    const { innerWidth, innerHeight } = window;
    onTestFinished(() => page.viewport(innerWidth, innerHeight));
    await page.viewport(1280, 720);
    answers();
    let answer: (layout: LayoutDto) => void = () => undefined;
    getLayout.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { screen } = await renderDetail('owner', {
      display: LAID_OUT,
      status: { ...PAIRED_STATUS, paired: false, registrationId: null, summary: 'unpaired' },
    });
    await expect.element(screen.getByTestId('status-headline')).toBeVisible();
    const change = screen.getByRole('button', { name: 'Change content' });
    change.element().scrollIntoView({ block: 'end' });
    await change.click();
    const choose = screen.getByRole('menuitem', { name: 'Choose a playlist…' });
    await expect.element(choose).toBeVisible();
    const showPreview = async () => {
      answer(LAYOUT);
      await expect.element(screen.getByTestId('screen-detail-preview-zone-0')).toBeVisible();
    };
    return { screen, change, choose, showPreview };
  };

  it('keeps Change open at the foot of the window when the layout preview arrives', async () => {
    const { screen, change, choose, showPreview } = await openChangeWhileLoading();
    await showPreview();
    await expect.element(change).toBeInViewport({ ratio: 1 });
    await choose.click();
    await expect.element(screen.getByTestId('screen-detail-playlist-picker')).toBeVisible();
  });

  it('lets the user scroll Change out of view as the layout preview arrives', async () => {
    const { change, choose, showPreview } = await openChangeWhileLoading();
    window.scrollTo(0, 0);
    await showPreview();
    await expect.element(choose).not.toBeInTheDocument();
    await expect.element(change).toHaveFocus();
    expect(window.scrollY).toBe(0);
  });

  /** Change opened at the foot of the window, with every other answer of the page still to come. */
  const openChangeBeforeTheAnswers = async () => {
    const { innerWidth, innerHeight } = window;
    onTestFinished(() => page.viewport(innerWidth, innerHeight));
    await page.viewport(1280, 720);
    answers();
    const layout = heldReads<LayoutDto>();
    const status = heldReads<DeliveryStatusView>();
    const build = heldReads<string>();
    getLayout.mockImplementation(layout.read);
    const { screen, view } = await renderDetail('owner', {
      display: LAID_OUT,
      status: status.read(),
      notice: (
        <>
          <NoticeStrip>
            <NewBuildNotice source={{ own: '0123456789ab', load: build.read }} />
          </NoticeStrip>
          <LicenceBanner />
        </>
      ),
    });
    const change = screen.getByTestId('screen-detail-change-content');
    const button = change.element();
    button.scrollIntoView({ block: 'end' });
    await change.click();
    const choose = screen.getByRole('menuitem', { name: 'Choose a playlist…' });
    await expect.element(choose).toBeVisible();
    // Allow the popover's next placement and any resulting close to run.
    const afterPlacement = () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const notice = async () => {
      build.live().at(-1)?.answer('ba9876543210');
      await expect.element(screen.getByRole('button', { name: 'Reload page' })).toBeVisible();
    };
    const licence = async () => {
      await screen.rerender(view(PUSH, OVER_LIMIT_LICENCE));
      await expect.element(screen.getByTestId('licence-banner')).toBeVisible();
    };
    const preview = async () => {
      layout.live()[0]?.answer(LAYOUT);
      await expect.element(screen.getByTestId('screen-detail-preview-zone-0')).toBeVisible();
    };
    return {
      screen,
      view,
      change,
      button,
      choose,
      status,
      build,
      afterPlacement,
      notice,
      licence,
      preview,
    };
  };

  it('keeps the Change menu below its button when a notice arrives and the page fits', async () => {
    const { innerWidth, innerHeight } = window;
    onTestFinished(() => page.viewport(innerWidth, innerHeight));
    await page.viewport(1280, 2400);
    answers();
    const build = heldReads<string>();
    const { screen } = await renderDetail('owner', {
      display: LAID_OUT,
      notice: (
        <NoticeStrip>
          <NewBuildNotice source={{ own: '0123456789ab', load: build.read }} />
        </NoticeStrip>
      ),
    });
    await expect.element(screen.getByTestId('screen-detail-preview-zone-0')).toBeVisible();
    const change = screen.getByRole('button', { name: 'Change content' });
    await change.click();
    const button = change.element();
    await Promise.all(button.getAnimations().map((animation) => animation.finished));
    const menu = screen.getByRole('menu').element();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { bottom } = button.getBoundingClientRect();
    expect(menu.getBoundingClientRect().top).toBe(Math.round(bottom + 6));
    build.live().at(-1)?.answer('ba9876543210');
    await expect.element(screen.getByRole('button', { name: 'Reload page' })).toBeVisible();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const root = document.documentElement;
    expect(root.scrollHeight).toBeLessThanOrEqual(root.clientHeight);
    expect(window.scrollY).toBe(0);
    const moved = button.getBoundingClientRect().bottom;
    expect(moved).toBeGreaterThan(bottom);
    expect(menu.getBoundingClientRect().top).toBe(Math.round(moved + 6));
  });

  it.each([
    'preview',
    'status',
    'push plan',
    'licence',
    'notice',
    'notice, with an arrow key on Change before it,',
    'notice and the preview in one frame',
  ] as const)('CMS-286: keeps Change usable when the %s arrives after opening', async (answer) => {
    const opened = await openChangeBeforeTheAnswers();
    const { screen, view, change, button, choose, status, build } = opened;
    const { afterPlacement, notice, licence, preview } = opened;
    switch (answer) {
      case 'preview':
        // The preview arrives between two changes above the card.
        await notice();
        await afterPlacement();
        await preview();
        await licence();
        break;
      case 'notice and the preview in one frame':
        build.live().at(-1)?.answer('ba9876543210');
        await preview();
        await licence();
        break;
      case 'status':
        status.live()[0]?.answer({
          ...PAIRED_STATUS,
          paired: false,
          registrationId: null,
          summary: 'unpaired',
        });
        await expect.element(screen.getByTestId('status-headline')).toBeVisible();
        break;
      case 'push plan':
        await screen.rerender(
          view({
            ...PUSH,
            plan: {
              items: [
                {
                  display: named(1, 'Lobby'),
                  playlist: named(20, 'Menu'),
                  layout: named(40, 'Foyer'),
                  schedule: null,
                  state: 'never_pushed',
                  issues: [],
                  lastPushedAt: null,
                },
              ],
              pendingCount: 1,
            },
          }),
        );
        await expect.element(screen.getByTestId('screen-detail-push-state')).toBeVisible();
        break;
      case 'licence':
        await licence();
        break;
      case 'notice, with an arrow key on Change before it,':
        // The card must not start to follow Change anew, after the popover has measured it.
        await userEvent.type(change, '{ArrowDown}');
        await notice();
        break;
      case 'notice':
        await notice();
        break;
    }
    await afterPlacement();
    expect(change.element()).toBe(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    await expect.element(change).toBeInViewport({ ratio: 1 });
    await choose.click();
    await expect.element(screen.getByTestId('screen-detail-playlist-picker')).toBeVisible();
  });

  it('CMS-286: keeps Change where a small scroll left it when more arrives', async () => {
    const { change, button, afterPlacement, licence, preview } = await openChangeBeforeTheAnswers();
    const before = window.scrollY;
    window.scrollBy(0, 20);
    await afterPlacement();
    expect(window.scrollY).toBe(before + 20);
    const { top } = button.getBoundingClientRect();
    await preview();
    await licence();
    await afterPlacement();
    expect(Math.abs(button.getBoundingClientRect().top - top)).toBeLessThanOrEqual(1);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    await expect.element(change).toBeInViewport({ ratio: 1 });
  });

  it('CMS-286: follows what arrives in the same frame as a scroll, and leaves the scroll', async () => {
    const { screen, view, change, button, afterPlacement } = await openChangeBeforeTheAnswers();
    const { top } = button.getBoundingClientRect();
    window.scrollBy(0, 20);
    await screen.rerender(view(PUSH, OVER_LIMIT_LICENCE));
    await afterPlacement();
    expect(Math.abs(button.getBoundingClientRect().top - (top - 20))).toBeLessThanOrEqual(1);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    await expect.element(change).toBeInViewport({ ratio: 1 });
  });

  it('CMS-286: keeps Change in place when the page gets shorter at its end', async () => {
    const { screen, view, button, afterPlacement, licence } = await openChangeBeforeTheAnswers();
    await licence();
    window.scrollTo(0, document.documentElement.scrollHeight);
    await afterPlacement();
    const { scrollY } = window;
    const { top } = button.getBoundingClientRect();
    await screen.rerender(view(PUSH));
    await afterPlacement();
    expect(window.scrollY).toBeLessThan(scrollY);
    expect(Math.abs(button.getBoundingClientRect().top - top)).toBeLessThanOrEqual(1);
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });

  it('CMS-286: leaves the page alone once the menu is closed', async () => {
    const { change, button, choose, afterPlacement, preview } = await openChangeBeforeTheAnswers();
    expect(document.body.style.overflowAnchor).toBe('none');
    await change.click();
    await expect.element(choose).not.toBeInTheDocument();
    expect(document.body.style.overflowAnchor).toBe('');
    const { scrollY } = window;
    const { top } = button.getBoundingClientRect();
    await preview();
    await afterPlacement();
    expect(button.getBoundingClientRect().top - top).toBeGreaterThan(1);
    expect(window.scrollY).toBe(scrollY);
  });

  it('CMS-286: gives the page back when the card goes with its menu open', async () => {
    const { screen } = await openChangeBeforeTheAnswers();
    expect(document.body.style.overflowAnchor).toBe('none');
    await screen.unmount();
    expect(document.body.style.overflowAnchor).toBe('');
  });

  it('draws every zone at its place, its first picture as this screen fits it, for a Viewer', async () => {
    usePortalDocument();
    answers();
    const { screen } = await renderDetail('viewer', { display: LAID_OUT });
    const zone = (index: number) =>
      screen.getByTestId(`screen-detail-preview-zone-${String(index)}`).element();
    await expect.element(screen.getByTestId('screen-detail-preview-zone-2')).toBeVisible();

    const area = screen.getByTestId('screen-detail-preview-content').element();
    const all = area.getBoundingClientRect();
    const places = [0, 1, 2].map((index) => {
      const { left, top, width, height } = zone(index).getBoundingClientRect();
      const of = (part: number, whole: number) => Math.round((part / whole) * 100);
      return [
        of(left - all.left, all.width),
        of(top - all.top, all.height),
        of(width, all.width),
        of(height, all.height),
      ];
    });
    expect(places).toEqual([
      [0, 0, 50, 80],
      [50, 0, 50, 80],
      [0, 80, 100, 20],
    ]);
    // The first leaves its fit to the screen, the second has its own; an app has no picture.
    const pictures = () =>
      [0, 1, 2].map((index) => {
        const media = zone(index).querySelector('[data-state="loaded"] :is(img, video)');
        return (
          media && [media.getAttribute('src')?.split('#')[1], getComputedStyle(media).objectFit]
        );
      });
    await expect.poll(pictures).toEqual([[ID(11), 'cover'], [ID(12), 'contain'], null]);
    expect(zone(2).textContent).toContain('Zone 3: Clock');

    const caption =
      'The first picture of each zone of the layout “Foyer”. A zone without a picture shows only its name; a zone too small for its name shows its number or only its outline.';
    await expect.element(screen.getByText(caption, { exact: true })).toBeVisible();
    const frame = screen.getByTestId('screen-detail-preview').element();
    expect(frame.getAttribute('role')).toBe('img');
    expect(frame.getAttribute('aria-label')).toBe(
      `Canvas 1920 by 1080 pixels with a content rectangle of 1920 by 540 pixels at 0, 0. Assigned content preview. ${caption} Main zone: Menu. Zone 2 · Side: Offers. Zone 3: Clock.`,
    );
    await expectAccessible('screen page, the preview of a layout (light)');
  });

  it('says so when the layout cannot be read, and draws it after "Try again"', async () => {
    answers();
    getLayout.mockRejectedValue(new Error('offline'));
    const { screen } = await renderDetail('editor', { display: LAID_OUT });
    await expect
      .element(
        screen.getByText('The layout “Foyer” could not be loaded, so there is no preview.', {
          exact: true,
        }),
      )
      .toBeVisible();
    expect(screen.getByTestId('screen-detail-preview-zone-0').query()).toBeNull();
    getLayout.mockResolvedValue(LAYOUT);
    await screen
      .getByTestId('screen-detail-playlist')
      .getByRole('button', { name: 'Try again' })
      .click();
    await expect.element(screen.getByTestId('screen-detail-preview-zone-2')).toBeVisible();
  });

  it('reads no layout and no list of playlists for a playlist', async () => {
    answers();
    const { screen } = await renderDetail('editor', {
      display: { ...DISPLAY, assignedPlaylist: named(20, 'Menu') },
    });
    await expect
      .element(
        screen.getByText('“Menu” has no items yet, so there is nothing to preview.', {
          exact: true,
        }),
      )
      .toBeVisible();
    expect(getLayout).not.toHaveBeenCalled();
    expect(listPlaylists).not.toHaveBeenCalled();
  });
});
