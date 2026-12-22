import {
  documentPagePlan,
  PlaylistInputSchema,
  type AppDto,
  type DocumentPageException,
  type FitMode,
  type Limits,
  type MediaDto,
  type PlaylistItemInput,
  type PlaylistInput,
  type WayfindingAppDto,
  type WebPageDto,
  type PlaylistDto,
} from '@tinnox/contracts';
import { durationFieldText, parseImageDuration } from './duration.ts';
import { mediaDisplayName } from './mediaName.ts';

export interface DraftMediaItem {
  readonly source: 'media';
  /** Stable key for rendering; not sent to the API. */
  readonly key: string;
  readonly media: MediaDto;
  /** Seconds as typed. Ignored for video, which always plays its natural duration. */
  readonly durationText: string;
  /** Null means "use the display's default fit when publishing". */
  readonly fit: FitMode | null;
}

/**
 * A PDF document (CMS-17 section 6): every page in order, each for the time per page or its own
 * time, a skipped page (time 0) left out. Always fitted whole by default (`contain`): a portrait
 * page on a landscape screen keeps its margins. There is no "screen default" fit.
 */
export interface DraftDocumentItem {
  readonly source: 'document';
  readonly key: string;
  /** The document's media record. */
  readonly media: MediaDto;
  /** Seconds per page as typed. */
  readonly durationText: string;
  readonly fit: FitMode;
  /** The pages played other than at the time per page, in page order (milliseconds, 0 skips). */
  readonly pageExceptions: readonly DocumentPageException[];
}

/** A built-in app: shown for its duration (the image rule), never fitted. */
export interface DraftAppItem {
  readonly source: 'app';
  readonly key: string;
  readonly app: AppDto;
  readonly durationText: string;
}

/**
 * A web page (CMS-18): loaded live from its own site and shown for its time on screen (the image
 * rule), never fitted. Saved as an app item, since a web page is an app row.
 */
export interface DraftWebItem {
  readonly source: 'web';
  readonly key: string;
  readonly webPage: WebPageDto;
  readonly durationText: string;
}

/**
 * A map (a Wayfinding app): shown for its time on screen (the image rule), never fitted. Saved as
 * an app item. It can be kept, retimed, moved and removed, but nothing adds one yet.
 */
export interface DraftWayfindingItem {
  readonly source: 'wayfinding';
  readonly key: string;
  readonly wayfindingApp: WayfindingAppDto;
  readonly durationText: string;
}

export type DraftItem =
  DraftMediaItem | DraftDocumentItem | DraftAppItem | DraftWebItem | DraftWayfindingItem;

/** The id of the media item, app or web page an item shows. */
export function itemRefId(item: DraftItem): string {
  if (item.source === 'app') return item.app.id;
  if (item.source === 'web') return item.webPage.id;
  if (item.source === 'wayfinding') return item.wayfindingApp.id;
  return item.media.id;
}

export function itemName(item: DraftItem): string {
  if (item.source === 'app') return item.app.name;
  if (item.source === 'web') return item.webPage.name;
  if (item.source === 'wayfinding') return item.wayfindingApp.name;
  return mediaDisplayName(item.media);
}

export interface PlaylistDraft {
  readonly name: string;
  readonly items: readonly DraftItem[];
}

export const DEFAULT_IMAGE_SECONDS = '10';

/**
 * A web page's first time on screen. Its time is also how often it loads afresh (CMS-18 section
 * 3.1), and a page takes seconds to load, so it starts at a minute, not at an image's 10 seconds.
 */
export const DEFAULT_WEB_PAGE_SECONDS = '60';

/**
 * A map's first time on screen (CMS-117, step 3.4). A map is read, not glanced at: its directory
 * pages through itself and a visitor may scan the code, so it starts at a minute, as a web page
 * does, and not at an image's 10 seconds.
 */
export const DEFAULT_WAYFINDING_SECONDS = '60';

export function draftFromPlaylist(playlist: PlaylistDto): PlaylistDraft {
  const ordered = [...playlist.items].sort((a, b) => a.position - b.position);
  return {
    name: playlist.name,
    items: ordered.map((item): DraftItem => {
      if ('documentId' in item) {
        return {
          source: 'document',
          key: item.id,
          media: item.media,
          durationText: durationFieldText(item.pageDurationMs),
          fit: item.fit,
          pageExceptions: item.pageExceptions,
        };
      }
      if ('webPage' in item) {
        return {
          source: 'web',
          key: item.id,
          webPage: item.webPage,
          durationText: durationFieldText(item.durationMs),
        };
      }
      if ('wayfindingApp' in item) {
        return {
          source: 'wayfinding',
          key: item.id,
          wayfindingApp: item.wayfindingApp,
          durationText: durationFieldText(item.durationMs),
        };
      }
      return 'appId' in item
        ? {
            source: 'app',
            key: item.id,
            app: item.app,
            durationText: durationFieldText(item.durationMs),
          }
        : {
            source: 'media',
            key: item.id,
            media: item.media,
            durationText:
              item.media.kind === 'image' && item.durationMs !== null
                ? durationFieldText(item.durationMs)
                : item.media.kind === 'image'
                  ? DEFAULT_IMAGE_SECONDS
                  : '',
            fit: item.fit,
          };
    }),
  };
}

export function appendMedia(draft: PlaylistDraft, media: MediaDto, key: string): PlaylistDraft {
  const item: DraftItem =
    media.kind === 'document'
      ? {
          source: 'document',
          key,
          media,
          durationText: DEFAULT_IMAGE_SECONDS,
          fit: 'contain',
          pageExceptions: [],
        }
      : {
          source: 'media',
          key,
          media,
          durationText: media.kind === 'image' ? DEFAULT_IMAGE_SECONDS : '',
          fit: null,
        };
  return { ...draft, items: [...draft.items, item] };
}

export function appendApp(draft: PlaylistDraft, app: AppDto, key: string): PlaylistDraft {
  const item: DraftItem = { source: 'app', key, app, durationText: DEFAULT_IMAGE_SECONDS };
  return { ...draft, items: [...draft.items, item] };
}

export function appendWebPage(
  draft: PlaylistDraft,
  webPage: WebPageDto,
  key: string,
): PlaylistDraft {
  const item: DraftItem = { source: 'web', key, webPage, durationText: DEFAULT_WEB_PAGE_SECONDS };
  return { ...draft, items: [...draft.items, item] };
}

export function appendWayfindingApp(
  draft: PlaylistDraft,
  wayfindingApp: WayfindingAppDto,
  key: string,
): PlaylistDraft {
  const item: DraftItem = {
    source: 'wayfinding',
    key,
    wayfindingApp,
    durationText: DEFAULT_WAYFINDING_SECONDS,
  };
  return { ...draft, items: [...draft.items, item] };
}

/** Moves the item at `index` by `delta` places. Returns the same draft when the move is impossible. */
export function moveItem(draft: PlaylistDraft, index: number, delta: number): PlaylistDraft {
  const target = index + delta;
  if (!Number.isInteger(index) || !Number.isInteger(target)) return draft;
  if (index < 0 || index >= draft.items.length || target < 0 || target >= draft.items.length) {
    return draft;
  }
  const items = [...draft.items];
  const [moved] = items.splice(index, 1);
  if (moved === undefined) return draft;
  items.splice(target, 0, moved);
  return { ...draft, items };
}

export function removeItem(draft: PlaylistDraft, key: string): PlaylistDraft {
  return { ...draft, items: draft.items.filter((item) => item.key !== key) };
}

/**
 * A change to one item; an app has no fit, so `fit` is ignored for it, and a document has no
 * "screen default", so a null fit is ignored for one. `pageExceptions` is for a document only.
 */
export interface ItemChange {
  readonly durationText?: string;
  readonly fit?: FitMode | null;
  readonly pageExceptions?: readonly DocumentPageException[];
}

export function updateItem(draft: PlaylistDraft, key: string, change: ItemChange): PlaylistDraft {
  return {
    ...draft,
    items: draft.items.map((item): DraftItem => {
      if (item.key !== key) return item;
      if (item.source === 'app' || item.source === 'web' || item.source === 'wayfinding') {
        return change.durationText === undefined
          ? item
          : { ...item, durationText: change.durationText };
      }
      if (item.source === 'document') {
        return {
          ...item,
          durationText: change.durationText ?? item.durationText,
          fit: change.fit ?? item.fit,
          pageExceptions: change.pageExceptions ?? item.pageExceptions,
        };
      }
      return {
        ...item,
        durationText: change.durationText ?? item.durationText,
        fit: change.fit === undefined ? item.fit : change.fit,
      };
    }),
  };
}

/** Compares what would be saved, so retyping "10" as "10.0" or re-adding an item still counts. */
export function draftSignature(draft: PlaylistDraft): string {
  return JSON.stringify([
    draft.name.trim(),
    draft.items.map((item) =>
      item.source === 'app'
        ? ['app', item.app.id, item.durationText.trim()]
        : item.source === 'web'
          ? ['web', item.webPage.id, item.durationText.trim()]
          : item.source === 'wayfinding'
            ? ['wayfinding', item.wayfindingApp.id, item.durationText.trim()]
            : item.source === 'document'
              ? [
                  'document',
                  item.media.id,
                  item.durationText.trim(),
                  item.fit,
                  item.pageExceptions.map((e) => [e.page, e.durationMs]),
                ]
              : [
                  item.media.id,
                  item.media.kind === 'image' ? item.durationText.trim() : null,
                  item.fit,
                ],
    ),
  ]);
}

export function isDirty(draft: PlaylistDraft, saved: PlaylistDto): boolean {
  return draftSignature(draft) !== draftSignature(draftFromPlaylist(saved));
}

export interface DraftErrors {
  readonly name: string | null;
  readonly form: string | null;
  readonly items: Readonly<Record<string, string>>;
}

export type DraftResult =
  | { readonly ok: true; readonly value: PlaylistInput }
  | { readonly ok: false; readonly errors: DraftErrors };

type DraftLimits = Pick<
  Limits,
  'minImageItemDurationMs' | 'maxImageItemDurationMs' | 'maxPlaylistItems'
>;

/** Builds the full-list replacement body for `PUT /api/playlists/:id`, or the errors to show. */
export function validateDraft(draft: PlaylistDraft, limits: DraftLimits): DraftResult {
  let name: string | null = null;
  let form: string | null = null;
  const itemErrors: Record<string, string> = {};
  const items: PlaylistItemInput[] = [];

  if (draft.name.trim() === '') name = 'Enter a name.';
  if (draft.items.length > limits.maxPlaylistItems) {
    form = `A playlist can hold at most ${limits.maxPlaylistItems} items.`;
  }
  for (const item of draft.items) {
    if (item.source === 'media' && item.media.kind === 'video') {
      items.push({ mediaId: item.media.id, durationMs: null, fit: item.fit });
      continue;
    }
    const duration = parseImageDuration(item.durationText, limits);
    if (!duration.ok) {
      itemErrors[item.key] = duration.message;
      continue;
    }
    if (item.source === 'document') {
      const problem = documentItemProblem(item, duration.ms);
      if (problem !== null) {
        itemErrors[item.key] = problem;
        continue;
      }
      items.push({
        documentId: item.media.id,
        pageDurationMs: duration.ms,
        fit: item.fit,
        pageExceptions: [...item.pageExceptions],
      });
      continue;
    }
    items.push(
      item.source === 'app'
        ? { appId: item.app.id, durationMs: duration.ms }
        : item.source === 'web'
          ? { appId: item.webPage.id, durationMs: duration.ms }
          : item.source === 'wayfinding'
            ? { appId: item.wayfindingApp.id, durationMs: duration.ms }
            : { mediaId: item.media.id, durationMs: duration.ms, fit: item.fit },
    );
  }
  if (name !== null || form !== null || Object.keys(itemErrors).length > 0) {
    return { ok: false, errors: { name, form, items: itemErrors } };
  }

  const parsed = PlaylistInputSchema.safeParse({ name: draft.name, items });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      if (issue.path[0] === 'name') name ??= issue.message;
      else form ??= issue.message;
    }
    return { ok: false, errors: { name, form, items: itemErrors } };
  }
  return { ok: true, value: parsed.data };
}

/**
 * What is wrong with a document item's pages, or null. Its document's page count is needed to
 * judge the exceptions; a document still converting has none yet, and nothing is judged.
 */
export function documentItemProblem(
  item: DraftDocumentItem,
  pageDurationMs: number,
): string | null {
  if (item.media.pageCount === null) return null;
  const plan = documentPagePlan(item.media.pageCount, {
    pageDurationMs,
    pageExceptions: item.pageExceptions,
  });
  if (plan.ok) return null;
  return plan.reason === 'all_pages_skipped'
    ? 'Every page is skipped. Play at least one page, or remove the document.'
    : 'A page set in Pages is past the last page of the document. Open Pages and save them again.';
}

/** The pages a document item plays with the time per page as typed, or null when unknown. */
export function documentItemPages(
  item: DraftDocumentItem,
  limits: Pick<Limits, 'minImageItemDurationMs' | 'maxImageItemDurationMs'>,
): readonly { page: number; durationMs: number }[] | null {
  const duration = parseImageDuration(item.durationText, limits);
  if (!duration.ok || item.media.pageCount === null) return null;
  const plan = documentPagePlan(item.media.pageCount, {
    pageDurationMs: duration.ms,
    pageExceptions: item.pageExceptions,
  });
  return plan.ok ? plan.pages : null;
}

/** Total time of one pass through the draft, or null when a duration is missing or invalid. */
export function draftLoopMs(draft: PlaylistDraft, limits: DraftLimits): number | null {
  let total = 0;
  for (const item of draft.items) {
    if (item.source === 'media' && item.media.kind === 'video') {
      if (item.media.durationMs === null) return null;
      total += item.media.durationMs;
    } else if (item.source === 'document') {
      const pages = documentItemPages(item, limits);
      if (pages === null) return null;
      total += pages.reduce((sum, page) => sum + page.durationMs, 0);
    } else {
      const duration = parseImageDuration(item.durationText, limits);
      if (!duration.ok) return null;
      total += duration.ms;
    }
  }
  return total;
}
