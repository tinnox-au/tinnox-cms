/**
 * Wayfinding apps in the portal (CMS-117, step 3.4; docs/wayfinding-plan.md sections 6.2 and
 * 6.5): a map on a screen. Pure functions, no DOM: the words, the form's draft, the bodies of
 * `POST` and `PATCH /api/wayfinding/apps`, the plain choices for the direction, the sentence that
 * says in words what the preview draws, and the API's refusals by field. The API stays the
 * authority on every value: it judges the map, the place and the link together at every save.
 */
import {
  WAYFINDING_V2_CATEGORIES,
  WayfindingAppTouchSchema,
  type ApiErrorDetail,
  type WayfindingAppCreate,
  type WayfindingAppDto,
  type WayfindingAppTouch,
  type WayfindingCategoryV2,
  type WayfindingMapDto,
} from '@tinnox/contracts';
import type { PortalPlaylistSummary } from '../api/playlistSummary.ts';
import { countLabel } from './listView.ts';
import { SCREENS_ON_HOLD } from './guidance.ts';
import { patchOf, type ChangedFields } from './patchOf.ts';
import { descriptionProblem, nameProblem } from './playlistEditor.ts';

// ------------------------------------------------------------------------------------ words

/** Under the list's title. */
export const WAYFINDING_APPS_INTRO =
  'A Wayfinding app puts one of your published maps on a screen, with a “You are here” mark and a directory. It plays in a playlist like an image.';

const SCREENS_KEEP_NOTE =
  'Screens keep showing what their last push gave them until they are pushed again.';

/**
 * Said where a map is withdrawn, deleted or published again, or a link revoked (DEC-33). `held`
 * is the session's: the sentence, and what a window says of screens after it, is then about the
 * time after the hold.
 */
export const screensKeepNote = (held: boolean): string =>
  held ? `${SCREENS_ON_HOLD} ${SCREENS_KEEP_NOTE}` : SCREENS_KEEP_NOTE;

/** At the top of the edit dialog of an app whose map is no longer published. */
export const APP_MAP_GONE =
  'This app’s map was withdrawn or deleted, so the app cannot be changed, its name and description too, until it names a published map. Choose one below.';

/**
 * The sentence of a form with no map published yet: nothing to choose from. The form is for
 * `content.write` and publishing for an Admin or Owner (W4), so it says who publishes and gives
 * no instruction.
 */
export const NO_PUBLISHED_MAPS =
  'None of your maps is published yet. A Wayfinding app shows a published map: once a map is imported, an Admin or Owner publishes it on the map’s page.';

export const wayfindingAppCount = (n: number): string => countLabel(n, 'Wayfinding app');

/** What the notice on a map's page says, and whether it offers the push. */
export interface ScreensNoticeWords {
  readonly sentence: string;
  readonly tail: string;
  readonly canPush: boolean;
}

/**
 * The notice of a map's page for `older` screens that were given a version of the map that is
 * not the published one. The read judges the publication a screen was given, not what its player
 * reports (an offline screen counts as given), so the words say "given", not "show". A map with
 * nothing published has no version to give: the push is refused (`wayfinding_map_unavailable`),
 * and while wayfinding is switched off every push of a map is (`wayfinding_not_enabled`). A
 * reader who may not push is told the fact and no instruction (SCR-18).
 */
export function screensNoticeWords(
  older: number,
  published: boolean,
  on: boolean,
  mayPush: boolean,
  held: boolean,
): ScreensNoticeWords {
  const keep = screensKeepNote(held);
  const many = older !== 1;
  const count = many ? `${String(older)} screens` : '1 screen';
  const sentence = published
    ? `${count} ${many ? 'have' : 'has'} been given an older version of this map.`
    : `${count} still ${many ? 'have' : 'has'} this map, which is not published now.`;
  if (!on) {
    return {
      sentence,
      tail: `${keep} Wayfinding is not switched on, so a push to ${many ? 'these screens' : 'this screen'} is refused until TINNOX turns it on.`,
      canPush: false,
    };
  }
  return published
    ? {
        sentence,
        tail: mayPush
          ? `${keep} Push ${many ? 'them' : 'it'} to give ${many ? 'them' : 'it'} the version published now.`
          : keep,
        canPush: true,
      }
    : {
        sentence,
        tail: `${keep} ${many ? 'They go' : 'It goes'} on showing it until ${many ? 'they are' : 'it is'} given other content and pushed.`,
        canPush: false,
      };
}

// ------------------------------------------------------------------------ the direction

/**
 * The direction a person looking at the screen faces, as the compass points: whole degrees
 * clockwise from the map's north (the contract's `facingDegrees`). A member chooses by name; the
 * degrees stay in a field for the exact value.
 */
export const FACING_POINTS: readonly { readonly degrees: number; readonly name: string }[] = [
  { degrees: 0, name: 'North' },
  { degrees: 45, name: 'North-east' },
  { degrees: 90, name: 'East' },
  { degrees: 135, name: 'South-east' },
  { degrees: 180, name: 'South' },
  { degrees: 225, name: 'South-west' },
  { degrees: 270, name: 'West' },
  { degrees: 315, name: 'North-west' },
];

/** "East" for a point of the compass, else "100° clockwise from north". */
export function facingName(degrees: number): string {
  return (
    FACING_POINTS.find((point) => point.degrees === degrees)?.name ??
    `${String(degrees)}° clockwise from north`
  );
}

/** The format's closed list of categories, as a visitor reads them (the phone page's words). */
export const CATEGORY_LABELS: Readonly<Record<WayfindingCategoryV2, string>> = {
  fashion: 'Fashion',
  food: 'Food and drink',
  health: 'Health and beauty',
  services: 'Services',
  leisure: 'Leisure and kids',
  home: 'Home',
  technology: 'Technology',
  groceries: 'Groceries',
  major: 'Department stores and supermarkets',
};

// ------------------------------------------------------------------------------- the maps

/** The maps an app may name: the published ones, by name. */
export function publishedMaps(maps: readonly WayfindingMapDto[]): WayfindingMapDto[] {
  return maps
    .filter((map) => map.publishedVersionId !== null)
    .sort((a, b) => a.name.localeCompare(b.name, 'en-AU'));
}

// ------------------------------------------------------------------------------- the form

/** The form's fields as typed. `''` is none for the map, the place and the link. */
export interface WayfindingAppDraft {
  readonly name: string;
  readonly description: string;
  readonly mapId: string;
  readonly hereRef: string;
  /** Whole degrees, as typed. */
  readonly facingText: string;
  readonly categories: readonly WayfindingCategoryV2[];
  readonly linkId: string;
  readonly touch: boolean;
  /** Seconds, as typed; kept while touch is off, and sent only with it on. */
  readonly idleText: string;
  /** The panel's diagonal in inches, as typed; the same. */
  readonly panelText: string;
  /** The height of the panel's lower edge above the floor in millimetres, as typed; may be empty. */
  readonly lowerEdgeText: string;
}

export const EMPTY_APP_DRAFT: WayfindingAppDraft = {
  name: '',
  description: '',
  mapId: '',
  hereRef: '',
  facingText: '0',
  categories: [],
  linkId: '',
  touch: false,
  idleText: '60',
  panelText: '',
  lowerEdgeText: '',
};

export function appDraftFromDto(app: WayfindingAppDto): WayfindingAppDraft {
  return {
    name: app.name,
    description: app.description ?? '',
    mapId: app.mapId,
    hereRef: app.hereRef,
    facingText: String(app.facingDegrees),
    categories: inOrder(app.categories),
    linkId: app.linkId ?? '',
    ...touchDraft(app.touch),
  };
}

/** The categories in the format's order, so that the same set is the same list. */
function inOrder(categories: readonly WayfindingCategoryV2[]): WayfindingCategoryV2[] {
  return WAYFINDING_V2_CATEGORIES.filter((category) => categories.includes(category));
}

/** A category switched on or off. */
export function toggleCategory(
  categories: readonly WayfindingCategoryV2[],
  category: WayfindingCategoryV2,
  on: boolean,
): WayfindingCategoryV2[] {
  return inOrder(on ? [...categories, category] : categories.filter((one) => one !== category));
}

/** Another map chosen: a place and a link belong to one map, so both are chosen again. */
export function chooseMapDraft(draft: WayfindingAppDraft, mapId: string): WayfindingAppDraft {
  return { ...draft, mapId, hereRef: '', linkId: '' };
}

/** The fields an error is shown at, in the order of the form, and `form` for the rest. */
export const APP_FIELDS_IN_ORDER = [
  'name',
  'mapId',
  'hereRef',
  'facingDegrees',
  'categories',
  'linkId',
  'touch',
  'touch.panelDiagonalMm',
  'touch.panelLowerEdgeMm',
  'touch.idleSeconds',
  'description',
  'form',
] as const;
export type AppErrorField = (typeof APP_FIELDS_IN_ORDER)[number];
export type AppErrors = Readonly<Partial<Record<AppErrorField, string>>>;

/** The fields of an app that the form sends, as the routes take them. */
export interface AppFields {
  readonly name: string;
  readonly description: string | null;
  readonly mapId: string;
  readonly hereRef: string;
  readonly facingDegrees: number;
  readonly categories: WayfindingCategoryV2[];
  readonly linkId: string | null;
  readonly touch: WayfindingAppTouch | null;
}

const FACING_PROBLEM = 'Enter a whole number of degrees from 0 to 359.';

/** The whole degrees a text says, 0 to 359, or null when it says none. */
export function facingOf(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const degrees = Number(trimmed);
  return degrees <= 359 ? degrees : null;
}

const PANEL_PROBLEM = 'Enter the panel’s size in inches, from 10 to 118, with at most one decimal.';
const LOWER_EDGE_PROBLEM = 'Enter whole millimetres from 0 to 2000, or leave this empty.';
const IDLE_PROBLEM = 'Enter a whole number of seconds from 30 to 180.';
const MM_PER_INCH = 25.4;

const inchesText = (mm: number): string => String(Math.round((mm / MM_PER_INCH) * 10) / 10);

/**
 * The panel's diagonal in whole millimetres, judged by the contract's bounds; null when it is
 * none. While the text is still what the `stored` size gave, it is that size to the millimetre.
 */
function panelMmOf(text: string, stored: WayfindingAppTouch | null): number | null {
  const trimmed = text.trim();
  if (stored !== null && trimmed === inchesText(stored.panelDiagonalMm)) {
    return stored.panelDiagonalMm;
  }
  if (!/^\d{1,3}(\.\d)?$/.test(trimmed)) return null;
  const mm = Math.round(Number(trimmed) * MM_PER_INCH);
  return WayfindingAppTouchSchema.shape.panelDiagonalMm.safeParse(mm).success ? mm : null;
}

function idleOf(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const seconds = Number(trimmed);
  return WayfindingAppTouchSchema.shape.idleSeconds.safeParse(seconds).success ? seconds : null;
}

/** Null when nothing is typed, since the height is optional; undefined when it is no height. */
function lowerEdgeOf(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^\d{1,4}$/.test(trimmed)) return undefined;
  const mm = Number(trimmed);
  return WayfindingAppTouchSchema.shape.panelLowerEdgeMm.safeParse(mm).success ? mm : undefined;
}

type TouchDraft = Pick<WayfindingAppDraft, 'touch' | 'idleText' | 'panelText' | 'lowerEdgeText'>;

function touchDraft(touch: WayfindingAppTouch | null): TouchDraft {
  if (touch === null) return { touch: false, idleText: '60', panelText: '', lowerEdgeText: '' };
  return {
    touch: true,
    idleText: String(touch.idleSeconds),
    panelText: inchesText(touch.panelDiagonalMm),
    lowerEdgeText: touch.panelLowerEdgeMm === null ? '' : String(touch.panelLowerEdgeMm),
  };
}

/** The setting as the routes take it: null for touch off, whatever its fields still say. */
function touchOf(draft: TouchDraft, stored: WayfindingAppTouch | null): WayfindingAppTouch | null {
  const idleSeconds = idleOf(draft.idleText);
  const panelDiagonalMm = panelMmOf(draft.panelText, stored);
  const panelLowerEdgeMm = lowerEdgeOf(draft.lowerEdgeText);
  if (!draft.touch || idleSeconds === null || panelDiagonalMm === null) return null;
  if (panelLowerEdgeMm === undefined) return null;
  return { idleSeconds, panelDiagonalMm, panelLowerEdgeMm };
}

function draftErrors(draft: WayfindingAppDraft, stored: WayfindingAppTouch | null): AppErrors {
  const errors: Partial<Record<AppErrorField, string>> = {};
  const name = nameProblem(draft.name);
  if (name !== null) errors.name = name;
  if (draft.mapId === '') errors.mapId = 'Choose one of your published maps.';
  if (draft.hereRef === '') errors.hereRef = 'Choose the place the screen stands at.';
  if (facingOf(draft.facingText) === null) errors.facingDegrees = FACING_PROBLEM;
  if (draft.touch) {
    if (panelMmOf(draft.panelText, stored) === null)
      errors['touch.panelDiagonalMm'] = PANEL_PROBLEM;
    if (lowerEdgeOf(draft.lowerEdgeText) === undefined)
      errors['touch.panelLowerEdgeMm'] = LOWER_EDGE_PROBLEM;
    if (idleOf(draft.idleText) === null) errors['touch.idleSeconds'] = IDLE_PROBLEM;
  }
  const description = descriptionProblem(draft.description);
  if (description !== null) errors.description = description;
  return errors;
}

/** The draft as the routes take it; only called once its own checks have passed. */
function fieldsOf(draft: WayfindingAppDraft, stored: WayfindingAppTouch | null): AppFields {
  const description = draft.description.replace(/\r\n?/g, '\n').trim();
  return {
    name: draft.name.trim(),
    description: description === '' ? null : description,
    mapId: draft.mapId,
    hereRef: draft.hereRef,
    facingDegrees: facingOf(draft.facingText) ?? 0,
    categories: inOrder(draft.categories),
    linkId: draft.linkId === '' ? null : draft.linkId,
    touch: touchOf(draft, stored),
  };
}

export type AppCreateResult =
  | { readonly ok: true; readonly value: WayfindingAppCreate }
  | { readonly ok: false; readonly errors: AppErrors };

/** The body of `POST /api/wayfinding/apps`, or the errors to show. */
export function newAppBody(draft: WayfindingAppDraft): AppCreateResult {
  const errors = draftErrors(draft, null);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const { description, touch, ...fields } = fieldsOf(draft, null);
  return {
    ok: true,
    value: {
      ...fields,
      ...(description === null ? {} : { description }),
      ...(touch === null ? {} : { touch }),
    },
  };
}

/** The fields of a stored app, as the form compares them. */
function storedFields(app: WayfindingAppDto): AppFields {
  return {
    name: app.name,
    description: app.description,
    mapId: app.mapId,
    hereRef: app.hereRef,
    facingDegrees: app.facingDegrees,
    categories: inOrder(app.categories),
    linkId: app.linkId,
    touch: app.touch,
  };
}

/** The fields as a patch sends them: the categories as the ones switched on and off since `from`. */
function patchFields({ categories, ...fields }: AppFields, from: AppFields) {
  return {
    ...fields,
    categoryChanges: {
      add: categories.filter((one) => !from.categories.includes(one)),
      remove: from.categories.filter((one) => !categories.includes(one)),
    },
  };
}

export type AppPatchBody = ChangedFields<ReturnType<typeof patchFields>>;

export type AppPatchResult =
  | { readonly ok: true; readonly value: AppPatchBody | null }
  | { readonly ok: false; readonly errors: AppErrors };

/**
 * The body of `PATCH /api/wayfinding/apps/:id`: only the fields that differ from `editedFrom`,
 * the app as the form opened it (`patchOf`, D24), or null when nothing changed; or the errors.
 * The categories go as the ones added and removed, so that a colleague's change of others stays.
 * The API judges the map, the place and the link together as the edit leaves them, whichever of
 * them the body names.
 */
export function appPatchOf(
  draft: WayfindingAppDraft,
  editedFrom: WayfindingAppDto,
): AppPatchResult {
  const errors = draftErrors(draft, editedFrom.touch);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const from = storedFields(editedFrom);
  const fields = fieldsOf(draft, editedFrom.touch);
  return { ok: true, value: patchOf(patchFields(from, from), patchFields(fields, from)) };
}

/** The draft field each error is shown at. */
const DRAFT_FIELD: Readonly<Record<Exclude<AppErrorField, 'form'>, keyof WayfindingAppDraft>> = {
  name: 'name',
  description: 'description',
  mapId: 'mapId',
  hereRef: 'hereRef',
  facingDegrees: 'facingText',
  categories: 'categories',
  linkId: 'linkId',
  touch: 'touch',
  'touch.panelDiagonalMm': 'panelText',
  'touch.panelLowerEdgeMm': 'lowerEdgeText',
  'touch.idleSeconds': 'idleText',
};

/** The errors still true once `before` became `next`: an error leaves a field typed in again. */
export function withoutErrorsOf(
  errors: AppErrors,
  before: WayfindingAppDraft,
  next: WayfindingAppDraft,
): AppErrors {
  const kept: Partial<Record<AppErrorField, string>> = {};
  for (const field of APP_FIELDS_IN_ORDER) {
    const message = errors[field];
    if (message === undefined || field === 'form') continue;
    const key = DRAFT_FIELD[field];
    if (before[key] === next[key]) kept[field] = message;
  }
  return kept;
}

/** A refusal's field details as messages at the fields, in the API's own words. */
export function appErrorsFromApi(details: readonly ApiErrorDetail[]): AppErrors {
  const errors: Partial<Record<AppErrorField, string>> = {};
  for (const detail of details) {
    const field = APP_FIELDS_IN_ORDER.find((name) => name === detail.path) ?? 'form';
    const message = detail.message.trim();
    errors[field] ??= message === '' ? 'The server refused this value.' : message;
  }
  return errors;
}

// ----------------------------------------------------------------------------- touch

/** Under the switch, on or off: the design note's words (section 12.1). */
export const TOUCH_HINT =
  'Visitors can search this map and see a route on the screen. What they search for is not stored or reported.';

/** Shown with touch on: what it needs and what it does not do (sections 5.5, 6.3 and 12.3). */
export const TOUCH_LIMITS: readonly string[] = [
  'Touch works only where the map plays alone: the only item of the screen’s playlist, or of its own zone in a layout. The zone must be low on the screen and large enough for the keyboard. Anywhere else the map shows and takes no touch.',
  'The screen needs a touch panel and a player release later than 0.11.0. A Linux player also needs TINNOX’s touch image. An older player shows the map and takes no touch, and a push does not say so. The screen’s Overview tab shows the version it runs.',
  'A web page cannot be sent to a screen together with this map: the push is refused.',
  'This version does not speak, so a visitor who cannot see the screen cannot use it.',
  'The preview below shows the map without the invitation to touch that visitors see on it. A visit cannot be tried here.',
];

/** The smallest 16:9 panels that are supported (section 7.1), in inches. */
const SMALLEST_PORTRAIT = 15.6;
const SMALLEST_LANDSCAPE = 21.5;
/**
 * The size from which the player takes no touch on a 16:9 screen 1920 pixels long: its controls
 * are never under 44 pixels, which on a larger panel no longer fit low enough to reach
 * (`wayfindingKioskFits`, packages/app-render). It grows with the pixels, so it is twice this at
 * 3840. A change of the player's limit is this number.
 */
const TOO_LARGE_AT_1920 = 56;
const TOO_LARGE_AT_3840 = 2 * TOO_LARGE_AT_1920;

/** What to measure, beside the size (points K3 and section 7.1). */
export const PANEL_HINT = `Measure the picture from corner to corner, without the frame. On a 16:9 screen, ${String(SMALLEST_PORTRAIT)} inches or more is supported upright (portrait), and ${String(SMALLEST_LANDSCAPE)} inches or more in landscape. The panel must be under ${String(TOO_LARGE_AT_1920)} inches at 1920 × 1080 pixels, and under ${String(TOO_LARGE_AT_3840)} inches at 3840 × 2160; with fewer pixels, smaller still. Use a panel of 1920 × 1080 pixels or more: at 1280 × 720 in landscape, some sizes near 27 inches take no touch.`;

/**
 * The mounting rule of section 7.3, with its third height (Michael, 24 December 2026): on an
 * upright panel 350 mm to under 385 mm tall the keys' lift gives way to the map, and 830 mm puts
 * the keys and "Done" inside 900 to 1,100 mm. The bounds are the installation page's
 * (docs/wayfinding-kiosk-installation.md, section 2); for a 16:9 panel they are 15.9 to 17.3
 * inches. A change of the layout's lift is these numbers.
 */
export const LOWER_EDGE_HINT =
  'From the floor to the bottom of the picture. Mount the panel at 800 mm; at 850 mm when it is less than 350 mm tall; at 830 mm when it stands upright and is 350 to under 385 mm tall (a 16:9 panel of 15.9 to 17.3 inches). That keeps the controls low enough to reach from a wheelchair. The space in front of the panel matters too. The screen does not use this number yet.';

export const IDLE_HINT =
  '30 to 180 seconds without a touch. The screen then asks whether anyone is there, and starts again 20 seconds later.';

/** With touch on and no link chosen: the kiosk then shows no code (section 12.1). */
export const TOUCH_WITHOUT_LINK = 'Visitors cannot take the route with them: choose a link.';

/**
 * Said as soon as a size is typed that touch does not support on every 16:9 screen. It is not
 * refused: the app knows neither how its screen is turned nor its pixels, and the player judges
 * the panel it is on. Null while the text is no size, which is Save's to say.
 */
export function touchSizeNote(panelText: string): string | null {
  if (panelMmOf(panelText, null) === null) return null;
  const inches = Number(panelText.trim());
  if (inches < SMALLEST_PORTRAIT) {
    return `This panel is smaller than touch supports. On a 16:9 screen the smallest supported is ${String(SMALLEST_PORTRAIT)} inches upright (portrait), and ${String(SMALLEST_LANDSCAPE)} inches in landscape.`;
  }
  if (inches < SMALLEST_LANDSCAPE) {
    return `On a 16:9 screen, touch on a panel of this size is supported upright (portrait) only. Landscape is supported from ${String(SMALLEST_LANDSCAPE)} inches.`;
  }
  if (inches >= TOO_LARGE_AT_3840) {
    return `This panel is larger than touch supports. It must be under ${String(TOO_LARGE_AT_3840)} inches at 3840 × 2160 pixels, and under ${String(TOO_LARGE_AT_1920)} inches at 1920 × 1080. The map shows and takes no touch.`;
  }
  if (inches >= TOO_LARGE_AT_1920) {
    return `A panel of this size takes touch only on a 3840 × 2160 screen. At 1920 × 1080 pixels it must be under ${String(TOO_LARGE_AT_1920)} inches; from there the map shows and takes no touch.`;
  }
  return null;
}

/**
 * Said in the playlist and the layout editor when their content holds a Wayfinding app with
 * touch on and a web page, which a push refuses (`wayfinding_touch_with_web`): a fact for every
 * role. `held` is what each playlist of the content holds.
 */
export function touchWithWebNote(
  content: 'playlist' | 'layout',
  held: readonly { readonly holdsWebPage?: boolean; readonly holdsTouchMap?: boolean }[],
): string | null {
  const both =
    held.some((one) => one.holdsWebPage === true) && held.some((one) => one.holdsTouchMap === true);
  return both
    ? `This ${content} holds a Wayfinding app with touch on and a web page. A push is refused while it holds both.`
    : null;
}

// ------------------------------------------------------------------------- the preview

export interface ScreenWords {
  readonly mapName: string;
  readonly placeName: string;
  readonly level: string;
  readonly facing: number;
  /**
   * The rows the directory lists and the places it counts as not listed (the screen lists at
   * most 120); null when the screen cannot show the map.
   */
  readonly directory: { readonly rows: number; readonly notListed: number } | null;
  /** The code: opens the map on a phone, none chosen, or the link is still read or could not be. */
  readonly code: 'phone' | 'none' | 'loading' | 'failed';
}

const CODE_WORDS: Readonly<Record<ScreenWords['code'], string>> = {
  phone: 'its code opens the map on a phone',
  none: 'shows no code',
  loading: 'its code is still being read',
  failed: 'its code could not be read',
};

/**
 * What the preview draws, in words for a reader who cannot see it (the preview is aria-hidden,
 * as every picture of a screen in the portal is).
 */
export function screenDescription(words: ScreenWords): string {
  if (words.directory === null) return `${words.mapName}. The screen cannot show this map.`;
  const { rows, notListed } = words.directory;
  const more =
    notListed > 0
      ? ` (${String(notListed)} more ${notListed === 1 ? 'is' : 'are'} on the map)`
      : '';
  return `${words.mapName}. The screen stands at ${words.placeName} on ${words.level}, facing ${facingName(words.facing)}. Its directory lists ${countLabel(rows, 'place')}${more} and ${CODE_WORDS[words.code]}.`;
}

// ----------------------------------------------------------------------------- layouts

/**
 * Said where maps play in more than one zone of a layout: a push is refused
 * (`wayfinding_in_two_zones`; Michael, 22 December 2026). Each map is a full drawing with its
 * own directory, heavy on a small device, and one is what a visitor reads. What plays is named
 * as everywhere else, a Wayfinding app (24 December 2026).
 */
export const MAPS_IN_TWO_ZONES =
  'Wayfinding apps can play in one zone of a layout only. A push to screens with this layout is refused until only one zone’s playlist holds one.';

/** How many zones of a layout play a playlist that holds a map. */
export function wayfindingZoneCount(
  zones: readonly { readonly playlistId: string }[],
  playlists: readonly PortalPlaylistSummary[],
): number {
  const holding = new Set(
    playlists.filter((playlist) => playlist.holdsWayfinding === true).map((p) => p.id),
  );
  return zones.filter((zone) => holding.has(zone.playlistId)).length;
}
