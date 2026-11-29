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
  DeliveryStatusView,
  DisplayDto,
  PlaylistDto,
  PlaylistSummaryDto,
  SiteDto,
  TagDto,
} from '@tinnox/contracts';
import type { ReactElement } from 'react';
import type { createMemoryRouter } from 'react-router-dom';
import { expect, vi } from 'vitest';
import { userEvent, type Locator } from 'vitest/browser';
import type { RenderResult } from 'vitest-browser-react';
import { api } from './api/index.ts';
import { DisplayDetailPage } from './features/displays/DisplayDetailPage.tsx';
import { DisplayWizardPage } from './features/displays/DisplayWizardPage.tsx';
import { PlaylistEditor } from './features/playlists/editor/PlaylistEditor.tsx';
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
  /** What a person sees once the save went through, beyond "no unsaved changes". */
  readonly settled?: (screen: RenderResult) => Promise<void>;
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
      read: (screen) =>
        screen
          .getByTestId('screen-wizard-playlist-option')
          .elements()
          .map((option) => (option instanceof HTMLInputElement && option.checked ? 'x' : '-'))
          .join(''),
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
