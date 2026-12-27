import { hasTextLook } from '@tinnox/contracts';
import type {
  AppContent,
  Canvas,
  DocumentPageException,
  CapabilityProfile,
  DeliveryRouteId,
  FitMode,
  ManifestAssetKind,
  ManifestMediaType,
  ManifestWayfindingItem,
  ManifestWebFallback,
  MediaKind,
  MediaMimeType,
  MediaStatus,
  PublishRejectionCode,
  Rect,
  Rotation,
  Transition,
  WorkingHours,
} from '@tinnox/contracts';

/** The facts about a display that publishing needs. */
export interface DisplayTarget {
  readonly id: string;
  readonly canvas: Canvas;
  readonly contentRect: Rect | null;
  readonly defaultFit: FitMode;
  readonly route: DeliveryRouteId;
  readonly rotation: Rotation;
  readonly workingHours: WorkingHours | null;
  /** IANA zone of the display's site. */
  readonly timeZone: string;
}

/** The facts about a media record that playlist rules need (a subset of MediaDto). */
export interface MediaRecord {
  readonly id: string;
  readonly kind: MediaKind;
  readonly status: MediaStatus;
  readonly mimeType: MediaMimeType | null;
  readonly bytes: number | null;
  readonly sha256: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly durationMs: number | null;
  readonly codec: string | null;
  /** Availability window, wall clock YYYY-MM-DDTHH:mm in each screen's site zone. */
  readonly availableFrom: string | null;
  readonly availableUntil: string | null;
  /**
   * A ready document only (CMS-17): its page count and its page rows in page order, each an image
   * the publication plays. Absent for every other record. A document with no page count (still
   * converting, or failed) plays nothing.
   */
  readonly pageCount?: number | null;
  readonly pages?: readonly DocumentPageRecord[];
}

/**
 * A page of a document (CMS-17 section 3.1): its own media row, a JPEG image, whose window,
 * time and fit are its document's and its item's.
 */
export interface DocumentPageRecord {
  readonly id: string;
  readonly pageNumber: number;
  readonly mimeType: MediaMimeType | null;
  readonly bytes: number | null;
  readonly sha256: string | null;
  readonly width: number | null;
  readonly height: number | null;
}

/** The facts about a built-in app that publishing needs. */
export interface BuiltInAppRecord {
  readonly id: string;
  readonly content: AppContent;
}

/**
 * A web page among a playlist's apps (CMS-18): an app row of the type `web`, which a playlist
 * item names as it names an app, with what publishing writes into manifest version 6 (section
 * 4.1). `url` is the stored canonical address, a secret link (section 2.3): it goes into the
 * manifest and nowhere else, never into an issue's message.
 */
export interface WebPageRecord {
  readonly id: string;
  readonly webPage: true;
  readonly url: string;
  readonly pageWidthPx: number;
  /** The fallback image the row names (`app.fallback_media_id`), or null when it has none. */
  readonly fallbackMediaId: string | null;
  /**
   * That image's record, read with the row; null when the row names none or the image was not
   * found (deleted, or a document's page).
   */
  readonly fallback: MediaRecord | null;
}

/** Why a Wayfinding app cannot be pushed as it stands. */
export type WayfindingAppProblem =
  'not_enabled' | 'map_unavailable' | 'place_hidden' | 'link_unavailable';

/**
 * A Wayfinding app among a playlist's apps (CMS-117): an app row of the type `wayfinding`, which
 * a playlist item names as it names an app. The API judges what the app names when it loads the
 * row, as its own routes judge it at a save (the organisation's switch, the map's published
 * version, the place in that version's public part, the link), and gives either what the push
 * writes into manifest version 7 or the first reason it cannot. `code` carries the link's token:
 * it goes into the manifest and nowhere else, never into an issue's message.
 */
export interface WayfindingAppRecord {
  readonly id: string;
  readonly wayfinding: true;
  readonly resolved:
    | ({ readonly ok: true } & Pick<
        ManifestWayfindingItem,
        'map' | 'hereRef' | 'facingDegrees' | 'categories' | 'code' | 'touch'
      >)
    | { readonly ok: false; readonly problem: WayfindingAppProblem };
}

/** An app row a playlist item may name: a built-in app, a web page or a Wayfinding app. */
export type AppRecord = BuiltInAppRecord | WebPageRecord | WayfindingAppRecord;

export function isWebPageRecord(record: AppRecord): record is WebPageRecord {
  return 'webPage' in record;
}

export function isWayfindingAppRecord(record: AppRecord): record is WayfindingAppRecord {
  return 'wayfinding' in record;
}

/** A directory (CMS-142): a built-in app that needs manifest version 7. */
export function isDirectoryRecord(record: AppRecord): boolean {
  return 'content' in record && record.content.type === 'directory';
}

/** A text app with a size, weight or side of its own (CMS-200), which needs manifest version 8. */
export function hasTextLookRecord(record: AppRecord): boolean {
  return 'content' in record && hasTextLook(record.content);
}

export interface DraftMediaItem {
  readonly mediaId: string;
  readonly durationMs: number | null;
  readonly fit: FitMode | null;
}

export interface DraftAppItem {
  readonly appId: string;
  readonly durationMs: number;
}

/**
 * A document (CMS-17 section 6): every page in order at `pageDurationMs`, except the pages
 * `pageExceptions` names (0 skips one), each with `fit`. Expanded at publish into one image
 * asset per page it plays.
 */
export interface DraftDocumentItem {
  readonly documentId: string;
  readonly pageDurationMs: number;
  readonly fit: FitMode;
  readonly pageExceptions: readonly DocumentPageException[];
}

export type DraftItem = DraftMediaItem | DraftDocumentItem | DraftAppItem;

export function isAppDraftItem(item: DraftItem): item is DraftAppItem {
  return 'appId' in item;
}

export function isDocumentDraftItem(item: DraftItem): item is DraftDocumentItem {
  return 'documentId' in item;
}

/** The media row an item names: its media's or its document's; null for an app. */
export function draftMediaId(item: DraftItem): string | null {
  if (isAppDraftItem(item)) return null;
  return isDocumentDraftItem(item) ? item.documentId : item.mediaId;
}

/** One problem found while validating or publishing. `index` is the playlist position, or null for a whole-playlist problem. */
export interface PublishIssue {
  readonly index: number | null;
  readonly code: PublishRejectionCode;
  /** Complete sentence suitable for an operator. */
  readonly message: string;
  /** Set for a scheduled screen: the full issue path, replacing the default `playlist` / `items[n]`. */
  readonly path?: string;
}

/** A fully resolved media entry: everything a route needs to judge and deliver it. */
export interface ResolvedMediaItem {
  readonly assetId: string;
  readonly kind: ManifestAssetKind;
  readonly mediaType: ManifestMediaType;
  readonly codec: string | null;
  readonly bytes: number;
  readonly sha256: string;
  readonly durationMs: number;
  readonly fit: FitMode;
  readonly width: number;
  readonly height: number;
  readonly availableFrom: string | null;
  readonly availableUntil: string | null;
}

/** A resolved app entry: a copy of the app's content, so the publication never refers back to the row. */
export interface ResolvedAppItem {
  readonly kind: 'app';
  readonly appId: string;
  readonly durationMs: number;
  readonly content: AppContent;
}

/**
 * A resolved web page entry (CMS-18 section 4.1): the app row's canonical address and width, the
 * item's time and window, and its fallback image resolved as a media item is, or null. Written
 * only into manifest version 6 (`buildPublicationDraft` resolves it, build step 6). The window
 * has a media item's meaning (`ManifestWebItemSchema`); a web page row stores none (migration
 * 0024 gave `app` no window column), so publishing writes null, and the fallback image's own
 * window is not the page's (design section 9.6, choice 3).
 */
export interface ResolvedWebItem {
  readonly kind: 'web';
  readonly appId: string;
  readonly url: string;
  readonly pageWidthPx: number;
  readonly durationMs: number;
  readonly fallback: ManifestWebFallback | null;
  readonly availableFrom: string | null;
  readonly availableUntil: string | null;
}

/**
 * A resolved map entry (wayfinding step 3.1): what manifest version 7 carries for it, in the
 * contract's own shape, since nothing of it is resolved from the display. The push reads it from
 * the Wayfinding app, the map's published version and the link's row.
 */
export type ResolvedWayfindingItem = ManifestWayfindingItem;

export type ResolvedItem =
  ResolvedMediaItem | ResolvedAppItem | ResolvedWebItem | ResolvedWayfindingItem;

/** Playlist options carried into a publication. */
export interface PlaybackOptions {
  readonly transition: Transition;
  readonly shuffle: boolean;
}

/**
 * A layout of a publication's schedule (CMS-203): its zones, `[0]` the main zone, each a
 * rectangle in canvas pixels, already resolved for the target display, and the run it plays, an
 * index into the schedule's `playlists`.
 */
export interface DraftScheduleLayout {
  readonly zones: readonly { readonly rect: Rect; readonly playlist: number }[];
}

/**
 * The schedule of a publication: `playlists` are consecutive runs of the draft's `items`
 * (`[0]` is the default's: the default playlist, or the main zone of the default layout) and
 * `events` are the weekly rules in priority order, each with its first and its last day
 * (CMS-199), null for no limit. An event names its playlist or its layout by index, exactly one
 * (CMS-203). `layouts` holds each layout once and is absent, never empty, when the schedule
 * names none; `defaultLayout` is absent when run 0 fills the screen whenever no event wins.
 */
export interface DraftSchedule {
  readonly playlists: readonly {
    readonly count: number;
    readonly transition: Transition;
    readonly shuffle: boolean;
  }[];
  readonly layouts?: readonly DraftScheduleLayout[] | undefined;
  readonly defaultLayout?: number | undefined;
  readonly events: readonly {
    readonly playlist?: number | undefined;
    readonly layout?: number | undefined;
    readonly days: readonly boolean[];
    readonly start: string;
    readonly end: string;
    readonly startDate: string | null;
    readonly endDate: string | null;
  }[];
}

/**
 * One zone of a layout's publication: a rectangle in canvas pixels, already resolved for the
 * target display, and a run of `count` consecutive entries of the draft's `items`. [0] is the
 * main zone; its run starts at 0.
 */
export interface DraftZone {
  readonly rect: Rect;
  readonly count: number;
  readonly transition: Transition;
  readonly shuffle: boolean;
}

/**
 * Vendor-neutral description of what is about to be published. It carries no
 * route-specific data; a delivery route validates it against its capability profile.
 */
export interface PublicationDraft {
  readonly displayId: string;
  readonly canvas: Canvas;
  readonly contentRect: Rect | null;
  readonly audio: false;
  /**
   * With a schedule: every playlist's items in one list, default playlist first. With a
   * layout: every zone's items, main zone first.
   */
  readonly items: readonly ResolvedItem[];
  /** With a schedule: the default playlist's. With a layout: the main zone's. */
  readonly transition: Transition;
  readonly shuffle: boolean;
  readonly rotation: Rotation;
  readonly workingHours: WorkingHours | null;
  readonly timeZone: string;
  /** Null unless the assigned schedule can show more than one scene (a playlist, or a layout). */
  readonly schedule: DraftSchedule | null;
  /** Null unless a layout is assigned. Never set together with `schedule`. */
  readonly zones: readonly DraftZone[] | null;
  /**
   * The playlist position of each entry of `items`, set only when a document item was expanded
   * into its pages (CMS-17), so a route's issue names the item the operator sees. Absent: each
   * entry is at its own position. Never set on a schedule's or a layout's combined draft.
   */
  readonly positions?: readonly number[];
}

/**
 * The part of a delivery route that publishing depends on. Declared here so
 * that the domain never imports a delivery implementation; every DeliveryRoute
 * in @tinnox/delivery satisfies it structurally.
 */
export interface PublicationValidator {
  capabilities(): CapabilityProfile;
  validate(draft: PublicationDraft): readonly PublishIssue[];
}
