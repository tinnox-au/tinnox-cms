import {
  isMediaItem,
  isWebItem,
  manifestPlaylists,
  type Manifest,
  type ManifestItem,
  type PlayerError,
  type PlayRecordEnd,
  type Transition,
} from '@tinnox/contracts';
import { AbortedError, PlayerFault, toPlayerError } from './errors.ts';
import {
  coveringScenes,
  defaultScene,
  sceneAt,
  scheduleOf,
  sliceIndexes,
  type Scene,
} from './time-rules.ts';
import type { Clock, Sleep } from './types.ts';
import { WEB_PRELOAD_MS } from './web.ts';

/**
 * Where the renderer is in the active publication. The playlist on air is the slice of
 * `manifestPlaylists(manifest)` that holds `index`.
 */
export interface PlaybackPosition {
  readonly manifest: Manifest;
  /** Index into `manifest.assets`; always `order[cursor]`. */
  readonly index: number;
  /**
   * This round's play order (manifest indexes) over the playlist on air: as listed, or a
   * permutation when shuffling.
   */
  readonly order: readonly number[];
  readonly cursor: number;
}

export interface PlaybackStep extends PlaybackPosition {
  /** True when this step starts a publication other than the one that was playing. */
  readonly switched: boolean;
  /** True when this step starts a playlist: a new publication, or another playlist of the same one. */
  readonly restarted: boolean;
  /** Index into `manifestPlaylists(manifest)` of the playlist that holds `index`. */
  readonly slice: number;
  /** The scene the step was chosen for: that playlist on the whole screen, or a layout whose main zone plays it. */
  readonly scene: Scene;
  /** That playlist's transition. */
  readonly transition: Transition;
  /** How many items may be shown now (working hours, schedule and windows). */
  readonly playable: number;
}

const NO_SCENES: ReadonlySet<number> = new Set<number>();

function swap(order: number[], i: number, j: number): void {
  const a = order[i];
  const b = order[j];
  if (a === undefined || b === undefined) return;
  order[i] = b;
  order[j] = a;
}

/** A slice's indexes in a random order. One slice from 0 draws the numbers it always drew. */
function shuffled(slice: { from: number; count: number }, random: () => number): number[] {
  const order = sliceIndexes(slice);
  for (let i = slice.count - 1; i > 0; i -= 1) swap(order, i, Math.floor(random() * (i + 1)));
  return order;
}

/**
 * Decides what to show at an item boundary.
 * - no active publication: nothing (null);
 * - nothing in it may be shown now (working hours, schedule, windows): 'not_now';
 * - a different active publication than the one playing: its first playable item;
 * - another playlist of the same publication than the one playing (an event of its schedule
 *   started or ended, or a scene in `skipScenes` gave way): that playlist's first
 *   playable item, without a switch. Another scene with the same playlist in its main zone
 *   (CMS-203) goes on at the next item;
 * - otherwise the next playable item, wrapping into a new round (a one-item playlist
 *   repeats). A shuffled playlist gets a new order each round that never starts with
 *   the item just shown, unless it is the only playable one.
 */
// shortcut: a playlist always starts at its first item (or a new shuffle) when it comes on; add resume at the interrupted item (spec section 11 rule 11) with priorities.
export function nextStep(
  current: PlaybackPosition | null,
  active: Manifest | null,
  {
    now,
    random,
    skipScenes,
  }: { now: number; random: () => number; skipScenes?: ReadonlySet<number> },
): PlaybackStep | 'not_now' | null {
  if (active === null || active.assets.length === 0) return null;
  const onAir = sceneAt(active, now, skipScenes ?? NO_SCENES);
  const playable = onAir?.playable ?? [];
  const first = playable[0];
  if (onAir === null || first === undefined) return 'not_now';
  const allowed = new Set(playable);
  // The playlist on air: `sceneAt` never mixes slices, so the first index names it.
  const slices = manifestPlaylists(active);
  const sliceIndex = slices.findIndex((s) => s.from <= first && first < s.from + s.count);
  const slice = slices[sliceIndex];
  // Cannot happen: every playable index lies in a slice.
  if (slice === undefined) return 'not_now';
  const switched = current === null || current.manifest.publicationId !== active.publicationId;
  const restarted =
    switched || current.index < slice.from || current.index >= slice.from + slice.count;
  let order: readonly number[];
  let cursor: number;
  if (restarted) {
    order = slice.shuffle ? shuffled(slice, random) : sliceIndexes(slice);
    cursor = 0;
  } else {
    order = current.order;
    cursor = current.cursor + 1;
  }
  // Ends within two passes: `order` holds every index of the slice and at least one is allowed.
  for (;;) {
    if (cursor >= order.length) {
      cursor = 0;
      if (slice.shuffle) {
        const next = shuffled(slice, random);
        const [one, two] = next.flatMap((index, slot) => (allowed.has(index) ? [slot] : []));
        if (one !== undefined && two !== undefined && next[one] === current?.index) {
          swap(next, one, two);
        }
        order = next;
      }
    }
    const index = order[cursor];
    if (index !== undefined && allowed.has(index)) {
      return {
        manifest: active,
        index,
        order,
        cursor,
        switched,
        restarted,
        slice: sliceIndex,
        scene: onAir.scene,
        transition: slice.transition,
        playable: allowed.size,
      };
    }
    cursor += 1;
  }
}

/**
 * The item that follows `position` when nothing changes before its turn (`at`, on the player's
 * clock): the same publication, the same rules. Null when that cannot be told now: the playlist
 * is shuffled and its next round is not drawn yet, or nothing may be shown then. A guess for
 * loading a web page ahead of its turn, never a promise: `nextStep` decides at the boundary.
 * With `scene`, the scene on air now, also null when the item belongs to another scene and one of
 * the two is a layout: nothing is loaded ahead across such a change, so no more than two web
 * pages are alive at it (session.ts). Between two playlists on the whole screen the next page is
 * loaded ahead as it always was.
 */
export function peekNext(
  position: PlaybackPosition,
  at: number,
  skipScenes: ReadonlySet<number>,
  scene?: Scene,
): ManifestItem | null {
  let drew = false;
  const step = nextStep(position, position.manifest, {
    now: at,
    random: () => {
      drew = true;
      return 0;
    },
    skipScenes,
  });
  if (step === null || step === 'not_now' || drew) return null;
  if (
    scene !== undefined &&
    step.scene.id !== scene.id &&
    (step.scene.layout !== null || scene.layout !== null)
  ) {
    return null;
  }
  return step.manifest.assets[step.index] ?? null;
}

/**
 * Longest time a video may stay on screen before the loop moves on without it
 * having ended. Based on the duration in the manifest, with room for start-up
 * and brief buffering, so a stalled decoder cannot freeze the playlist.
 */
export function videoWatchdogMs(durationMs: number): number {
  return Math.ceil(durationMs * 1.25) + 5_000;
}

/** How long an item is held before the next boundary, when nothing goes wrong. */
export function holdTimeMs(item: ManifestItem): number {
  return item.kind === 'video' ? videoWatchdogMs(item.durationMs) : item.durationMs;
}

export interface ShownItem {
  /**
   * Video only: resolves when the video reaches its natural end, rejects with a
   * PlayerFault when playback breaks. Null for images, apps and web pages.
   */
  readonly finished: Promise<void> | null;
  /**
   * True when what was revealed stands in for the item and is not the item: a web page's
   * fallback image, or nothing while an emergency message is active (CMS-18); a map's plain
   * state, "This map cannot be shown" (CMS-117). The item's turn runs its time as usual, and no
   * play record says the page or the map was shown.
   */
  readonly substitute?: boolean;
}

/** Puts things on screen. The DOM implementation lives in ui/presenter.ts. */
export interface Presenter {
  /**
   * Prepares the item off screen, then swaps it in. Resolves once it is visible.
   * Rejects with a PlayerFault; the previous item stays visible in that case.
   * `transition` is that of the playlist the item belongs to.
   */
  show(
    item: ManifestItem,
    manifest: Manifest,
    signal: AbortSignal,
    transition: Transition,
  ): Promise<ShownItem>;
  /** Removes all content from the screen. */
  clear(): void;
  /**
   * `item` will probably be shown next, in at most WEB_PRELOAD_MS: a presenter may load a web
   * page ahead, unseen. Only called for web items; a presenter without it loads at the turn.
   */
  prepare?(item: ManifestItem, manifest: Manifest): void;
}

/**
 * Why an item's own time ended (play records, CMS-16, stage-c-playback-report.md 2.1): its hold
 * ran out or its video ended by itself (`completed`), it was taken off early by a wake or a
 * schedule edge (`cut`), or its video broke or stalled (`failed`).
 */
export type ItemEnd = Exclude<PlayRecordEnd, 'running'>;

export type PlaybackEvent =
  /** `substitute`: what was revealed stands in for the item (`ShownItem.substitute`). */
  | {
      readonly type: 'item_started';
      readonly publicationId: string;
      readonly index: number;
      readonly substitute?: boolean;
    }
  /**
   * The item's own time ended (`ItemEnd`). It stays on screen until the next item is revealed
   * (`item_started`) or the stage is cleared (`no_content`, `all_failed`); a stop of the loop
   * (its signal) emits nothing.
   */
  | {
      readonly type: 'item_ended';
      readonly publicationId: string;
      readonly index: number;
      readonly end: ItemEnd;
    }
  | { readonly type: 'version_adopted'; readonly publicationId: string }
  | { readonly type: 'item_failed'; readonly error: PlayerError }
  /**
   * A whole round of the playlist failed; the screen was cleared. With a schedule this is the
   * default scene's playlist: a failed event's scene gives way without this event.
   */
  | { readonly type: 'all_failed'; readonly publicationId: string }
  /** Nothing is active, or (`not_now`) nothing in it is due to show now. The screen was cleared. */
  | { readonly type: 'no_content'; readonly reason?: 'not_now' };

/**
 * The failure of a web item as it is reported: which item, by its place in the list the loop
 * plays, and why in the player's own words. Never the page's address, and never the text of an
 * error the browser made, which could quote it (docs/portal-v2/stage-c-web-pages.md, 2.3 and 4.1).
 * A fallback image's own failure keeps its code and its asset.
 */
function webFault(err: unknown, index: number): unknown {
  if (err instanceof AbortedError) return err;
  const item = `item ${index + 1}`;
  if (err instanceof PlayerFault) {
    return new PlayerFault(err.code, `${err.message} (${item})`, {
      assetId: err.assetId,
      storeAway: err.storeAway,
    });
  }
  return new PlayerFault('playback_error', `the web page could not be shown (${item})`);
}

export interface PlaybackTimings {
  /** How often an idle or fully failed loop looks again when nobody wakes it. */
  readonly idleRecheckMs: number;
  readonly allFailedRetryMs: number;
  /** Pause after one failed item, so a broken playlist cannot spin. */
  readonly failureGapMs: number;
  /**
   * How long an event's scene whose playlist failed as a whole is passed over before it is tried
   * again. Longer than `allFailedRetryMs`, because every try restarts the playlist that was
   * on air at its first item.
   */
  readonly eventRetryMs: number;
  /**
   * How long an item that cannot be shown because the storage is away (PlayerFault.storeAway: the
   * device's supervisor restarting, or a new one starting before the browser restart) is not
   * counted as failed: the item on screen stays and the loop looks again after `failureGapMs`.
   * Longer than any such gap; a store away for longer fails as any other.
   */
  readonly storeAwayMs: number;
}

export const DEFAULT_PLAYBACK_TIMINGS: PlaybackTimings = {
  idleRecheckMs: 5_000,
  allFailedRetryMs: 30_000,
  failureGapMs: 500,
  eventRetryMs: 300_000,
  storeAwayMs: 60_000,
};

export interface PlaybackDeps {
  /** The active version from durable state. Read at every item boundary. */
  loadActive(): Promise<Manifest | null>;
  readonly presenter: Presenter;
  readonly clock: Clock;
  readonly sleep: Sleep;
  /** Shuffle source; Math.random in the browser, seeded in tests. */
  readonly random: () => number;
  readonly signal: AbortSignal;
  onEvent(event: PlaybackEvent): void;
}

/**
 * The render loop. It holds no growing state: one position, one failure counter, and the
 * event playlists of the active publication that failed lately (at most one entry per playlist).
 * A new active version is picked up only between items, never in the middle of one.
 */
// shortcut: for manifests without a schedule (v1 to v3, and the v3 views of v5 zones) rules are checked at item boundaries; an item may overrun an edge by its own length. A video is never cut, in any version.
export class PlaybackLoop {
  readonly #deps: PlaybackDeps;
  readonly #timings: PlaybackTimings;
  #position: PlaybackPosition | null = null;
  /**
   * The scene of the step chosen last; with nothing to show now, the scene the rule still gives
   * (a default layout whose main zone has nothing), else null. The session reads it to give the
   * main zone its box and the other zones their scene (session.ts).
   */
  #scene: Scene | null = null;
  /**
   * Events' scenes (`Scene.id`) of one publication whose main playlist failed as a whole, each
   * with the clock time of its next try. A set, not one slot: with one slot two broken overlapping
   * events would hand the skip to each other for ever and never reach the default. The key is the
   * scene and not the playlist: a layout may have the default playlist as its main zone, and the
   * default playlist on the whole screen must still play (CMS-203).
   */
  // shortcut: a retry restarts the playlist that was on air at its first item; keep its position when resume (spec section 11 rule 11) is built.
  #failed: { publicationId: string; retryAt: Map<number, number> } | null = null;
  #wake: AbortController | null = null;
  /**
   * Set by wake() and cleared at each read of the active version. A wake that comes while an
   * item is being prepared or revealed, when there is no wait to end yet, ends the hold that
   * follows: without it the wake would be lost, and the zone would hold an item of the previous
   * publication for its whole time. A publication's id when every wake since that read was for
   * its activation (the last one's), `true` when one was for every item, null when none came.
   */
  #woken: string | true | null = null;
  /** The publication of the still or the app on hold; null while nothing is held. */
  #held: string | null = null;
  /** True from the moment a video is chosen until the next read: a wake cannot end its hold. */
  #inVideo = false;
  #running = false;

  constructor(deps: PlaybackDeps, timings: PlaybackTimings = DEFAULT_PLAYBACK_TIMINGS) {
    this.#deps = deps;
    this.#timings = timings;
  }

  get position(): PlaybackPosition | null {
    return this.#position;
  }

  get scene(): Scene | null {
    return this.#scene;
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    void this.run().finally(() => {
      this.#running = false;
    });
  }

  /**
   * Ends an idle wait or a still image's hold early (a version was just activated), also one
   * that has not begun yet because the item is still being revealed. Never cuts a video, nor an
   * item of `activated`, the publication that was just activated: the loop may have read it
   * between its storing and this wake, and its first item keeps its time. Without `activated`
   * every still's hold ends. Returns whether no video keeps the loop from its next read.
   * Call it through PlaybackSession.wake(), which wakes every zone (LYX-02).
   */
  wake(activated?: string): boolean {
    if (this.#woken !== true) this.#woken = activated ?? true;
    if (this.#woken !== this.#held) this.#wake?.abort();
    return !this.#inVideo;
  }

  async run(): Promise<void> {
    const { signal, presenter } = this.#deps;
    let consecutiveFailures = 0;
    let lastKnown: Manifest | null = null;
    /** When the storage was first away in a run of items that could not be shown, or null. */
    let awaySince: number | null = null;

    while (!signal.aborted) {
      // A wake from here on is for the read below or the hold after it.
      this.#woken = null;
      this.#inVideo = false;
      let active: Manifest | null;
      try {
        active = await this.#deps.loadActive();
        lastKnown = active;
      } catch (err) {
        // State could not be read: keep playing what is already loaded.
        active = lastKnown;
        this.#deps.onEvent({
          type: 'item_failed',
          error: this.#error(err, null, null, 'storage_error'),
        });
      }

      const now = this.#deps.clock.now();
      // One copy per step: the hold below must judge the item by the set its step was chosen with.
      const skipScenes = this.#skipScenes(active, now, consecutiveFailures > 0);
      const step = nextStep(this.#position, active, {
        now,
        random: this.#deps.random,
        skipScenes,
      });
      if (step === null) {
        presenter.clear();
        this.#position = null;
        this.#scene = null;
        consecutiveFailures = 0;
        this.#deps.onEvent({ type: 'no_content' });
        if (!(await this.#idle(this.#timings.idleRecheckMs))) return;
        continue;
      }
      if (step === 'not_now') {
        // Keep the position, so coming back into hours is not a switch.
        presenter.clear();
        // Before the event: the session reads it to stop the other zones, or to keep those of a
        // default layout whose main zone has nothing.
        this.#scene = active === null ? null : (sceneAt(active, now, skipScenes)?.scene ?? null);
        consecutiveFailures = 0;
        this.#deps.onEvent({ type: 'no_content', reason: 'not_now' });
        if (!(await this.#idle(this.#timings.idleRecheckMs))) return;
        continue;
      }
      // A playlist that comes on starts with a clean count, in the same publication too; and so
      // does a scene, whose main playlist may be the one that was playing.
      if (step.restarted || this.#scene?.id !== step.scene.id) consecutiveFailures = 0;
      this.#scene = step.scene;
      if (step.switched) {
        this.#deps.onEvent({ type: 'version_adopted', publicationId: step.manifest.publicationId });
      }
      this.#position = {
        manifest: step.manifest,
        index: step.index,
        order: step.order,
        cursor: step.cursor,
      };
      const asset = step.manifest.assets[step.index];
      const publicationId = step.manifest.publicationId;
      this.#inVideo = asset?.kind === 'video';
      /** The item was revealed: a failure from here on is its video's, and ends its time. */
      let revealed = false;

      try {
        if (asset === undefined)
          throw new PlayerFault('internal_error', 'playlist index out of range');
        const shown = await presenter.show(asset, step.manifest, signal, step.transition);
        revealed = true;
        this.#deps.onEvent({
          type: 'item_started',
          publicationId,
          index: step.index,
          ...(shown.substitute === true ? { substitute: true } : {}),
        });
        awaySince = null;
        const end = await this.#hold(step, asset, shown, skipScenes);
        this.#deps.onEvent({ type: 'item_ended', publicationId, index: step.index, end });
        consecutiveFailures = 0;
      } catch (err) {
        if (err instanceof AbortedError || signal.aborted) return;
        if (revealed) {
          this.#deps.onEvent({
            type: 'item_ended',
            publicationId,
            index: step.index,
            end: 'failed',
          });
        }
        // The video is off screen: the pause or idle wait below is one a wake ends.
        this.#inVideo = false;
        this.#deps.onEvent({
          type: 'item_failed',
          error: this.#error(
            asset !== undefined && isWebItem(asset) ? webFault(err, step.index) : err,
            publicationId,
            asset !== undefined && isMediaItem(asset) ? asset.assetId : null,
            'playback_error',
          ),
        });
        // The storage is away for a moment, not the item broken: keep what is on screen (show
        // left it there) and look again soon, without counting it, for up to `storeAwayMs`.
        if (err instanceof PlayerFault && err.storeAway) {
          awaySince ??= this.#deps.clock.now();
          if (this.#deps.clock.now() - awaySince < this.#timings.storeAwayMs) {
            if (!(await this.#pause(this.#timings.failureGapMs))) return;
            continue;
          }
        }
        consecutiveFailures += 1;
        // Counted against what may be shown now, so windows cannot hide a broken publication.
        if (
          consecutiveFailures >= step.playable &&
          step.scene.id !== defaultScene(step.manifest).id
        ) {
          // Nothing in the main playlist of this event's scene can be shown. Pass the scene over
          // for a while: the next covering event or the default plays, and the last good item
          // stays on screen until then. Each failure was already reported as `item_failed`.
          if (this.#failed?.publicationId !== publicationId) {
            this.#failed = { publicationId, retryAt: new Map() };
          }
          // From the failure, not from the step: a stalled video fails only after its watchdog.
          this.#failed.retryAt.set(
            step.scene.id,
            this.#deps.clock.now() + this.#timings.eventRetryMs,
          );
          consecutiveFailures = 0;
          if (!(await this.#pause(this.#timings.failureGapMs))) return;
        } else if (consecutiveFailures >= step.playable) {
          // Nothing in this publication can be shown. Say so; do not pretend to play.
          presenter.clear();
          consecutiveFailures = 0;
          this.#deps.onEvent({ type: 'all_failed', publicationId });
          if (!(await this.#idle(this.#timings.allFailedRetryMs))) return;
        } else if (!(await this.#pause(this.#timings.failureGapMs))) {
          return;
        }
      }
    }
  }

  /**
   * The events' scenes to pass over at `now`. Forgets every entry of another publication,
   * of an event that has ended, and of a skip that has run its time. While the playlist on air
   * is part-way through a failing run (`midRound`) no skip ends by time: a retry would restart
   * that playlist with a clean count, and slow failures could then never add up to `all_failed`.
   */
  #skipScenes(active: Manifest | null, now: number, midRound: boolean): ReadonlySet<number> {
    if (active === null || this.#failed?.publicationId !== active.publicationId) {
      this.#failed = null;
    } else {
      const covering = coveringScenes(active, now).map((scene) => scene.id);
      for (const [slice, retryAt] of this.#failed.retryAt) {
        if (
          !covering.includes(slice) ||
          (!midRound &&
            (now >= retryAt ||
              // The clock was set back: without this the skip would outlive its time by the jump.
              now < retryAt - this.#timings.eventRetryMs))
        ) {
          this.#failed.retryAt.delete(slice);
        }
      }
    }
    return new Set(this.#failed?.retryAt.keys());
  }

  /**
   * Keeps the item on screen for its time and says how that time ended: `completed` when it ran
   * out (a still's hold, or a video that ended by itself), `cut` when a wake or a schedule edge
   * ended a still's hold early. Throws a PlayerFault when a video breaks or stalls.
   * `skipScenes` is the set the step was chosen with: with any other set a skipped event's
   * scene would look chosen, and every still of the default playlist would be cut at each minute.
   */
  async #hold(
    step: PlaybackStep,
    asset: ManifestItem,
    shown: ShownItem,
    skipScenes: ReadonlySet<number>,
  ): Promise<ItemEnd> {
    const { sleep, signal, clock } = this.#deps;
    if (shown.finished === null) {
      // A still image or an app has no timeline of its own, so a freshly activated version
      // may end its hold early (wake). A video is always allowed to finish.
      const wake = new AbortController();
      this.#wake = wake;
      this.#held = step.manifest.publicationId;
      // Woken while the item was being revealed: the reveal has finished, and the hold ends now,
      // unless the wake was for the publication the item belongs to.
      if (this.#woken !== null && this.#woken !== this.#held) wake.abort();
      let end: ItemEnd = 'completed';
      try {
        // With a schedule (v4) the hold sleeps in parts to the next wall-clock minute and ends
        // early when the item may no longer be shown, or when another scene is on air (CMS-203:
        // the same playlist may go on in another box): rules have minute granularity, so a
        // still or an app changes on the minute. The check comes first, so an item whose reveal
        // took it past an edge ends at once. v1 to v3 take one sleep, as released.
        // shortcut: minute alignment assumes whole-minute zone offsets; poll every few seconds instead if a zone with a second-level offset is ever supported.
        const scheduled = scheduleOf(step.manifest) !== null;
        // One wake controller and one signal for the whole hold.
        const stop = AbortSignal.any([signal, wake.signal]);
        let remaining = holdTimeMs(asset);
        // A web page that plays next is loaded ahead, unseen: at most WEB_PRELOAD_MS before its
        // turn, or from the start of this item when it is shorter. Any other next item changes
        // nothing here: the hold sleeps as it always did.
        let ahead = this.#webAhead(step, remaining, skipScenes);
        while (remaining > 0) {
          if (scheduled) {
            const onAir = sceneAt(step.manifest, clock.now(), skipScenes);
            if (onAir?.scene.id !== step.scene.id || !onAir.playable.includes(step.index)) {
              end = 'cut';
              break;
            }
          }
          if (ahead !== null && remaining <= WEB_PRELOAD_MS) {
            this.#prepare(ahead, step.manifest);
            ahead = null;
          }
          const rest = scheduled ? Math.min(remaining, 60_000 - (clock.now() % 60_000)) : remaining;
          const part = ahead === null ? rest : Math.min(rest, remaining - WEB_PRELOAD_MS);
          await sleep(part, stop);
          // Counted by what was slept, never by the clock: an instant test sleep or a clock
          // jump cannot spin.
          remaining -= part;
        }
      } catch {
        if (signal.aborted) throw new AbortedError();
        // Woken: a version was activated.
        end = 'cut';
      } finally {
        this.#wake = null;
        this.#held = null;
      }
      return end;
    }
    const timer = new AbortController();
    const watchdog = sleep(holdTimeMs(asset), AbortSignal.any([signal, timer.signal])).then(
      () => 'timeout' as const,
      () => 'cancelled' as const,
    );
    // After a video too, by the duration its manifest gives it.
    const ahead = this.#webAhead(step, asset.durationMs, skipScenes);
    if (ahead !== null) {
      void sleep(
        Math.max(0, asset.durationMs - WEB_PRELOAD_MS),
        AbortSignal.any([signal, timer.signal]),
      ).then(
        () => {
          this.#prepare(ahead, step.manifest);
        },
        () => undefined,
      );
    }
    try {
      const winner = await Promise.race([shown.finished.then(() => 'ended' as const), watchdog]);
      if (signal.aborted) throw new AbortedError();
      if (winner === 'timeout') {
        throw new PlayerFault(
          'playback_error',
          'video did not finish in the expected time; skipped',
          { assetId: isMediaItem(asset) ? asset.assetId : null },
        );
      }
      return 'completed';
    } finally {
      timer.abort();
    }
  }

  /** The web item that plays after `step`'s, `inMs` from now, when that can be told; else null. */
  #webAhead(
    step: PlaybackStep,
    inMs: number,
    skipScenes: ReadonlySet<number>,
  ): ManifestItem | null {
    if (this.#deps.presenter.prepare === undefined) return null;
    try {
      const next = peekNext(step, this.#deps.clock.now() + inMs, skipScenes, step.scene);
      return next !== null && isWebItem(next) ? next : null;
    } catch {
      return null;
    }
  }

  /** Loading ahead is a favour: its trouble is never an item's failure. */
  #prepare(item: ManifestItem, manifest: Manifest): void {
    try {
      this.#deps.presenter.prepare?.(item, manifest);
    } catch {
      // The item is loaded at its turn instead.
    }
  }

  /** Waits, ending early on wake(). Returns false when the loop must stop. */
  async #idle(ms: number): Promise<boolean> {
    const { signal, sleep } = this.#deps;
    const wake = new AbortController();
    this.#wake = wake;
    // Woken since the last read (while an item failed, say): look again at once.
    if (this.#woken !== null) wake.abort();
    try {
      await sleep(ms, AbortSignal.any([signal, wake.signal]));
    } catch {
      // Woken or stopped.
    } finally {
      this.#wake = null;
    }
    return !signal.aborted;
  }

  async #pause(ms: number): Promise<boolean> {
    try {
      await this.#deps.sleep(ms, this.#deps.signal);
    } catch {
      return false;
    }
    return !this.#deps.signal.aborted;
  }

  #error(
    err: unknown,
    publicationId: string | null,
    assetId: string | null,
    fallbackCode: PlayerError['code'],
  ): PlayerError {
    return toPlayerError(err, {
      at: new Date(this.#deps.clock.now()).toISOString(),
      publicationId,
      assetId,
      fallbackCode,
    });
  }
}
