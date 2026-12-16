/**
 * Web pages in the portal (CMS-18, docs/portal-v2/stage-c-web-pages.md, section 4.4). Pure
 * functions, no DOM: the words of the page, the form's draft, the address checked as it is typed
 * with the shared validator, the bodies of `POST` and `PATCH /api/web-pages`, the fallback image
 * choices and the list's search and sort. The API stays the authority on every value.
 */
import {
  checkWebAddress,
  WEB_ADDRESS_PROBLEM_MESSAGES,
  WEB_ADDRESS_READ_RULES,
  WEB_PAGE_WIDTH_PX,
  webPageCreateSchema,
  webPagePatchSchema,
  type ApiErrorDetail,
  type DisplayDto,
  type MediaDto,
  type PlaylistDto,
  type WebPageCreate,
  type WebPageDto,
} from '@tinnox/contracts';
import type { PortalPlaylistSummary } from '../api/playlistSummary.ts';
import { countLabel, matchesSearch, type SortAccessors, type SortState } from './listView.ts';
import { mediaDisplayName } from './mediaName.ts';
import { patchOf, type ChangedFields } from './patchOf.ts';
import { descriptionProblem, nameProblem } from './playlistEditor.ts';

/** What the page says, in place of everything else, while the organisation's switch is off. */
export const WEB_PAGES_OFF =
  'Web pages are not switched on for this organisation. Ask TINNOX to turn them on.';

/**
 * Said in the add and edit dialogs when the server refuses the save with 409 `conflict`: the
 * organisation's switch went off after this page read the session (CMS-18 section 4.2).
 */
export const WEB_PAGES_OFF_NOW =
  'Web pages are not switched on for this organisation any more, so nothing was saved. Ask TINNOX to turn them on.';

/** The page's lead sentence. */
export const WEB_PAGES_INTRO =
  'A web page is shown live from its own site: nothing is uploaded, and the screen loads the page again each time it comes round.';

/**
 * What a screen can and cannot show, in plain words (section 4.4), on the add and edit form.
 * A page inside a layout zone, on a rotated screen or on a screen with a content area sits in a
 * frame inside the player's page (section 3, frame mode), which some sites refuse.
 */
export const WEB_PAGE_LIMITS: readonly string[] = [
  'Only public pages can be shown. A page behind a log-in shows its log-in screen.',
  'In a layout zone, on a rotated screen or on a screen with a content area, the site must allow being shown inside another page. Many sites do not, and then nothing of them shows there.',
  'Cookie banners and pop-ups stay on the screen: nobody is there to close them.',
  'Try a new page on a test screen before it goes to other screens.',
];

/**
 * Said where a layout's zone plays a web page (section 3): a zone is frame mode, and a site that
 * refuses to be framed shows nothing there.
 */
export const WEB_PAGE_IN_ZONE_NOTE =
  'A web page in a layout zone is shown inside the player’s page. Sites that refuse to be shown inside another page do not work there.';

/** Said where web pages play in more than one zone of a layout: publishing refuses it. */
export const WEB_PAGES_IN_TWO_ZONES =
  'Web pages can play in one zone of a layout only. A push to screens with this layout is refused until only one zone’s playlist holds web pages.';

/**
 * How many zones of a layout play a playlist that holds a web page: one gets the frame-mode
 * notice, more than one the refusal publishing will give (`web_in_more_than_one_zone`).
 */
export function webPageZoneCount(
  zones: readonly { readonly playlistId: string }[],
  playlists: readonly PortalPlaylistSummary[],
): number {
  const holding = new Set(
    playlists.filter((playlist) => playlist.holdsWebPage === true).map((p) => p.id),
  );
  return zones.filter((zone) => holding.has(zone.playlistId)).length;
}

/**
 * Said on a screen's page when the screen is rotated or has a content area and its content holds
 * a web page (section 3): such a screen shows every web page in frame mode, inside the player's
 * page, which some sites refuse. Null for a screen with rotation 0 and no content area.
 *
 * Known limit: rotation 0 and no content area does not mean window mode. The Chrome-tab player,
 * a layout zone and a device image without window mode (`web-window-1`) show a web page in the
 * frame too, and this notice says nothing there: it judges only the rotation and the
 * content area, not the player's route or image (a layout zone has the layout editor's notice). Whether to widen it is a
 * question for Michael.
 */
export function webPageOnScreenNote(
  display: Pick<DisplayDto, 'rotation' | 'contentRect'>,
): string | null {
  const rotated = display.rotation !== 0;
  const area = display.contentRect !== null;
  if (!rotated && !area) return null;
  const why =
    rotated && area
      ? 'is rotated and has a content area'
      : rotated
        ? 'is rotated'
        : 'has a content area';
  return `This screen ${why}, so a web page in its content is shown inside the player’s page. Sites that refuse to be shown inside another page do not work there.`;
}

/**
 * Whether a schedule's or a layout's playlists hold a web page, by the summaries' `holdsWebPage`:
 * every playlist id the schedule (its default and its events') or the layout (its zones') names.
 */
export function anyHoldsWebPage(
  playlistIds: readonly string[],
  playlists: readonly PortalPlaylistSummary[],
): boolean {
  const named = new Set(playlistIds);
  return playlists.some((playlist) => playlist.holdsWebPage === true && named.has(playlist.id));
}

/** Whether a playlist read in full holds a web page. */
export function playlistHoldsWebPage(playlist: Pick<PlaylistDto, 'items'>): boolean {
  return playlist.items.some((item) => 'webPage' in item);
}

/** The host of a stored address ("example.com"), or the address itself if it cannot be read. */
export function webPageHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** "1920 px". */
export function pageWidthLabel(pageWidthPx: number): string {
  return `${String(pageWidthPx)} px`;
}

// ---------------------------------------------------------------------------
// The address as typed

/** True while `text` is still being typed towards "https://": nothing is said about it yet. */
function typingScheme(text: string): boolean {
  return 'https://'.startsWith(text.toLowerCase());
}

/**
 * What is wrong with the address as typed, with the shared validator and its own sentences
 * (`WEB_ADDRESS_PROBLEM_MESSAGES`), or null. Quiet while the field is empty or holds the start of
 * "https://", so typing the scheme is not met with an error. The portal does not know TINNOX's
 * own domains, so it judges with the read rules (`WEB_ADDRESS_READ_RULES`: every rule but that
 * one, with `.test` names allowed for the end-to-end stack); the API judges with all of them
 * when the page is saved, and its answer decides.
 */
export function addressProblem(text: string): string | null {
  if (typingScheme(text)) return null;
  const result = checkWebAddress(text, WEB_ADDRESS_READ_RULES);
  return result.ok ? null : WEB_ADDRESS_PROBLEM_MESSAGES[result.problem];
}

/** The address problem when the form is sent: an empty field is one too. */
function addressProblemOnSave(text: string): string | null {
  if (text === '') return 'Enter the address of the page, starting with https://.';
  const result = checkWebAddress(text, WEB_ADDRESS_READ_RULES);
  return result.ok ? null : WEB_ADDRESS_PROBLEM_MESSAGES[result.problem];
}

/** What is wrong with the page width as typed, or null. */
export function widthProblem(text: string): string | null {
  const trimmed = text.trim();
  const range = `${String(WEB_PAGE_WIDTH_PX.min)} to ${String(WEB_PAGE_WIDTH_PX.max)}`;
  if (!/^\d+$/.test(trimmed)) return `Enter a whole number of pixels from ${range}.`;
  const value = Number(trimmed);
  if (value < WEB_PAGE_WIDTH_PX.min || value > WEB_PAGE_WIDTH_PX.max) {
    return `Enter a width from ${range} pixels.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The form

/** The form's fields as typed. */
export interface WebPageDraft {
  readonly name: string;
  readonly description: string;
  readonly url: string;
  readonly widthText: string;
  /** An image of the library, or null for none. */
  readonly fallbackMediaId: string | null;
}

export const NEW_WEB_PAGE_DRAFT: WebPageDraft = {
  name: '',
  description: '',
  url: '',
  widthText: String(WEB_PAGE_WIDTH_PX.default),
  fallbackMediaId: null,
};

export function webPageDraftFromDto(page: WebPageDto): WebPageDraft {
  return {
    name: page.name,
    description: page.description ?? '',
    url: page.url,
    widthText: String(page.pageWidthPx),
    fallbackMediaId: page.fallbackMediaId,
  };
}

/** The fields an error is shown at, in the order of the form, and `form` for the rest. */
export const WEB_PAGE_FIELDS_IN_ORDER = [
  'name',
  'url',
  'pageWidthPx',
  'fallbackMediaId',
  'description',
  'form',
] as const;
export type WebPageErrorField = (typeof WEB_PAGE_FIELDS_IN_ORDER)[number];
export type WebPageErrors = Readonly<Partial<Record<WebPageErrorField, string>>>;

/** What an operator reads for each field, for the error summary. */
export const WEB_PAGE_FIELD_LABELS: Readonly<Record<WebPageErrorField, string>> = {
  name: 'Name',
  url: 'Address',
  pageWidthPx: 'Page width',
  fallbackMediaId: 'Fallback image',
  description: 'Description',
  form: 'Web page',
};

/** The fields with an error, in the order of the form. */
export function webPageErrorFields(errors: WebPageErrors): readonly WebPageErrorField[] {
  return WEB_PAGE_FIELDS_IN_ORDER.filter((field) => errors[field] !== undefined);
}

function descriptionToSave(text: string): string | null {
  const trimmed = text.replace(/\r\n?/g, '\n').trim();
  return trimmed === '' ? null : trimmed;
}

/** Every field's own check, in plain words. */
function draftErrors(draft: WebPageDraft): WebPageErrors {
  const errors: Partial<Record<WebPageErrorField, string>> = {};
  const name = nameProblem(draft.name);
  if (name !== null) errors.name = name;
  const url = addressProblemOnSave(draft.url);
  if (url !== null) errors.url = url;
  const width = widthProblem(draft.widthText);
  if (width !== null) errors.pageWidthPx = width;
  const description = descriptionProblem(draft.description);
  if (description !== null) errors.description = description;
  return errors;
}

/** The fields of a web page that the form sends, as the routes take them. */
export interface WebPageFields {
  readonly name: string;
  readonly description: string | null;
  readonly url: string;
  readonly pageWidthPx: number;
  readonly fallbackMediaId: string | null;
}

/** The draft as the routes take it, once its own checks have passed. */
function fieldsOf(draft: WebPageDraft): WebPageFields {
  const url = checkWebAddress(draft.url, WEB_ADDRESS_READ_RULES);
  return {
    name: draft.name.trim(),
    description: descriptionToSave(draft.description),
    // The canonical spelling the server will store, so a page whose address was typed again in
    // another spelling is no change.
    url: url.ok ? url.href : draft.url,
    pageWidthPx: Number(draft.widthText.trim()),
    fallbackMediaId: draft.fallbackMediaId,
  };
}

export type WebPageCreateResult =
  | { readonly ok: true; readonly value: WebPageCreate }
  | { readonly ok: false; readonly errors: WebPageErrors };

/** The body of `POST /api/web-pages`, or the errors to show. */
export function validateNewWebPage(draft: WebPageDraft): WebPageCreateResult {
  const errors = draftErrors(draft);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const { description, ...fields } = fieldsOf(draft);
  const parsed = webPageCreateSchema(WEB_ADDRESS_READ_RULES).safeParse(
    description === null ? fields : { ...fields, description },
  );
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, errors: { form: parsed.error.issues[0]?.message ?? 'Check the fields.' } };
}

/** The fields of a stored web page, as the form compares them. */
function storedFields(page: WebPageDto): WebPageFields {
  return {
    name: page.name,
    description: page.description,
    url: page.url,
    pageWidthPx: page.pageWidthPx,
    fallbackMediaId: page.fallbackMediaId,
  };
}

/** True when saving would change the stored web page. */
export function webPageIsDirty(draft: WebPageDraft, saved: WebPageDto): boolean {
  return patchOf(storedFields(saved), fieldsOf(draft)) !== null;
}

/** The body of `PATCH /api/web-pages/:id`: the fields that changed. */
export type WebPagePatchBody = ChangedFields<WebPageFields>;

export type WebPagePatchResult =
  | { readonly ok: true; readonly value: WebPagePatchBody | null }
  | { readonly ok: false; readonly errors: WebPageErrors };

/**
 * The body of `PATCH /api/web-pages/:id`: only the fields that differ from `editedFrom`, the web
 * page as the form opened it (`patchOf`, D24), or null when nothing changed; or the errors.
 */
export function validateWebPageEdit(
  draft: WebPageDraft,
  editedFrom: WebPageDto,
): WebPagePatchResult {
  const errors = draftErrors(draft);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const patch = patchOf(storedFields(editedFrom), fieldsOf(draft));
  if (patch === null) return { ok: true, value: null };
  // The schema's own check, so a body the route refuses is not sent.
  const parsed = webPagePatchSchema(WEB_ADDRESS_READ_RULES).safeParse(patch);
  return parsed.success
    ? { ok: true, value: patch }
    : { ok: false, errors: { form: parsed.error.issues[0]?.message ?? 'Check the fields.' } };
}

/** The draft field each error is shown at. */
const DRAFT_FIELD: Readonly<Record<Exclude<WebPageErrorField, 'form'>, keyof WebPageDraft>> = {
  name: 'name',
  url: 'url',
  pageWidthPx: 'widthText',
  fallbackMediaId: 'fallbackMediaId',
  description: 'description',
};

/**
 * The errors still true once `before` became `next`: an error leaves its field as soon as that
 * field is typed in again, and the form-wide one with any change. The address is then judged
 * as it is typed again.
 */
export function withoutErrorsOf(
  errors: WebPageErrors,
  before: WebPageDraft,
  next: WebPageDraft,
): WebPageErrors {
  const kept: Partial<Record<WebPageErrorField, string>> = {};
  for (const field of webPageErrorFields(errors)) {
    if (field === 'form') continue;
    const key = DRAFT_FIELD[field];
    if (before[key] === next[key]) kept[field] = errors[field];
  }
  return kept;
}

/** A refusal's field details as messages at the fields; unknown paths go to `form`. */
export function webPageErrorsFromApi(details: readonly ApiErrorDetail[]): WebPageErrors {
  const errors: Partial<Record<WebPageErrorField, string>> = {};
  for (const detail of details) {
    const field = WEB_PAGE_FIELDS_IN_ORDER.find((name) => name === detail.path) ?? 'form';
    const message = detail.message.trim();
    errors[field] ??= message === '' ? 'The server refused this value.' : message;
  }
  return errors;
}

/**
 * True when every detail of a refusal names one of the form's fields, so the fields say it all
 * and the refusal's own notice can go; a detail at any other path keeps the notice.
 */
export function detailsAllOnFields(details: readonly ApiErrorDetail[]): boolean {
  return (
    details.length > 0 &&
    details.every((detail) =>
      WEB_PAGE_FIELDS_IN_ORDER.some((name) => name !== 'form' && name === detail.path),
    )
  );
}

// ---------------------------------------------------------------------------
// The fallback image

/** The ready images of the library, by name: what a fallback can be. */
export function fallbackChoices(media: readonly MediaDto[]): readonly MediaDto[] {
  return media
    .filter((item) => item.kind === 'image' && item.status === 'ready')
    .sort((a, b) => mediaDisplayName(a).localeCompare(mediaDisplayName(b)));
}

/** The fallback image's name in the list: the image's, "None", or a word for one not found. */
export function fallbackLabel(
  fallbackMediaId: string | null,
  mediaById: ReadonlyMap<string, MediaDto> | null,
): string {
  if (fallbackMediaId === null) return 'None';
  const image = mediaById?.get(fallbackMediaId);
  if (image !== undefined) return mediaDisplayName(image);
  return mediaById === null ? 'An image' : 'An image not in the library';
}

// ---------------------------------------------------------------------------
// The list

export const WEB_PAGE_SORT_ACCESSORS: SortAccessors<WebPageDto> = {
  name: (page) => page.name,
  address: (page) => page.url,
  width: (page) => page.pageWidthPx,
  used: (page) => page.usageCount,
};

export const DEFAULT_WEB_PAGE_SORT: SortState = { columnId: 'name', direction: 'asc' };

/** The web pages a search (name, description, address) leaves. */
export function filterWebPageList(
  pages: readonly WebPageDto[],
  query: string,
): readonly WebPageDto[] {
  return pages.filter((page) => matchesSearch([page.name, page.description, page.url], query));
}

/** "3 web pages". */
export function webPageCount(count: number): string {
  return countLabel(count, 'web page');
}
