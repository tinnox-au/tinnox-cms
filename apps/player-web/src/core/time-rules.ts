import {
  eventCovers,
  localWallClock,
  manifestPlaylists,
  withinWorkingHours,
  type Manifest,
  type ManifestSchedule,
  type ManifestScheduleV8,
  type ManifestScheduleV9,
  type ManifestV1,
  type WallClock,
} from '@tinnox/contracts';

/** No scene is passed over (the default of `playableIndexes`). */
const NO_SCENES: ReadonlySet<number> = new Set<number>();

/**
 * What fills the screen at one moment (CMS-203, docs/portal-v2/schedule-layouts.md): one playlist
 * on the whole screen, or one layout of a version 9 schedule with its zones.
 */
export interface Scene {
  /**
   * Tells the scenes of one publication apart: the run for a playlist on the whole screen (0 and
   * up), below zero for a layout. For a schedule without layouts it is the playlist's number, as
   * it always was.
   */
  readonly id: number;
  /** Index into `schedule.layouts`; null for a playlist on the whole screen. */
  readonly layout: number | null;
  /** The run (index into `manifestPlaylists`) the main zone plays. */
  readonly run: number;
}

type AnySchedule = ManifestSchedule | ManifestScheduleV8 | ManifestScheduleV9;

const playlistScene = (run: number): Scene => ({ id: run, layout: null, run });

/** The scene of layout `layout` of `schedule`; null when the schedule has no such layout. */
function layoutScene(schedule: AnySchedule, layout: number): Scene | null {
  const main = 'layouts' in schedule ? schedule.layouts?.[layout]?.zones[0] : undefined;
  return main === undefined ? null : { id: -1 - layout, layout, run: main.playlist };
}

/**
 * The site's wall clock for a manifest with time rules, or null when it cannot be trusted:
 * the two fail-open tests every time rule shares.
 */
function trustedWallClock(
  manifest: Exclude<Manifest, ManifestV1>,
  epochMs: number,
): WallClock | null {
  // fail open: clock behind the publication is untrustworthy; never blank on a dead RTC
  if (epochMs < Date.parse(manifest.createdAt) - 300_000) return null;
  // Same fail-open rule: a zone this browser does not know must not blank the screen.
  return localWallClock(epochMs, manifest.timeZone);
}

/**
 * The schedule of a manifest: version 4's, or a later version's when it has one (from version 8
 * its events have dates); null for every other manifest.
 */
export function scheduleOf(
  manifest: Manifest,
): ManifestSchedule | ManifestScheduleV8 | ManifestScheduleV9 | null {
  return 'schedule' in manifest ? (manifest.schedule ?? null) : null;
}

/**
 * The scene a manifest falls back to: run 0 on the whole screen, or the default layout of a
 * version 9 schedule, whose main zone is run 0. It is never passed over.
 */
export function defaultScene(manifest: Manifest): Scene {
  const schedule = scheduleOf(manifest);
  const layout =
    schedule !== null && 'defaultLayout' in schedule && schedule.defaultLayout !== undefined
      ? layoutScene(schedule, schedule.defaultLayout)
      : null;
  return layout ?? playlistScene(0);
}

/** The scenes the events name at `local`, in priority order, each once. */
function coveringAt(schedule: AnySchedule, local: WallClock): Scene[] {
  const scenes: Scene[] = [];
  for (const event of schedule.events) {
    if (!eventCovers(event, local)) continue;
    const scene =
      'layout' in event && event.layout !== undefined
        ? layoutScene(schedule, event.layout)
        : event.playlist === undefined
          ? null
          : playlistScene(event.playlist);
    if (scene !== null && !scenes.some((other) => other.id === scene.id)) scenes.push(scene);
  }
  return scenes;
}

/**
 * The scenes that the schedule's events name for `epochMs`, in priority order, each once. Empty
 * when the manifest has no schedule, when the clock or the zone cannot be trusted, or when no
 * event covers the moment. It may contain the default scene: an event may name the default
 * playlist to cut a hole in a lower event.
 */
export function coveringScenes(manifest: Manifest, epochMs: number): Scene[] {
  const schedule = scheduleOf(manifest);
  if (schedule === null || manifest.schemaVersion === 1) return [];
  const local = trustedWallClock(manifest, epochMs);
  return local === null ? [] : coveringAt(schedule, local);
}

/**
 * The diagnostics row "Schedule picks": what the first covering event asks for at `epochMs`, so
 * "wrong content at 9" can be told apart from a wrong clock or zone on the device.
 */
// shortcut: the row names the first covering event's scene, not the one on air after a fallback; derive it from the item on screen if support needs it.
export function schedulePick(manifest: Manifest, epochMs: number): string {
  const schedule = scheduleOf(manifest);
  if (schedule === null) return '— (no schedule)';
  const fallback = defaultScene(manifest);
  const picked = coveringScenes(manifest, epochMs)[0];
  if (picked === undefined || picked.id === fallback.id) {
    return fallback.layout === null ? 'default playlist' : 'default layout';
  }
  if (picked.layout === null) {
    return `playlist ${picked.run + 1} of ${manifestPlaylists(manifest).length}`;
  }
  const layouts = 'layouts' in schedule ? (schedule.layouts?.length ?? 0) : 0;
  return `layout ${picked.layout + 1} of ${layouts}`;
}

/** The manifest indexes of a playlist slice, `from` to `from + count - 1`, in listed order. */
export function sliceIndexes({ from, count }: { from: number; count: number }): number[] {
  return Array.from({ length: count }, (_, offset) => from + offset);
}

/**
 * The scene on air at `epochMs` and the manifest indexes its main zone may show: inside the
 * screen's working hours, in the scene the schedule picks, and inside each item's availability
 * window, all read in the site's zone. The indexes never mix playlists: every one is in the
 * scene's run. Null when nothing is on air: outside working hours, or a default playlist with
 * nothing to show now.
 *
 * With a schedule the events are checked from the top. The first covering event whose main zone
 * has something to show now wins: the main zone speaks for the screen, so a layout whose main
 * zone has nothing is passed over even when another zone could show something. A scene in
 * `skipScenes` (it just failed) is passed over; the default scene (never skipped) plays when no
 * covering event has anything. A default that is a layout is the last resort and stays on with
 * no index when its main zone has nothing, so that its other zones play. An untrusted clock or
 * zone plays the default scene only, windows ignored.
 */
// shortcut: an edge inside the repeated DST fall-back hour is ambiguous; upgrade if reported. An event in the repeated hour plays twice; one wholly inside the skipped hour does not play that day.
// shortcut: a clock that is wrong but not behind the publication picks the wrong event with no signal; add time-sync gating (spec section 11 rule 7) with hardware players.
export function sceneAt(
  manifest: Manifest,
  epochMs: number,
  skipScenes: ReadonlySet<number>,
): { readonly scene: Scene; readonly playable: number[] } | null {
  const slices = manifestPlaylists(manifest);
  const indexesOf = (slice: number): number[] =>
    sliceIndexes(slices[slice] ?? { from: 0, count: 0 });
  if (manifest.schemaVersion === 1) return { scene: playlistScene(0), playable: indexesOf(0) };
  const fallback = defaultScene(manifest);
  const local = trustedWallClock(manifest, epochMs);
  // Versions 2 and 3 have one slice, the whole list; a schedule falls back to its default.
  if (local === null) return { scene: fallback, playable: indexesOf(fallback.run) };
  if (!withinWorkingHours(manifest.workingHours, local)) return null;
  const schedule = scheduleOf(manifest);
  const covering = schedule === null ? [] : coveringAt(schedule, local);
  for (const candidate of [...covering, fallback]) {
    if (candidate.id !== fallback.id && skipScenes.has(candidate.id)) continue;
    // Apps and maps have no availability window; working hours above apply to them too.
    const playable = indexesOf(candidate.run).filter((index) => {
      const asset = manifest.assets[index];
      return (
        asset !== undefined &&
        (asset.kind === 'app' ||
          asset.kind === 'wayfinding' ||
          ((asset.availableFrom ?? '') <= local.stamp &&
            (asset.availableUntil === null || local.stamp < asset.availableUntil)))
      );
    });
    if (playable.length > 0) return { scene: candidate, playable };
  }
  return fallback.layout === null ? null : { scene: fallback, playable: [] };
}

/**
 * Manifest indexes that the main zone may show at `epochMs`: those of the scene on air
 * (`sceneAt`), and none when nothing is.
 */
export function playableIndexes(
  manifest: Manifest,
  epochMs: number,
  skipScenes: ReadonlySet<number> = NO_SCENES,
): number[] {
  return sceneAt(manifest, epochMs, skipScenes)?.playable ?? [];
}
