import {
  isAppItem,
  isWayfindingItem,
  isWebItem,
  manifestV2Facts,
  type AppContent,
  type Manifest,
  type ManifestAssetV1,
  type ManifestAssetV2,
  type ManifestSchedule,
  type ManifestScheduleLayout,
  type ManifestScheduleV8,
  type ManifestScheduleV9,
  type ManifestWebFallback,
  type ManifestZone,
  type PushState,
  type Rect,
  type Transition,
  type WorkingHours,
} from '@tinnox/contracts';
import { manifestVersionFor, type PlanPublicationResult } from './manifest.ts';
import type {
  DraftSchedule,
  DraftScheduleLayout,
  DraftZone,
  PublicationDraft,
  ResolvedMediaItem,
} from './types.ts';

/**
 * The facts of one media entry that a player is given, besides the asset id.
 * A draft entry and a manifest entry describe the same thing when the asset id
 * and all of these are equal.
 */
const COMPARED_ITEM_FACTS = [
  'sha256',
  'bytes',
  'mediaType',
  'kind',
  'durationMs',
  'fit',
  'width',
  'height',
] as const satisfies readonly (keyof ManifestAssetV1 & keyof ResolvedMediaItem)[];

export type ComparedItemField =
  | 'assetId'
  | (typeof COMPARED_ITEM_FACTS)[number]
  | 'availableFrom'
  | 'availableUntil'
  | 'appId'
  | 'content'
  | 'url'
  | 'pageWidthPx'
  | 'fallback'
  | 'map'
  | 'hereRef'
  | 'facingDegrees'
  | 'categories'
  | 'code'
  | 'touch';

export type PlaybackField =
  | 'schemaVersion'
  | 'transition'
  | 'shuffle'
  | 'rotation'
  | 'workingHours'
  | 'timeZone'
  | 'schedule'
  | 'zones';

/** The first place where a draft and a manifest disagree. */
export type DraftManifestDifference =
  | { readonly kind: 'display' }
  | { readonly kind: 'canvas' }
  | { readonly kind: 'content_rect' }
  | { readonly kind: 'playback'; readonly field: PlaybackField }
  | { readonly kind: 'item_count'; readonly draftItems: number; readonly manifestItems: number }
  | { readonly kind: 'item'; readonly index: number; readonly field: ComparedItemField };

/** Identifiers are UUIDs, which compare without regard to letter case. */
function sameId(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function sameRect(a: Rect | null, b: Rect | null): boolean {
  if (a === null || b === null) return a === b;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** Compared day by day: a stored jsonb value comes back with its keys in another order. */
function sameHours(a: WorkingHours | null, b: WorkingHours | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  return a.every((day, i) => {
    const other = b[i] ?? null;
    if (day === null || other === null) return day === other;
    return day.start === other.start && day.end === other.end;
  });
}

interface Run {
  readonly count: number;
  readonly transition: Transition;
  readonly shuffle: boolean;
}

/** One run of the flat list: the same item count, transition and shuffle. */
function sameRun(a: Run, b: Run): boolean {
  return a.count === b.count && a.transition === b.transition && a.shuffle === b.shuffle;
}

/** The layouts of a schedule in order: each zone's rectangle and the run it plays. */
function sameLayouts(
  a: readonly DraftScheduleLayout[],
  b: readonly ManifestScheduleLayout[],
): boolean {
  return (
    a.length === b.length &&
    a.every((layout, l) => {
      const zones = b[l]?.zones;
      return (
        zones !== undefined &&
        layout.zones.length === zones.length &&
        layout.zones.every((zone, z) => {
          const other = zones[z];
          return (
            other !== undefined &&
            sameRect(zone.rect, other.rect) &&
            zone.playlist === other.playlist
          );
        })
      );
    })
  );
}

/**
 * Compared key by key, as `sameHours`: the playlists (count, transition, shuffle), the layouts
 * (each zone's rectangle and run) and the default layout, which a version before 9 does not
 * have, and the events in order (playlist or layout, each of the seven days, start, end, and the
 * first and the last day, which a version before 8 does not have). Never `JSON.stringify`. An
 * edit to a layout that a schedule names shows here, so the screen is offered a push.
 */
function sameSchedule(
  a: DraftSchedule,
  b: ManifestSchedule | ManifestScheduleV8 | ManifestScheduleV9,
): boolean {
  return (
    a.playlists.length === b.playlists.length &&
    a.playlists.every((playlist, i) => {
      const other = b.playlists[i];
      return other !== undefined && sameRun(playlist, other);
    }) &&
    sameLayouts(a.layouts ?? [], ('layouts' in b ? b.layouts : undefined) ?? []) &&
    a.defaultLayout === ('defaultLayout' in b ? b.defaultLayout : undefined) &&
    a.events.length === b.events.length &&
    a.events.every((event, i) => {
      const other = b.events[i];
      return (
        other !== undefined &&
        event.playlist === other.playlist &&
        event.layout === ('layout' in other ? other.layout : undefined) &&
        event.days.length === other.days.length &&
        event.days.every((day, d) => day === other.days[d]) &&
        event.start === other.start &&
        event.end === other.end &&
        event.startDate === ('startDate' in other ? other.startDate : null) &&
        event.endDate === ('endDate' in other ? other.endDate : null)
      );
    })
  );
}

/** A web item's fallback image, compared field by field; both null is the same. */
function sameFallback(a: ManifestWebFallback | null, b: ManifestWebFallback | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    sameId(a.assetId, b.assetId) &&
    a.mediaType === b.mediaType &&
    a.bytes === b.bytes &&
    a.sha256 === b.sha256 &&
    a.fit === b.fit &&
    a.width === b.width &&
    a.height === b.height
  );
}

/** Compared key by key, as `sameSchedule`: each zone's rectangle, item count, transition and shuffle. */
function sameZones(a: readonly DraftZone[], b: readonly ManifestZone[]): boolean {
  return (
    a.length === b.length &&
    a.every((zone, i) => {
      const other = b[i];
      return other !== undefined && sameRect(zone.rect, other.rect) && sameRun(zone, other);
    })
  );
}

/**
 * Whether two JSON values are the same: arrays element by element in order (a directory's
 * columns and rows), objects key by key in any order, strings, numbers, booleans and null by
 * value. Never `JSON.stringify`: a stored jsonb value comes back with its keys in another order.
 * For JSON values only: a `Date`, `Map`, sparse array or `NaN` is not compared soundly.
 */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameJson(item, b[index]))
    );
  }
  const left = a as Readonly<Record<string, unknown>>;
  const right = b as Readonly<Record<string, unknown>>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameJson(left[key], right[key]))
  );
}

/** Same type and the same settings (contracts app.ts), compared as JSON values. */
function sameContent(a: AppContent, b: AppContent): boolean {
  return a.type === b.type && sameJson(a.settings, b.settings);
}

/**
 * Compares what would be published now (`draft`) with what a display was last
 * given (`manifest`) and returns the first difference, or null when publishing
 * the draft would hand the player the same content.
 *
 * Compared: the manifest version the draft needs (`manifestVersionFor`: v5 with
 * a layout, v4 with a schedule in which an event uses a playlist other than the
 * default, v3 with an app, v2 with a v2 option or time rule, else v1, so
 * removing the layout, the schedule or the last such event, removing the last
 * app or turning every v2 option off offers a push back), the display, the
 * canvas, the content rectangle, the playback options (transition, shuffle,
 * rotation, working hours, and the time zone when the manifest is v2 or later;
 * a v1 manifest counts as all defaults; with a schedule the transition and
 * shuffle are the default playlist's, with a layout the main zone's), and the
 * play list entry by entry in order: whether each is media or an app; for media
 * the asset id, SHA-256, size, media type, kind, time on screen, fit, pixel
 * size and availability window; for an app the app id, time on screen and
 * content (type and every setting). The draft carries every fit already
 * resolved from the display's default, so a changed default shows up as a
 * changed fit. With a schedule or a layout the play list is every playlist's
 * (or zone's) items in one list, so a changed item is reported at its flat
 * index; last comes the schedule itself (each playlist's item count, transition
 * and shuffle, each layout's zones, the default layout, and the events in order: playlist or
 * layout, days, start, end, first and last day) or the
 * zones (each zone's rectangle, item count, transition and shuffle).
 *
 * Not compared: `publicationId`, `createdAt` and `muted`: the first two
 * identify a publication rather than describe its content, and `muted` has one
 * possible value.
 */
export function firstDraftManifestDifference(
  draft: PublicationDraft,
  manifest: Manifest,
): DraftManifestDifference | null {
  if (manifest.schemaVersion !== manifestVersionFor(draft)) {
    return { kind: 'playback', field: 'schemaVersion' };
  }
  if (!sameId(draft.displayId, manifest.displayId)) return { kind: 'display' };
  if (
    draft.canvas.width !== manifest.canvas.width ||
    draft.canvas.height !== manifest.canvas.height
  ) {
    return { kind: 'canvas' };
  }
  if (!sameRect(draft.contentRect, manifest.contentRect)) return { kind: 'content_rect' };
  const facts = manifestV2Facts(manifest);
  if (draft.transition !== facts.transition) return { kind: 'playback', field: 'transition' };
  if (draft.shuffle !== facts.shuffle) return { kind: 'playback', field: 'shuffle' };
  if (draft.rotation !== facts.rotation) return { kind: 'playback', field: 'rotation' };
  if (!sameHours(draft.workingHours, facts.workingHours)) {
    return { kind: 'playback', field: 'workingHours' };
  }
  if (facts.timeZone !== null && draft.timeZone !== facts.timeZone) {
    return { kind: 'playback', field: 'timeZone' };
  }
  const itemCount: DraftManifestDifference = {
    kind: 'item_count',
    draftItems: draft.items.length,
    manifestItems: manifest.assets.length,
  };
  if (draft.items.length !== manifest.assets.length) return itemCount;
  for (const [index, item] of draft.items.entries()) {
    const entry = manifest.assets[index];
    if (entry === undefined) return itemCount;
    if (item.kind === 'app' || isAppItem(entry)) {
      if (item.kind !== 'app' || !isAppItem(entry)) return { kind: 'item', index, field: 'kind' };
      if (!sameId(item.appId, entry.appId)) return { kind: 'item', index, field: 'appId' };
      if (item.durationMs !== entry.durationMs) {
        return { kind: 'item', index, field: 'durationMs' };
      }
      if (!sameContent(item.content, entry.content)) {
        return { kind: 'item', index, field: 'content' };
      }
      continue;
    }
    // A web item (CMS-18, version 6): its row, address, width, time, fallback and window.
    if (item.kind === 'web' || isWebItem(entry)) {
      if (item.kind !== 'web' || !isWebItem(entry)) return { kind: 'item', index, field: 'kind' };
      if (!sameId(item.appId, entry.appId)) return { kind: 'item', index, field: 'appId' };
      if (item.url !== entry.url) return { kind: 'item', index, field: 'url' };
      if (item.pageWidthPx !== entry.pageWidthPx) {
        return { kind: 'item', index, field: 'pageWidthPx' };
      }
      if (item.durationMs !== entry.durationMs) {
        return { kind: 'item', index, field: 'durationMs' };
      }
      if (!sameFallback(item.fallback, entry.fallback)) {
        return { kind: 'item', index, field: 'fallback' };
      }
      if (item.availableFrom !== entry.availableFrom) {
        return { kind: 'item', index, field: 'availableFrom' };
      }
      if (item.availableUntil !== entry.availableUntil) {
        return { kind: 'item', index, field: 'availableUntil' };
      }
      continue;
    }
    // A map (wayfinding, version 7): its row, time, map version and bytes, place, direction,
    // categories in their order, the address its code says, and whether and how it takes touch.
    if (item.kind === 'wayfinding' || isWayfindingItem(entry)) {
      if (item.kind !== 'wayfinding' || !isWayfindingItem(entry)) {
        return { kind: 'item', index, field: 'kind' };
      }
      if (!sameId(item.appId, entry.appId)) return { kind: 'item', index, field: 'appId' };
      if (item.durationMs !== entry.durationMs) {
        return { kind: 'item', index, field: 'durationMs' };
      }
      if (
        !sameId(item.map.assetId, entry.map.assetId) ||
        item.map.sha256 !== entry.map.sha256 ||
        item.map.bytes !== entry.map.bytes
      ) {
        return { kind: 'item', index, field: 'map' };
      }
      if (item.hereRef !== entry.hereRef) return { kind: 'item', index, field: 'hereRef' };
      if (item.facingDegrees !== entry.facingDegrees) {
        return { kind: 'item', index, field: 'facingDegrees' };
      }
      if (
        item.categories.length !== entry.categories.length ||
        item.categories.some((category, at) => category !== entry.categories[at])
      ) {
        return { kind: 'item', index, field: 'categories' };
      }
      if (item.code !== entry.code) return { kind: 'item', index, field: 'code' };
      if (
        item.touch?.idleSeconds !== entry.touch?.idleSeconds ||
        item.touch?.panelDiagonalMm !== entry.touch?.panelDiagonalMm ||
        item.touch?.panelLowerEdgeMm !== entry.touch?.panelLowerEdgeMm
      ) {
        return { kind: 'item', index, field: 'touch' };
      }
      continue;
    }
    const asset: ManifestAssetV1 &
      Partial<Pick<ManifestAssetV2, 'availableFrom' | 'availableUntil'>> = entry;
    if (!sameId(item.assetId, asset.assetId)) return { kind: 'item', index, field: 'assetId' };
    for (const field of COMPARED_ITEM_FACTS) {
      if (item[field] !== asset[field]) return { kind: 'item', index, field };
    }
    if (item.availableFrom !== (asset.availableFrom ?? null)) {
      return { kind: 'item', index, field: 'availableFrom' };
    }
    if (item.availableUntil !== (asset.availableUntil ?? null)) {
      return { kind: 'item', index, field: 'availableUntil' };
    }
  }
  // Version 4 always has a schedule and version 5 zones; versions from 6 may have either, or
  // neither. Read by presence, so a new version needs no line here.
  const schedule = 'schedule' in manifest ? (manifest.schedule ?? null) : null;
  const zones = 'zones' in manifest ? (manifest.zones ?? null) : null;
  if (
    draft.schedule === null
      ? schedule !== null
      : schedule === null || !sameSchedule(draft.schedule, schedule)
  ) {
    return { kind: 'playback', field: 'schedule' };
  }
  if (draft.zones === null ? zones !== null : zones === null || !sameZones(draft.zones, zones)) {
    return { kind: 'playback', field: 'zones' };
  }
  return null;
}

/**
 * True when publishing `draft` would give the display the content it already
 * has in `manifest`. A display has changes waiting when this is false.
 */
export function draftMatchesManifest(draft: PublicationDraft, manifest: Manifest): boolean {
  return firstDraftManifestDifference(draft, manifest) === null;
}

export interface PushStateInput {
  /**
   * Result of `planPublication` for the display's assigned playlist as it is
   * now (`planSchedulePublication` for an assigned schedule,
   * `planLayoutPublication` for an assigned layout), or null when nothing is
   * assigned.
   */
  readonly plan: PlanPublicationResult | null;
  /** Manifest of the display's current (desired) publication, or null when it has none. */
  readonly currentManifest: Manifest | null;
}

/**
 * Decides where a display stands between its assigned content and what it was
 * last given (portal v2 decision P2-05). A playlist that cannot be published
 * is `blocked` whether or not the display already has a publication, because
 * a push would be refused either way.
 */
export function decidePushState(input: PushStateInput): PushState {
  if (input.plan === null) return 'nothing_assigned';
  if (!input.plan.ok) return 'blocked';
  if (input.currentManifest === null) return 'never_pushed';
  return draftMatchesManifest(input.plan.draft, input.currentManifest) ? 'up_to_date' : 'changes';
}
