/**
 * The forms of the portal that save through `useDraftSave`, as the held-save test drives them
 * (adoption plan step 41; FCX-03 and FCX-04 of docs/reviews/2026-11-17-frontend-round-2): one
 * row for each form, under the file that calls the hook for it. draftSaves.test.tsx runs the
 * same cases on every row, through the real page with the save held, and fails a file that
 * calls `useDraftSave` for a form with no row here.
 *
 * To add a row when an editor moves (scripts/lib/draft-save-map.ts): name the form as the file
 * names the hook's result (`const details = useDraftSave(`), give the page and its address,
 * serve what the page reads, and say how a person changes the form, reads it, saves it and what
 * the server answers. The cases come with the row.
 */
import type {
  AppDto,
  DeliveryStatusView,
  DisplayDto,
  LayoutDto,
  MediaDto,
  MediaUsageResponse,
  PairingClaimResponse,
  PlaylistDto,
  PlaylistSummaryDto,
  ScheduleDto,
  ScheduleSummaryDto,
  SiteDto,
  TagDto,
} from '@tinnox/contracts';
import type { ReactElement } from 'react';
import type { createMemoryRouter } from 'react-router-dom';
import { expect, vi } from 'vitest';
import { userEvent, type Locator } from 'vitest/browser';
import type { RenderResult } from 'vitest-browser-react';
import { api } from './api/index.ts';
import { AppEditor } from './features/apps/AppEditor.tsx';
import { DisplayDetailPage } from './features/displays/DisplayDetailPage.tsx';
import { DisplayWizardPage } from './features/displays/DisplayWizardPage.tsx';
import { LayoutEditor } from './features/layouts/LayoutEditor.tsx';
import { MediaDetailPage } from './features/media/MediaDetailPage.tsx';
import { PlaylistEditor } from './features/playlists/editor/PlaylistEditor.tsx';
import { ScheduleEditor } from './features/schedules/ScheduleEditor.tsx';
import type { HeldReads } from './hooks/heldReads.test-support.ts';
import { ID, media } from './lib/mediaLibrary.test-support.ts';

type Router = ReturnType<typeof createMemoryRouter>;

export interface DraftSaveCase {
  /** The form, as its file names the result of `useDraftSave`: `const <form> = useDraftSave(`. */
  readonly form: string;
  /** What the test titles call the row. */
  readonly name: string;
  /** The route of the page and the address it opens on. */
  readonly path: string;
  readonly at: string;
  readonly element: () => ReactElement;
  /** Answers what the page reads, and holds the save: every call of its endpoint goes to `held`. */
  readonly serve: (held: HeldReads<unknown>) => void;
  /** The control a person changes the form with. */
  readonly field: (screen: RenderResult) => Locator;
  /**
   * The element that holds every control of the form. While its save is pending, each control in
   * it must show that it takes no input (disabled, read-only, aria-disabled, not draggable), so
   * a control the author forgot to give `form.locked` fails the row. The `actions` of the page's
   * EditorPage (Discard, Save) are checked as well, without being named here.
   */
  readonly formRoot: (screen: RenderResult) => Locator;
  /**
   * CSS selectors of the controls in `formRoot` or the EditorPage `actions` that change no draft
   * and so stay usable while the save is pending (a search, a filter, a push). A control inside a
   * match is free too.
   */
  readonly freeWhilePending?: readonly string[];
  /** Changes the form once, as a person would, so that it can be saved. */
  readonly change: (screen: RenderResult) => Promise<void>;
  /**
   * The form is changed and sent in one press (a menu item that saves at once, as "Remove
   * content" does): `change` sends the save, there is no moment between the two when the page
   * shows unsaved changes, and `saveButton` is the control that shows the save is pending.
   */
  readonly sentByChange?: true;
  /**
   * Tries to change it again, as a person would. Not called while the control is disabled: the
   * browser then takes no input at all.
   */
  readonly changeAgain: (screen: RenderResult) => Promise<void>;
  /** The form's value as shown, to compare before and after. */
  readonly read: (screen: RenderResult) => string;
  readonly saveButton: (screen: RenderResult) => Locator;
  /** What the server answers a save called with `args`. */
  readonly answer: (args: readonly unknown[]) => unknown;
  /** Whether the page shows that the form holds changes a save would send. */
  readonly unsaved: (screen: RenderResult) => boolean;
  /** The title of the notice of a failed save. */
  readonly failureTitle: string;
  /**
   * Whether a save that went through refreshes the push plan (`onSavedAnywhere: push.refresh`):
   * it must, also when the answer arrives after the page was left.
   */
  readonly refreshesPush: boolean;
  /**
   * When leaving asks first: 'unsaved' while the form holds changes or a save is pending;
   * 'pending' only while a save is pending (the hook's `guard`).
   */
  readonly guard: 'unsaved' | 'pending';
  /**
   * Leaves the form for another tab or step of the same page and comes back, for a form whose
   * component unmounts then (FCX-03).
   */
  readonly awayAndBack?: (screen: RenderResult, router: Router) => Promise<void>;
  /**
   * Leaves the page while the form is shown. Without it, the sidebar's link is followed. A form
   * that is saved from a modal dialog leaves by a navigation of the router, as the browser's
   * Back does: the dialog makes the rest of the page, the link included, take no input.
   */
  readonly leave?: (screen: RenderResult, router: Router) => Promise<void>;
  /** What a person sees once the save went through, beyond "no unsaved changes". */
  readonly settled?: (screen: RenderResult) => Promise<void>;
  /**
   * What the form shows once its save went through, from what `read` gave when it was sent.
   * Without it, what was sent: the form shows what is now stored. A form whose draft is not
   * stored (a pairing code, which a claim uses up) shows it empty again.
   */
  readonly shownAfterSave?: (sent: string) => string;
}

const T = '2026-11-14T03:00:00.000Z';
const SITE: SiteDto = { id: ID(9), name: 'Head office', timezone: 'Australia/Melbourne' };
const LOBBY_TAG: TagDto = {
  id: ID(4),
  scope: 'display',
  name: 'Ground floor',
  colour: 'teal',
  usageCount: 1,
};
const FOYER_TAG: TagDto = {
  id: ID(5),
  scope: 'display',
  name: 'First floor',
  colour: 'sky',
  usageCount: 0,
};

export const DISPLAY: DisplayDto = {
  id: ID(1),
  siteId: SITE.id,
  name: 'Lobby',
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
  tagIds: [LOBBY_TAG.id],
  assignedPlaylist: null,
  assignedSchedule: null,
  assignedLayout: null,
  createdAt: T,
  updatedAt: T,
};

const IMAGE = media(1, 'image');
const PLAYLIST: PlaylistDto = {
  id: ID(7),
  name: 'Foyer loop',
  description: null,
  items: [
    { id: ID(3), position: 0, mediaId: IMAGE.id, durationMs: 8_000, fit: null, media: IMAGE },
  ],
  transition: 'cut',
  shuffle: false,
  createdAt: T,
  updatedAt: T,
};
const summary = (id: string, name: string): PlaylistSummaryDto => ({
  id,
  name,
  description: null,
  itemCount: 1,
  totalDurationMs: 8_000,
  kinds: ['image'],
  previewMediaIds: [],
  assignedDisplayCount: 0,
  createdAt: T,
  updatedAt: T,
});
const PLAYLISTS = [summary(ID(7), 'Foyer loop'), summary(ID(8), 'Menu board')];

const APP: AppDto = {
  id: ID(20),
  name: 'Lobby clock',
  description: null,
  content: {
    type: 'clock',
    settings: {
      hourCycle: '24',
      showSeconds: false,
      textColour: '#ffffff',
      backgroundColour: '#000000',
    },
  },
  usageCount: 0,
  createdAt: T,
  updatedAt: T,
};
const SCHEDULE: ScheduleDto = {
  id: ID(21),
  name: 'Shop week',
  description: null,
  defaultPlaylist: { id: ID(8), name: 'Menu board' },
  events: [
    {
      playlist: { id: ID(7), name: 'Foyer loop' },
      days: [true, true, true, true, true, false, false],
      start: '09:00',
      end: '17:00',
    },
  ],
  assignedDisplayCount: 0,
  createdAt: T,
  updatedAt: T,
};
/** The schedules the screen page's schedule picker lists. */
const scheduleSummary = (id: string, name: string): ScheduleSummaryDto => ({
  id,
  name,
  description: null,
  defaultPlaylist: { id: ID(8), name: 'Menu board' },
  assignedDisplayCount: 0,
  createdAt: T,
  updatedAt: T,
  eventCount: 1,
});
const SCHEDULES = [scheduleSummary(ID(21), 'Shop week'), scheduleSummary(ID(23), 'Weekend')];
const LAYOUT: LayoutDto = {
  id: ID(22),
  name: 'Foyer band',
  description: null,
  zones: [
    { playlist: { id: ID(7), name: 'Foyer loop' }, x: 0, y: 0, width: 10_000, height: 8500 },
    { playlist: { id: ID(8), name: 'Menu board' }, x: 0, y: 8500, width: 10_000, height: 1500 },
  ],
  assignedDisplayCount: 0,
  createdAt: T,
  updatedAt: T,
};
const NO_USAGE: MediaUsageResponse = { playlists: [], displays: [] };

const never = <T,>() => new Promise<T>(() => undefined);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
/** The body of a save: the second argument of a patch or a replace, the first of a create. */
const bodyOf = (args: readonly unknown[], at: number): Record<string, unknown> => {
  const body = args[at];
  if (!isRecord(body)) throw new Error('the save was called without a body');
  return body;
};
const valueOf = (locator: Locator): string => {
  const element = locator.element();
  if (
    element instanceof HTMLInputElement &&
    (element.type === 'checkbox' || element.type === 'radio')
  ) {
    return String(element.checked);
  }
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    return element.value;
  }
  return element.textContent;
};

/** The screen page reads the screen, its site, its status (never answered here) and the tags. */
function serveScreenPage(held: HeldReads<unknown>) {
  vi.mocked(api.getDisplay).mockResolvedValue(DISPLAY);
  vi.mocked(api.listSites).mockResolvedValue([SITE]);
  vi.mocked(api.getDisplayStatus).mockReturnValue(never<DeliveryStatusView>());
  vi.mocked(api.listTags).mockResolvedValue([LOBBY_TAG, FOYER_TAG]);
  vi.mocked(api.patchDisplay).mockImplementation(
    (...args) => held.read(...args) as Promise<DisplayDto>,
  );
}
const screenPage = (tab: string | null) => ({
  path: '/screens/:id',
  at: `/screens/${DISPLAY.id}${tab === null ? '' : `?tab=${tab}`}`,
  element: () => <DisplayDetailPage />,
  serve: serveScreenPage,
  // The answer of `PATCH /api/displays/:id`: the screen with the patch applied.
  answer: (args: readonly unknown[]) => ({ ...DISPLAY, ...bodyOf(args, 1) }),
  unsaved: (screen: RenderResult) => screen.getByTestId('screen-detail-unsaved').query() !== null,
  guard: 'unsaved' as const,
});
const tabAwayAndBack = (tab: string) => async (screen: RenderResult) => {
  await screen.getByRole('tab', { name: 'Overview' }).click();
  await screen.getByRole('tab', { name: tab }).click();
};

function serveWizard(held: HeldReads<unknown>) {
  vi.mocked(api.getDisplay).mockResolvedValue(DISPLAY);
  vi.mocked(api.listSites).mockResolvedValue([SITE]);
  vi.mocked(api.listPlaylists).mockResolvedValue(PLAYLISTS);
  vi.mocked(api.patchDisplay).mockImplementation(
    (...args) => held.read(...args) as Promise<DisplayDto>,
  );
  vi.mocked(api.createDisplay).mockImplementation(
    (...args) => held.read(...args) as Promise<DisplayDto>,
  );
}
const wizard = (search: string) => ({
  path: '/screens/new',
  at: `/screens/new${search}`,
  element: () => <DisplayWizardPage />,
  serve: serveWizard,
  // Creating, changing and assigning can each change what the push dialog lists.
  refreshesPush: true,
});
const firstPlaylist = (screen: RenderResult) =>
  screen.getByTestId('screen-wizard-playlist-option').first();

/** The answer of `POST /api/displays/:id/pairing`: the code was accepted, nothing replaced. */
const claimed = (): PairingClaimResponse => ({
  displayId: DISPLAY.id,
  pairingId: ID(50),
  replacedRegistrationId: null,
});
/** Whether a code is typed into the field and not yet accepted. */
const codeTyped = (field: Locator) => {
  const input = field.query();
  return input instanceof HTMLInputElement && input.value !== '';
};
/**
 * After the next frame has been drawn: React runs the effects of a commit after it is painted,
 * and the leave protection is taken from them, so a navigation sent in the task that saw the
 * new screen would still meet the protection of the one before.
 */
const afterPaint = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      setTimeout(resolve, 0);
    });
  });
/** The screen page's playlist picker, which the content card saves from. */
const pickerOption = (screen: RenderResult) =>
  screen.getByTestId('screen-detail-playlist-picker-option');
/** The screen page's schedule picker, which the content card saves from. */
const scheduleOption = (screen: RenderResult) =>
  screen.getByTestId('screen-detail-schedule-picker-option');
/** The screen with a playlist assigned, which "Remove content" clears. */
const ASSIGNED: DisplayDto = { ...DISPLAY, assignedPlaylist: { id: ID(7), name: 'Foyer loop' } };
/** What the content card names as the screen's content: its name, or "Nothing assigned". */
const contentName = (screen: RenderResult) =>
  screen
    .getByTestId('screen-detail-playlist')
    .element()
    .querySelector('.tx-screen-detail-playlist__name')?.textContent ?? '';
/** Which rows of a list of radio buttons are chosen, as a person sees them: `x` chosen, `-` not. */
const chosenRows = (rows: Locator) =>
  rows
    .elements()
    .map((option) => (option instanceof HTMLInputElement && option.checked ? 'x' : '-'))
    .join('');
/** A header status that says "Unsaved changes" through `data-dirty`. */
const saysUnsaved = (status: Locator) => status.element().getAttribute('data-dirty') === 'true';

/**
 * One entry for each source file of apps/portal/src that calls `useDraftSave`, with a row for
 * each form the file calls it for.
 */
export const DRAFT_SAVE_CASES: Readonly<Record<string, readonly DraftSaveCase[]>> = {
  'features/playlists/editor/PlaylistEditor.tsx': [
    {
      form: 'form',
      name: 'the playlist editor',
      path: '/playlists/:id',
      at: `/playlists/${PLAYLIST.id}`,
      element: () => <PlaylistEditor initial={PLAYLIST} />,
      serve: (held) => {
        vi.mocked(api.listMedia).mockResolvedValue({
          items: [IMAGE],
          storage: { usedBytes: 0, limitBytes: 1_000_000 },
        });
        vi.mocked(api.listApps).mockResolvedValue([]);
        vi.mocked(api.listTags).mockResolvedValue([]);
        vi.mocked(api.listFolders).mockResolvedValue([]);
        vi.mocked(api.replacePlaylist).mockImplementation(
          (...args) => held.read(...args) as Promise<PlaylistDto>,
        );
      },
      field: (screen) => screen.getByTestId('playlist-editor-name'),
      formRoot: (screen) => screen.getByTestId('playlist-editor'),
      // The library's search, filters, refresh and "Show more" choose what is listed, and the push
      // card pushes what is stored: none of them changes the draft.
      freeWhilePending: [
        '.tx-playlist-editor-library__filters',
        '[data-testid="playlist-editor-library-refresh"]',
        '[data-testid="playlist-editor-library-more"]',
        '[data-testid="playlist-editor-push"]',
      ],
      change: (screen) => screen.getByTestId('playlist-editor-name').fill('Winter loop'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('playlist-editor-name'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('playlist-editor-name')),
      saveButton: (screen) => screen.getByTestId('playlist-editor-save'),
      answer: (args) => ({ ...PLAYLIST, name: bodyOf(args, 1)['name'], updatedAt: T }),
      unsaved: (screen) =>
        screen.getByTestId('playlist-editor-save-state').element().getAttribute('data-state') ===
        'unsaved',
      failureTitle: 'The draft was not saved',
      refreshesPush: true,
      guard: 'unsaved',
    },
  ],
  'features/apps/AppEditor.tsx': [
    {
      form: 'form',
      name: 'the app editor',
      path: '/apps/:id',
      at: `/apps/${APP.id}`,
      element: () => <AppEditor initial={APP} />,
      serve: (held) => {
        vi.mocked(api.listDisplays).mockResolvedValue([]);
        vi.mocked(api.patchApp).mockImplementation(
          (...args) => held.read(...args) as Promise<AppDto>,
        );
      },
      field: (screen) => screen.getByTestId('app-editor-name'),
      formRoot: (screen) => screen.getByTestId('app-editor-form'),
      // Cancel leaves (and asks first); Delete sends no draft.
      freeWhilePending: ['[data-testid="app-editor-cancel"]', '[data-testid="app-editor-menu"]'],
      change: (screen) => screen.getByTestId('app-editor-name').fill('Foyer clock'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('app-editor-name'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('app-editor-name')),
      saveButton: (screen) => screen.getByTestId('app-editor-save'),
      // The answer of `PATCH /api/apps/:id`: the app with the patch applied.
      answer: (args) => ({ ...APP, ...bodyOf(args, 1) }),
      unsaved: (screen) => saysUnsaved(screen.getByTestId('app-editor-save-state')),
      failureTitle: 'The changes were not saved',
      // Playlists holding the app now differ from what their screens were pushed.
      refreshesPush: true,
      guard: 'unsaved',
    },
  ],
  'features/media/detail/MediaEditor.tsx': [
    {
      form: 'form',
      name: 'the media details page',
      path: '/media/:id',
      at: `/media/${IMAGE.id}`,
      // Through the page, which keeps the item the editor saves against.
      element: () => <MediaDetailPage />,
      serve: (held) => {
        vi.mocked(api.getMedia).mockResolvedValue(IMAGE);
        vi.mocked(api.getMediaUsage).mockResolvedValue(NO_USAGE);
        vi.mocked(api.listTags).mockResolvedValue([]);
        vi.mocked(api.listFolders).mockResolvedValue([]);
        vi.mocked(api.patchMedia).mockImplementation(
          (...args) => held.read(...args) as Promise<MediaDto>,
        );
      },
      field: (screen) => screen.getByTestId('media-detail-name'),
      formRoot: (screen) => screen.getByTestId('media-detail-form'),
      freeWhilePending: ['[data-testid="media-detail-cancel"]'],
      change: (screen) => screen.getByTestId('media-detail-name').fill('Winter poster'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('media-detail-name'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('media-detail-name')),
      saveButton: (screen) => screen.getByTestId('media-detail-save'),
      answer: (args) => ({ ...IMAGE, ...bodyOf(args, 1) }),
      unsaved: (screen) => saysUnsaved(screen.getByTestId('media-detail-save-state')),
      failureTitle: 'The changes were not saved',
      // Only a new availability window changes what a push would send; the name does not.
      refreshesPush: false,
      guard: 'unsaved',
    },
  ],
  'features/schedules/ScheduleEditor.tsx': [
    {
      form: 'form',
      name: 'the schedule editor',
      path: '/schedules/:id',
      at: `/schedules/${SCHEDULE.id}`,
      element: () => <ScheduleEditor initial={SCHEDULE} playlists={PLAYLISTS} />,
      serve: (held) => {
        vi.mocked(api.replaceSchedule).mockImplementation(
          (...args) => held.read(...args) as Promise<ScheduleDto>,
        );
      },
      field: (screen) => screen.getByTestId('schedule-name'),
      formRoot: (screen) => screen.getByTestId('schedule-editor'),
      freeWhilePending: ['[data-testid="schedule-cancel"]', '[data-testid="schedule-menu"]'],
      change: (screen) => screen.getByTestId('schedule-name').fill('Shop weekend'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('schedule-name'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('schedule-name')),
      saveButton: (screen) => screen.getByTestId('schedule-save'),
      // The answer of `PUT /api/schedules/:id`: the schedule under the name that was sent.
      answer: (args) => ({ ...SCHEDULE, name: bodyOf(args, 1)['name'], updatedAt: T }),
      unsaved: (screen) => saysUnsaved(screen.getByTestId('schedule-save-state')),
      failureTitle: 'The changes were not saved',
      refreshesPush: true,
      guard: 'unsaved',
    },
  ],
  'features/layouts/LayoutEditor.tsx': [
    {
      form: 'form',
      name: 'the layout editor',
      path: '/layouts/:id',
      at: `/layouts/${LAYOUT.id}`,
      element: () => <LayoutEditor initial={LAYOUT} playlists={PLAYLISTS} />,
      serve: (held) => {
        vi.mocked(api.listDisplays).mockResolvedValue([]);
        vi.mocked(api.replaceLayout).mockImplementation(
          (...args) => held.read(...args) as Promise<LayoutDto>,
        );
      },
      field: (screen) => screen.getByTestId('layout-name'),
      formRoot: (screen) => screen.getByTestId('layout-editor'),
      // "Preview on" chooses the screen shape the zones are drawn on: nothing that is saved.
      freeWhilePending: [
        '[data-testid="layout-cancel"]',
        '[data-testid="layout-menu"]',
        '[data-testid="layout-preview-shape"]',
      ],
      change: (screen) => screen.getByTestId('layout-name').fill('Foyer strip'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('layout-name'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('layout-name')),
      saveButton: (screen) => screen.getByTestId('layout-save'),
      // The answer of `PUT /api/layouts/:id`: the layout under the name that was sent.
      answer: (args) => ({ ...LAYOUT, name: bodyOf(args, 1)['name'], updatedAt: T }),
      unsaved: (screen) => saysUnsaved(screen.getByTestId('layout-save-state')),
      failureTitle: 'The changes were not saved',
      refreshesPush: true,
      guard: 'unsaved',
    },
  ],
  'features/displays/detail/useScreenDrafts.ts': [
    {
      ...screenPage(null),
      form: 'details',
      name: 'the screen page: Details',
      field: (screen) => screen.getByTestId('screen-detail-name'),
      formRoot: (screen) => screen.getByTestId('screen-detail-details-form'),
      change: (screen) => screen.getByTestId('screen-detail-name').fill('Foyer'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('screen-detail-name'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-name')),
      saveButton: (screen) => screen.getByTestId('screen-detail-details-save'),
      failureTitle: 'The details were not saved',
      refreshesPush: false,
    },
    {
      ...screenPage('canvas'),
      form: 'canvas',
      name: 'the screen page: Canvas tab',
      field: (screen) => screen.getByTestId('screen-detail-canvas-width'),
      formRoot: (screen) => screen.getByTestId('screen-detail-canvas-form'),
      change: (screen) => screen.getByTestId('screen-detail-canvas-width').fill('1280'),
      changeAgain: (screen) =>
        userEvent.type(screen.getByTestId('screen-detail-canvas-width'), '9'),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-canvas-width')),
      saveButton: (screen) => screen.getByTestId('screen-detail-canvas-save'),
      failureTitle: 'The canvas was not saved',
      refreshesPush: true,
      awayAndBack: tabAwayAndBack('Canvas'),
    },
    {
      ...screenPage('tags'),
      form: 'tags',
      name: 'the screen page: Tags tab',
      field: (screen) => screen.getByRole('option', { name: 'First floor' }),
      formRoot: (screen) => screen.getByTestId('screen-detail-tags'),
      change: (screen) => screen.getByRole('option', { name: 'First floor' }).click(),
      changeAgain: (screen) => screen.getByRole('option', { name: 'Ground floor' }).click(),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-tag-picker-chosen')),
      saveButton: (screen) => screen.getByTestId('screen-detail-tags-save'),
      failureTitle: 'The tags were not saved',
      refreshesPush: false,
      awayAndBack: tabAwayAndBack('Tags'),
    },
    {
      ...screenPage('working-hours'),
      form: 'workingHours',
      name: 'the screen page: Working hours tab',
      field: (screen) => screen.getByTestId('screen-detail-always-on'),
      formRoot: (screen) => screen.getByTestId('screen-detail-working-hours'),
      // Off "Always on": Monday to Friday, 09:00 to 17:00, is offered and can be saved as it is.
      change: (screen) => screen.getByTestId('screen-detail-always-on').click(),
      changeAgain: (screen) => screen.getByTestId('screen-detail-always-on').click(),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-always-on')),
      saveButton: (screen) => screen.getByTestId('screen-detail-working-hours-save'),
      failureTitle: 'The working hours were not saved',
      refreshesPush: true,
      awayAndBack: tabAwayAndBack('Working hours'),
    },
    {
      ...screenPage('alerts'),
      form: 'alerts',
      name: 'the screen page: Alerts tab',
      field: (screen) => screen.getByTestId('screen-detail-alert-delay'),
      formRoot: (screen) => screen.getByTestId('screen-detail-alerts'),
      change: (screen) => screen.getByTestId('screen-detail-alert-delay').selectOptions('2 hours'),
      changeAgain: (screen) => screen.getByTestId('screen-detail-alert-delay').selectOptions('Off'),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-alert-delay')),
      saveButton: (screen) => screen.getByTestId('screen-detail-alerts-save'),
      failureTitle: 'The alerts were not saved',
      refreshesPush: false,
      awayAndBack: tabAwayAndBack('Alerts'),
    },
    {
      ...screenPage(null),
      form: 'content',
      name: 'the screen page: Content card, assigning a playlist',
      serve: (held) => {
        serveScreenPage(held);
        vi.mocked(api.listPlaylists).mockResolvedValue(PLAYLISTS);
        vi.mocked(api.getPlaylist).mockReturnValue(never<PlaylistDto>());
      },
      field: (screen) => screen.getByTestId('screen-detail-choose-playlist'),
      // The card, with the picker the playlist is chosen and saved in.
      formRoot: (screen) => screen.getByRole('region', { name: 'Content' }),
      // The search chooses what the picker lists.
      freeWhilePending: ['[data-testid="screen-detail-playlist-picker-search"]'],
      change: async (screen) => {
        await screen.getByTestId('screen-detail-choose-playlist').click();
        await pickerOption(screen).first().click();
      },
      changeAgain: (screen) => pickerOption(screen).nth(1).click(),
      read: (screen) => chosenRows(pickerOption(screen)),
      saveButton: (screen) => screen.getByTestId('screen-detail-playlist-picker-confirm'),
      answer: (args) => ({
        ...DISPLAY,
        assignedPlaylist: { id: bodyOf(args, 1)['assignedPlaylistId'], name: 'Foyer loop' },
      }),
      // A playlist is chosen in the open picker that differs from what the screen has.
      unsaved: (screen) => {
        const confirm = screen.getByTestId('screen-detail-playlist-picker-confirm').query();
        return (
          confirm !== null &&
          confirm.checkVisibility() &&
          confirm.getAttribute('aria-disabled') !== 'true'
        );
      },
      failureTitle: 'The playlist was not assigned',
      // What is waiting to be pushed changes with the assignment.
      refreshesPush: true,
      // A picked row costs nothing to pick again: leaving asks only while its save is pending.
      guard: 'pending',
      // As a person would: once the page has shown what it last took in, not in the same task.
      leave: async (_screen, router) => {
        await afterPaint();
        await router.navigate('/elsewhere');
      },
    },
    {
      ...screenPage(null),
      form: 'content',
      name: 'the screen page: Content card, assigning a schedule',
      serve: (held) => {
        serveScreenPage(held);
        vi.mocked(api.listSchedules).mockResolvedValue(SCHEDULES);
        vi.mocked(api.getPlaylist).mockReturnValue(never<PlaylistDto>());
      },
      field: (screen) => screen.getByTestId('screen-detail-choose-schedule'),
      // The card, with the picker the schedule is chosen and saved in. The layout picker is the
      // same dialog (LibraryPickerDialog), sent the same way.
      formRoot: (screen) => screen.getByRole('region', { name: 'Content' }),
      // The search chooses what the picker lists.
      freeWhilePending: ['[data-testid="screen-detail-schedule-picker-search"]'],
      change: async (screen) => {
        await screen.getByTestId('screen-detail-choose-schedule').click();
        await scheduleOption(screen).first().click();
      },
      changeAgain: (screen) => scheduleOption(screen).nth(1).click(),
      read: (screen) => chosenRows(scheduleOption(screen)),
      saveButton: (screen) => screen.getByTestId('screen-detail-schedule-picker-confirm'),
      answer: (args) => {
        const id = bodyOf(args, 1)['assignedScheduleId'];
        const chosen = SCHEDULES.find((schedule) => schedule.id === id);
        if (chosen === undefined) throw new Error('an unknown schedule was assigned');
        return {
          ...DISPLAY,
          assignedSchedule: {
            id: chosen.id,
            name: chosen.name,
            defaultPlaylist: chosen.defaultPlaylist,
          },
        };
      },
      // A schedule is chosen in the open picker that differs from what the screen has.
      unsaved: (screen) => {
        const confirm = screen.getByTestId('screen-detail-schedule-picker-confirm').query();
        return (
          confirm !== null &&
          confirm.checkVisibility() &&
          confirm.getAttribute('aria-disabled') !== 'true'
        );
      },
      failureTitle: 'The schedule was not assigned',
      refreshesPush: true,
      guard: 'pending',
      leave: async (_screen, router) => {
        await afterPaint();
        await router.navigate('/elsewhere');
      },
    },
    {
      ...screenPage(null),
      form: 'content',
      name: 'the screen page: Content card, removing the content',
      serve: (held) => {
        serveScreenPage(held);
        vi.mocked(api.getDisplay).mockResolvedValue(ASSIGNED);
        vi.mocked(api.getPlaylist).mockReturnValue(never<PlaylistDto>());
      },
      field: (screen) => screen.getByTestId('screen-detail-change-content'),
      formRoot: (screen) => screen.getByRole('region', { name: 'Content' }),
      // "Remove content" in the Change menu saves at once.
      sentByChange: true,
      change: async (screen) => {
        await screen.getByTestId('screen-detail-change-content').click();
        await screen.getByRole('menuitem', { name: 'Remove content' }).click();
      },
      changeAgain: async (screen) => {
        await screen.getByTestId('screen-detail-change-content').click();
        await screen.getByRole('menuitem', { name: 'Remove content' }).click();
      },
      read: contentName,
      // The Change button shows the removal is being saved.
      saveButton: (screen) => screen.getByTestId('screen-detail-change-content'),
      // Removing sends null for all three kinds; the screen comes back with none.
      answer: (args) => {
        expect(bodyOf(args, 1)).toEqual({
          assignedPlaylistId: null,
          assignedScheduleId: null,
          assignedLayoutId: null,
        });
        return { ...ASSIGNED, assignedPlaylist: null };
      },
      // A removal that did not go through is held, with its notice, until the notice is dismissed.
      unsaved: (screen) => screen.getByText('The content was not removed').query() !== null,
      failureTitle: 'The content was not removed',
      refreshesPush: true,
      guard: 'pending',
      // The menu gave way to the three Assign buttons, and focus went to the first of them.
      settled: async (screen) => {
        await expect.element(screen.getByTestId('screen-detail-choose-playlist')).toHaveFocus();
      },
      shownAfterSave: () => 'Nothing assigned',
    },
    {
      ...screenPage('pairing'),
      form: 'pairing',
      name: 'the screen page: Pairing tab',
      serve: (held) => {
        serveScreenPage(held);
        vi.mocked(api.claimPairing).mockImplementation(
          (...args) => held.read(...args) as Promise<PairingClaimResponse>,
        );
      },
      field: (screen) => screen.getByTestId('screen-detail-pairing-code'),
      formRoot: (screen) => screen.getByTestId('screen-detail-pairing'),
      change: (screen) => screen.getByTestId('screen-detail-pairing-code').fill('ABCD2345'),
      changeAgain: (screen) =>
        userEvent.type(screen.getByTestId('screen-detail-pairing-code'), 'X'),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-pairing-code')),
      saveButton: (screen) => screen.getByTestId('screen-detail-pair'),
      answer: claimed,
      unsaved: (screen) => codeTyped(screen.getByTestId('screen-detail-pairing-code')),
      failureTitle: 'The player was not paired',
      refreshesPush: false,
      // A typed code costs nothing to type again: leaving asks only while it is being sent.
      guard: 'pending',
      awayAndBack: tabAwayAndBack('Pairing'),
      settled: async (screen) => {
        await expect.element(screen.getByText('Code accepted')).toBeVisible();
      },
      // The code is used up: the field is empty for the next one.
      shownAfterSave: () => '',
    },
  ],
  'features/displays/wizard/useWizardDrafts.ts': [
    {
      ...wizard(''),
      form: 'details',
      name: 'Add screen: Details, creating the screen',
      field: (screen) => screen.getByTestId('screen-wizard-name'),
      formRoot: (screen) => screen.getByTestId('screen-wizard-details-form'),
      change: (screen) => screen.getByTestId('screen-wizard-name').fill('Atrium'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('screen-wizard-name'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('screen-wizard-name')),
      saveButton: (screen) => screen.getByTestId('screen-wizard-details-submit'),
      // The answer of `POST /api/displays`: a new screen with the name that was sent.
      answer: (args) => ({ ...DISPLAY, id: ID(2), name: bodyOf(args, 0)['name'] }),
      unsaved: (screen) => screen.getByTestId('screen-wizard-unsaved').query() !== null,
      failureTitle: 'The screen was not created',
      guard: 'unsaved',
      // The wizard goes on to pairing, and says the screen exists.
      settled: async (screen) => {
        await expect.element(screen.getByTestId('screen-wizard-created')).toBeVisible();
      },
    },
    {
      ...wizard(`?screen=${DISPLAY.id}&step=details`),
      form: 'details',
      name: 'Add screen: Details, changing the created screen',
      field: (screen) => screen.getByTestId('screen-wizard-name'),
      formRoot: (screen) => screen.getByTestId('screen-wizard-details-form'),
      change: (screen) => screen.getByTestId('screen-wizard-name').fill('Atrium'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('screen-wizard-name'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('screen-wizard-name')),
      saveButton: (screen) => screen.getByTestId('screen-wizard-details-submit'),
      answer: (args) => ({ ...DISPLAY, ...bodyOf(args, 1) }),
      unsaved: (screen) => screen.getByTestId('screen-wizard-unsaved').query() !== null,
      failureTitle: 'The screen was not saved',
      guard: 'unsaved',
      // The browser's Back and Forward change the step: the address, not the page.
      awayAndBack: async (screen, router) => {
        await router.navigate(`/screens/new?screen=${DISPLAY.id}&step=pair`);
        await expect.element(screen.getByTestId('screen-wizard-name')).not.toBeInTheDocument();
        await router.navigate(`/screens/new?screen=${DISPLAY.id}&step=details`);
      },
      settled: async (screen) => {
        await expect.element(screen.getByTestId('screen-wizard-created')).toBeVisible();
      },
    },
    {
      ...wizard(`?screen=${DISPLAY.id}&step=pair`),
      form: 'pairing',
      name: 'Add screen: Pair, claiming a code',
      serve: (held) => {
        serveWizard(held);
        // Read once a player is paired; never answered here.
        vi.mocked(api.getDisplayStatus).mockReturnValue(never<DeliveryStatusView>());
        vi.mocked(api.claimPairing).mockImplementation(
          (...args) => held.read(...args) as Promise<PairingClaimResponse>,
        );
      },
      field: (screen) => screen.getByTestId('screen-wizard-code'),
      formRoot: (screen) => screen.getByTestId('screen-wizard-pair-form'),
      change: (screen) => screen.getByTestId('screen-wizard-code').fill('ABCD2345'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('screen-wizard-code'), 'X'),
      read: (screen) => valueOf(screen.getByTestId('screen-wizard-code')),
      saveButton: (screen) => screen.getByTestId('screen-wizard-pair-submit'),
      answer: claimed,
      unsaved: (screen) => codeTyped(screen.getByTestId('screen-wizard-code')),
      failureTitle: 'The player was not paired',
      // Pairing changes nothing that waits to be pushed.
      refreshesPush: false,
      guard: 'pending',
      // Back to Details, and on to Pair again from the progress header.
      awayAndBack: async (screen) => {
        await screen.getByTestId('screen-wizard-pair-back').click();
        await expect.element(screen.getByTestId('screen-wizard-code')).not.toBeInTheDocument();
        await screen.getByTestId('screen-wizard-step-pair').getByRole('button').click();
      },
      // The form folds away and says the code was accepted.
      settled: async (screen) => {
        await expect.element(screen.getByText('Code accepted')).toBeVisible();
      },
    },
    {
      ...wizard(`?screen=${DISPLAY.id}&step=content`),
      form: 'content',
      name: 'Add screen: Content, assigning a playlist',
      field: firstPlaylist,
      formRoot: (screen) => screen.getByTestId('screen-wizard-panel-content'),
      // The search chooses what is listed; "Push now" and "Open playlist" act on what is stored.
      freeWhilePending: [
        '[data-testid="screen-wizard-playlist-search"]',
        '[data-testid="screen-wizard-push-now"]',
        '[data-testid="screen-wizard-open-playlist"]',
      ],
      change: (screen) => firstPlaylist(screen).click(),
      changeAgain: (screen) => screen.getByTestId('screen-wizard-playlist-option').nth(1).click(),
      read: (screen) => chosenRows(screen.getByTestId('screen-wizard-playlist-option')),
      saveButton: (screen) => screen.getByTestId('screen-wizard-assign'),
      answer: (args) => ({
        ...DISPLAY,
        assignedPlaylist: { id: bodyOf(args, 1)['assignedPlaylistId'], name: 'Foyer loop' },
      }),
      // A choice that differs from what the screen has: "Assign playlist" is offered.
      unsaved: (screen) => {
        const assign = screen.getByTestId('screen-wizard-assign').query();
        return assign !== null && assign.getAttribute('aria-disabled') !== 'true';
      },
      failureTitle: 'The playlist was not assigned',
      // A picked row costs nothing to pick again: leaving asks only while its save is pending.
      guard: 'pending',
      awayAndBack: async (screen) => {
        await screen.getByTestId('screen-wizard-content-back').click();
        await screen.getByTestId('screen-wizard-step-content').getByRole('button').click();
      },
    },
  ],
};
