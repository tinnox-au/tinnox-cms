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
  AlertRecipientDto,
  AppDto,
  DeliveryStatusView,
  DisplayDto,
  FolderDto,
  InviteDto,
  LayoutDto,
  MediaDto,
  MediaUsageResponse,
  MemberChangeResponse,
  MemberDto,
  PairingClaimResponse,
  PlaylistDto,
  PlaylistSummaryDto,
  ScheduleDto,
  ScheduleSummaryDto,
  SiteDto,
  TagDto,
  WayfindingAppDto,
  WayfindingClosureDto,
  WayfindingLinkDto,
  WayfindingMapDto,
  WayfindingVersionDto,
  WebPageDto,
} from '@tinnox/contracts';
import { useState, type ReactElement } from 'react';
import type { createMemoryRouter } from 'react-router-dom';
import { expect, vi } from 'vitest';
import { userEvent, type Locator } from 'vitest/browser';
import type { RenderResult } from 'vitest-browser-react';
import { api } from './api/index.ts';
import { AppEditor } from './features/apps/AppEditor.tsx';
import { CreateAppDialog } from './features/apps/CreateAppDialog.tsx';
import { CARLOW_HOUSE } from './features/apps/directoryFixtures.ts';
import { AddWebPageDialog } from './features/webPages/AddWebPageDialog.tsx';
import { EditWebPageDialog } from './features/webPages/EditWebPageDialog.tsx';
import { AddClosureDialog } from './features/wayfinding/AddClosureDialog.tsx';
import { AddWayfindingAppDialog } from './features/wayfinding/AddWayfindingAppDialog.tsx';
import { CreateLinkDialog } from './features/wayfinding/CreateLinkDialog.tsx';
import { CreateMapDialog } from './features/wayfinding/CreateMapDialog.tsx';
import { EndAllClosuresDialog } from './features/wayfinding/EndAllClosuresDialog.tsx';
import { EndClosureDialog } from './features/wayfinding/EndClosureDialog.tsx';
import { EditWayfindingAppDialog } from './features/wayfinding/EditWayfindingAppDialog.tsx';
import { ImportMapDialog } from './features/wayfinding/ImportMapDialog.tsx';
import { MapDetailsDialog } from './features/wayfinding/MapDetailsDialog.tsx';
import { AuthenticatedProvider } from './session/AuthenticatedSession.tsx';
import { sessionFor } from './session/session.test-support.tsx';
import { WayfindingPlacesPage } from './features/wayfinding/WayfindingPlacesPage.tsx';
import { PlaceListDialog } from './features/wayfinding/PlaceListDialog.tsx';
import { PublishMapDialog } from './features/wayfinding/PublishMapDialog.tsx';
import {
  inventedHall,
  inventedMap,
  inventedPreview,
  wayfindingClosure,
  wayfindingLink,
  wayfindingMap,
  wayfindingVersion,
  WID,
} from './features/wayfinding/wayfinding.test-support.ts';
import { DisplayDetailPage } from './features/displays/DisplayDetailPage.tsx';
import { DisplayWizardPage } from './features/displays/DisplayWizardPage.tsx';
import { ScreensList } from './features/displays/list/ScreensList.tsx';
import { CreateLayoutDialog } from './features/layouts/CreateLayoutDialog.tsx';
import { LayoutEditor } from './features/layouts/LayoutEditor.tsx';
import { AddToPlaylist } from './features/media/library/AddToPlaylist.tsx';
import { FolderNameDialog } from './features/media/library/FolderDialogs.tsx';
import { MediaDetailPage } from './features/media/MediaDetailPage.tsx';
import { PlaylistEditor } from './features/playlists/editor/PlaylistEditor.tsx';
import { NewPlaylistDialog } from './features/playlists/list/NewPlaylistDialog.tsx';
import { CreateScheduleDialog } from './features/schedules/CreateScheduleDialog.tsx';
import { ScheduleEditor } from './features/schedules/ScheduleEditor.tsx';
import { AddAlertAddressDialog } from './features/settings/AddAlertAddressDialog.tsx';
import { TagFormDialog } from './features/settings/TagFormDialog.tsx';
import type { AssignableItem } from './features/shared/AssignPicker.tsx';
import { AssignToScreens } from './features/shared/AssignToScreens.tsx';
import { MoveToFolderDialog } from './features/shared/MoveToFolderDialog.tsx';
import { TagsDialog } from './features/shared/TagsDialog.tsx';
import { useFolders } from './features/shared/useFolders.ts';
import { useTags } from './features/shared/useTags.ts';
import { InviteDialog } from './features/users/InviteDialog.tsx';
import { NameDialog } from './features/users/NameDialog.tsx';
import { RoleDialog } from './features/users/RoleDialog.tsx';
import type { HeldReads } from './hooks/heldReads.test-support.ts';
import { APP_TYPE_LABELS } from './lib/apps.ts';
import { ID, media, wayfindingApp, webPage } from './lib/mediaLibrary.test-support.ts';
import { checkForEditing } from './lib/wayfinding.ts';
import { closureMapOf } from './lib/wayfindingClosures.ts';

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
   * What the page reads again after a save whose answer was lost (SCR-11, step 41a): an endpoint
   * of `api` that is called again, 'host' for the reread a host gives the form (`hostReread`),
   * 'push' for the push plan, or null where the page has nothing to read (the Add screen wizard
   * before the screen exists, which says to look under Screens).
   */
  readonly rereads: { readonly endpoint: keyof typeof api } | 'host' | 'push' | null;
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
  /**
   * The form is saved from a dialog on a page with no EditorPage (a list page): nothing asks
   * before a navigation of the router (scripts/lib/draft-save-map.ts, Dialogs a), so `guard` is
   * 'pending', and the dialog is what holds the save: Escape, its close button and a reload.
   */
  readonly pageGuard?: false;
  /**
   * The answer goes into another form of the page (a created tag joins the screen's tags), so
   * leaving once it has answered asks about that form's unsaved changes.
   */
  readonly leavesUnsaved?: true;
  /**
   * What the form shows once its save failed, from what `read` gave when it was sent. Without
   * it, what was sent: the draft is kept. A bulk dialog lists what failed in place of the
   * choices (which it keeps, for "Try again"), so its `read` gives the names listed then.
   */
  readonly afterFailure?: (sent: string) => string;
  /** What a person sees once the save went through, beyond "no unsaved changes". */
  readonly settled?: (screen: RenderResult) => Promise<void>;
  /**
   * What the form shows once its save went through, from what `read` gave when it was sent.
   * Without it, what was sent: the form shows what is now stored. A form whose draft is not
   * stored (a pairing code, which a claim uses up) shows it empty again.
   */
  readonly shownAfterSave?: (sent: string) => string;
  /**
   * For a form that saves with a PATCH (EAX-07, D24; adoption plan step 41b), required for one:
   * the keys of the body that `change` sends, only what it changed. A form of more than one
   * field also gives `other`, a change of another field and the keys it sends: the two-tab case
   * opens the page twice on one object, saves `change` in the first and `other` in the second,
   * which still shows the object as it was, and checks that the second body did not write back
   * the first one's fields. `movedUnder`, required, says how `saved` can move under the form's
   * unsaved draft (BEH-1 of the group E review).
   */
  readonly patch?: {
    readonly sends: readonly string[];
    // Not held (TST-7 of the group E review): `other` is optional and nothing requires it of a
    // PATCH form with more than one field, so a row that leaves it out is simply not tried in the
    // two-tab case. A form with several fields gives it; a reviewer checks that it does.
    // Residual RES-77 in docs/security/controls.json.
    readonly other?: {
      readonly change: (screen: RenderResult) => Promise<void>;
      readonly sends: readonly string[];
    };
    readonly movedUnder: MovedUnder;
  };
  /**
   * For a form that saves a whole playlist, schedule or layout by PUT, or an app's content by
   * PATCH (D24; adoption plan step 41c), required for one: how its 409 `stale` is offered. 'reload' for an editor, whose draft
   * stays and whose notice loads the current version after a confirmation; 'again' for a save
   * that reads the document afresh on every press (Add to playlist), where pressing again is the
   * way on. The cases check that each save names the version it was edited from, the one the
   * last answer carried.
   */
  readonly wholeDocument?: 'reload' | 'again';
  /** The stale playlist heading for a selection. Defaults to the single file heading. */
  readonly staleTitle?: string;
  /**
   * For a 'reload' row, required for one: from now on the page's re-read (`rereads`) answers the
   * object as someone else saved it after it was opened, at `version`, named `name` (what `read`
   * then shows), with nothing else the row's change touched. The cases use it to check that a
   * version the person never saw is never the one a save names (`editedFrom`, never `base`), that
   * loading the current version shows it, and that the next save names it.
   */
  readonly savedElsewhere?: (version: string, name: string) => void;
  /**
   * What `read` shows of the version `savedElsewhere` serves, for a row whose field is not the
   * name. Without it, the name.
   */
  readonly shownElsewhere?: string;
  /**
   * For a 'reload' row whose page offers "Discard changes": discards the draft as a person does,
   * the confirmation included. After a 409 stale the case expects it to load the current version
   * (FE-4 of the group E review); a 'reload' row whose page shows a Discard without this fails.
   */
  readonly discard?: (screen: RenderResult) => Promise<void>;
}

/**
 * How `saved` can move under a PATCH form's unsaved draft (BEH-1 of the group E review).
 * - `reread`: from now on the page's re-read (`rereads`, an endpoint) answers the object as
 *   someone else saved it, with the field `moves` changed. The case saves, loses the answer, lets
 *   the re-read land, saves again and expects only `sends`: a form that diffs against `base`
 *   sends the moved field back. So `moves` must be a field the form holds and the row's `change`
 *   does not touch: for a form of more than one field, a field that the `other` change of one of
 *   its rows sends (the coverage case holds both); a single-field form has no other field of its
 *   own, so any field of the object will do, and nothing could be written back.
 * - `held`: why `saved` cannot move while the form holds changes, so there is no older version to
 *   tell apart. 'atOpening': a dialog that passes `saved: useAtOpening(...)`, keeping the object
 *   as it opened. 'pick': one key, made and sent on what the page shows, with no other field to
 *   write back. Only for a form that asks before leaving only while it is being saved
 *   (`guard: 'pending'`); the coverage cases check each claim against the row and its file.
 */
export type MovedUnder =
  { readonly reread: () => void; readonly moves: string } | { readonly held: 'atOpening' | 'pick' };

/** The version a `movedUnder` re-read answers with: after the rows' own, T. */
const MOVED_AT = '2026-11-20T00:00:00.000Z';
/** A field value someone else saved while the draft was open. */
const MOVED_TEXT = 'Saved meanwhile';
/** The screen page and the wizard read the screen again: it comes back with `key` changed. */
const displayMoved = <K extends keyof DisplayDto>(key: K, value: DisplayDto[K]): MovedUnder => ({
  reread: () => {
    vi.mocked(api.getDisplay).mockResolvedValue({ ...DISPLAY, [key]: value, updatedAt: MOVED_AT });
  },
  moves: key,
});
/**
 * A dialog that keeps what it works on as it was when it opened (`saved: useAtOpening(...)`), so
 * `saved` never moves under the draft.
 */
const HELD_AT_OPENING: MovedUnder = { held: 'atOpening' };
/** A pick: one key, made and sent on what the page shows, so no untouched field to write back. */
const HELD_PICK: MovedUnder = { held: 'pick' };

/** The version a whole-document save named: the `updatedAt` of the stored object it was given. */
export const versionSent = (args: readonly unknown[]): unknown =>
  (args[0] as { readonly updatedAt?: unknown } | undefined)?.updatedAt;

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
  sound: { muted: true, volume: 50 },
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
  previewFit: null,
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
/** A directory (CMS-142): its table is changed a cell at a time. */
const DIRECTORY_APP: AppDto = {
  ...APP,
  id: ID(24),
  name: 'Lobby directory',
  content: { type: 'directory', settings: CARLOW_HOUSE },
};
const SCHEDULE: ScheduleDto = {
  id: ID(21),
  name: 'Shop week',
  description: null,
  defaultPlaylist: { id: ID(8), name: 'Menu board' },
  events: [
    {
      playlist: { id: ID(7), name: 'Foyer loop' },
      layout: null,
      days: [true, true, true, true, true, false, false],
      start: '09:00',
      end: '17:00',
      startDate: null,
      endDate: null,
    },
    {
      playlist: null,
      layout: { id: ID(22), name: 'Foyer band' },
      days: [false, false, false, false, false, true, true],
      start: '09:00',
      end: '17:00',
      startDate: null,
      endDate: null,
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
    {
      playlist: { id: ID(7), name: 'Foyer loop' },
      name: null,
      x: 0,
      y: 0,
      width: 10_000,
      height: 8500,
    },
    {
      playlist: { id: ID(8), name: 'Menu board' },
      name: null,
      x: 0,
      y: 8500,
      width: 10_000,
      height: 1500,
    },
  ],
  assignedDisplayCount: 0,
  scheduleCount: 0,
  createdAt: T,
  updatedAt: T,
};
const NO_USAGE: MediaUsageResponse = { playlists: [], displays: [] };
/** The media page reads the file again: it comes back with a description someone else saved. */
const MEDIA_MOVED: MovedUnder = {
  reread: () => {
    vi.mocked(api.getMedia).mockResolvedValue({
      ...IMAGE,
      description: MOVED_TEXT,
      updatedAt: MOVED_AT,
    });
  },
  moves: 'description',
};

const never = <T,>() => new Promise<T>(() => undefined);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
/** The body of a save: the second argument of a patch or a replace, the first of a create. */
export const bodyOf = (args: readonly unknown[], at: number): Record<string, unknown> => {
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
  vi.mocked(api.patchWorkingHours).mockImplementation(
    (...args) => held.read(...args) as Promise<DisplayDto>,
  );
  vi.mocked(api.patchDisplaySound).mockImplementation(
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
/** The answer of `PATCH /api/displays/:id/sound`: the screen with the sent part of its sound. */
const soundAnswer = (args: readonly unknown[]): DisplayDto => ({
  ...DISPLAY,
  sound: { ...DISPLAY.sound, ...bodyOf(args, 1) },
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

const noop = () => undefined;
/**
 * Leaves by a navigation of the router, as the browser's Back does, for a form saved from a modal
 * dialog: the dialog makes the sidebar's link take no input. Sent at once, with no wait for a
 * paint: the leave guard decides from the drafts as they are when the navigation starts.
 */
/** The ready images a web page's fallback is chosen from (CMS-18). */
const WEB_PAGE_IMAGES = {
  status: 'ready',
  data: [media(1, 'image')],
  refreshError: null,
  fetchedAt: 0,
} as const;
/** The sites a wayfinding map's site is chosen from (CMS-116). */
const WAYFINDING_SITES = {
  status: 'ready',
  data: [SITE],
  refreshError: null,
  fetchedAt: 0,
} as const;
/** The organisation's maps, one of them published, from which a Wayfinding app names its map. */
const WAYFINDING_APP_MAPS = {
  status: 'ready',
  data: [wayfindingMap(1, { publishedVersionId: WID(201) })],
  refreshError: null,
  fetchedAt: 0,
} as const;
/** What the app dialogs read of the chosen map: its document and its links. */
function serveWayfindingApp(): void {
  vi.mocked(api.getWayfindingVersionDocument).mockResolvedValue(inventedMap());
  vi.mocked(api.listWayfindingLinks).mockResolvedValue([]);
}
const leaveByRouter = async (_screen: RenderResult, router: Router) => {
  await router.navigate('/elsewhere');
};
/** `primary` while it is on screen, else `fallback`: a control that a step replaces. */
const either = (primary: Locator, fallback: Locator): Locator =>
  primary.query() === null ? fallback : primary;
/** The value of a text field, or '' while it is not on screen. */
const typedIn = (locator: Locator): string => {
  const input = locator.query();
  return input instanceof HTMLInputElement ? input.value : '';
};
/** Whether a button is on screen, visible and offered (not `aria-disabled`). */
const offered = (locator: Locator): boolean => {
  const button = locator.query();
  return (
    button !== null && button.checkVisibility() && button.getAttribute('aria-disabled') !== 'true'
  );
};
/** Which options of a list box are on, as a person sees them: `x` on, `-` off. */
const selectedOptions = (options: Locator) =>
  options
    .elements()
    .map((option) => (option.getAttribute('aria-selected') === 'true' ? 'x' : '-'))
    .join('');
/** The names of the items a failure list (`BulkFailures`) shows, or null when none is shown. */
const failedNames = (screen: RenderResult): string | null => {
  const list = screen.container.querySelector('.tx-shared-failures');
  if (list === null) return null;
  return [...list.querySelectorAll('.tx-strong')].map((name) => name.textContent).join(', ');
};
/** What the server answers `POST` of a tag or a folder, kept for the list read after it. */
function createdKept<T>(base: readonly T[]) {
  const created: T[] = [];
  return {
    list: () => Promise.resolve([...base, ...created]),
    keep:
      (held: HeldReads<unknown>) =>
      async (...args: readonly unknown[]) => {
        const answer = (await held.read(...args)) as T;
        created.push(answer);
        return answer;
      },
  };
}
const ATRIUM_TAG = (args: readonly unknown[]): TagDto => ({
  id: ID(6),
  scope: 'display',
  name: String(bodyOf(args, 0)['name']),
  colour: 'teal',
  usageCount: 0,
});
const MENUS: FolderDto = { id: ID(40), name: 'Menus', itemCount: 3 };
const WINTER = (args: readonly unknown[]): FolderDto => ({
  id: ID(41),
  name: String(args[0]),
  itemCount: 0,
});

/** The reread a host gives a form: its page's `reload`, which the unknown-outcome cases count. */
export const hostReread = vi.fn<() => void>();

const ONE_CLOSURE = [wayfindingClosure(1)];
/** A closure's end: the dialog asks about a year further off. */
const NEXT_YEAR = String(new Date().getUTCFullYear() + 1);
/** What can be closed on an invented map's published version, as the page gives it (step 5.2). */
const HALL = {
  status: 'ready',
  data: closureMapOf(inventedHall()),
  refreshError: null,
  fetchedAt: 0,
} as const;

/** A dialog open as its page opens it, closed by its own `onClose` (Cancel, Escape, close button). */
function Opened({
  dialog,
}: {
  readonly dialog: (open: boolean, onClose: () => void) => ReactElement;
}) {
  const [open, setOpen] = useState(true);
  return dialog(open, () => {
    setOpen(false);
  });
}

/** The screens list's "Edit tags", for the tags dialog's two forms. */
function TagsDialogHost() {
  const tags = useTags('display');
  const [open, setOpen] = useState(true);
  return (
    <TagsDialog
      open={open}
      onClose={() => {
        setOpen(false);
      }}
      items={[DISPLAY]}
      tags={tags}
      testId="screens-tags"
    />
  );
}
function serveTagsDialog(held: HeldReads<unknown>) {
  const tags = createdKept([LOBBY_TAG, FOYER_TAG]);
  vi.mocked(api.listTags).mockImplementation(tags.list);
  vi.mocked(api.createTag).mockImplementation(tags.keep(held));
  vi.mocked(api.patchDisplay).mockImplementation(
    (...args) => held.read(...args) as Promise<DisplayDto>,
  );
}

/** The media library's "Move to folder", for the move dialog's two forms. */
function MoveHost() {
  const folders = useFolders();
  const [open, setOpen] = useState(true);
  return (
    <MoveToFolderDialog
      open={open}
      onClose={() => {
        setOpen(false);
      }}
      items={[{ id: IMAGE.id, name: IMAGE.name, folderId: null }]}
      folders={folders}
      testId="media-library-move-dialog"
    />
  );
}
function serveMoveDialog(held: HeldReads<unknown>) {
  const folders = createdKept([MENUS]);
  vi.mocked(api.listFolders).mockImplementation(folders.list);
  vi.mocked(api.createFolder).mockImplementation(folders.keep(held));
  vi.mocked(api.patchMedia).mockImplementation(
    (...args) => held.read(...args) as Promise<MediaDto>,
  );
}

/** "Push this playlist" of the playlists, the schedules or the layouts list, opened on a row. */
function AssignHost({ kind }: { readonly kind: keyof typeof ASSIGNED_ID }) {
  const [item, setItem] = useState<AssignableItem | null>(
    { playlist: PLAYLISTS[0], schedule: SCHEDULES[0], layout: LAYOUT }[kind] ?? null,
  );
  return (
    <AssignToScreens
      kind={kind}
      item={item}
      onClose={() => {
        setItem(null);
      }}
      onAssigned={hostReread}
    />
  );
}

/** The media library's "Add to playlist", opened from a row or the selection bar. */
function AddToPlaylistHost({ fromSelection }: { readonly fromSelection: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <AddToPlaylist
      target={
        open ? { files: fromSelection ? [IMAGE, media(2, 'video')] : [IMAGE], fromSelection } : null
      }
      onClose={() => {
        setOpen(false);
      }}
      onAdded={hostReread}
      onReread={hostReread}
    />
  );
}

/** The media details page, with the folders and tags the inline creates add to. */
function serveMediaPage(held: HeldReads<unknown>) {
  vi.mocked(api.getMedia).mockResolvedValue(IMAGE);
  vi.mocked(api.getMediaUsage).mockResolvedValue(NO_USAGE);
  vi.mocked(api.listTags).mockResolvedValue([]);
  const folders = createdKept([MENUS]);
  vi.mocked(api.listFolders).mockImplementation(folders.list);
  vi.mocked(api.createFolder).mockImplementation(folders.keep(held));
  vi.mocked(api.listPlaylists).mockResolvedValue(PLAYLISTS);
  vi.mocked(api.getPlaylist).mockResolvedValue(PLAYLIST);
  vi.mocked(api.replacePlaylist).mockImplementation(
    (...args) => held.read(...args) as Promise<PlaylistDto>,
  );
}

/** The one key a PATCH of "Push this playlist" sends. */
const ASSIGNED_ID = {
  playlist: 'assignedPlaylistId',
  schedule: 'assignedScheduleId',
  layout: 'assignedLayoutId',
} as const;

/** The screen picker of "Push this playlist": the screens, and a push plan without them. */
function serveScreenPicker(held: HeldReads<unknown>) {
  vi.mocked(api.listDisplays).mockResolvedValue([DISPLAY]);
  vi.mocked(api.listDisplayStatuses).mockResolvedValue([]);
  vi.mocked(api.listTags).mockResolvedValue([]);
  vi.mocked(api.getPushPlan).mockResolvedValue({ items: [], pendingCount: 0 });
  vi.mocked(api.patchDisplay).mockImplementation(
    (...args) => held.read(...args) as Promise<DisplayDto>,
  );
}

/** A member of the people page, as the name and role dialogs get one. */
const EDDIE: MemberDto = {
  id: ID(60),
  displayName: 'Eddie Editor',
  role: 'editor',
  firstSignedInAt: T,
  removedAt: null,
};
/** The answer of `PATCH /api/members/:id`: the member with the change applied. */
const memberChanged = (args: readonly unknown[]): MemberChangeResponse => ({
  member: { ...EDDIE, ...bodyOf(args, 1) },
  sessionsEnded: 0,
  invitesCancelled: 0,
});
/** Which role card of a dialog is chosen: its role, or '' while none is. */
const chosenRole = (screen: RenderResult, prefix: string): string =>
  ['viewer', 'editor', 'admin', 'owner'].find((role) => {
    const radio = screen.getByTestId(`${prefix}${role}`).query()?.querySelector('input');
    return radio?.checked === true;
  }) ?? '';
/**
 * Whether a dialog's field is on screen and differs from what the dialog opened with: once the
 * dialog has closed on its answer, nothing is unsaved.
 */
const differs = (field: Locator, opened: string) => {
  const input = field.query();
  return input instanceof HTMLInputElement && input.value !== opened;
};
const MEDIA_TAG: TagDto = {
  id: ID(7),
  scope: 'media',
  name: 'Seasonal',
  colour: 'amber',
  usageCount: 0,
};

/** The media library's "Rename folder", with the folders it checks the name against. */
function RenameFolderHost() {
  const folders = useFolders();
  return (
    <Opened
      dialog={(open, onClose) => (
        <FolderNameDialog
          target={open ? { mode: 'rename', folder: MENUS } : null}
          folders={folders}
          onClose={onClose}
          onDone={noop}
        />
      )}
    />
  );
}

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
        vi.mocked(api.getPlaylist).mockResolvedValue(PLAYLIST);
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
      rereads: { endpoint: 'getPlaylist' },
      refreshesPush: true,
      guard: 'unsaved',
      wholeDocument: 'reload',
      savedElsewhere: (version, name) => {
        vi.mocked(api.getPlaylist).mockResolvedValue({ ...PLAYLIST, name, updatedAt: version });
      },
      discard: async (screen) => {
        await screen.getByTestId('playlist-editor-discard').click();
        await screen.getByTestId('playlist-editor-discard-dialog-confirm').click();
      },
    },
  ],
  'features/apps/AppEditor.tsx': [
    {
      form: 'form',
      name: 'the app editor',
      patch: {
        sends: ['name'],
        other: {
          change: (screen) => screen.getByTestId('app-editor-show-seconds').click(),
          sends: ['content'],
        },
        // The re-read after a lost answer brings content someone else saved: a 12-hour clock.
        movedUnder: {
          reread: () => {
            vi.mocked(api.getApp).mockResolvedValue({
              ...APP,
              content: {
                type: 'clock',
                settings: {
                  hourCycle: '12',
                  showSeconds: false,
                  textColour: '#ffffff',
                  backgroundColour: '#000000',
                },
              },
              updatedAt: MOVED_AT,
            });
          },
          moves: 'content',
        },
      },
      path: '/apps/:id',
      at: `/apps/${APP.id}`,
      element: () => <AppEditor initial={APP} />,
      serve: (held) => {
        vi.mocked(api.listDisplays).mockResolvedValue([]);
        // What the editor reads again after a lost answer.
        vi.mocked(api.getApp).mockResolvedValue(APP);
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
      rereads: { endpoint: 'getApp' },
      // Playlists holding the app now differ from what their screens were pushed.
      refreshesPush: true,
      guard: 'unsaved',
    },
    {
      form: 'form',
      name: 'the directory editor',
      patch: {
        sends: ['content'],
        other: {
          change: (screen) => screen.getByTestId('app-editor-name').fill('Foyer directory'),
          sends: ['name'],
        },
        // The re-read after a lost answer brings a name someone else saved.
        movedUnder: {
          reread: () => {
            vi.mocked(api.getApp).mockResolvedValue({
              ...DIRECTORY_APP,
              name: 'Tower directory',
              updatedAt: MOVED_AT,
            });
          },
          moves: 'name',
        },
      },
      path: '/apps/:id',
      at: `/apps/${DIRECTORY_APP.id}`,
      element: () => <AppEditor initial={DIRECTORY_APP} />,
      serve: (held) => {
        vi.mocked(api.listDisplays).mockResolvedValue([]);
        vi.mocked(api.getApp).mockResolvedValue(DIRECTORY_APP);
        vi.mocked(api.patchApp).mockImplementation(
          (...args) => held.read(...args) as Promise<AppDto>,
        );
      },
      field: (screen) => screen.getByTestId('directory-row-0-cell-1'),
      formRoot: (screen) => screen.getByTestId('app-editor-form'),
      // Cancel leaves (and asks first); Delete sends no draft; the printed list reads the draft.
      freeWhilePending: [
        '[data-testid="app-editor-cancel"]',
        '[data-testid="app-editor-menu"]',
        '[data-testid="directory-print"]',
      ],
      change: (screen) => screen.getByTestId('directory-row-0-cell-1').fill('Acme Legal Group'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('directory-row-0-cell-1'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('directory-row-0-cell-1')),
      saveButton: (screen) => screen.getByTestId('app-editor-save'),
      answer: (args) => ({ ...DIRECTORY_APP, ...bodyOf(args, 1) }),
      unsaved: (screen) => saysUnsaved(screen.getByTestId('app-editor-save-state')),
      failureTitle: 'The changes were not saved',
      rereads: { endpoint: 'getApp' },
      refreshesPush: true,
      guard: 'unsaved',
      // A directory's rows are sent whole, so a save of them names its version, as a PUT does.
      wholeDocument: 'reload',
      savedElsewhere: (version, name) => {
        vi.mocked(api.getApp).mockResolvedValue({ ...DIRECTORY_APP, name, updatedAt: version });
      },
      shownElsewhere: CARLOW_HOUSE.rows[0]?.[1],
    },
  ],
  'features/media/detail/MediaEditor.tsx': [
    {
      form: 'form',
      name: 'the media details page',
      patch: {
        sends: ['name'],
        other: {
          change: (screen) => screen.getByTestId('media-detail-description').fill('By the lifts'),
          sends: ['description'],
        },
        movedUnder: MEDIA_MOVED,
      },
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
      rereads: { endpoint: 'getMedia' },
      // Only a new availability window changes what a push would send; the name does not.
      refreshesPush: false,
      guard: 'unsaved',
    },
    {
      // The small "New folder" form left open: a folder made during the save could not become
      // the file's folder, so it takes nothing until the save answers.
      form: 'form',
      name: 'the media details page with "New folder" open',
      patch: { sends: ['name'], movedUnder: MEDIA_MOVED },
      path: '/media/:id',
      at: `/media/${IMAGE.id}`,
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
      change: async (screen) => {
        await screen.getByTestId('media-detail-folder-new').click();
        await screen.getByTestId('media-detail-folder-form-name').fill('Winter');
        await screen.getByTestId('media-detail-name').fill('Winter poster');
      },
      // Another folder name, and Enter, which creates the folder.
      changeAgain: (screen) =>
        userEvent.type(screen.getByTestId('media-detail-folder-form-name'), ' 2{Enter}'),
      read: (screen) =>
        `${valueOf(screen.getByTestId('media-detail-name'))} ${typedIn(
          screen.getByTestId('media-detail-folder-form-name'),
        )}`,
      saveButton: (screen) => screen.getByTestId('media-detail-save'),
      answer: (args) => ({ ...IMAGE, ...bodyOf(args, 1) }),
      unsaved: (screen) => saysUnsaved(screen.getByTestId('media-detail-save-state')),
      failureTitle: 'The changes were not saved',
      rereads: { endpoint: 'getMedia' },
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
        vi.mocked(api.getSchedule).mockResolvedValue(SCHEDULE);
        vi.mocked(api.replaceSchedule).mockImplementation(
          (...args) => held.read(...args) as Promise<ScheduleDto>,
        );
      },
      field: (screen) => screen.getByTestId('schedule-name'),
      formRoot: (screen) => screen.getByTestId('schedule-editor'),
      // "Push this schedule" acts on what is stored: it does not change the draft.
      freeWhilePending: [
        '[data-testid="schedule-cancel"]',
        '[data-testid="schedule-menu"]',
        '.tx-shared-assign__actions',
      ],
      change: (screen) => screen.getByTestId('schedule-name').fill('Shop weekend'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('schedule-name'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('schedule-name')),
      saveButton: (screen) => screen.getByTestId('schedule-save'),
      // The answer of `PUT /api/schedules/:id`: the schedule under the name that was sent.
      answer: (args) => ({ ...SCHEDULE, name: bodyOf(args, 1)['name'], updatedAt: T }),
      unsaved: (screen) => saysUnsaved(screen.getByTestId('schedule-save-state')),
      failureTitle: 'The changes were not saved',
      rereads: { endpoint: 'getSchedule' },
      refreshesPush: true,
      guard: 'unsaved',
      wholeDocument: 'reload',
      savedElsewhere: (version, name) => {
        vi.mocked(api.getSchedule).mockResolvedValue({ ...SCHEDULE, name, updatedAt: version });
      },
    },
  ],
  'features/layouts/useLayoutEditor.ts': [
    {
      form: 'form',
      name: 'the layout editor',
      path: '/layouts/:id',
      at: `/layouts/${LAYOUT.id}`,
      element: () => (
        <LayoutEditor initial={LAYOUT} playlists={PLAYLISTS} onPlaylistsReread={hostReread} />
      ),
      serve: (held) => {
        vi.mocked(api.getLayout).mockResolvedValue(LAYOUT);
        vi.mocked(api.listDisplays).mockResolvedValue([]);
        vi.mocked(api.replaceLayout).mockImplementation(
          (...args) => held.read(...args) as Promise<LayoutDto>,
        );
      },
      field: (screen) => screen.getByTestId('layout-name'),
      formRoot: (screen) => screen.getByTestId('layout-editor'),
      // "Preview on" chooses the screen shape the zones are drawn on, and "Push this layout" acts
      // on what is stored: neither changes the draft.
      freeWhilePending: [
        '[data-testid="layout-cancel"]',
        '[data-testid="layout-menu"]',
        '[data-testid="layout-preview-shape"]',
        '.tx-shared-assign__actions',
      ],
      change: (screen) => screen.getByTestId('layout-name').fill('Foyer strip'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('layout-name'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('layout-name')),
      saveButton: (screen) => screen.getByTestId('layout-save'),
      // The answer of `PUT /api/layouts/:id`: the layout under the name that was sent.
      answer: (args) => ({ ...LAYOUT, name: bodyOf(args, 1)['name'], updatedAt: T }),
      unsaved: (screen) => saysUnsaved(screen.getByTestId('layout-save-state')),
      failureTitle: 'The changes were not saved',
      rereads: { endpoint: 'getLayout' },
      refreshesPush: true,
      guard: 'unsaved',
      wholeDocument: 'reload',
      savedElsewhere: (version, name) => {
        vi.mocked(api.getLayout).mockResolvedValue({ ...LAYOUT, name, updatedAt: version });
      },
    },
    {
      form: 'form',
      name: "the layout editor's zone edges",
      path: '/layouts/:id',
      at: `/layouts/${LAYOUT.id}`,
      element: () => (
        <LayoutEditor initial={LAYOUT} playlists={PLAYLISTS} onPlaylistsReread={hostReread} />
      ),
      serve: (held) => {
        vi.mocked(api.getLayout).mockResolvedValue(LAYOUT);
        vi.mocked(api.listDisplays).mockResolvedValue([]);
        vi.mocked(api.replaceLayout).mockImplementation(
          (...args) => held.read(...args) as Promise<LayoutDto>,
        );
      },
      field: (screen) => screen.getByTestId('layout-zone-1-top'),
      formRoot: (screen) => screen.getByTestId('layout-editor'),
      freeWhilePending: [
        '[data-testid="layout-cancel"]',
        '[data-testid="layout-menu"]',
        '[data-testid="layout-preview-shape"]',
        '.tx-shared-assign__actions',
      ],
      // The band's top edge moves down, leaving a gap: still a layout the server takes.
      change: (screen) => screen.getByTestId('layout-zone-1-top').fill('90'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('layout-zone-1-top'), '{ArrowUp}'),
      read: (screen) => valueOf(screen.getByTestId('layout-zone-1-top')),
      saveButton: (screen) => screen.getByTestId('layout-save'),
      // The answer of `PUT /api/layouts/:id`: the layout with the zones that were sent.
      answer: (args) => ({
        ...LAYOUT,
        zones: (bodyOf(args, 1) as Parameters<typeof api.replaceLayout>[1]).zones.map(
          ({ playlistId, name = null, ...box }) => ({
            playlist: {
              id: playlistId,
              name: PLAYLISTS.find((p) => p.id === playlistId)?.name ?? '',
            },
            name,
            ...box,
          }),
        ),
        updatedAt: T,
      }),
      unsaved: (screen) => saysUnsaved(screen.getByTestId('layout-save-state')),
      failureTitle: 'The changes were not saved',
      rereads: { endpoint: 'getLayout' },
      refreshesPush: true,
      guard: 'unsaved',
      wholeDocument: 'reload',
      savedElsewhere: (version, name) => {
        vi.mocked(api.getLayout).mockResolvedValue({
          ...LAYOUT,
          name,
          updatedAt: version,
          zones: [
            {
              playlist: { id: ID(7), name: 'Foyer loop' },
              name: null,
              x: 0,
              y: 0,
              width: 10_000,
              height: 8000,
            },
            {
              playlist: { id: ID(8), name: 'Menu board' },
              name: null,
              x: 0,
              y: 8000,
              width: 10_000,
              height: 2000,
            },
          ],
        });
      },
      shownElsewhere: '80',
    },
  ],
  'features/displays/detail/useScreenDrafts.ts': [
    {
      ...screenPage(null),
      form: 'details',
      name: 'the screen page: Details',
      patch: {
        sends: ['name'],
        other: {
          change: (screen) => screen.getByTestId('screen-detail-description').fill('By the door'),
          sends: ['description'],
        },
        // Another form's answer moves the screen the same way (onChanged).
        movedUnder: displayMoved('description', MOVED_TEXT),
      },
      field: (screen) => screen.getByTestId('screen-detail-name'),
      formRoot: (screen) => screen.getByTestId('screen-detail-details-form'),
      change: (screen) => screen.getByTestId('screen-detail-name').fill('Foyer'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('screen-detail-name'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-name')),
      saveButton: (screen) => screen.getByTestId('screen-detail-details-save'),
      failureTitle: 'The details were not saved',
      rereads: { endpoint: 'getDisplay' },
      refreshesPush: false,
    },
    {
      ...screenPage('canvas'),
      form: 'canvas',
      name: 'the screen page: Canvas tab',
      // Until step 41b the tab sent all four of its fields on every save.
      patch: {
        sends: ['canvas'],
        other: {
          change: (screen) =>
            screen.getByTestId('screen-detail-canvas-rotation').selectOptions('90° clockwise'),
          sends: ['rotation'],
        },
        movedUnder: displayMoved('rotation', 180),
      },
      field: (screen) => screen.getByTestId('screen-detail-canvas-width'),
      formRoot: (screen) => screen.getByTestId('screen-detail-canvas-form'),
      change: (screen) => screen.getByTestId('screen-detail-canvas-width').fill('1280'),
      changeAgain: (screen) =>
        userEvent.type(screen.getByTestId('screen-detail-canvas-width'), '9'),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-canvas-width')),
      saveButton: (screen) => screen.getByTestId('screen-detail-canvas-save'),
      failureTitle: 'The canvas was not saved',
      rereads: { endpoint: 'getDisplay' },
      refreshesPush: true,
      awayAndBack: tabAwayAndBack('Canvas'),
    },
    {
      ...screenPage('tags'),
      form: 'tags',
      name: 'the screen page: Tags tab',
      patch: { sends: ['tagChanges'], movedUnder: displayMoved('name', MOVED_TEXT) },
      field: (screen) => screen.getByRole('option', { name: 'First floor' }),
      formRoot: (screen) => screen.getByTestId('screen-detail-tags'),
      change: (screen) => screen.getByRole('option', { name: 'First floor' }).click(),
      changeAgain: (screen) => screen.getByRole('option', { name: 'Ground floor' }).click(),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-tag-picker-chosen')),
      saveButton: (screen) => screen.getByTestId('screen-detail-tags-save'),
      answer: () => ({ ...DISPLAY, tagIds: [...DISPLAY.tagIds, FOYER_TAG.id] }),
      failureTitle: 'The tags were not saved',
      rereads: { endpoint: 'getDisplay' },
      refreshesPush: false,
      awayAndBack: tabAwayAndBack('Tags'),
    },
    {
      ...screenPage('working-hours'),
      form: 'workingHours',
      name: 'the screen page: Working hours tab',
      patch: { sends: ['workingHours'], movedUnder: displayMoved('name', MOVED_TEXT) },
      field: (screen) => screen.getByTestId('screen-detail-always-on'),
      formRoot: (screen) => screen.getByTestId('screen-detail-working-hours'),
      // Off "Always on": Monday to Friday, 09:00 to 17:00, is offered and can be saved as it is.
      change: (screen) => screen.getByTestId('screen-detail-always-on').click(),
      changeAgain: (screen) => screen.getByTestId('screen-detail-always-on').click(),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-always-on')),
      saveButton: (screen) => screen.getByTestId('screen-detail-working-hours-save'),
      failureTitle: 'The working hours were not saved',
      rereads: { endpoint: 'getDisplay' },
      refreshesPush: true,
      awayAndBack: tabAwayAndBack('Working hours'),
    },
    {
      ...screenPage('alerts'),
      form: 'alerts',
      name: 'the screen page: Alerts tab',
      patch: {
        sends: ['alertOfflineMinutes'],
        other: {
          change: (screen) => screen.getByTestId('screen-detail-alert-back').click(),
          sends: ['alertBackOnline'],
        },
        movedUnder: displayMoved('alertBackOnline', false),
      },
      field: (screen) => screen.getByTestId('screen-detail-alert-delay'),
      formRoot: (screen) => screen.getByTestId('screen-detail-alerts'),
      change: (screen) => screen.getByTestId('screen-detail-alert-delay').selectOptions('2 hours'),
      changeAgain: (screen) => screen.getByTestId('screen-detail-alert-delay').selectOptions('Off'),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-alert-delay')),
      saveButton: (screen) => screen.getByTestId('screen-detail-alerts-save'),
      failureTitle: 'The alerts were not saved',
      rereads: { endpoint: 'getDisplay' },
      refreshesPush: false,
      awayAndBack: tabAwayAndBack('Alerts'),
    },
    {
      ...screenPage('sound'),
      form: 'mute',
      name: 'the screen page: Sound tab, turning sound on',
      patch: { sends: ['muted'], movedUnder: HELD_PICK },
      field: (screen) => screen.getByTestId('screen-detail-sound-on'),
      formRoot: (screen) => screen.getByTestId('screen-detail-sound'),
      // The volume is a form of its own.
      freeWhilePending: ['[data-testid="screen-detail-volume"]'],
      // The switch saves as it is pressed. Muting sends the same form by a POST with no body
      // (features/displays/detail/SoundTab.test.tsx).
      sentByChange: true,
      change: (screen) => screen.getByTestId('screen-detail-sound-on').click(),
      changeAgain: (screen) => screen.getByTestId('screen-detail-sound-on').click(),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-sound-on')),
      saveButton: (screen) => screen.getByTestId('screen-detail-sound-on'),
      answer: soundAnswer,
      unsaved: (screen) => screen.getByText('The sound was not turned on').query() !== null,
      failureTitle: 'The sound was not turned on',
      // A setting that was not stored is not shown as set: a screen would seem to have sound.
      afterFailure: () => 'false',
      rereads: { endpoint: 'getDisplay' },
      refreshesPush: false,
      guard: 'pending',
      awayAndBack: tabAwayAndBack('Sound'),
    },
    {
      ...screenPage('sound'),
      form: 'volume',
      name: 'the screen page: Sound tab, the volume',
      patch: { sends: ['volume'], movedUnder: HELD_PICK },
      field: (screen) => screen.getByTestId('screen-detail-volume'),
      formRoot: (screen) => screen.getByTestId('screen-detail-sound'),
      // Sound on and off is a form of its own, so a volume on its way never holds back a mute.
      freeWhilePending: ['[data-testid="screen-detail-sound-on"]'],
      // The slider saves once it is let go.
      sentByChange: true,
      change: (screen) =>
        userEvent.type(screen.getByTestId('screen-detail-volume'), '{ArrowRight}'),
      changeAgain: (screen) =>
        userEvent.type(screen.getByTestId('screen-detail-volume'), '{ArrowRight}'),
      read: (screen) => valueOf(screen.getByTestId('screen-detail-volume')),
      saveButton: (screen) => screen.getByTestId('screen-detail-volume'),
      answer: soundAnswer,
      unsaved: (screen) => screen.getByText('The volume was not saved').query() !== null,
      failureTitle: 'The volume was not saved',
      afterFailure: () => String(DISPLAY.sound.volume),
      rereads: { endpoint: 'getDisplay' },
      refreshesPush: false,
      guard: 'pending',
      awayAndBack: tabAwayAndBack('Sound'),
    },
    {
      ...screenPage(null),
      form: 'content',
      name: 'the screen page: Content card, assigning a playlist',
      patch: { sends: ['assignedPlaylistId'], movedUnder: HELD_PICK },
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
      rereads: { endpoint: 'getDisplay' },
      // What is waiting to be pushed changes with the assignment.
      refreshesPush: true,
      // A picked row costs nothing to pick again: leaving asks only while its save is pending.
      guard: 'pending',
      leave: leaveByRouter,
    },
    {
      ...screenPage(null),
      form: 'content',
      name: 'the screen page: Content card, assigning a schedule',
      patch: { sends: ['assignedScheduleId'], movedUnder: HELD_PICK },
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
      rereads: { endpoint: 'getDisplay' },
      refreshesPush: true,
      guard: 'pending',
      leave: leaveByRouter,
    },
    {
      ...screenPage(null),
      form: 'content',
      name: 'the screen page: Content card, removing the content',
      // The kind the screen has, a playlist; until step 41b, null for all three kinds.
      patch: { sends: ['assignedPlaylistId'], movedUnder: HELD_PICK },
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
      // Removing clears the kind the screen has (D24: only what changes is sent); the screen
      // comes back with none.
      answer: (args) => {
        expect(bodyOf(args, 1)).toEqual({ assignedPlaylistId: null });
        return { ...ASSIGNED, assignedPlaylist: null };
      },
      // A removal that did not go through is held, with its notice, until the notice is dismissed.
      unsaved: (screen) => screen.getByText('The content was not removed').query() !== null,
      failureTitle: 'The content was not removed',
      rereads: { endpoint: 'getDisplay' },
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
      rereads: { endpoint: 'getDisplay' },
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
      rereads: null,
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
      // Until step 41b the second pass sent the name, the canvas, the rectangle and the fit.
      patch: {
        sends: ['name'],
        other: {
          change: (screen) => screen.getByTestId('screen-wizard-width').fill('1280'),
          sends: ['canvas'],
        },
        movedUnder: displayMoved('canvas', { width: 3840, height: 2160 }),
      },
      field: (screen) => screen.getByTestId('screen-wizard-name'),
      formRoot: (screen) => screen.getByTestId('screen-wizard-details-form'),
      change: (screen) => screen.getByTestId('screen-wizard-name').fill('Atrium'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('screen-wizard-name'), ' 2'),
      read: (screen) => valueOf(screen.getByTestId('screen-wizard-name')),
      saveButton: (screen) => screen.getByTestId('screen-wizard-details-submit'),
      answer: (args) => ({ ...DISPLAY, ...bodyOf(args, 1) }),
      unsaved: (screen) => screen.getByTestId('screen-wizard-unsaved').query() !== null,
      failureTitle: 'The screen was not saved',
      rereads: { endpoint: 'getDisplay' },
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
      rereads: { endpoint: 'getDisplay' },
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
      patch: { sends: ['assignedPlaylistId'], movedUnder: HELD_PICK },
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
      rereads: { endpoint: 'getDisplay' },
      // A picked row costs nothing to pick again: leaving asks only while its save is pending.
      guard: 'pending',
      awayAndBack: async (screen) => {
        await screen.getByTestId('screen-wizard-content-back').click();
        await screen.getByTestId('screen-wizard-step-content').getByRole('button').click();
      },
    },
  ],
  'features/apps/CreateAppDialog.tsx': [
    {
      form: 'form',
      name: 'Create app',
      path: '/apps',
      at: '/apps',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <CreateAppDialog open={open} onClose={onClose} onReread={hostReread} />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.createApp).mockImplementation(
          (...args) => held.read(...args) as Promise<AppDto>,
        );
      },
      field: (screen) => screen.getByTestId('apps-create-name'),
      formRoot: (screen) => screen.getByTestId('apps-create-dialog'),
      change: (screen) => screen.getByTestId('apps-create-name').fill('Foyer clock'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('apps-create-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('apps-create-name')),
      saveButton: (screen) => screen.getByTestId('apps-create-submit'),
      // The answer of `POST /api/apps`: a new app with the name that was sent.
      answer: (args) => ({ ...APP, id: ID(30), name: bodyOf(args, 0)['name'] }),
      unsaved: (screen) => {
        const name = screen.getByTestId('apps-create-name').query();
        return name instanceof HTMLInputElement && name.value !== APP_TYPE_LABELS.clock;
      },
      failureTitle: 'The app was not created',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      // The editor of the new app opens.
      settled: async (screen) => {
        await expect.element(screen.getByText(`Landed on /apps/${ID(30)}`)).toBeVisible();
      },
    },
  ],
  'features/schedules/CreateScheduleDialog.tsx': [
    {
      form: 'form',
      name: 'Create schedule',
      path: '/schedules',
      at: '/schedules',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <CreateScheduleDialog open={open} onClose={onClose} onReread={hostReread} />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.listPlaylists).mockResolvedValue(PLAYLISTS);
        vi.mocked(api.createSchedule).mockImplementation(
          (...args) => held.read(...args) as Promise<ScheduleDto>,
        );
      },
      field: (screen) => screen.getByTestId('schedules-create-name'),
      formRoot: (screen) => screen.getByTestId('schedule-create-dialog'),
      change: async (screen) => {
        await screen.getByTestId('schedules-create-name').fill('Shop weekend');
        await screen.getByTestId('schedules-create-playlist').selectOptions('Foyer loop');
      },
      changeAgain: (screen) => userEvent.type(screen.getByTestId('schedules-create-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('schedules-create-name')),
      saveButton: (screen) => screen.getByTestId('schedules-create-submit'),
      answer: (args) => ({ ...SCHEDULE, id: ID(31), name: bodyOf(args, 0)['name'] }),
      unsaved: (screen) => typedIn(screen.getByTestId('schedules-create-name')) !== '',
      failureTitle: 'The schedule was not created',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect.element(screen.getByText(`Landed on /schedules/${ID(31)}`)).toBeVisible();
      },
    },
  ],
  'features/layouts/CreateLayoutDialog.tsx': [
    {
      form: 'form',
      name: 'Create layout',
      path: '/layouts',
      at: '/layouts',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <CreateLayoutDialog open={open} onClose={onClose} onReread={hostReread} />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.listPlaylists).mockResolvedValue(PLAYLISTS);
        vi.mocked(api.createLayout).mockImplementation(
          (...args) => held.read(...args) as Promise<LayoutDto>,
        );
      },
      field: (screen) => screen.getByTestId('layouts-create-name'),
      formRoot: (screen) => screen.getByTestId('layout-create-dialog'),
      change: async (screen) => {
        await screen.getByTestId('layouts-create-name').fill('Foyer strip');
        await screen.getByTestId('layouts-create-main').selectOptions('Foyer loop');
        await screen.getByTestId('layouts-create-second').selectOptions('Menu board');
      },
      changeAgain: (screen) => userEvent.type(screen.getByTestId('layouts-create-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('layouts-create-name')),
      saveButton: (screen) => screen.getByTestId('layouts-create-submit'),
      answer: (args) => ({ ...LAYOUT, id: ID(32), name: bodyOf(args, 0)['name'] }),
      unsaved: (screen) => typedIn(screen.getByTestId('layouts-create-name')) !== '',
      failureTitle: 'The layout was not created',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect.element(screen.getByText(`Landed on /layouts/${ID(32)}`)).toBeVisible();
      },
    },
  ],
  'features/playlists/list/NewPlaylistDialog.tsx': [
    {
      form: 'form',
      name: 'New playlist',
      path: '/playlists',
      at: '/playlists',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <NewPlaylistDialog open={open} onClose={onClose} onReread={hostReread} />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.createPlaylist).mockImplementation(
          (...args) => held.read(...args) as Promise<{ id: string }>,
        );
      },
      field: (screen) => screen.getByTestId('playlists-new-name'),
      formRoot: (screen) => screen.getByRole('dialog', { name: 'New playlist' }),
      change: (screen) => screen.getByTestId('playlists-new-name').fill('Winter loop'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('playlists-new-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('playlists-new-name')),
      saveButton: (screen) => screen.getByTestId('playlists-new-submit'),
      answer: () => ({ id: ID(33) }),
      unsaved: (screen) => typedIn(screen.getByTestId('playlists-new-name')) !== '',
      failureTitle: 'The playlist was not created',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect.element(screen.getByText(`Landed on /playlists/${ID(33)}`)).toBeVisible();
      },
    },
  ],
  'features/shared/useTags.ts': [
    {
      form: 'form',
      name: 'the tags dialog: creating a tag',
      path: '/screens',
      at: '/screens',
      element: () => <TagsDialogHost />,
      serve: serveTagsDialog,
      field: (screen) => screen.getByTestId('screens-tags-checklist-search'),
      formRoot: (screen) => screen.getByTestId('screens-tags'),
      change: (screen) => screen.getByTestId('screens-tags-checklist-search').fill('Atrium'),
      changeAgain: (screen) =>
        userEvent.type(screen.getByTestId('screens-tags-checklist-search'), 'X'),
      read: (screen) => typedIn(screen.getByTestId('screens-tags-checklist-search')),
      saveButton: (screen) => screen.getByTestId('screens-tags-checklist-create-button'),
      answer: ATRIUM_TAG,
      // The typed name is not a tag yet: "Create tag" is offered.
      unsaved: (screen) => screen.getByTestId('screens-tags-checklist-create').query() !== null,
      failureTitle: 'The tag was not created',
      rereads: { endpoint: 'listTags' },
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      // The new tag is turned on for the screen, and the search starts again.
      settled: async (screen) => {
        await expect
          .element(screen.getByRole('option', { name: /Atrium/ }))
          .toHaveAttribute('aria-selected', 'true');
      },
      shownAfterSave: () => '',
    },
    {
      ...screenPage('tags'),
      form: 'form',
      name: 'the screen page: Tags tab, creating a tag',
      serve: (held) => {
        serveScreenPage(held);
        const tags = createdKept([LOBBY_TAG, FOYER_TAG]);
        vi.mocked(api.listTags).mockImplementation(tags.list);
        vi.mocked(api.createTag).mockImplementation(tags.keep(held));
      },
      field: (screen) => screen.getByTestId('screen-detail-tag-picker-checklist-search'),
      formRoot: (screen) => screen.getByTestId('screen-detail-tag-picker-checklist'),
      change: (screen) =>
        screen.getByTestId('screen-detail-tag-picker-checklist-search').fill('Atrium'),
      changeAgain: (screen) =>
        userEvent.type(screen.getByTestId('screen-detail-tag-picker-checklist-search'), 'X'),
      read: (screen) => typedIn(screen.getByTestId('screen-detail-tag-picker-checklist-search')),
      saveButton: (screen) =>
        screen.getByTestId('screen-detail-tag-picker-checklist-create-button'),
      answer: ATRIUM_TAG,
      unsaved: (screen) =>
        screen.getByTestId('screen-detail-tag-picker-checklist-create').query() !== null,
      failureTitle: 'The tag was not created',
      rereads: { endpoint: 'listTags' },
      refreshesPush: false,
      guard: 'pending',
      // The new tag joins the screen's tags, which are then unsaved.
      leavesUnsaved: true,
      settled: async (screen) => {
        await expect
          .element(screen.getByTestId('screen-detail-tag-picker-chosen').getByText('Atrium'))
          .toBeVisible();
      },
      shownAfterSave: () => '',
    },
  ],
  'features/shared/useFolders.ts': [
    {
      form: 'form',
      name: 'the move dialog: creating a folder',
      path: '/media',
      at: '/media',
      element: () => <MoveHost />,
      serve: serveMoveDialog,
      // "New folder" opens the small form, whose name field takes its place.
      field: (screen) =>
        either(
          screen.getByTestId('media-library-move-dialog-new-form-name'),
          screen.getByTestId('media-library-move-dialog-new'),
        ),
      formRoot: (screen) => screen.getByTestId('media-library-move-dialog'),
      change: async (screen) => {
        await screen.getByTestId('media-library-move-dialog-new').click();
        await screen.getByTestId('media-library-move-dialog-new-form-name').fill('Winter');
      },
      changeAgain: (screen) =>
        userEvent.type(screen.getByTestId('media-library-move-dialog-new-form-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('media-library-move-dialog-new-form-name')),
      saveButton: (screen) => screen.getByTestId('media-library-move-dialog-new-form-create'),
      answer: WINTER,
      unsaved: (screen) =>
        typedIn(screen.getByTestId('media-library-move-dialog-new-form-name')) !== '',
      failureTitle: 'The folder was not created',
      rereads: { endpoint: 'listFolders' },
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      // The small form closes and the new folder is where the file goes.
      settled: async (screen) => {
        await expect.element(screen.getByRole('radio', { name: /Winter/ })).toBeChecked();
      },
      shownAfterSave: () => '',
    },
    {
      form: 'form',
      name: 'the media details page: creating a folder',
      path: '/media/:id',
      at: `/media/${IMAGE.id}`,
      element: () => <MediaDetailPage />,
      serve: (held) => {
        serveMediaPage(held);
      },
      field: (screen) =>
        either(
          screen.getByTestId('media-detail-folder-form-name'),
          screen.getByTestId('media-detail-folder-new'),
        ),
      formRoot: (screen) => screen.getByTestId('media-detail-folder-form'),
      freeWhilePending: ['[data-testid="media-detail-cancel"]'],
      change: async (screen) => {
        await screen.getByTestId('media-detail-folder-new').click();
        await screen.getByTestId('media-detail-folder-form-name').fill('Winter');
      },
      changeAgain: (screen) =>
        userEvent.type(screen.getByTestId('media-detail-folder-form-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('media-detail-folder-form-name')),
      saveButton: (screen) => screen.getByTestId('media-detail-folder-form-create'),
      answer: WINTER,
      unsaved: (screen) => typedIn(screen.getByTestId('media-detail-folder-form-name')) !== '',
      failureTitle: 'The folder was not created',
      rereads: { endpoint: 'listFolders' },
      refreshesPush: false,
      guard: 'pending',
      // The new folder becomes the file's folder in the draft, which is then unsaved.
      leavesUnsaved: true,
      settled: async (screen) => {
        await expect.element(screen.getByTestId('media-detail-folder-control')).toHaveValue(ID(41));
      },
      shownAfterSave: () => '',
    },
  ],
  'features/shared/TagsDialog.tsx': [
    {
      form: 'form',
      name: 'the tags dialog: saving the tags',
      patch: { sends: ['tagChanges'], movedUnder: HELD_AT_OPENING },
      path: '/screens',
      at: '/screens',
      element: () => <TagsDialogHost />,
      serve: serveTagsDialog,
      field: (screen) => screen.getByRole('option', { name: 'First floor' }),
      formRoot: (screen) => screen.getByTestId('screens-tags'),
      change: (screen) => screen.getByRole('option', { name: 'First floor' }).click(),
      changeAgain: (screen) => screen.getByRole('option', { name: 'Ground floor' }).click(),
      // The ticks while the list is shown; the screens that failed once it lists them.
      read: (screen) => failedNames(screen) ?? selectedOptions(screen.getByRole('option')),
      // "Save tags", until the failure list replaces it with "Try again".
      saveButton: (screen) =>
        either(screen.getByTestId('screens-tags-save'), screen.getByTestId('screens-tags-retry')),
      answer: () => ({ ...DISPLAY, tagIds: [...DISPLAY.tagIds, FOYER_TAG.id] }),
      // A change to save, or a failed screen to try again.
      unsaved: (screen) =>
        offered(screen.getByTestId('screens-tags-save')) ||
        screen.getByTestId('screens-tags-retry').query() !== null,
      failureTitle: 'The screen was not updated',
      rereads: { endpoint: 'listTags' },
      afterFailure: () => DISPLAY.name,
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
    },
  ],
  'features/shared/MoveToFolderDialog.tsx': [
    {
      form: 'form',
      name: 'the move dialog: moving a file',
      patch: { sends: ['folderId'], movedUnder: HELD_AT_OPENING },
      path: '/media',
      at: '/media',
      element: () => <MoveHost />,
      serve: serveMoveDialog,
      field: (screen) => screen.getByTestId('media-library-move-dialog-folder').first(),
      formRoot: (screen) => screen.getByTestId('media-library-move-dialog'),
      change: (screen) => screen.getByTestId('media-library-move-dialog-folder').first().click(),
      changeAgain: (screen) => screen.getByTestId('media-library-move-dialog-root').click(),
      read: (screen) =>
        failedNames(screen) ??
        chosenRows(screen.getByTestId(/^media-library-move-dialog-(root|folder)$/)),
      // "Move here", until the failure list replaces it with "Try again".
      saveButton: (screen) =>
        either(
          screen.getByTestId('media-library-move-dialog-confirm'),
          screen.getByTestId('media-library-move-dialog-retry'),
        ),
      answer: (args) => ({ ...IMAGE, folderId: bodyOf(args, 1)['folderId'] }),
      unsaved: (screen) =>
        offered(screen.getByTestId('media-library-move-dialog-confirm')) ||
        screen.getByTestId('media-library-move-dialog-retry').query() !== null,
      failureTitle: 'The file was not moved',
      rereads: { endpoint: 'listFolders' },
      afterFailure: () => IMAGE.name,
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
    },
    {
      // The small "New folder" form left open: a folder made during the move could not become
      // the place chosen, so it takes nothing until the move answers.
      form: 'form',
      name: 'the move dialog: moving a file with "New folder" open',
      patch: { sends: ['folderId'], movedUnder: HELD_AT_OPENING },
      path: '/media',
      at: '/media',
      element: () => <MoveHost />,
      serve: serveMoveDialog,
      field: (screen) =>
        either(
          screen.getByTestId('media-library-move-dialog-new-form-name'),
          screen.getByTestId('media-library-move-dialog-new'),
        ),
      formRoot: (screen) => screen.getByTestId('media-library-move-dialog'),
      change: async (screen) => {
        await screen.getByTestId('media-library-move-dialog-new').click();
        await screen.getByTestId('media-library-move-dialog-new-form-name').fill('Winter');
        await screen.getByTestId('media-library-move-dialog-folder').first().click();
      },
      // Another name, and Enter, which creates the folder.
      changeAgain: (screen) =>
        userEvent.type(screen.getByTestId('media-library-move-dialog-new-form-name'), ' 2{Enter}'),
      read: (screen) =>
        failedNames(screen) ??
        `${chosenRows(screen.getByTestId(/^media-library-move-dialog-(root|folder)$/))} ${typedIn(
          screen.getByTestId('media-library-move-dialog-new-form-name'),
        )}`,
      saveButton: (screen) =>
        either(
          screen.getByTestId('media-library-move-dialog-confirm'),
          screen.getByTestId('media-library-move-dialog-retry'),
        ),
      answer: (args) => ({ ...IMAGE, folderId: bodyOf(args, 1)['folderId'] }),
      unsaved: (screen) =>
        offered(screen.getByTestId('media-library-move-dialog-confirm')) ||
        screen.getByTestId('media-library-move-dialog-retry').query() !== null,
      failureTitle: 'The file was not moved',
      rereads: { endpoint: 'listFolders' },
      afterFailure: () => IMAGE.name,
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
    },
  ],
  'features/shared/AssignToScreens.tsx': [
    ...(['playlist', 'schedule', 'layout'] as const).map((kind): DraftSaveCase => ({
      form: 'form',
      name: `the ${kind}s list: assigning to screens`,
      patch: { sends: [ASSIGNED_ID[kind]], movedUnder: HELD_PICK },
      path: `/${kind}s`,
      at: `/${kind}s`,
      element: () => <AssignHost kind={kind} />,
      serve: serveScreenPicker,
      field: (screen) => screen.getByTestId(`${kind}s-assign-picker-option`).first(),
      formRoot: (screen) => screen.getByTestId(`${kind}s-assign-picker`),
      // The search chooses what the picker lists.
      freeWhilePending: ['.tx-shared-picker-search'],
      change: (screen) => screen.getByTestId(`${kind}s-assign-picker-option`).first().click(),
      changeAgain: (screen) => screen.getByTestId(`${kind}s-assign-picker-option`).first().click(),
      // The ticks while the picker is shown; the screens that failed once the result lists them.
      read: (screen) => {
        const failed = screen.container.querySelectorAll('[data-outcome="failed"] .tx-strong');
        if (failed.length > 0) return [...failed].map((name) => name.textContent).join(', ');
        return chosenRows(screen.getByTestId(`${kind}s-assign-picker-option`));
      },
      // "Assign only", until the result replaces the picker with its "Try again".
      saveButton: (screen) =>
        either(
          screen.getByTestId(`${kind}s-assign-picker-alternative`),
          screen.getByTestId(`${kind}s-assign-retry`),
        ),
      answer: (args) => ({ ...DISPLAY, ...bodyOf(args, 1) }),
      unsaved: (screen) =>
        offered(screen.getByTestId(`${kind}s-assign-picker-confirm`)) ||
        screen.getByTestId(`${kind}s-assign-retry`).query() !== null,
      failureTitle: 'No screen was changed. The reason is next to each screen below.',
      rereads: 'host',
      afterFailure: () => DISPLAY.name,
      refreshesPush: true,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      // The result lists the screen as assigned.
      settled: async (screen) => {
        await expect
          .element(screen.getByTestId(`${kind}s-assign-row-${DISPLAY.id}`))
          .toHaveAttribute('data-outcome', 'assigned');
      },
    })),
  ],
  'features/shared/useAssignToScreens.ts': [
    {
      kind: 'playlist' as const,
      testId: 'playlist-editor',
      page: {
        path: '/playlists/:id',
        at: `/playlists/${PLAYLIST.id}`,
        element: () => <PlaylistEditor initial={PLAYLIST} />,
        serve: (held: HeldReads<unknown>) => {
          vi.mocked(api.getPlaylist).mockResolvedValue(PLAYLIST);
          vi.mocked(api.listMedia).mockResolvedValue({
            items: [IMAGE],
            storage: { usedBytes: 0, limitBytes: 1_000_000 },
          });
          vi.mocked(api.listApps).mockResolvedValue([]);
          vi.mocked(api.listTags).mockResolvedValue([]);
          vi.mocked(api.listFolders).mockResolvedValue([]);
          serveScreenPicker(held);
        },
      },
    },
    {
      kind: 'schedule' as const,
      testId: 'schedule',
      page: {
        path: '/schedules/:id',
        at: `/schedules/${SCHEDULE.id}`,
        element: () => <ScheduleEditor initial={SCHEDULE} playlists={PLAYLISTS} />,
        serve: (held: HeldReads<unknown>) => {
          vi.mocked(api.getSchedule).mockResolvedValue(SCHEDULE);
          serveScreenPicker(held);
        },
      },
    },
    {
      kind: 'layout' as const,
      testId: 'layout',
      page: {
        path: '/layouts/:id',
        at: `/layouts/${LAYOUT.id}`,
        element: () => (
          <LayoutEditor initial={LAYOUT} playlists={PLAYLISTS} onPlaylistsReread={hostReread} />
        ),
        serve: (held: HeldReads<unknown>) => {
          vi.mocked(api.getLayout).mockResolvedValue(LAYOUT);
          serveScreenPicker(held);
        },
      },
    },
  ].map(({ kind, testId, page }): DraftSaveCase => ({
    form: 'assign',
    name: `the ${kind} editor: assigning to screens`,
    patch: { sends: [ASSIGNED_ID[kind]], movedUnder: HELD_PICK },
    ...page,
    field: (screen) =>
      either(
        screen.getByTestId(`${testId}-assign-picker-option`).first(),
        screen.getByTestId(`${testId}-assign`),
      ),
    formRoot: (screen) => screen.getByTestId(`${testId}-assign-picker`),
    // Cancel and the menu of the page are not part of this form.
    freeWhilePending: [
      '.tx-shared-picker-search',
      `[data-testid="${testId}-cancel"]`,
      `[data-testid="${testId}-menu"]`,
    ],
    change: async (screen) => {
      await screen.getByTestId(`${testId}-assign`).click();
      await screen.getByTestId(`${testId}-assign-picker-option`).first().click();
    },
    changeAgain: (screen) => screen.getByTestId(`${testId}-assign-picker-option`).first().click(),
    // The ticks while the picker is open; the screens that failed once the card lists them.
    read: (screen) =>
      failedNames(screen) ?? chosenRows(screen.getByTestId(`${testId}-assign-picker-option`)),
    // The picker's button, and "Push this playlist" once the picker has closed.
    saveButton: (screen) =>
      either(
        screen.getByTestId(`${testId}-assign-picker-confirm`),
        screen.getByTestId(`${testId}-assign`),
      ),
    answer: (args) => ({ ...DISPLAY, ...bodyOf(args, 1) }),
    unsaved: (screen) =>
      offered(screen.getByTestId(`${testId}-assign-picker-confirm`)) ||
      failedNames(screen) !== null,
    failureTitle: 'The screen was not assigned',
    rereads: 'push',
    afterFailure: () => DISPLAY.name,
    refreshesPush: true,
    guard: 'pending',
    // The picker closes once the save went through.
    settled: async (screen) => {
      await expect
        .element(screen.getByTestId(`${testId}-assign-picker-option`).first())
        .not.toBeInTheDocument();
    },
    shownAfterSave: () => '',
    leave: leaveByRouter,
  })),
  'features/displays/list/ScreensList.tsx': [
    {
      form: 'assignment',
      name: 'the screens list: assigning a playlist',
      patch: { sends: ['assignedPlaylistId'], movedUnder: HELD_PICK },
      path: '/screens',
      at: '/screens',
      element: () => <ScreensList />,
      serve: (held) => {
        vi.mocked(api.listDisplays).mockResolvedValue([DISPLAY]);
        vi.mocked(api.listSites).mockResolvedValue([SITE]);
        vi.mocked(api.listDisplayStatuses).mockResolvedValue([]);
        vi.mocked(api.listTags).mockResolvedValue([LOBBY_TAG, FOYER_TAG]);
        vi.mocked(api.listPlaylists).mockResolvedValue(PLAYLISTS);
        vi.mocked(api.patchDisplay).mockImplementation(
          (...args) => held.read(...args) as Promise<DisplayDto>,
        );
      },
      field: (screen) =>
        either(
          screen.getByTestId('screens-assign-option').first(),
          screen.getByRole('button', { name: 'Actions for Lobby' }),
        ),
      formRoot: (screen) => screen.getByTestId('screens-assign'),
      freeWhilePending: ['.tx-shared-picker-search'],
      change: async (screen) => {
        await screen.getByRole('button', { name: 'Actions for Lobby' }).click();
        await screen.getByRole('menuitem', { name: 'Assign content' }).click();
        await screen.getByTestId('screens-assign-option').first().click();
      },
      changeAgain: (screen) => screen.getByTestId('screens-assign-option').nth(1).click(),
      read: (screen) => chosenRows(screen.getByTestId('screens-assign-option')),
      saveButton: (screen) => screen.getByTestId('screens-assign-confirm'),
      answer: (args) => ({
        ...DISPLAY,
        assignedPlaylist: { id: bodyOf(args, 1)['assignedPlaylistId'], name: 'Foyer loop' },
      }),
      unsaved: (screen) => offered(screen.getByTestId('screens-assign-confirm')),
      failureTitle: 'The playlist was not assigned',
      rereads: { endpoint: 'listDisplays' },
      refreshesPush: true,
      guard: 'pending',
      pageGuard: false,
      // The picker closes once the save went through.
      settled: async (screen) => {
        await expect
          .element(screen.getByTestId('screens-assign-option').first())
          .not.toBeInTheDocument();
      },
      shownAfterSave: () => '',
      leave: leaveByRouter,
    },
  ],
  'features/media/library/AddToPlaylist.tsx': [false, true].map(
    (fromSelectionBar): DraftSaveCase => ({
      form: 'form',
      name: fromSelectionBar
        ? 'the media library: adding selected files to a playlist'
        : 'the media library: adding a file to a playlist',
      path: '/media',
      at: '/media',
      element: () => <AddToPlaylistHost fromSelection={fromSelectionBar} />,
      serve: (held) => {
        vi.mocked(api.listPlaylists).mockResolvedValue(PLAYLISTS);
        // The playlist is read afresh, then saved whole with the files at the end.
        vi.mocked(api.getPlaylist).mockResolvedValue(PLAYLIST);
        vi.mocked(api.replacePlaylist).mockImplementation(
          (...args) => held.read(...args) as Promise<PlaylistDto>,
        );
      },
      field: (screen) => screen.getByTestId('media-library-playlist-picker-option').first(),
      formRoot: (screen) => screen.getByTestId('media-library-playlist-picker'),
      freeWhilePending: ['.tx-shared-picker-search'],
      change: (screen) =>
        screen.getByTestId('media-library-playlist-picker-option').first().click(),
      changeAgain: (screen) =>
        screen.getByTestId('media-library-playlist-picker-option').nth(1).click(),
      read: (screen) => chosenRows(screen.getByTestId('media-library-playlist-picker-option')),
      saveButton: (screen) => screen.getByTestId('media-library-playlist-picker-confirm'),
      answer: () => PLAYLIST,
      unsaved: (screen) => offered(screen.getByTestId('media-library-playlist-picker-confirm')),
      failureTitle: fromSelectionBar ? 'The files were not added' : 'The file was not added',
      staleTitle: fromSelectionBar
        ? 'The playlist changed while the files were being added'
        : 'The playlist changed while the file was being added',
      rereads: 'host',
      refreshesPush: true,
      guard: 'pending',
      wholeDocument: 'again',
      pageGuard: false,
      leave: leaveByRouter,
    }),
  ),
  'features/media/detail/useAddToPlaylist.tsx': [
    {
      form: 'form',
      name: 'the media details page: adding the file to a playlist',
      path: '/media/:id',
      at: `/media/${IMAGE.id}`,
      element: () => <MediaDetailPage />,
      serve: serveMediaPage,
      field: (screen) =>
        either(
          screen.getByTestId('media-detail-playlist-picker-option').first(),
          screen.getByTestId('media-detail-add-to-playlist'),
        ),
      formRoot: (screen) => screen.getByTestId('media-detail-playlist-picker'),
      freeWhilePending: ['.tx-shared-picker-search', '[data-testid="media-detail-cancel"]'],
      change: async (screen) => {
        await screen.getByTestId('media-detail-add-to-playlist').click();
        await screen.getByTestId('media-detail-playlist-picker-option').first().click();
      },
      changeAgain: (screen) =>
        screen.getByTestId('media-detail-playlist-picker-option').nth(1).click(),
      read: (screen) => chosenRows(screen.getByTestId('media-detail-playlist-picker-option')),
      saveButton: (screen) => screen.getByTestId('media-detail-playlist-picker-confirm'),
      answer: () => PLAYLIST,
      unsaved: (screen) => offered(screen.getByTestId('media-detail-playlist-picker-confirm')),
      failureTitle: 'The file was not added',
      rereads: { endpoint: 'getMediaUsage' },
      refreshesPush: true,
      guard: 'pending',
      wholeDocument: 'again',
      // The picker closes once the save went through.
      settled: async (screen) => {
        await expect
          .element(screen.getByTestId('media-detail-playlist-picker-option').first())
          .not.toBeInTheDocument();
      },
      shownAfterSave: () => '',
      leave: leaveByRouter,
    },
  ],
  'features/webPages/AddWebPageDialog.tsx': [
    {
      form: 'form',
      name: 'Add web page',
      path: '/media/web-pages',
      at: '/media/web-pages',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <AddWebPageDialog
              open={open}
              onClose={onClose}
              onAdded={() => undefined}
              onReread={hostReread}
              images={WEB_PAGE_IMAGES}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.createWebPage).mockImplementation(
          (...args) => held.read(...args) as Promise<WebPageDto>,
        );
      },
      field: (screen) => screen.getByTestId('web-page-name'),
      formRoot: (screen) => screen.getByTestId('web-pages-add-dialog'),
      change: async (screen) => {
        await screen.getByTestId('web-page-url').fill('https://board.example.org/');
        await screen.getByTestId('web-page-name').fill('Sales board');
      },
      changeAgain: (screen) => userEvent.type(screen.getByTestId('web-page-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('web-page-name')),
      saveButton: (screen) => screen.getByTestId('web-pages-add-submit'),
      // The answer of `POST /api/web-pages`: a new web page with the name that was sent.
      answer: (args) => ({ ...webPage(30), name: bodyOf(args, 0)['name'] }),
      unsaved: (screen) => differs(screen.getByTestId('web-page-name'), ''),
      failureTitle: 'The web page was not added',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      // The dialog closes once the web page was added.
      settled: async (screen) => {
        await expect.element(screen.getByTestId('web-page-name')).not.toBeInTheDocument();
      },
    },
  ],
  'features/webPages/EditWebPageDialog.tsx': [
    {
      form: 'form',
      name: 'Edit web page',
      patch: {
        sends: ['name'],
        other: {
          change: (screen) => screen.getByTestId('web-page-width').fill('1280'),
          sends: ['pageWidthPx'],
        },
        movedUnder: HELD_AT_OPENING,
      },
      path: '/media/web-pages',
      at: '/media/web-pages',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <EditWebPageDialog
              page={open ? webPage(5) : null}
              onClose={onClose}
              onSaved={() => undefined}
              onReread={hostReread}
              images={WEB_PAGE_IMAGES}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.patchWebPage).mockImplementation(
          (...args) => held.read(...args) as Promise<WebPageDto>,
        );
      },
      field: (screen) => screen.getByTestId('web-page-name'),
      formRoot: (screen) => screen.getByTestId('web-pages-edit-dialog'),
      change: (screen) => screen.getByTestId('web-page-name').fill('Sales board'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('web-page-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('web-page-name')),
      saveButton: (screen) => screen.getByTestId('web-pages-edit-submit'),
      // The answer of `PATCH /api/web-pages/:id`: the web page with the name that was sent.
      answer: (args) => ({ ...webPage(5), name: bodyOf(args, 1)['name'] }),
      // Save is offered exactly while the form differs from the web page it opened with.
      unsaved: (screen) => offered(screen.getByTestId('web-pages-edit-submit')),
      failureTitle: 'The web page was not saved',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      // The dialog closes once the change was saved.
      settled: async (screen) => {
        await expect.element(screen.getByTestId('web-page-name')).not.toBeInTheDocument();
      },
    },
  ],
  // ---- wayfinding maps (CMS-116) ----
  'features/wayfinding/CreateMapDialog.tsx': [
    {
      form: 'form',
      name: 'Create wayfinding map',
      path: '/apps/wayfinding',
      at: '/apps/wayfinding',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <CreateMapDialog
              open={open}
              onClose={onClose}
              onReread={hostReread}
              sites={WAYFINDING_SITES}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.createWayfindingMap).mockImplementation(
          (...args) => held.read(...args) as Promise<WayfindingMapDto>,
        );
      },
      field: (screen) => screen.getByTestId('wayfinding-create-name'),
      formRoot: (screen) => screen.getByTestId('wayfinding-create-dialog'),
      change: async (screen) => {
        await screen.getByTestId('wayfinding-create-name').fill('North campus');
        await screen.getByTestId('wayfinding-create-title').fill('North campus');
      },
      changeAgain: (screen) => userEvent.type(screen.getByTestId('wayfinding-create-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('wayfinding-create-name')),
      saveButton: (screen) => screen.getByTestId('wayfinding-create-submit'),
      // The answer of `POST /api/wayfinding/maps`: a new map with the name that was sent.
      answer: (args) => wayfindingMap(9, { name: String(bodyOf(args, 0)['name']) }),
      unsaved: (screen) => differs(screen.getByTestId('wayfinding-create-name'), ''),
      failureTitle: 'The map was not created',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      // The new map's page opens.
      settled: async (screen) => {
        await expect
          .element(screen.getByText(`Landed on /apps/wayfinding/${wayfindingMap(9).id}`))
          .toBeVisible();
      },
    },
  ],
  'features/wayfinding/AddWayfindingAppDialog.tsx': [
    {
      form: 'form',
      name: 'Add Wayfinding app',
      path: '/apps/wayfinding',
      at: '/apps/wayfinding',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <AddWayfindingAppDialog
              open={open}
              onClose={onClose}
              onAdded={() => undefined}
              onReread={hostReread}
              maps={WAYFINDING_APP_MAPS}
              onRereadMaps={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        serveWayfindingApp();
        vi.mocked(api.createWayfindingApp).mockImplementation(
          (...args) => held.read(...args) as Promise<WayfindingAppDto>,
        );
      },
      field: (screen) => screen.getByTestId('wayfinding-app-name'),
      formRoot: (screen) => screen.getByTestId('wayfinding-app-add-dialog'),
      // A body the form's own checks let through: a name, a published map and a place.
      change: async (screen) => {
        await screen.getByTestId('wayfinding-app-name').fill('Lobby map');
        await screen.getByTestId('wayfinding-app-map').selectOptions(WID(101));
        await expect.element(screen.getByTestId('wayfinding-app-place')).not.toBeDisabled();
        await screen.getByTestId('wayfinding-app-place').selectOptions('kiosk');
      },
      changeAgain: (screen) => userEvent.type(screen.getByTestId('wayfinding-app-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('wayfinding-app-name')),
      saveButton: (screen) => screen.getByTestId('wayfinding-app-add-submit'),
      // The answer of `POST /api/wayfinding/apps`: a new app with the name that was sent.
      answer: (args) => wayfindingApp(9, { name: String(bodyOf(args, 0)['name']) }),
      unsaved: (screen) => differs(screen.getByTestId('wayfinding-app-name'), ''),
      failureTitle: 'The Wayfinding app was not added',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      // The dialog closes once the app was added.
      settled: async (screen) => {
        await expect.element(screen.getByTestId('wayfinding-app-name')).not.toBeInTheDocument();
      },
    },
  ],
  'features/wayfinding/EditWayfindingAppDialog.tsx': [
    {
      form: 'form',
      name: 'Edit Wayfinding app',
      patch: {
        sends: ['name'],
        other: {
          change: (screen) => screen.getByTestId('wayfinding-app-degrees').fill('180'),
          sends: ['facingDegrees'],
        },
        movedUnder: HELD_AT_OPENING,
      },
      path: '/apps/wayfinding',
      at: '/apps/wayfinding',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <EditWayfindingAppDialog
              app={open ? wayfindingApp(5, { mapId: WID(101), hereRef: 'kiosk' }) : null}
              onClose={onClose}
              onSaved={() => undefined}
              onReread={hostReread}
              maps={WAYFINDING_APP_MAPS}
              onRereadMaps={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        serveWayfindingApp();
        vi.mocked(api.patchWayfindingApp).mockImplementation(
          (...args) => held.read(...args) as Promise<WayfindingAppDto>,
        );
      },
      field: (screen) => screen.getByTestId('wayfinding-app-name'),
      formRoot: (screen) => screen.getByTestId('wayfinding-app-edit-dialog'),
      change: (screen) => screen.getByTestId('wayfinding-app-name').fill('Lift lobby'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('wayfinding-app-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('wayfinding-app-name')),
      saveButton: (screen) => screen.getByTestId('wayfinding-app-edit-submit'),
      // The answer of `PATCH /api/wayfinding/apps/:id`: the app with the name that was sent.
      answer: (args) => ({
        ...wayfindingApp(5, { mapId: WID(101), hereRef: 'kiosk' }),
        name: String(bodyOf(args, 1)['name']),
      }),
      // Save is offered exactly while the form differs from the app it opened with.
      unsaved: (screen) => offered(screen.getByTestId('wayfinding-app-edit-submit')),
      failureTitle: 'The Wayfinding app was not saved',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      // The dialog closes once the change was saved.
      settled: async (screen) => {
        await expect.element(screen.getByTestId('wayfinding-app-name')).not.toBeInTheDocument();
      },
    },
  ],
  'features/wayfinding/MapDetailsDialog.tsx': [
    {
      form: 'form',
      name: 'Edit wayfinding map details',
      patch: {
        sends: ['name'],
        other: {
          change: (screen) => screen.getByTestId('wayfinding-details-title').fill('Open day map'),
          sends: ['publicTitle'],
        },
        movedUnder: HELD_AT_OPENING,
      },
      path: '/apps/wayfinding/:id',
      at: `/apps/wayfinding/${wayfindingMap(1).id}`,
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <MapDetailsDialog
              map={open ? wayfindingMap(1) : null}
              titleEditable
              sites={WAYFINDING_SITES}
              onClose={onClose}
              onSaved={() => undefined}
              onReread={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.patchWayfindingMap).mockImplementation(
          (...args) => held.read(...args) as Promise<WayfindingMapDto>,
        );
      },
      field: (screen) => screen.getByTestId('wayfinding-details-name'),
      formRoot: (screen) => screen.getByTestId('wayfinding-details-dialog'),
      change: (screen) => screen.getByTestId('wayfinding-details-name').fill('South campus'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('wayfinding-details-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('wayfinding-details-name')),
      saveButton: (screen) => screen.getByTestId('wayfinding-details-submit'),
      // The answer of `PATCH /api/wayfinding/maps/:id`: the map with what was sent.
      answer: (args) => ({ ...wayfindingMap(1), ...bodyOf(args, 1) }),
      // Save is offered exactly while the form differs from the map it opened with.
      unsaved: (screen) => offered(screen.getByTestId('wayfinding-details-submit')),
      failureTitle: 'The map was not saved',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect.element(screen.getByTestId('wayfinding-details-name')).not.toBeInTheDocument();
      },
    },
  ],
  'features/wayfinding/ImportMapDialog.tsx': [
    {
      form: 'form',
      name: 'Import a wayfinding map file',
      path: '/apps/wayfinding/:id',
      at: `/apps/wayfinding/${wayfindingMap(1).id}`,
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <ImportMapDialog
              map={open ? wayfindingMap(1) : null}
              onClose={onClose}
              onImported={() => undefined}
              onReread={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.importWayfindingVersion).mockImplementation(
          (...args) => held.read(...args) as Promise<WayfindingVersionDto>,
        );
      },
      field: (screen) => screen.getByTestId('wayfinding-import-file'),
      formRoot: (screen) => screen.getByTestId('wayfinding-import-dialog'),
      // A file picked and checked in the browser: Import is offered once the check has passed.
      change: async (screen) => {
        await userEvent.upload(
          screen.getByTestId('wayfinding-import-file'),
          new File([JSON.stringify(inventedMap())], 'yard.json', { type: 'application/json' }),
        );
        await expect.element(screen.getByTestId('wayfinding-import-summary')).toBeVisible();
      },
      changeAgain: (screen) =>
        userEvent.upload(
          screen.getByTestId('wayfinding-import-file'),
          new File(['{}'], 'other.json', { type: 'application/json' }),
        ),
      read: (screen) => screen.getByTestId('wayfinding-import-result').query()?.textContent ?? '',
      saveButton: (screen) => screen.getByTestId('wayfinding-import-submit'),
      // The answer of `POST /api/wayfinding/maps/:id/versions`: the new draft.
      answer: () => wayfindingVersion(5),
      unsaved: (screen) => screen.getByTestId('wayfinding-import-summary').query() !== null,
      failureTitle: 'The map was not imported',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect.element(screen.getByTestId('wayfinding-import-file')).not.toBeInTheDocument();
      },
    },
  ],
  'features/wayfinding/PlaceEditor.tsx': [
    {
      form: 'form',
      name: 'Edit the places of a wayfinding map',
      path: '/apps/wayfinding/:id/places',
      at: `/apps/wayfinding/${WID(101)}/places`,
      // The page edits only while wayfinding is on for the organisation.
      element: () => (
        <AuthenticatedProvider
          session={sessionFor('owner', {
            features: {
              webPages: false,
              wayfinding: true,
              directory: true,
              manifestV8: true,
              manifestV9: false,
            },
          })}
        >
          <WayfindingPlacesPage />
        </AuthenticatedProvider>
      ),
      serve: (held) => {
        serveWayfindingApp();
        vi.mocked(api.getWayfindingMap).mockResolvedValue(wayfindingMap(1));
        vi.mocked(api.listWayfindingVersions).mockResolvedValue([wayfindingVersion(1)]);
        vi.mocked(api.listWayfindingApps).mockResolvedValue([]);
        vi.mocked(api.importWayfindingVersion).mockImplementation(
          (...args) => held.read(...args) as Promise<WayfindingVersionDto>,
        );
      },
      // The fields show once a place is chosen in the list.
      field: (screen) => screen.getByTestId('places-search'),
      formRoot: (screen) => screen.getByTestId('place-fields'),
      change: async (screen) => {
        await screen.getByRole('button', { name: /Visitor kiosk/ }).click();
        await screen.getByTestId('place-name').fill('Help desk');
      },
      changeAgain: (screen) => userEvent.type(screen.getByTestId('place-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('place-name')),
      saveButton: (screen) => screen.getByTestId('places-save'),
      // The answer of `POST /api/wayfinding/maps/:id/versions`: the new draft.
      answer: () => wayfindingVersion(5),
      unsaved: (screen) => screen.getByTestId('places-changes').query() !== null,
      failureTitle: 'The changes were not saved',
      rereads: { endpoint: 'listWayfindingVersions' },
      refreshesPush: false,
      guard: 'unsaved',
      // The map's page opens, where an Admin publishes the draft.
      settled: async (screen) => {
        await expect
          .element(screen.getByText(`Landed on /apps/wayfinding/${WID(101)}`))
          .toBeVisible();
      },
    },
  ],
  'features/wayfinding/PlaceListDialog.tsx': [
    {
      form: 'form',
      name: 'Update a map’s places from a list',
      path: '/apps/wayfinding/:id',
      at: `/apps/wayfinding/${wayfindingMap(1).id}`,
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <PlaceListDialog
              map={wayfindingMap(1)}
              base={
                open ? { checked: checkForEditing(inventedMap()).checked, versionsSeen: 1 } : null
              }
              onClose={onClose}
              onSaved={() => undefined}
              onReread={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.importWayfindingVersion).mockImplementation(
          (...args) => held.read(...args) as Promise<WayfindingVersionDto>,
        );
      },
      field: (screen) => screen.getByTestId('wayfinding-place-list-file'),
      formRoot: (screen) => screen.getByTestId('wayfinding-place-list-dialog'),
      // A list picked and read in the browser: Save is offered once a row changes a place.
      change: async (screen) => {
        await userEvent.upload(
          screen.getByTestId('wayfinding-place-list-file'),
          new File(['Reference,Name\nkiosk,Welcome desk\n'], 'a.csv', { type: 'text/csv' }),
        );
        await expect.element(screen.getByTestId('wayfinding-place-list-summary')).toBeVisible();
      },
      changeAgain: (screen) =>
        userEvent.upload(
          screen.getByTestId('wayfinding-place-list-file'),
          new File(['Reference,Name\n'], 'other.csv', { type: 'text/csv' }),
        ),
      read: (screen) =>
        screen.getByTestId('wayfinding-place-list-result').query()?.textContent ?? '',
      saveButton: (screen) => screen.getByTestId('wayfinding-place-list-submit'),
      // The answer of `POST /api/wayfinding/maps/:id/versions`: the new draft.
      answer: () => wayfindingVersion(5),
      unsaved: (screen) => screen.getByTestId('wayfinding-place-list-summary').query() !== null,
      failureTitle: 'The list was not saved',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect
          .element(screen.getByTestId('wayfinding-place-list-file'))
          .not.toBeInTheDocument();
      },
    },
  ],
  'features/wayfinding/PublishMapDialog.tsx': [
    {
      form: 'form',
      name: 'Publish a wayfinding map',
      path: '/apps/wayfinding/:id',
      at: `/apps/wayfinding/${wayfindingMap(1).id}`,
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <PublishMapDialog
              nowPublishedAt={null}
              lastSeen={null}
              map={wayfindingMap(1)}
              target={open ? { version: wayfindingVersion(1), checked: inventedPreview() } : null}
              links={[]}
              zone="Australia/Sydney"
              onClose={onClose}
              onPublished={() => undefined}
              onStale={() => undefined}
              onReread={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.listWayfindingApps).mockResolvedValue([]);
        vi.mocked(api.listWayfindingClosures).mockResolvedValue({ items: [], startRefs: [] });
        vi.mocked(api.publishWayfindingMap).mockImplementation(
          (...args) => held.read(...args) as Promise<WayfindingMapDto>,
        );
      },
      field: (screen) => screen.getByTestId('wayfinding-publish-confirm'),
      formRoot: (screen) => screen.getByTestId('wayfinding-publish-dialog'),
      // The confirmation of W4, ticked. A first publish also asks for each way free of steps, and
      // whether the ways were walked, and that answer is not sent.
      change: async (screen) => {
        await screen.getByRole('checkbox', { name: /^1\. Path between/ }).click();
        await screen.getByTestId('wayfinding-publish-walked').click();
        await screen.getByTestId('wayfinding-publish-confirm').click();
      },
      changeAgain: (screen) => screen.getByTestId('wayfinding-publish-confirm').click(),
      read: (screen) => {
        const box = screen.getByTestId('wayfinding-publish-confirm').query();
        return box instanceof HTMLInputElement ? String(box.checked) : '';
      },
      saveButton: (screen) => screen.getByTestId('wayfinding-publish-submit'),
      // The answer of `POST /api/wayfinding/maps/:id/publish`: the map, now published.
      answer: () => wayfindingMap(1, { publishedVersionId: wayfindingVersion(1).id }),
      unsaved: (screen) => {
        const box = screen.getByTestId('wayfinding-publish-confirm').query();
        return box instanceof HTMLInputElement && box.checked;
      },
      failureTitle: 'The map was not published',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect
          .element(screen.getByTestId('wayfinding-publish-confirm'))
          .not.toBeInTheDocument();
      },
    },
  ],
  'features/wayfinding/CreateLinkDialog.tsx': [
    {
      form: 'form',
      name: 'Make a wayfinding map link',
      path: '/apps/wayfinding/:id',
      at: `/apps/wayfinding/${wayfindingMap(1).id}`,
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <CreateLinkDialog
              map={open ? wayfindingMap(1) : null}
              places={inventedPreview().preview.places}
              onClose={onClose}
              onCreated={() => undefined}
              onReread={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.createWayfindingLink).mockImplementation(
          (...args) => held.read(...args) as Promise<WayfindingLinkDto>,
        );
      },
      field: (screen) => screen.getByTestId('wayfinding-link-label'),
      formRoot: (screen) => screen.getByTestId('wayfinding-link-dialog'),
      change: (screen) => screen.getByTestId('wayfinding-link-label').fill('Gate 3 sign'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('wayfinding-link-label'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('wayfinding-link-label')),
      saveButton: (screen) => screen.getByTestId('wayfinding-link-submit'),
      // The answer of `POST /api/wayfinding/maps/:id/links`: the link with the label sent.
      answer: (args) => wayfindingLink(5, { label: String(bodyOf(args, 1)['label']) }),
      unsaved: (screen) => differs(screen.getByTestId('wayfinding-link-label'), ''),
      failureTitle: 'The link was not made',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect.element(screen.getByTestId('wayfinding-link-label')).not.toBeInTheDocument();
      },
    },
  ],
  'features/wayfinding/AddClosureDialog.tsx': [
    {
      form: 'form',
      name: 'Close part of a wayfinding map',
      path: '/apps/wayfinding/:id',
      at: `/apps/wayfinding/${wayfindingMap(1).id}`,
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <AddClosureDialog
              map={open ? wayfindingMap(1, { publishedVersionId: WID(201) }) : null}
              choices={HALL}
              closures={[]}
              zone="Australia/Sydney"
              zoneOfSite
              onClose={onClose}
              onAdded={() => undefined}
              onReread={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.listWayfindingClosures).mockResolvedValue({ items: [], startRefs: [] });
        vi.mocked(api.createWayfindingClosure).mockImplementation(
          (...args) => held.read(...args) as Promise<WayfindingClosureDto>,
        );
      },
      field: (screen) => screen.getByTestId('wayfinding-closure-reason'),
      formRoot: (screen) => screen.getByTestId('wayfinding-closure-dialog'),
      // The whole journey to the save: what, why, until when, what it does, and the confirmation.
      change: async (screen) => {
        await screen.getByTestId('wayfinding-closure-item-connector:lift').click();
        await screen.getByTestId('wayfinding-closure-reason').selectOptions('works');
        await screen.getByTestId('wayfinding-closure-until').fill(`${NEXT_YEAR}-01-10T09:00`);
        await screen.getByTestId('wayfinding-closure-submit').click();
        await screen.getByTestId('wayfinding-closure-confirm').click();
      },
      changeAgain: (screen) =>
        screen.getByTestId('wayfinding-closure-reason').selectOptions('cleaning'),
      read: (screen) => valueOf(screen.getByTestId('wayfinding-closure-reason')),
      saveButton: (screen) => screen.getByTestId('wayfinding-closure-submit'),
      // The answer of `POST /api/wayfinding/maps/:id/closures`: the closure as sent.
      answer: (args) => {
        expect(bodyOf(args, 1)).toEqual({
          versionId: WID(201),
          pathRefs: [],
          connectorRefs: ['lift'],
          reason: 'works',
          startsAt: null,
          endsAt: `${NEXT_YEAR}-01-09T22:00:00.000Z`,
          confirmsCutOff: true,
        });
        return wayfindingClosure(1, { reason: 'works' });
      },
      unsaved: (screen) => valueOf(screen.getByTestId('wayfinding-closure-reason')) !== '',
      failureTitle: 'Nothing was closed',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect
          .element(screen.getByTestId('wayfinding-closure-reason'))
          .not.toBeInTheDocument();
      },
    },
  ],
  'features/wayfinding/EndClosureDialog.tsx': [
    {
      form: 'form',
      name: 'End a wayfinding map closure',
      path: '/apps/wayfinding/:id',
      at: `/apps/wayfinding/${wayfindingMap(1).id}`,
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <EndClosureDialog
              closure={open ? wayfindingClosure(1) : null}
              map={HALL.data}
              published
              closures={[]}
              zone="Australia/Sydney"
              onClose={onClose}
              onEnded={hostReread}
              returnFocus="opener"
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.clearWayfindingClosure).mockImplementation(
          (...args) => held.read(...args) as Promise<WayfindingClosureDto>,
        );
      },
      field: (screen) => screen.getByTestId('wayfinding-end-closure-confirm'),
      formRoot: (screen) => screen.getByTestId('wayfinding-end-closure-dialog'),
      // Nothing is typed: the one press is the change and the save.
      sentByChange: true,
      change: (screen) => screen.getByTestId('wayfinding-end-closure-confirm').click(),
      changeAgain: (screen) => screen.getByTestId('wayfinding-end-closure-confirm').click(),
      read: () => 'North lift',
      saveButton: (screen) => screen.getByTestId('wayfinding-end-closure-confirm'),
      answer: () => wayfindingClosure(1, { state: 'ended' }),
      unsaved: (screen) => screen.getByText('The closure was not ended').query() !== null,
      failureTitle: 'The closure was not ended',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect
          .element(screen.getByTestId('wayfinding-end-closure-confirm'))
          .not.toBeInTheDocument();
      },
    },
  ],
  'features/wayfinding/EndAllClosuresDialog.tsx': [
    {
      form: 'form',
      name: 'End all closures of a wayfinding map',
      path: '/apps/wayfinding/:id',
      at: `/apps/wayfinding/${wayfindingMap(1).id}`,
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <EndAllClosuresDialog
              closures={open ? ONE_CLOSURE : null}
              map={HALL.data}
              published
              onClose={onClose}
              onEnded={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.clearWayfindingClosure).mockImplementation(
          (...args) => held.read(...args) as Promise<WayfindingClosureDto>,
        );
      },
      field: (screen) => screen.getByTestId('wayfinding-end-all-closures-confirm'),
      formRoot: (screen) => screen.getByTestId('wayfinding-end-all-closures-dialog'),
      // Nothing is typed: the one press is the change and the save.
      sentByChange: true,
      change: (screen) => screen.getByTestId('wayfinding-end-all-closures-confirm').click(),
      changeAgain: (screen) => screen.getByTestId('wayfinding-end-all-closures-confirm').click(),
      read: () => 'North lift',
      saveButton: (screen) => screen.getByTestId('wayfinding-end-all-closures-confirm'),
      answer: () => wayfindingClosure(1, { state: 'ended' }),
      unsaved: (screen) => screen.getByText('The closure was not ended').query() !== null,
      failureTitle: 'The closure was not ended',
      afterFailure: () => 'North lift',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect
          .element(screen.getByTestId('wayfinding-end-all-closures-confirm'))
          .not.toBeInTheDocument();
      },
    },
  ],
  'features/users/NameDialog.tsx': [
    {
      form: 'form',
      name: 'the people page: correcting a name',
      patch: { sends: ['displayName'], movedUnder: HELD_AT_OPENING },
      path: '/users',
      at: '/users',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <NameDialog
              member={open ? EDDIE : null}
              members={[EDDIE]}
              invites={[]}
              onClose={onClose}
              onChanged={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.patchMember).mockImplementation(
          (...args) => held.read(...args) as Promise<MemberChangeResponse>,
        );
      },
      field: (screen) => screen.getByTestId('users-name-input'),
      formRoot: (screen) => screen.getByTestId('users-name-dialog'),
      change: (screen) => screen.getByTestId('users-name-input').fill('Edward Editor'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('users-name-input'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('users-name-input')),
      saveButton: (screen) => screen.getByTestId('users-name-save'),
      answer: memberChanged,
      unsaved: (screen) => differs(screen.getByTestId('users-name-input'), 'Eddie Editor'),
      failureTitle: 'The name was not changed',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      // The dialog closes once the name was changed.
      settled: async (screen) => {
        await expect.element(screen.getByTestId('users-name-input')).not.toBeInTheDocument();
      },
    },
  ],
  'features/users/RoleDialog.tsx': [
    {
      form: 'form',
      name: 'the people page: changing a role',
      patch: { sends: ['role'], movedUnder: HELD_AT_OPENING },
      path: '/users',
      at: '/users',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <RoleDialog
              member={open ? EDDIE : null}
              actorRole="owner"
              invites={[]}
              onClose={onClose}
              onChanged={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.patchMember).mockImplementation(
          (...args) => held.read(...args) as Promise<MemberChangeResponse>,
        );
      },
      field: (screen) => screen.getByRole('radio', { name: 'Admin', exact: true }),
      formRoot: (screen) => screen.getByTestId('users-role-dialog'),
      change: (screen) => screen.getByTestId('users-role-admin').click(),
      changeAgain: (screen) => screen.getByTestId('users-role-viewer').click(),
      read: (screen) => chosenRole(screen, 'users-role-'),
      saveButton: (screen) => screen.getByTestId('users-role-save'),
      answer: memberChanged,
      unsaved: (screen) => !['', 'editor'].includes(chosenRole(screen, 'users-role-')),
      failureTitle: 'The role was not changed',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect.element(screen.getByTestId('users-role-save')).not.toBeInTheDocument();
      },
    },
  ],
  'features/users/InviteDialog.tsx': [
    {
      form: 'form',
      name: 'the people page: inviting a person',
      path: '/users',
      at: '/users',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <InviteDialog
              open={open}
              actorRole="owner"
              members={[EDDIE]}
              invites={[]}
              onClose={onClose}
              onSaved={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.createInvite).mockImplementation(
          (...args) => held.read(...args) as Promise<InviteDto>,
        );
      },
      field: (screen) => screen.getByTestId('users-invite-name'),
      formRoot: (screen) => screen.getByTestId('users-invite-dialog'),
      change: async (screen) => {
        await screen.getByTestId('users-invite-name').fill('Ivy Invited');
        await screen.getByTestId('users-invite-email').fill('ivy@example.com');
      },
      changeAgain: (screen) => userEvent.type(screen.getByTestId('users-invite-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('users-invite-name')),
      saveButton: (screen) => screen.getByTestId('users-invite-submit'),
      // The answer of `POST /api/invites`: the invite as it was sent.
      answer: (args): InviteDto => ({
        id: ID(61),
        name: String(bodyOf(args, 0)['name']),
        email: String(bodyOf(args, 0)['email']),
        role: 'viewer',
        invitedBy: ID(1),
        createdAt: T,
        expiresAt: T,
      }),
      unsaved: (screen) => differs(screen.getByTestId('users-invite-name'), ''),
      failureTitle: 'The invite was not saved',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect.element(screen.getByTestId('users-invite-name')).not.toBeInTheDocument();
      },
    },
  ],
  'features/settings/TagFormDialog.tsx': [
    {
      form: 'form',
      name: 'the tags page: creating a tag',
      path: '/settings/tags',
      at: '/settings/tags',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <TagFormDialog
              target={open ? { mode: 'create', scope: 'media' } : null}
              tags={[MEDIA_TAG]}
              onClose={onClose}
              onSaved={noop}
              onReread={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.createTag).mockImplementation(
          (...args) => held.read(...args) as Promise<TagDto>,
        );
      },
      field: (screen) => screen.getByTestId('settings-tag-form-name'),
      formRoot: (screen) => screen.getByTestId('settings-tag-form'),
      change: (screen) => screen.getByTestId('settings-tag-form-name').fill('Winter'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('settings-tag-form-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('settings-tag-form-name')),
      saveButton: (screen) => screen.getByTestId('settings-tag-form-save'),
      // The answer of `POST /api/tags`: a new media tag with the name that was sent.
      answer: (args): TagDto => ({
        ...MEDIA_TAG,
        id: ID(62),
        name: String(bodyOf(args, 0)['name']),
      }),
      unsaved: (screen) => differs(screen.getByTestId('settings-tag-form-name'), ''),
      // A 409 `conflict` is a name taken in the scope: it is said at the field.
      failureTitle: 'Another media tag already has this name. Choose a different name.',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect.element(screen.getByTestId('settings-tag-form')).not.toBeInTheDocument();
      },
    },
    {
      form: 'form',
      name: 'the tags page: editing a tag',
      path: '/settings/tags',
      at: '/settings/tags',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <TagFormDialog
              target={open ? { mode: 'edit', tag: MEDIA_TAG, focus: 'name' } : null}
              tags={[MEDIA_TAG]}
              onClose={onClose}
              onSaved={noop}
              onReread={hostReread}
            />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.patchTag).mockImplementation(
          (...args) => held.read(...args) as Promise<TagDto>,
        );
      },
      field: (screen) => screen.getByTestId('settings-tag-form-name'),
      formRoot: (screen) => screen.getByTestId('settings-tag-form'),
      change: (screen) => screen.getByTestId('settings-tag-form-name').fill('Winter'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('settings-tag-form-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('settings-tag-form-name')),
      saveButton: (screen) => screen.getByTestId('settings-tag-form-save'),
      // The answer of `PATCH /api/tags/:id`: the tag with the patch applied.
      answer: (args): TagDto => ({ ...MEDIA_TAG, ...bodyOf(args, 1) }),
      // "Save tag" is offered while the name or the colour differs from the tag's.
      unsaved: (screen) => offered(screen.getByTestId('settings-tag-form-save')),
      // A 409 `conflict` is a name taken in the scope: it is said at the field.
      failureTitle: 'Another media tag already has this name. Choose a different name.',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect.element(screen.getByTestId('settings-tag-form')).not.toBeInTheDocument();
      },
      patch: {
        sends: ['name'],
        other: {
          change: (screen) => screen.getByTestId('settings-tag-form-colours-red').click(),
          sends: ['colour'],
        },
        movedUnder: HELD_AT_OPENING,
      },
    },
  ],
  'features/settings/AddAlertAddressDialog.tsx': [
    {
      form: 'form',
      name: 'the alerts page: adding an address',
      path: '/settings/alerts',
      at: '/settings/alerts',
      element: () => (
        <Opened
          dialog={(open, onClose) => (
            <AddAlertAddressDialog open={open} onClose={onClose} onSaved={hostReread} />
          )}
        />
      ),
      serve: (held) => {
        vi.mocked(api.addAlertRecipient).mockImplementation(
          (...args) => held.read(...args) as Promise<AlertRecipientDto>,
        );
      },
      field: (screen) => screen.getByTestId('settings-alerts-add-email'),
      formRoot: (screen) => screen.getByTestId('settings-alerts-add-dialog'),
      change: (screen) => screen.getByTestId('settings-alerts-add-email').fill('desk@example.com'),
      changeAgain: (screen) => userEvent.type(screen.getByTestId('settings-alerts-add-email'), 'x'),
      read: (screen) => typedIn(screen.getByTestId('settings-alerts-add-email')),
      saveButton: (screen) => screen.getByTestId('settings-alerts-add-submit'),
      // The answer of `POST /api/alert-recipients`: the address, waiting for its owner.
      answer: (args): AlertRecipientDto => ({
        id: ID(63),
        email: String(args[0]),
        status: 'waiting',
        createdAt: T,
      }),
      unsaved: (screen) => differs(screen.getByTestId('settings-alerts-add-email'), ''),
      failureTitle: 'The address was not added',
      rereads: 'host',
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect
          .element(screen.getByTestId('settings-alerts-add-email'))
          .not.toBeInTheDocument();
      },
    },
  ],
  'features/media/library/FolderDialogs.tsx': [
    {
      form: 'form',
      name: 'the media library: renaming a folder',
      path: '/media',
      at: '/media',
      element: () => <RenameFolderHost />,
      serve: (held) => {
        vi.mocked(api.listFolders).mockResolvedValue([MENUS]);
        vi.mocked(api.renameFolder).mockImplementation(
          (...args) => held.read(...args) as Promise<FolderDto>,
        );
      },
      field: (screen) => screen.getByTestId('media-library-folder-name'),
      formRoot: (screen) => screen.getByRole('dialog', { name: 'Rename folder' }),
      change: (screen) => screen.getByTestId('media-library-folder-name').fill('Menus 2027'),
      changeAgain: (screen) =>
        userEvent.type(screen.getByTestId('media-library-folder-name'), ' 2'),
      read: (screen) => typedIn(screen.getByTestId('media-library-folder-name')),
      saveButton: (screen) => screen.getByTestId('media-library-folder-save'),
      // The answer of `PATCH /api/folders/:id`: the folder with the name that was sent.
      answer: (args): FolderDto => ({ ...MENUS, name: String(bodyOf(args, 1)['name']) }),
      // The name is the folder's one field: there is no other field for a second tab to change.
      patch: { sends: ['name'], movedUnder: HELD_AT_OPENING },
      unsaved: (screen) => differs(screen.getByTestId('media-library-folder-name'), 'Menus'),
      failureTitle: 'The folder was not renamed',
      rereads: { endpoint: 'listFolders' },
      refreshesPush: false,
      guard: 'pending',
      pageGuard: false,
      leave: leaveByRouter,
      settled: async (screen) => {
        await expect
          .element(screen.getByTestId('media-library-folder-name'))
          .not.toBeInTheDocument();
      },
    },
  ],
};

/**
 * BEH-1 of the group E review, the checks on Save. The media details page and the app editor
 * check only the fields the person changed, so a stored value their checks would refuse (a name
 * longer than a name may be, kept from a long file name) stands in the form untouched. Someone
 * else then changes that field: the person's own change must still be checked and sent alone.
 * Checked against `saved` instead of `form.editedFrom()`, the untouched field counts as changed
 * and is refused, and nothing is sent.
 */
export interface UntouchedCheckCase {
  /** The row, opened on an object whose name its checks would refuse if it were typed. */
  readonly row: DraftSaveCase;
  /** From now on the row's re-read answers the object with a name someone else saved. */
  readonly moved: () => void;
  /** A change of another field, as a person makes it, and the keys its save sends. */
  readonly change: (screen: RenderResult) => Promise<void>;
  readonly sends: readonly string[];
}

/** Longer than `ABSOLUTE.maxNameLength`, as a file name may be (`maxOriginalNameLength`). */
const LONG_NAME = `${'A long file name from the camera '.repeat(4)}.png`;
const LONG_IMAGE: MediaDto = { ...IMAGE, name: LONG_NAME, originalName: LONG_NAME };
const LONG_APP: AppDto = { ...APP, name: LONG_NAME };

/** The row of DRAFT_SAVE_CASES named `name` in `file`. */
function rowOf(file: string, name: string): DraftSaveCase {
  const row = DRAFT_SAVE_CASES[file]?.find((candidate) => candidate.name === name);
  if (row === undefined) throw new Error(`DRAFT_SAVE_CASES has no row "${name}" in ${file}`);
  return row;
}

const MEDIA_ROW = rowOf('features/media/detail/MediaEditor.tsx', 'the media details page');
const APP_ROW = rowOf('features/apps/AppEditor.tsx', 'the app editor');

export const UNTOUCHED_CHECK_CASES: readonly UntouchedCheckCase[] = [
  {
    row: {
      ...MEDIA_ROW,
      serve: (held) => {
        MEDIA_ROW.serve(held);
        vi.mocked(api.getMedia).mockResolvedValue(LONG_IMAGE);
      },
      answer: (args) => ({ ...LONG_IMAGE, ...bodyOf(args, 1) }),
    },
    moved: () => {
      vi.mocked(api.getMedia).mockResolvedValue({
        ...LONG_IMAGE,
        name: 'Lobby poster',
        updatedAt: MOVED_AT,
      });
    },
    change: (screen) => screen.getByTestId('media-detail-description').fill('By the lifts'),
    sends: ['description'],
  },
  {
    row: {
      ...APP_ROW,
      element: () => <AppEditor initial={LONG_APP} />,
      serve: (held) => {
        APP_ROW.serve(held);
        vi.mocked(api.getApp).mockResolvedValue(LONG_APP);
      },
      answer: (args) => ({ ...LONG_APP, ...bodyOf(args, 1) }),
    },
    moved: () => {
      vi.mocked(api.getApp).mockResolvedValue({
        ...LONG_APP,
        name: 'Lobby clock',
        updatedAt: MOVED_AT,
      });
    },
    change: (screen) => screen.getByTestId('app-editor-show-seconds').click(),
    sends: ['content'],
  },
];
