import { z } from 'zod';
import {
  AppContentSchema,
  ClockSettingsSchema,
  CountdownSettingsSchema,
  DateSettingsSchema,
  QrSettingsSchema,
  TickerSettingsSchema,
} from './app.ts';
import {
  CanvasSchema,
  contentRectProblem,
  FitModeSchema,
  RectSchema,
  rectsOverlap,
  RotationSchema,
  type Rotation,
} from './canvas.ts';
import { ColourSchema } from './colour.ts';
import { DirectorySettingsSchema } from './directory.ts';
import { WorkingHoursSchema, type WorkingHours } from './display.ts';
import {
  AppIdSchema,
  DisplayIdSchema,
  LocalDateTimeSchema,
  MediaIdSchema,
  PublicationIdSchema,
  Sha256HexSchema,
  TimeZoneSchema,
  UtcTimestampSchema,
} from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import {
  checkScheduleDates,
  checkScheduleRule,
  scheduleDatesShape,
  scheduleRuleShape,
} from './schedule.ts';
import { appTextSchema } from './text.ts';
import { ManifestWayfindingItemSchema, type ManifestWayfindingItem } from './wayfinding-screen.ts';
import { StoredWebAddressSchema, WebPageWidthSchema } from './web-page.ts';

export const MANIFEST_SCHEMA_VERSION = 1;
export const MANIFEST_SCHEMA_VERSION_V2 = 2;
export const MANIFEST_SCHEMA_VERSION_V3 = 3;
export const MANIFEST_SCHEMA_VERSION_V4 = 4;
export const MANIFEST_SCHEMA_VERSION_V5 = 5;
export const MANIFEST_SCHEMA_VERSION_V6 = 6;
export const MANIFEST_SCHEMA_VERSION_V7 = 7;
export const MANIFEST_SCHEMA_VERSION_V8 = 8;
export const MANIFEST_SCHEMA_VERSION_V9 = 9;

/**
 * The kinds and types of a manifest's media assets, frozen with player 0.1.0 and the same in every
 * manifest version. Kept apart from the library's lists (`MEDIA_KINDS`, `MEDIA_MIME_TYPES`): a
 * document is published as image assets of its pages, so the library widens and no manifest does.
 * Widening these needs a new manifest version and a player that reads it.
 */
export const MANIFEST_ASSET_KINDS = ['image', 'video'] as const;
export const ManifestAssetKindSchema = z.enum(MANIFEST_ASSET_KINDS);
export type ManifestAssetKind = z.infer<typeof ManifestAssetKindSchema>;

export const MANIFEST_MEDIA_TYPES = ['image/jpeg', 'image/png', 'video/mp4'] as const;
export const ManifestMediaTypeSchema = z.enum(MANIFEST_MEDIA_TYPES);
export type ManifestMediaType = z.infer<typeof ManifestMediaTypeSchema>;

export const ManifestAssetV1Schema = z
  .object({
    /** Stable private media reference. Not a URL; download URLs are issued separately. */
    assetId: MediaIdSchema,
    mediaType: ManifestMediaTypeSchema,
    kind: ManifestAssetKindSchema,
    bytes: z.number().int().positive().max(ABSOLUTE.maxAssetBytes),
    sha256: Sha256HexSchema,
    /** Time on screen. For video this is the natural duration. */
    durationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs),
    fit: FitModeSchema,
    /** Intrinsic pixel size, so a player can lay out before decoding. */
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .strict();
export type ManifestAssetV1 = z.infer<typeof ManifestAssetV1Schema>;

const manifestV1Object = z
  .object({
    schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION),
    publicationId: PublicationIdSchema,
    displayId: DisplayIdSchema,
    createdAt: UtcTimestampSchema,
    canvas: CanvasSchema,
    contentRect: RectSchema.nullable(),
    /** Always true in M0. */
    muted: z.literal(true),
    assets: z.array(ManifestAssetV1Schema).min(1).max(ABSOLUTE.maxPlaylistItems),
  })
  .strict();

/**
 * Checks shared by every manifest version (zod refuses `.extend()` on a refined object).
 * Repeated assets are checked over every file the manifest names (`manifestItemFiles`): a media
 * item's, and a web item's fallback image. An app item names none.
 */
function checkManifestBody(
  m: {
    canvas: ManifestV1['canvas'];
    contentRect: ManifestV1['contentRect'];
    assets: ManifestItem[];
  },
  ctx: z.RefinementCtx,
): void {
  if (m.contentRect !== null) {
    const problem = contentRectProblem(m.canvas, m.contentRect);
    if (problem !== null) ctx.addIssue({ code: 'custom', path: ['contentRect'], message: problem });
  }
  const seen = new Map<string, ManifestFile>();
  m.assets.forEach((asset, index) => {
    for (const file of manifestItemFiles(asset)) {
      const first = seen.get(file.assetId);
      if (first === undefined) {
        seen.set(file.assetId, file);
      } else if (
        first.sha256 !== file.sha256 ||
        first.bytes !== file.bytes ||
        first.mediaType !== file.mediaType
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['assets', index],
          message: 'repeated assetId must carry identical bytes, sha256 and mediaType',
        });
      }
    }
  });
}

/**
 * Immutable publication manifest, version 1. Stored verbatim in `publication.manifest`.
 * `assets` is the ordered play list; the same assetId may appear more than once.
 */
export const ManifestV1Schema = manifestV1Object.superRefine(checkManifestBody);
export type ManifestV1 = z.infer<typeof ManifestV1Schema>;

export const TRANSITIONS = ['cut', 'fade'] as const;
export const TransitionSchema = z.enum(TRANSITIONS);
export type Transition = z.infer<typeof TransitionSchema>;

/** A v1 asset plus its availability window, wall clock in the site's zone. */
export const ManifestAssetV2Schema = ManifestAssetV1Schema.extend({
  availableFrom: LocalDateTimeSchema.nullable(),
  availableUntil: LocalDateTimeSchema.nullable(),
}).strict();
export type ManifestAssetV2 = z.infer<typeof ManifestAssetV2Schema>;

/** Checks of version 2 and later: the common body plus window order on media and web items. */
function checkManifestV2Body(
  m: {
    canvas: ManifestV1['canvas'];
    contentRect: ManifestV1['contentRect'];
    assets: ManifestItem[];
  },
  ctx: z.RefinementCtx,
): void {
  checkManifestBody(m, ctx);
  m.assets.forEach((asset, index) => {
    if (
      (isMediaItem(asset) || isWebItem(asset)) &&
      'availableFrom' in asset &&
      asset.availableFrom !== null &&
      asset.availableUntil !== null &&
      asset.availableFrom >= asset.availableUntil
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['assets', index, 'availableUntil'],
        message: 'availableUntil must be after availableFrom',
      });
    }
  });
}

const manifestV2Object = manifestV1Object
  .extend({
    schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION_V2),
    /** Zone of the screen's site; working hours and windows are read in it. */
    timeZone: TimeZoneSchema,
    transition: TransitionSchema,
    shuffle: z.boolean(),
    rotation: RotationSchema,
    /** Null means always on. */
    workingHours: WorkingHoursSchema.nullable(),
    assets: z.array(ManifestAssetV2Schema).min(1).max(ABSOLUTE.maxPlaylistItems),
  })
  .strict();

/**
 * Manifest version 2: version 1 plus playback options and time rules. Written
 * only when a draft needs one of them. Every field is required. Frozen: a
 * released player parses it strictly.
 */
export const ManifestV2Schema = manifestV2Object.superRefine(checkManifestV2Body);
export type ManifestV2 = z.infer<typeof ManifestV2Schema>;

const manifestAppItemFields = {
  kind: z.literal('app'),
  appId: AppIdSchema,
  durationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs),
};

/**
 * A built-in app in the play list. Carries a copy of the app's content, not a
 * reference, so the player needs nothing else. No `assetId` on purpose: an app
 * is not media and never gets a download URL. Its content is every app type and setting of today
 * (`AppContentSchema`), so it is the item of the newest version only; versions 3 to 6 have
 * `ManifestAppItemV3Schema` and version 7 `ManifestAppItemV7Schema`.
 */
export const ManifestAppItemSchema = z
  .object({ ...manifestAppItemFields, content: AppContentSchema })
  .strict();
export type ManifestAppItem = z.infer<typeof ManifestAppItemSchema>;

/**
 * The text app's settings in versions 3 to 7. Frozen, and a copy of its own: a setting that
 * `TextSettingsSchema` gains (CMS-200) reaches version 8 and none of these.
 */
const ManifestTextSettingsV3Schema = z
  .object({
    heading: appTextSchema(60, 'heading'),
    body: appTextSchema(280, 'message', { multiLine: true }),
    textColour: ColourSchema,
    backgroundColour: ColourSchema,
  })
  .strict()
  .refine((s) => s.heading !== '' || s.body !== '', {
    path: ['heading'],
    message: 'enter a heading or a message',
  });

/**
 * What an app item of versions 3 to 6 shows: the six app types those versions were released
 * with. Frozen, and written out so that a type added to `AppContentSchema` does not reach a
 * version whose released players refuse it as `malformed`; a new type is a new manifest
 * version. Held by manifest-frozen-apps.test.ts. The other five settings schemas are shared with
 * `AppContentSchema`: a change to one of them is a change to these versions, so it needs a
 * frozen copy here first, as the text app has.
 */
export const ManifestAppContentV3Schema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('clock'), settings: ClockSettingsSchema }).strict(),
  z.object({ type: z.literal('date'), settings: DateSettingsSchema }).strict(),
  z.object({ type: z.literal('countdown'), settings: CountdownSettingsSchema }).strict(),
  z.object({ type: z.literal('ticker'), settings: TickerSettingsSchema }).strict(),
  z.object({ type: z.literal('qr'), settings: QrSettingsSchema }).strict(),
  z.object({ type: z.literal('text'), settings: ManifestTextSettingsV3Schema }).strict(),
]);

/** The app item of versions 3 to 6, and of a player's stored record. Frozen. */
export const ManifestAppItemV3Schema = z
  .object({ ...manifestAppItemFields, content: ManifestAppContentV3Schema })
  .strict();
export type ManifestAppItemV3 = z.infer<typeof ManifestAppItemV3Schema>;

/** What an app item of version 7 shows: the six types of versions 3 to 6, and a directory. Frozen. */
export const ManifestAppContentV7Schema = z.discriminatedUnion('type', [
  ...ManifestAppContentV3Schema.options,
  z.object({ type: z.literal('directory'), settings: DirectorySettingsSchema }).strict(),
]);

/** The app item of version 7. Frozen. */
export const ManifestAppItemV7Schema = z
  .object({ ...manifestAppItemFields, content: ManifestAppContentV7Schema })
  .strict();
export type ManifestAppItemV7 = z.infer<typeof ManifestAppItemV7Schema>;

export const ManifestItemV3Schema = z.union([ManifestAssetV2Schema, ManifestAppItemV3Schema]);
export type ManifestItemV3 = z.infer<typeof ManifestItemV3Schema>;

/**
 * Manifest version 3: version 2 plus app items. Written only when a draft holds
 * an app. Frozen.
 */
export const ManifestV3Schema = manifestV2Object
  .extend({
    schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION_V3),
    assets: z.array(ManifestItemV3Schema).min(1).max(ABSOLUTE.maxPlaylistItems),
  })
  .strict()
  .superRefine(checkManifestV2Body);
export type ManifestV3 = z.infer<typeof ManifestV3Schema>;

/** One playlist of a scheduled manifest: a run of `count` consecutive entries of `assets`. */
export const ManifestSchedulePlaylistSchema = z
  .object({
    count: z.number().int().positive().max(ABSOLUTE.maxPlaylistItems),
    transition: TransitionSchema,
    shuffle: z.boolean(),
  })
  .strict();
export type ManifestSchedulePlaylist = z.infer<typeof ManifestSchedulePlaylistSchema>;

/** A weekly event of a scheduled manifest. `playlist` is an index into `schedule.playlists`. */
export const ManifestScheduleEventSchema = z
  .object({
    playlist: z.number().int().nonnegative().max(ABSOLUTE.maxScheduleEvents),
    ...scheduleRuleShape,
  })
  .strict()
  .superRefine(checkScheduleRule);
export type ManifestScheduleEvent = z.infer<typeof ManifestScheduleEventSchema>;

/**
 * The schedule of a manifest. `playlists` are consecutive slices of `assets`: `[0]` is the
 * default playlist, which plays whenever no event applies, and a playlist that is used several
 * times appears once. `events` are in priority order (see `eventCovers`). The server only
 * writes this block with two or more playlists; a player must handle one.
 *
 * No playlist id, no schedule id and no slice start: a player reads none of them.
 */
export const ManifestScheduleSchema = z
  .object({
    playlists: z
      .array(ManifestSchedulePlaylistSchema)
      .min(1)
      .max(ABSOLUTE.maxScheduleEvents + 1),
    events: z.array(ManifestScheduleEventSchema).min(1).max(ABSOLUTE.maxScheduleEvents),
  })
  .strict();
export type ManifestSchedule = z.infer<typeof ManifestScheduleSchema>;

/** What the checks of versions 4 to 6 read: the body, the items and the top-level playlist options. */
interface PlaylistBody {
  canvas: ManifestV1['canvas'];
  contentRect: ManifestV1['contentRect'];
  assets: ManifestItem[];
  transition: Transition;
  shuffle: boolean;
}

/** Checks of version 4: those of version 2 over the flat list, plus the schedule block. */
function checkManifestV4Body(
  m: PlaylistBody & { schedule: ManifestSchedule },
  ctx: z.RefinementCtx,
): void {
  checkManifestV2Body(m, ctx);
  const { playlists, events } = m.schedule;
  if (playlists.reduce((sum, playlist) => sum + playlist.count, 0) !== m.assets.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['schedule', 'playlists'],
      message: 'playlist counts must add up to the number of assets',
    });
  }
  events.forEach((event, index) => {
    if (event.playlist >= playlists.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['schedule', 'events', index, 'playlist'],
        message: 'playlist must be an index into schedule.playlists',
      });
    }
  });
  const first = playlists[0];
  if (first !== undefined && (first.transition !== m.transition || first.shuffle !== m.shuffle)) {
    ctx.addIssue({
      code: 'custom',
      path: ['schedule', 'playlists', 0],
      message: 'the first playlist must carry the top-level transition and shuffle',
    });
  }
}

/**
 * Manifest version 4: version 3 plus `schedule`. Written only when the assigned schedule has
 * an event that uses a playlist other than its default. `assets` is every playlist's items in
 * one flat list, default playlist first; the top-level `transition` and `shuffle` are the
 * default playlist's. Frozen.
 */
export const ManifestV4Schema = manifestV2Object
  .extend({
    schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION_V4),
    assets: z.array(ManifestItemV3Schema).min(1).max(ABSOLUTE.maxPlaylistItems),
    schedule: ManifestScheduleSchema,
  })
  .strict()
  .superRefine(checkManifestV4Body);
export type ManifestV4 = z.infer<typeof ManifestV4Schema>;

/**
 * One zone of a layout's manifest: a rectangle in canvas pixels, inside the content rectangle
 * (the whole canvas when there is none), and the next `count` entries of `assets`, played with
 * this zone's transition and shuffle. `zones[0]` is the main zone.
 */
export const ManifestZoneSchema = z
  .object({
    rect: RectSchema,
    count: z.number().int().positive().max(ABSOLUTE.maxPlaylistItems),
    transition: TransitionSchema,
    shuffle: z.boolean(),
  })
  .strict();
export type ManifestZone = z.infer<typeof ManifestZoneSchema>;

/** Checks of version 5: those of version 2 over the flat list, plus the zones. */
function checkManifestV5Body(
  m: PlaylistBody & { zones: ManifestZone[] },
  ctx: z.RefinementCtx,
): void {
  checkManifestV2Body(m, ctx);
  if (m.zones.reduce((sum, zone) => sum + zone.count, 0) !== m.assets.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['zones'],
      message: 'zone counts must add up to the number of assets',
    });
  }
  const first = m.zones[0];
  if (first !== undefined && (first.transition !== m.transition || first.shuffle !== m.shuffle)) {
    ctx.addIssue({
      code: 'custom',
      path: ['zones', 0],
      message: 'the first zone must carry the top-level transition and shuffle',
    });
  }
  const area = m.contentRect ?? { x: 0, y: 0, width: m.canvas.width, height: m.canvas.height };
  m.zones.forEach((zone, i) => {
    const r = zone.rect;
    if (
      r.x < area.x ||
      r.y < area.y ||
      r.x + r.width > area.x + area.width ||
      r.y + r.height > area.y + area.height
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['zones', i, 'rect'],
        message: 'the zone must lie inside the content rectangle',
      });
    }
    if (m.zones.slice(0, i).some((other) => rectsOverlap(other.rect, r))) {
      ctx.addIssue({
        code: 'custom',
        path: ['zones', i, 'rect'],
        message: 'zones must not overlap',
      });
    }
  });
}

/**
 * Manifest version 5: version 3 plus `zones`. Written exactly when the screen has a layout
 * assigned. `assets` is every zone's items in one flat list, zone 0 (the main zone) first; the
 * top-level `transition` and `shuffle` are the main zone's. No layout id or name: a player reads
 * neither. Frozen once player 0.5.0 is released; the next addition is version 6 (web items).
 */
export const ManifestV5Schema = manifestV2Object
  .extend({
    schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION_V5),
    assets: z.array(ManifestItemV3Schema).min(1).max(ABSOLUTE.maxPlaylistItems),
    zones: z.array(ManifestZoneSchema).min(2).max(ABSOLUTE.maxLayoutZones),
  })
  .strict()
  .superRefine(checkManifestV5Body);
export type ManifestV5 = z.infer<typeof ManifestV5Schema>;

/** The fallback image of a web item may be a JPEG or a PNG: the image media types. */
export const MANIFEST_FALLBACK_MEDIA_TYPES = ['image/jpeg', 'image/png'] as const;

/**
 * The fallback image of a web item (CMS-18 section 2.1): an ordinary image of the organisation's
 * library, shown for the item's time when the page cannot be shown. It carries what a media item
 * carries for its download and its check (`bytes`, `sha256`, `mediaType`) and its layout
 * (`width`, `height`, `fit`), so the player downloads and verifies it with the other assets.
 */
export const ManifestWebFallbackSchema = z
  .object({
    assetId: MediaIdSchema,
    mediaType: z.enum(MANIFEST_FALLBACK_MEDIA_TYPES),
    bytes: z.number().int().positive().max(ABSOLUTE.maxAssetBytes),
    sha256: Sha256HexSchema,
    fit: FitModeSchema,
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .strict();
export type ManifestWebFallback = z.infer<typeof ManifestWebFallbackSchema>;

/**
 * A web page in the play list (CMS-18 section 4.1). `url` is the canonical `href` the API stored
 * (`StoredWebAddressSchema`); the player loads it live and never sends it anywhere: not in a
 * heartbeat, an error message or a play record. `pageWidthPx` is the width the page is laid out
 * at before it is scaled to its box. `fallback` is null when the web page has none: the item is
 * then skipped when the page cannot be shown. The availability window is the media item's.
 */
export const ManifestWebItemSchema = z
  .object({
    kind: z.literal('web'),
    appId: AppIdSchema,
    url: StoredWebAddressSchema,
    pageWidthPx: WebPageWidthSchema,
    durationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs),
    fallback: ManifestWebFallbackSchema.nullable(),
    availableFrom: LocalDateTimeSchema.nullable(),
    availableUntil: LocalDateTimeSchema.nullable(),
  })
  .strict();
export type ManifestWebItem = z.infer<typeof ManifestWebItemSchema>;

export const ManifestItemV6Schema = z.union([
  ManifestAssetV2Schema,
  ManifestAppItemV3Schema,
  ManifestWebItemSchema,
]);
export type ManifestItemV6 = z.infer<typeof ManifestItemV6Schema>;

/**
 * Checks of version 6: version 3's, 4's or 5's, by the shape the document has. A schedule and
 * zones together are refused, as the server never writes both.
 */
function checkManifestV6Body(
  m: PlaylistBody & {
    schedule?: ManifestSchedule | undefined;
    zones?: ManifestZone[] | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  if (m.schedule !== undefined && m.zones !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['zones'],
      message: 'a manifest has a schedule or zones, not both',
    });
    return;
  }
  if (m.schedule !== undefined) checkManifestV4Body({ ...m, schedule: m.schedule }, ctx);
  else if (m.zones !== undefined) checkManifestV5Body({ ...m, zones: m.zones }, ctx);
  else checkManifestV2Body(m, ctx);
}

/**
 * Manifest version 6 (CMS-18 section 4.1): version 3's shape (flat items), version 4's (with
 * `schedule`) or version 5's (with `zones`), with one more item kind, `web`. `schedule` and
 * `zones` are absent, not null, when the document has neither, as in versions 3 to 5. Written
 * exactly when an item of the publication is a web item; every other screen keeps getting
 * versions 1 to 5. A released player that does not know 6 reports `manifest_unsupported_version`
 * and keeps its last content.
 */
export const ManifestV6Schema = manifestV2Object
  .extend({
    schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION_V6),
    assets: z.array(ManifestItemV6Schema).min(1).max(ABSOLUTE.maxPlaylistItems),
    schedule: ManifestScheduleSchema.optional(),
    zones: z.array(ManifestZoneSchema).min(2).max(ABSOLUTE.maxLayoutZones).optional(),
  })
  .strict()
  .superRefine(checkManifestV6Body);
export type ManifestV6 = z.infer<typeof ManifestV6Schema>;

export const ManifestItemV7Schema = z.union([
  ManifestAssetV2Schema,
  ManifestAppItemV7Schema,
  ManifestWebItemSchema,
  ManifestWayfindingItemSchema,
]);
export type ManifestItemV7 = z.infer<typeof ManifestItemV7Schema>;

/**
 * Manifest version 7 (docs/wayfinding-plan.md section 6.5): version 6 with one more item kind,
 * `wayfinding`, a map drawn by the screen (./wayfinding-screen.ts), and one more app type,
 * `directory` (CMS-142, ./directory.ts). Written exactly when an item of the publication is a
 * wayfinding item or a directory app; every other screen keeps getting versions 1 to 6. A
 * released player that does not know 7 reports `manifest_unsupported_version` and keeps its last
 * content.
 */
export const ManifestV7Schema = manifestV2Object
  .extend({
    schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION_V7),
    assets: z.array(ManifestItemV7Schema).min(1).max(ABSOLUTE.maxPlaylistItems),
    schedule: ManifestScheduleSchema.optional(),
    zones: z.array(ManifestZoneSchema).min(2).max(ABSOLUTE.maxLayoutZones).optional(),
  })
  .strict()
  .superRefine(checkManifestV6Body);
export type ManifestV7 = z.infer<typeof ManifestV7Schema>;

/** An event of version 8: the weekly rule, and its first and its last day, always both, null for none. */
export const ManifestScheduleEventV8Schema = z
  .object({
    playlist: z.number().int().nonnegative().max(ABSOLUTE.maxScheduleEvents),
    ...scheduleRuleShape,
    ...scheduleDatesShape,
  })
  .strict()
  .superRefine((event, ctx) => {
    checkScheduleRule(event, ctx);
    checkScheduleDates(event, ctx);
  });
export type ManifestScheduleEventV8 = z.infer<typeof ManifestScheduleEventV8Schema>;

/** The schedule of version 8: `ManifestScheduleSchema` with dates on its events. */
export const ManifestScheduleV8Schema = ManifestScheduleSchema.extend({
  events: z.array(ManifestScheduleEventV8Schema).min(1).max(ABSOLUTE.maxScheduleEvents),
}).strict();
export type ManifestScheduleV8 = z.infer<typeof ManifestScheduleV8Schema>;

/** Version 7's items, with the app types and settings of today. */
export const ManifestItemV8Schema = z.union([
  ManifestAssetV2Schema,
  ManifestAppItemSchema,
  ManifestWebItemSchema,
  ManifestWayfindingItemSchema,
]);
export type ManifestItemV8 = z.infer<typeof ManifestItemV8Schema>;

/**
 * Manifest version 8 (CMS-199, docs/portal-v2/schedule-event-dates.md section 3): version 7 with
 * a first and a last day on every event of `schedule`, and with the size, weight and side a text
 * app may have (`TEXT_LOOK_KEYS`, CMS-200), each absent when not chosen. With both it is complete:
 * an addition is version 9. The browser player reads it; no Linux release does yet. A player that
 * does not read it reports `manifest_unsupported_version` and keeps its last content.
 */
export const ManifestV8Schema = manifestV2Object
  .extend({
    schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION_V8),
    assets: z.array(ManifestItemV8Schema).min(1).max(ABSOLUTE.maxPlaylistItems),
    schedule: ManifestScheduleV8Schema.optional(),
    zones: z.array(ManifestZoneSchema).min(2).max(ABSOLUTE.maxLayoutZones).optional(),
  })
  .strict()
  .superRefine(checkManifestV6Body);
export type ManifestV8 = z.infer<typeof ManifestV8Schema>;

/** The most layouts a version 9 schedule holds: one for each event, and the default's. */
export const MANIFEST_V9_MAX_LAYOUTS = ABSOLUTE.maxScheduleEvents + 1;
/** The most runs a version 9 schedule holds: every zone of every layout a playlist of its own. */
export const MANIFEST_V9_MAX_RUNS = MANIFEST_V9_MAX_LAYOUTS * ABSOLUTE.maxLayoutZones;

/**
 * One zone of a layout in a version 9 schedule: a rectangle in canvas pixels, as
 * `ManifestZoneSchema`'s, and the run it plays, an index into `schedule.playlists`. The run
 * carries the count, the transition and the shuffle, so a playlist used in several zones or
 * events is sent once.
 */
export const ManifestScheduleZoneSchema = z
  .object({
    rect: RectSchema,
    playlist: z
      .number()
      .int()
      .nonnegative()
      .max(MANIFEST_V9_MAX_RUNS - 1),
  })
  .strict();
export type ManifestScheduleZone = z.infer<typeof ManifestScheduleZoneSchema>;

/** A layout of a version 9 schedule: its zones, `[0]` the main zone. No id and no name. */
export const ManifestScheduleLayoutSchema = z
  .object({
    zones: z.array(ManifestScheduleZoneSchema).min(2).max(ABSOLUTE.maxLayoutZones),
  })
  .strict();
export type ManifestScheduleLayout = z.infer<typeof ManifestScheduleLayoutSchema>;

/**
 * An event of version 9: version 8's, showing a playlist or a layout, exactly one. The other key
 * is absent, not null. `playlist` is an index into `schedule.playlists`, `layout` one into
 * `schedule.layouts`. A schema of its own: version 8's caps `playlist` at the events' number.
 */
export const ManifestScheduleEventV9Schema = z
  .object({
    playlist: z
      .number()
      .int()
      .nonnegative()
      .max(MANIFEST_V9_MAX_RUNS - 1)
      .optional(),
    layout: z
      .number()
      .int()
      .nonnegative()
      .max(MANIFEST_V9_MAX_LAYOUTS - 1)
      .optional(),
    ...scheduleRuleShape,
    ...scheduleDatesShape,
  })
  .strict()
  .superRefine((event, ctx) => {
    checkScheduleRule(event, ctx);
    checkScheduleDates(event, ctx);
    if ((event.playlist === undefined) === (event.layout === undefined)) {
      ctx.addIssue({
        code: 'custom',
        message: 'an event shows a playlist or a layout, exactly one',
      });
    }
  });
export type ManifestScheduleEventV9 = z.infer<typeof ManifestScheduleEventV9Schema>;

/**
 * The schedule of version 9 (docs/portal-v2/schedule-layouts.md section 2.2). `playlists` are the
 * runs of `assets`, as in versions 4 to 8, each playlist once; `[0]` is the default's run: the
 * default playlist, or the main zone of the default layout. `layouts` lists each layout once and
 * is absent when the schedule names none. `defaultLayout` is absent when run 0 fills the screen
 * whenever no event wins.
 */
export const ManifestScheduleV9Schema = z
  .object({
    playlists: z.array(ManifestSchedulePlaylistSchema).min(1).max(MANIFEST_V9_MAX_RUNS),
    layouts: z.array(ManifestScheduleLayoutSchema).min(1).max(MANIFEST_V9_MAX_LAYOUTS).optional(),
    defaultLayout: z
      .number()
      .int()
      .nonnegative()
      .max(MANIFEST_V9_MAX_LAYOUTS - 1)
      .optional(),
    events: z.array(ManifestScheduleEventV9Schema).min(1).max(ABSOLUTE.maxScheduleEvents),
  })
  .strict();
export type ManifestScheduleV9 = z.infer<typeof ManifestScheduleV9Schema>;

/**
 * Checks of a version 9 schedule: version 4's over the runs, version 5's over the zones of each
 * layout, and that nothing is unused, so a screen downloads no file it can never show.
 */
function checkManifestV9Schedule(
  m: PlaylistBody & { schedule: ManifestScheduleV9 },
  ctx: z.RefinementCtx,
): void {
  checkManifestV2Body(m, ctx);
  const { playlists, events, defaultLayout } = m.schedule;
  const layouts = m.schedule.layouts ?? [];
  if (playlists.reduce((sum, playlist) => sum + playlist.count, 0) !== m.assets.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['schedule', 'playlists'],
      message: 'playlist counts must add up to the number of assets',
    });
  }
  const first = playlists[0];
  if (first !== undefined && (first.transition !== m.transition || first.shuffle !== m.shuffle)) {
    ctx.addIssue({
      code: 'custom',
      path: ['schedule', 'playlists', 0],
      message: 'the first playlist must carry the top-level transition and shuffle',
    });
  }
  // What is named, to find what is not. An index out of range is one fault, not also "unused".
  const usedRuns = new Set<number>([0]);
  const usedLayouts = new Set<number>();
  let inRange = true;
  const outOfRange = (path: (string | number)[], list: string): void => {
    inRange = false;
    ctx.addIssue({ code: 'custom', path, message: `must be an index into schedule.${list}` });
  };
  events.forEach((event, index) => {
    if (event.playlist !== undefined) {
      if (event.playlist >= playlists.length) {
        outOfRange(['schedule', 'events', index, 'playlist'], 'playlists');
      }
      usedRuns.add(event.playlist);
    }
    if (event.layout !== undefined) {
      if (event.layout >= layouts.length) {
        outOfRange(['schedule', 'events', index, 'layout'], 'layouts');
      }
      usedLayouts.add(event.layout);
    }
  });
  const area = m.contentRect ?? { x: 0, y: 0, width: m.canvas.width, height: m.canvas.height };
  layouts.forEach((layout, l) => {
    layout.zones.forEach((zone, i) => {
      const path = ['schedule', 'layouts', l, 'zones', i];
      if (zone.playlist >= playlists.length) outOfRange([...path, 'playlist'], 'playlists');
      usedRuns.add(zone.playlist);
      const r = zone.rect;
      if (
        r.x < area.x ||
        r.y < area.y ||
        r.x + r.width > area.x + area.width ||
        r.y + r.height > area.y + area.height
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'rect'],
          message: 'the zone must lie inside the content rectangle',
        });
      }
      if (layout.zones.slice(0, i).some((other) => rectsOverlap(other.rect, r))) {
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'rect'],
          message: 'zones must not overlap',
        });
      }
    });
  });
  if (defaultLayout !== undefined) {
    const main = layouts[defaultLayout]?.zones[0];
    if (main === undefined) outOfRange(['schedule', 'defaultLayout'], 'layouts');
    else if (main.playlist !== 0) {
      // Run 0 is what the screen falls back to, and carries the top-level transition and shuffle.
      ctx.addIssue({
        code: 'custom',
        path: ['schedule', 'defaultLayout'],
        message: 'the main zone of the default layout must play the first playlist',
      });
    }
    usedLayouts.add(defaultLayout);
  }
  if (!inRange) return;
  layouts.forEach((_, l) => {
    if (!usedLayouts.has(l)) {
      ctx.addIssue({
        code: 'custom',
        path: ['schedule', 'layouts', l],
        message: 'a layout must be named by an event or be the default',
      });
    }
  });
  playlists.forEach((_, p) => {
    if (!usedRuns.has(p)) {
      ctx.addIssue({
        code: 'custom',
        path: ['schedule', 'playlists', p],
        message: 'a playlist must be the first, or be named by an event or a zone',
      });
    }
  });
}

/** Checks of version 9: version 3's or 5's as in version 6, or the version 9 schedule's. */
function checkManifestV9Body(
  m: PlaylistBody & {
    schedule?: ManifestScheduleV9 | undefined;
    zones?: ManifestZone[] | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  if (m.schedule !== undefined && m.zones !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['zones'],
      message: 'a manifest has a schedule or zones, not both',
    });
    return;
  }
  if (m.schedule !== undefined) checkManifestV9Schedule({ ...m, schedule: m.schedule }, ctx);
  else if (m.zones !== undefined) checkManifestV5Body({ ...m, zones: m.zones }, ctx);
  else checkManifestV2Body(m, ctx);
}

/**
 * Manifest version 9 (CMS-203, docs/portal-v2/schedule-layouts.md section 2): version 8 with a
 * wider `schedule`: an event, and the default, may show a layout. Its items are version 8's, the
 * same schema object. Written exactly when the schedule block names a layout; every other screen
 * keeps getting versions 1 to 8. The browser player reads it; no Linux release does yet, and its
 * shape is free to change until the one that reads it is cut. A player that does not read it
 * reports `manifest_unsupported_version` and keeps its last content.
 */
export const ManifestV9Schema = manifestV2Object
  .extend({
    schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION_V9),
    assets: z.array(ManifestItemV8Schema).min(1).max(ABSOLUTE.maxPlaylistItems),
    schedule: ManifestScheduleV9Schema.optional(),
    zones: z.array(ManifestZoneSchema).min(2).max(ABSOLUTE.maxLayoutZones).optional(),
  })
  .strict()
  .superRefine(checkManifestV9Body);
export type ManifestV9 = z.infer<typeof ManifestV9Schema>;

/** An app item of any version. The older items are listed: the newest one takes more than they do. */
type AnyAppItem = ManifestAppItemV3 | ManifestAppItemV7 | ManifestAppItem;

export type ManifestItem =
  ManifestAssetV1 | ManifestAssetV2 | AnyAppItem | ManifestWebItem | ManifestWayfindingItem;

/**
 * True for an image or video item, false for an app or a web item. A positive test, so an item
 * kind added later is not taken for media.
 */
export function isMediaItem(item: ManifestItem): item is ManifestAssetV1 | ManifestAssetV2 {
  return item.kind === 'image' || item.kind === 'video';
}

/** True for a built-in app item. */
export function isAppItem(item: ManifestItem): item is AnyAppItem {
  return item.kind === 'app';
}

/** True for a web page item (manifest version 6). */
export function isWebItem(item: ManifestItem): item is ManifestWebItem {
  return item.kind === 'web';
}

/** True for a wayfinding item (manifest version 7). */
export function isWayfindingItem(item: ManifestItem): item is ManifestWayfindingItem {
  return item.kind === 'wayfinding';
}

/** A file a manifest names: what a player downloads, stores and checks. */
export interface ManifestFile {
  readonly assetId: string;
  readonly mediaType: ManifestMediaType;
  readonly bytes: number;
  readonly sha256: string;
}

/**
 * The media files one item names: a media item's own, a web item's fallback image, none for an
 * app or a web item without a fallback. A wayfinding item names none: its map is not a media
 * file and has no media type (`item.map`, ./wayfinding-screen.ts). For the download list, the storage total and the checks of
 * repeated assets, so a fallback image is fetched and verified as any other asset.
 */
export function manifestItemFiles(item: ManifestItem): ManifestFile[] {
  if (isMediaItem(item)) return [item];
  if (isWebItem(item) && item.fallback !== null) return [item.fallback];
  return [];
}

/** The type a player keeps a map's public document under: JSON, and nothing else. */
export const MAP_FILE_MEDIA_TYPE = 'application/json';

/** A map's public document as a file a player downloads, stores and checks (manifest v7). */
export interface MapFile {
  readonly assetId: string;
  readonly mediaType: typeof MAP_FILE_MEDIA_TYPE;
  readonly bytes: number;
  readonly sha256: string;
}

/** Every file a player downloads for an item: its media files, or a wayfinding item's map. */
export type PlayerFile = ManifestFile | MapFile;

/** True for a map's document, false for a media file. */
export function isMapFile(file: PlayerFile): file is MapFile {
  return file.mediaType === MAP_FILE_MEDIA_TYPE;
}

/**
 * The files a player downloads, stores, checks and counts for one item: `manifestItemFiles`, and
 * for a wayfinding item its map, by the same two routes and the same checks of size and SHA-256
 * (docs/player-protocol-v1.md section 6). Kept apart from `manifestItemFiles`, which the
 * manifest's own check of repeated assets reads, so what version 7 accepts does not change.
 */
export function manifestItemDownloads(item: ManifestItem): PlayerFile[] {
  if (isWayfindingItem(item)) return [{ ...item.map, mediaType: MAP_FILE_MEDIA_TYPE }];
  return manifestItemFiles(item);
}

export const ManifestSchema = z.discriminatedUnion('schemaVersion', [
  ManifestV1Schema,
  ManifestV2Schema,
  ManifestV3Schema,
  ManifestV4Schema,
  ManifestV5Schema,
  ManifestV6Schema,
  ManifestV7Schema,
  ManifestV8Schema,
  ManifestV9Schema,
]);
export type Manifest = z.infer<typeof ManifestSchema>;

/**
 * Versions 1 to 5 alone: the manifests of stored-state level 1, which a device's supervisor
 * wrote up to release 0.8.0 (docs/linux-player-update-design.md section 7.3;
 * `DEVICE_STORED_MANIFEST_VERSION` of @tinnox/player-state).
 */
export const ManifestBeforeV6Schema = z.discriminatedUnion('schemaVersion', [
  ManifestV1Schema,
  ManifestV2Schema,
  ManifestV3Schema,
  ManifestV4Schema,
  ManifestV5Schema,
]);
export type ManifestBeforeV6 = z.infer<typeof ManifestBeforeV6Schema>;

/**
 * The manifest in a device's stored records: versions 1 to 7, 6 with its web items (stored-state
 * level 2) and 7 with its maps and directories (level 3). The device stores a version only once
 * the level its supervisor writes holds it (`DEVICE_STORED_MANIFEST_VERSION`, 7 since release
 * 0.11.0): a new version is read for one release before it is written, so that a rollback never
 * finds a record it cannot read. The release that reads level 3, 0.10.0, still wrote level 2;
 * 0.11.0 writes version 7. Version 8 joins it as level 4 once it is complete
 * (docs/portal-v2/schedule-event-dates.md section 4). The browser player stores what it parses
 * (`ManifestSchema`).
 */
export const StoredManifestSchema: z.ZodType<Manifest> = z.discriminatedUnion('schemaVersion', [
  ManifestV1Schema,
  ManifestV2Schema,
  ManifestV3Schema,
  ManifestV4Schema,
  ManifestV5Schema,
  ManifestV6Schema,
  ManifestV7Schema,
]);

/** Playback facts of any manifest; version 1 carries the defaults. */
export function manifestV2Facts(m: Manifest): {
  transition: Transition;
  shuffle: boolean;
  rotation: Rotation;
  workingHours: WorkingHours | null;
  timeZone: string | null;
} {
  if (m.schemaVersion === MANIFEST_SCHEMA_VERSION) {
    return { transition: 'cut', shuffle: false, rotation: 0, workingHours: null, timeZone: null };
  }
  return {
    transition: m.transition,
    shuffle: m.shuffle,
    rotation: m.rotation,
    workingHours: m.workingHours,
    timeZone: m.timeZone,
  };
}

/** The schedule's playlists or the zones of a manifest; null when it has neither. */
function manifestRuns(m: Manifest): readonly ManifestSchedulePlaylist[] | null {
  switch (m.schemaVersion) {
    case MANIFEST_SCHEMA_VERSION_V4:
      return m.schedule.playlists;
    case MANIFEST_SCHEMA_VERSION_V5:
      return m.zones;
    case MANIFEST_SCHEMA_VERSION_V6:
    case MANIFEST_SCHEMA_VERSION_V7:
    case MANIFEST_SCHEMA_VERSION_V8:
    case MANIFEST_SCHEMA_VERSION_V9:
      return m.schedule?.playlists ?? m.zones ?? null;
    case MANIFEST_SCHEMA_VERSION:
    case MANIFEST_SCHEMA_VERSION_V2:
    case MANIFEST_SCHEMA_VERSION_V3:
      return null;
  }
}

/** One playlist of a manifest as a run of `assets`: the entries `from` to `from + count - 1`. */
export interface ManifestPlaylistSlice {
  readonly from: number;
  readonly count: number;
  readonly transition: Transition;
  readonly shuffle: boolean;
}

/**
 * The playlists of any manifest, so player code has no version branches: version 4 (and 6 with
 * a schedule) gives one slice per `schedule.playlists` entry (`[0]` is the default playlist),
 * version 5 (and 6 with zones) one slice per zone (`[0]` is the main zone), versions 1 to 3 (and
 * 6 with neither) give one slice that is the whole list.
 */
export function manifestPlaylists(m: Manifest): ManifestPlaylistSlice[] {
  const runs = manifestRuns(m);
  if (runs === null) {
    const { transition, shuffle } = manifestV2Facts(m);
    return [{ from: 0, count: m.assets.length, transition, shuffle }];
  }
  let from = 0;
  return runs.map((run) => {
    const slice = { from, count: run.count, transition: run.transition, shuffle: run.shuffle };
    from += run.count;
    return slice;
  });
}

/**
 * The zones of any manifest, each as a manifest a player can play on its own, so player code
 * has no version branches. Versions 1 to 4, and 6 to 9 without zones, give `[m]`, the same object.
 * Version 5 gives one version 3 view per zone: the zone's run of `assets`, the zone's transition
 * and shuffle, and the zone's rectangle as the content rectangle; every other field is copied
 * from `m`. Versions 6 to 9 with zones give one view of their own version per zone in the same
 * way, with no `zones` (a zone may hold web or wayfinding items, which version 3 cannot). Built on the player; never stored
 * or sent.
 */
/** A zone's view of a version 6 to 9 manifest, without its items: the zone's own facts over `m`'s. */
function zoneFacts(m: ManifestV6 | ManifestV7 | ManifestV8 | ManifestV9, zone: ManifestZone) {
  return {
    publicationId: m.publicationId,
    displayId: m.displayId,
    createdAt: m.createdAt,
    canvas: m.canvas,
    contentRect: zone.rect,
    muted: m.muted,
    timeZone: m.timeZone,
    transition: zone.transition,
    shuffle: zone.shuffle,
    rotation: m.rotation,
    workingHours: m.workingHours,
  };
}

export function manifestZones(m: Manifest): Exclude<Manifest, ManifestV5>[] {
  if (m.schemaVersion === MANIFEST_SCHEMA_VERSION_V6) {
    if (m.zones === undefined) return [m];
    let from = 0;
    return m.zones.map((zone): ManifestV6 => {
      const assets = m.assets.slice(from, from + zone.count);
      from += zone.count;
      return { schemaVersion: MANIFEST_SCHEMA_VERSION_V6, ...zoneFacts(m, zone), assets };
    });
  }
  if (m.schemaVersion === MANIFEST_SCHEMA_VERSION_V7) {
    if (m.zones === undefined) return [m];
    let from = 0;
    return m.zones.map((zone): ManifestV7 => {
      const assets = m.assets.slice(from, from + zone.count);
      from += zone.count;
      return { schemaVersion: MANIFEST_SCHEMA_VERSION_V7, ...zoneFacts(m, zone), assets };
    });
  }
  if (m.schemaVersion === MANIFEST_SCHEMA_VERSION_V8) {
    if (m.zones === undefined) return [m];
    let from = 0;
    return m.zones.map((zone): ManifestV8 => {
      const assets = m.assets.slice(from, from + zone.count);
      from += zone.count;
      return { schemaVersion: MANIFEST_SCHEMA_VERSION_V8, ...zoneFacts(m, zone), assets };
    });
  }
  if (m.schemaVersion === MANIFEST_SCHEMA_VERSION_V9) {
    // Top-level zones only: a layout a schedule names is a scene, chosen by the player's rule.
    if (m.zones === undefined) return [m];
    let from = 0;
    return m.zones.map((zone): ManifestV9 => {
      const assets = m.assets.slice(from, from + zone.count);
      from += zone.count;
      return { schemaVersion: MANIFEST_SCHEMA_VERSION_V9, ...zoneFacts(m, zone), assets };
    });
  }
  if (m.schemaVersion !== MANIFEST_SCHEMA_VERSION_V5) return [m];
  let from = 0;
  return m.zones.map((zone): ManifestV3 => {
    const view: ManifestV3 = {
      schemaVersion: MANIFEST_SCHEMA_VERSION_V3,
      publicationId: m.publicationId,
      displayId: m.displayId,
      createdAt: m.createdAt,
      canvas: m.canvas,
      contentRect: zone.rect,
      muted: m.muted,
      timeZone: m.timeZone,
      transition: zone.transition,
      shuffle: zone.shuffle,
      rotation: m.rotation,
      workingHours: m.workingHours,
      assets: m.assets.slice(from, from + zone.count),
    };
    from += zone.count;
    return view;
  });
}

/**
 * The zones of one layout of a version 9 schedule, `[0]` the main zone, each as a manifest a
 * player can play on its own, as `manifestZones` gives the top-level zones: the zone's run of
 * `assets`, the run's transition and shuffle, and the zone's rectangle as the content rectangle,
 * with no schedule. `from` is where the run starts in `m.assets`: a zone's loop counts in its
 * view, a play record in the publication. Empty when the schedule has no such layout. Built on
 * the player; never stored or sent.
 */
export function manifestLayoutZones(
  m: ManifestV9,
  layout: number,
): { readonly view: ManifestV9; readonly from: number }[] {
  const zones = m.schedule?.layouts?.[layout]?.zones ?? [];
  const runs = manifestPlaylists(m);
  return zones.flatMap((zone) => {
    const run = runs[zone.playlist];
    // Unreachable in a parsed document: a zone's playlist is an index into the runs.
    if (run === undefined) return [];
    const facts = zoneFacts(m, { rect: zone.rect, ...run });
    const assets = m.assets.slice(run.from, run.from + run.count);
    return [
      { view: { schemaVersion: MANIFEST_SCHEMA_VERSION_V9, ...facts, assets }, from: run.from },
    ];
  });
}

/** Every manifest version, oldest first. */
export const MANIFEST_VERSIONS = [
  MANIFEST_SCHEMA_VERSION,
  MANIFEST_SCHEMA_VERSION_V2,
  MANIFEST_SCHEMA_VERSION_V3,
  MANIFEST_SCHEMA_VERSION_V4,
  MANIFEST_SCHEMA_VERSION_V5,
  MANIFEST_SCHEMA_VERSION_V6,
  MANIFEST_SCHEMA_VERSION_V7,
  MANIFEST_SCHEMA_VERSION_V8,
  MANIFEST_SCHEMA_VERSION_V9,
] as const;
export type ManifestVersion = (typeof MANIFEST_VERSIONS)[number];

/**
 * Parses a manifest of unknown version. Returns a discriminated result so a
 * player can report "unsupported schema version" separately from "malformed". `highest` is the
 * newest version the caller reads: a player built before it shows a version's items passes its
 * own, so a newer document is `unsupported_version`, as on a released player.
 */
export function parseManifest(
  input: unknown,
  highest: ManifestVersion = MANIFEST_SCHEMA_VERSION_V9,
):
  | { ok: true; manifest: Manifest }
  | { ok: false; reason: 'unsupported_version' | 'malformed'; message: string } {
  const version = z.object({ schemaVersion: z.number() }).safeParse(input);
  if (!version.success) {
    return { ok: false, reason: 'malformed', message: 'manifest has no numeric schemaVersion' };
  }
  const unsupported = () => {
    const known = MANIFEST_VERSIONS.filter((v) => v <= highest);
    const list = `${known.slice(0, -1).join(', ')} or ${String(known.at(-1))}`;
    return {
      ok: false as const,
      reason: 'unsupported_version' as const,
      message: `manifest schemaVersion ${version.data.schemaVersion} is not supported (expected ${list})`,
    };
  };
  if (version.data.schemaVersion > highest) return unsupported();
  let schema:
    | typeof ManifestV1Schema
    | typeof ManifestV2Schema
    | typeof ManifestV3Schema
    | typeof ManifestV4Schema
    | typeof ManifestV5Schema
    | typeof ManifestV6Schema
    | typeof ManifestV7Schema
    | typeof ManifestV8Schema
    | typeof ManifestV9Schema;
  switch (version.data.schemaVersion) {
    case MANIFEST_SCHEMA_VERSION:
      schema = ManifestV1Schema;
      break;
    case MANIFEST_SCHEMA_VERSION_V2:
      schema = ManifestV2Schema;
      break;
    case MANIFEST_SCHEMA_VERSION_V3:
      schema = ManifestV3Schema;
      break;
    case MANIFEST_SCHEMA_VERSION_V4:
      schema = ManifestV4Schema;
      break;
    case MANIFEST_SCHEMA_VERSION_V5:
      schema = ManifestV5Schema;
      break;
    case MANIFEST_SCHEMA_VERSION_V6:
      schema = ManifestV6Schema;
      break;
    case MANIFEST_SCHEMA_VERSION_V7:
      schema = ManifestV7Schema;
      break;
    case MANIFEST_SCHEMA_VERSION_V8:
      schema = ManifestV8Schema;
      break;
    case MANIFEST_SCHEMA_VERSION_V9:
      schema = ManifestV9Schema;
      break;
    default:
      return unsupported();
  }
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      reason: 'malformed',
      message: first ? `${first.path.join('.')}: ${first.message}` : 'manifest failed validation',
    };
  }
  return { ok: true, manifest: parsed.data };
}
