import { z } from 'zod';
import { AppDtoSchema } from './app.ts';
import { FitModeSchema } from './canvas.ts';
import {
  AppIdSchema,
  DisplayIdSchema,
  ExpectedUpdatedAtSchema,
  MediaIdSchema,
  PlaylistIdSchema,
  PlaylistItemIdSchema,
  PublicationIdSchema,
  UtcTimestampSchema,
} from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import { ManifestSchema, TransitionSchema } from './manifest.ts';
import { DocumentPageNumberSchema, MediaDtoSchema } from './media.ts';
import { DescriptionInputSchema, DescriptionSchema, NameSchema } from './text.ts';
import { WayfindingAppDtoSchema } from './wayfinding-screen.ts';
import { WebPageDtoSchema } from './web-page.ts';

/**
 * A media entry of a one-level playlist.
 * - `durationMs`: required for images; must be null for video (natural duration is used).
 * - `fit`: null means "use the display's default fit at publish time".
 * The kind-dependent rules are enforced by `validatePlaylist` in @tinnox/domain,
 * which has the media records; this schema only bounds the values.
 */
export const PlaylistMediaItemInputSchema = z
  .object({
    mediaId: MediaIdSchema,
    durationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs).nullable(),
    fit: FitModeSchema.nullable(),
  })
  .strict();
export type PlaylistMediaItemInput = z.infer<typeof PlaylistMediaItemInputSchema>;

/**
 * An app entry: always a time on screen, never a fit. `validatePlaylist` checks the range. A web
 * page (CMS-18) is sent as an app entry too, with the web page's id: it is an app row, and the
 * server tells the two apart by the row's type.
 */
export const PlaylistAppItemInputSchema = z
  .object({
    appId: AppIdSchema,
    durationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs),
  })
  .strict();
export type PlaylistAppItemInput = z.infer<typeof PlaylistAppItemInputSchema>;

/**
 * A page of a document item played other than at the item's time per page: its own time, or 0 to
 * skip it.
 */
export const DocumentPageExceptionSchema = z
  .object({
    page: DocumentPageNumberSchema,
    durationMs: z.number().int().nonnegative().max(ABSOLUTE.maxItemDurationMs),
  })
  .strict();
export type DocumentPageException = z.infer<typeof DocumentPageExceptionSchema>;

/** True when each value is greater than the one before it. */
const ascending = (values: readonly number[]): boolean =>
  values.every((value, i) => i === 0 || (values[i - 1] ?? Infinity) < value);

/** The exceptions of a document item: each page at most once, in page order. */
export const DocumentPageExceptionsSchema = z
  .array(DocumentPageExceptionSchema)
  .max(ABSOLUTE.maxDocumentPages)
  .refine((list) => ascending(list.map((e) => e.page)), {
    message: 'list each page once, in page order',
  });

/**
 * A document entry (CMS-17 section 6): every page of the document, in order, each for
 * `pageDurationMs`, except the pages `pageExceptions` names. `fit` applies to every page.
 * This schema only bounds the values: `validatePlaylist` in @tinnox/domain checks the times
 * against the image item's limits and, with the document's page count, refuses an exception past
 * the last page and an item that skips every page (`documentPagePlan`). At publish the item
 * becomes one image asset per page it plays (CMS-17 step 5).
 */
export const PlaylistDocumentItemInputSchema = z
  .object({
    documentId: MediaIdSchema,
    pageDurationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs),
    fit: FitModeSchema,
    pageExceptions: DocumentPageExceptionsSchema,
  })
  .strict();
export type PlaylistDocumentItemInput = z.infer<typeof PlaylistDocumentItemInputSchema>;

/** One entry of a one-level playlist: a media item, a document or an app. */
export const PlaylistItemInputSchema = z.union([
  PlaylistMediaItemInputSchema,
  PlaylistDocumentItemInputSchema,
  PlaylistAppItemInputSchema,
]);
export type PlaylistItemInput = z.infer<typeof PlaylistItemInputSchema>;

export const PlaylistMediaItemDtoSchema = z
  .object({
    id: PlaylistItemIdSchema,
    position: z.number().int().nonnegative(),
    mediaId: MediaIdSchema,
    durationMs: z.number().int().positive().nullable(),
    fit: FitModeSchema.nullable(),
    /** Current media record, so the editor can show status and thumbnails. */
    media: MediaDtoSchema,
  })
  .strict();
export type PlaylistMediaItemDto = z.infer<typeof PlaylistMediaItemDtoSchema>;

export const PlaylistAppItemDtoSchema = z
  .object({
    id: PlaylistItemIdSchema,
    position: z.number().int().nonnegative(),
    appId: AppIdSchema,
    durationMs: z.number().int().positive(),
    /** Current app record. */
    app: AppDtoSchema,
  })
  .strict();
export type PlaylistAppItemDto = z.infer<typeof PlaylistAppItemDtoSchema>;

export const PlaylistDocumentItemDtoSchema = z
  .object({
    id: PlaylistItemIdSchema,
    position: z.number().int().nonnegative(),
    documentId: MediaIdSchema,
    pageDurationMs: z.number().int().positive(),
    fit: FitModeSchema,
    pageExceptions: DocumentPageExceptionsSchema,
    /** Current document record: its status, page count and thumbnail. */
    media: MediaDtoSchema,
  })
  .strict();
export type PlaylistDocumentItemDto = z.infer<typeof PlaylistDocumentItemDtoSchema>;

/**
 * A playlist item that shows a web page (CMS-18): the app item's fields, with the web page under
 * `webPage` where an app item has an `AppDto` under `app`. It is sent as an app item
 * (`PlaylistAppItemInputSchema`, the web page's id as `appId`).
 */
export const PlaylistWebItemDtoSchema = z
  .object({
    id: PlaylistItemIdSchema,
    position: z.number().int().nonnegative(),
    appId: AppIdSchema,
    durationMs: z.number().int().positive(),
    /** Current web page record. */
    webPage: WebPageDtoSchema,
  })
  .strict();
export type PlaylistWebItemDto = z.infer<typeof PlaylistWebItemDtoSchema>;

/**
 * A playlist item that shows a map (CMS-117): the app item's fields, with the Wayfinding app
 * under `wayfindingApp` where an app item has an `AppDto` under `app`. It is sent as an app item
 * (`PlaylistAppItemInputSchema`, the Wayfinding app's id as `appId`).
 */
export const PlaylistWayfindingItemDtoSchema = z
  .object({
    id: PlaylistItemIdSchema,
    position: z.number().int().nonnegative(),
    appId: AppIdSchema,
    durationMs: z.number().int().positive(),
    /** Current Wayfinding app record. */
    wayfindingApp: WayfindingAppDtoSchema,
  })
  .strict();
export type PlaylistWayfindingItemDto = z.infer<typeof PlaylistWayfindingItemDtoSchema>;

export const PlaylistItemDtoSchema = z.union([
  PlaylistMediaItemDtoSchema,
  PlaylistDocumentItemDtoSchema,
  PlaylistAppItemDtoSchema,
  PlaylistWebItemDtoSchema,
  PlaylistWayfindingItemDtoSchema,
]);
export type PlaylistItemDto = z.infer<typeof PlaylistItemDtoSchema>;

/** The pages a document item plays, in order, each with its time on screen. */
export type DocumentPagePlan =
  | { readonly ok: true; readonly pages: readonly { page: number; durationMs: number }[] }
  | { readonly ok: false; readonly reason: 'page_out_of_range' | 'all_pages_skipped' };

/**
 * Expands a document item over a document of `pageCount` pages: each page at the item's time per
 * page or its exception's, skipped pages (time 0) left out. Refuses an exception past the last
 * page and an item that skips every page. Shared by publishing and the playlist editor.
 */
export function documentPagePlan(
  pageCount: number,
  item: {
    readonly pageDurationMs: number;
    readonly pageExceptions: readonly DocumentPageException[];
  },
): DocumentPagePlan {
  const own = new Map<number, number>();
  for (const e of item.pageExceptions) {
    if (e.page > pageCount) return { ok: false, reason: 'page_out_of_range' };
    own.set(e.page, e.durationMs);
  }
  const pages: { page: number; durationMs: number }[] = [];
  for (let page = 1; page <= pageCount; page += 1) {
    const durationMs = own.get(page) ?? item.pageDurationMs;
    if (durationMs > 0) pages.push({ page, durationMs });
  }
  return pages.length === 0 ? { ok: false, reason: 'all_pages_skipped' } : { ok: true, pages };
}

/** What a playlist can hold: the media kinds, then apps, web pages (CMS-18) and maps (CMS-117). */
export const PLAYLIST_ITEM_KINDS = [
  'image',
  'video',
  'document',
  'app',
  'web',
  'wayfinding',
] as const;
export const PlaylistItemKindSchema = z.enum(PLAYLIST_ITEM_KINDS);
export type PlaylistItemKind = z.infer<typeof PlaylistItemKindSchema>;

/** How many media ids a playlist summary carries for its thumbnail mosaic. */
export const PLAYLIST_PREVIEW_COUNT = 4;

/**
 * The longest loop a playlist can have: every item a document of the most pages, each page at the
 * longest time (about 8.6 × 10^12 ms, well inside a safe integer).
 */
export const MAX_PLAYLIST_LOOP_MS =
  ABSOLUTE.maxPlaylistItems * ABSOLUTE.maxDocumentPages * ABSOLUTE.maxItemDurationMs;

/** One row of `GET /api/playlists`. Deleted playlists are never listed. */
export const PlaylistSummaryDtoSchema = z
  .object({
    id: PlaylistIdSchema,
    name: z.string(),
    description: DescriptionSchema.nullable(),
    itemCount: z.number().int().nonnegative(),
    /**
     * Length of one loop: each image's, app's and web page's time on screen plus each video's
     * natural length, and each page a document item plays. An item with no length yet (an
     * image without a duration, a video still being checked) counts as zero.
     */
    totalDurationMs: z.number().int().nonnegative().max(MAX_PLAYLIST_LOOP_MS),
    /** The item kinds present, each once, in the order of `PLAYLIST_ITEM_KINDS`. */
    kinds: z
      .array(PlaylistItemKindSchema)
      .max(PLAYLIST_ITEM_KINDS.length)
      .refine((kinds) => ascending(kinds.map((kind) => PLAYLIST_ITEM_KINDS.indexOf(kind))), {
        message: 'each kind once, in the order of PLAYLIST_ITEM_KINDS',
      }),
    /**
     * There, and true, when a map of the playlist has touch on (CMS-118): beside a web page a push
     * refuses it (`wayfinding_touch_with_web`), which the layout editor says before the push.
     */
    holdsTouchMap: z.literal(true).optional(),
    /** The first distinct media ids in play order, for the thumbnail mosaic. */
    previewMediaIds: z.array(MediaIdSchema).max(PLAYLIST_PREVIEW_COUNT),
    /**
     * The fit of the item that shows the first of `previewMediaIds`, for a picture drawn as a
     * screen shows it (CMS-258). Null: the screen's own default fit, or no media. An answer without
     * it (an API from before it) reads as null.
     */
    previewFit: FitModeSchema.nullable().default(null),
    /** How many displays have this playlist itself assigned: they refuse its delete. */
    assignedDisplayCount: z.number().int().nonnegative(),
    /**
     * How many displays have this playlist, each once: assigned itself, or in the schedule assigned
     * (its default, an event, or a layout an event shows) or in the layout assigned (CMS-257).
     * Not there: an API from before it.
     */
    displayCount: z.number().int().nonnegative().optional(),
    createdAt: UtcTimestampSchema,
    updatedAt: UtcTimestampSchema,
  })
  .strict();
export type PlaylistSummaryDto = z.infer<typeof PlaylistSummaryDtoSchema>;

export const PlaylistDtoSchema = z
  .object({
    id: PlaylistIdSchema,
    name: z.string(),
    description: DescriptionSchema.nullable(),
    items: z.array(PlaylistItemDtoSchema),
    transition: TransitionSchema,
    shuffle: z.boolean(),
    createdAt: UtcTimestampSchema,
    updatedAt: UtcTimestampSchema,
  })
  .strict();
export type PlaylistDto = z.infer<typeof PlaylistDtoSchema>;

export const PlaylistListResponseSchema = z
  .object({ items: z.array(PlaylistSummaryDtoSchema) })
  .strict();
export type PlaylistListResponse = z.infer<typeof PlaylistListResponseSchema>;

/** `POST /api/playlists` */
export const PlaylistCreateSchema = z.object({ name: NameSchema }).strict();
export type PlaylistCreate = z.infer<typeof PlaylistCreateSchema>;

/** The fields of a whole playlist, without the version of `PUT /api/playlists/:id`. */
const playlistInputShape = {
  name: NameSchema,
  description: DescriptionInputSchema.optional(),
  transition: TransitionSchema.optional(),
  shuffle: z.boolean().optional(),
  items: z.array(PlaylistItemInputSchema).max(ABSOLUTE.maxPlaylistItems),
};

/**
 * The whole playlist as a client builds it to save: the name and the ordered item list.
 * `description` is optional: left out, the stored description stays as it is; null or an empty
 * string clears it. `transition` and `shuffle` work the same way: left out, the stored value
 * stays. No route takes it as it is: `PUT /api/playlists/:id` takes `PlaylistReplaceSchema`, which
 * adds the version the edit started from.
 */
export const PlaylistInputSchema = z.object(playlistInputShape).strict();
export type PlaylistInput = z.infer<typeof PlaylistInputSchema>;

/**
 * `PUT /api/playlists/:id` replaces the name and the whole ordered item list, as
 * `PlaylistInputSchema` describes them, from the version `expectedUpdatedAt` names (D24): another
 * stored version answers 409 `stale`.
 */
export const PlaylistReplaceSchema = z
  .object({ ...playlistInputShape, expectedUpdatedAt: ExpectedUpdatedAtSchema })
  .strict();
export type PlaylistReplace = z.infer<typeof PlaylistReplaceSchema>;

/**
 * `POST /api/playlists/:id/duplicate` takes no body. It copies the description,
 * the playback options and every item into a new playlist named by
 * `duplicatePlaylistName`, assigned to no display, and answers 201 with the copy.
 */
export const PlaylistDuplicateResponseSchema = PlaylistDtoSchema;
export type PlaylistDuplicateResponse = z.infer<typeof PlaylistDuplicateResponseSchema>;

const COPY_PREFIX = 'Copy of ';

/** Name of a duplicated playlist or layout: "Copy of X", cut to the name limit, never mid-character. */
export function duplicatePlaylistName(name: string): string {
  let result = COPY_PREFIX;
  for (const character of name.trim()) {
    if (result.length + character.length > ABSOLUTE.maxNameLength) break;
    result += character;
  }
  return result.trimEnd();
}

/** `POST /api/playlists/:id/publish`; requires the `Idempotency-Key` header. */
export const PublishRequestSchema = z.object({ displayId: DisplayIdSchema }).strict();
export type PublishRequest = z.infer<typeof PublishRequestSchema>;

/** Client-generated key; a UUID is recommended. */
export const IdempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{16,64}$/, 'Idempotency-Key must be 16 to 64 URL-safe characters');
export type IdempotencyKey = z.infer<typeof IdempotencyKeySchema>;

export const PublishResponseSchema = z
  .object({
    publicationId: PublicationIdSchema,
    displayId: DisplayIdSchema,
    playlistId: PlaylistIdSchema,
    createdAt: UtcTimestampSchema,
    /** True when this response repeats an earlier publish with the same Idempotency-Key. */
    replayed: z.boolean(),
    manifest: ManifestSchema,
  })
  .strict();
export type PublishResponse = z.infer<typeof PublishResponseSchema>;

/** Why a publish was refused. Returned in `error.details[].code` with `publication_rejected`. */
export const PUBLISH_REJECTION_CODES = [
  'playlist_empty',
  'too_many_items',
  'media_missing',
  'app_missing',
  'media_not_ready',
  'media_failed',
  'duration_required',
  'duration_not_allowed',
  'duration_out_of_range',
  'unsupported_media_type',
  'unsupported_codec',
  'unsupported_fit',
  'content_rect_unsupported',
  'canvas_too_large',
  'asset_too_large',
  'video_resolution_too_large',
  'audio_unsupported',
  'multiple_regions_unsupported',
  'zone_too_small',
  'zone_count_out_of_range',
  'zone_overlap',
  // A document item (CMS-17 section 6): an exception past the last page, every page skipped, or
  // a document in a playlist that plays in random order, which would scatter its pages.
  'document_page_out_of_range',
  'document_all_pages_skipped',
  'document_in_shuffled_playlist',
  // A web item (CMS-18 section 4.3): the environment's or the organisation's switch is off, or
  // the screen's route shows none (capability `webPages`); or web items in two zones of a layout.
  'web_pages_not_enabled',
  'web_in_more_than_one_zone',
  // A wayfinding item (CMS-117, docs/wayfinding-plan.md section 6.5): the organisation's switch
  // is off, or the screen's route shows no maps (capability `wayfinding`); what the Wayfinding
  // app names is no longer fit at the push (its map deleted or with nothing published, its place
  // not on the published map, its link revoked); maps in two zones of a layout; or a map with
  // touch on in one publication with a web page (CMS-118).
  'wayfinding_not_enabled',
  'wayfinding_map_unavailable',
  'wayfinding_place_hidden',
  'wayfinding_link_unavailable',
  'wayfinding_in_two_zones',
  'wayfinding_touch_with_web',
  // The built manifest is over the database's cap (CMS-142, Q11 a; measured before the insert).
  'manifest_too_large',
  // A directory (CMS-142) while DIRECTORY_APPS_ENABLED is off: no released player reads manifest
  // version 7 yet.
  'directory_not_enabled',
  // A text app with a size, weight or side of its own (CMS-200) while MANIFEST_V8_ENABLED is off:
  // the screens' players do not read manifest version 8 yet.
  'text_look_not_enabled',
  // An event of a schedule has a date (CMS-199) while MANIFEST_V8_ENABLED is off: the screens'
  // players do not read manifest version 8 yet.
  'schedule_dates_not_enabled',
  // An event or the default of a schedule shows a layout (CMS-203) while MANIFEST_V9_ENABLED is
  // off: the screens' players do not read manifest version 9 yet.
  'schedule_layouts_not_enabled',
  // A layout that an event of a schedule names no longer exists. Only in a push plan, which
  // reads without locks: in a push the foreign key and the share lock hold the layout.
  'layout_missing',
  // The organisation is in try-out or its licences have ended (docs/licence-phase-1-build-spec.md
  // section 6.3): the one issue of every screen it publishes or pushes to, decided before the
  // content is checked.
  'licence_required',
  // The screen is parked: the organisation has more screens in use than licences, and this is
  // one of those added last (docs/licence-parked-screens-design.md section 3.3). The one issue
  // of that screen, decided after licence_required and before the content is checked.
  'screen_parked',
] as const;
export const PublishRejectionCodeSchema = z.enum(PUBLISH_REJECTION_CODES);
export type PublishRejectionCode = z.infer<typeof PublishRejectionCodeSchema>;
