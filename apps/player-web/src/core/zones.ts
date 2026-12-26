import { manifestItemDownloads, manifestZones, type Manifest, type Rect } from '@tinnox/contracts';
import type { Presenter } from './playback.ts';

/** A zone's presenter as the zone set uses it: DomPresenter, or a fake in tests. */
export interface ZonePresenter extends Presenter {
  inUse(): ReadonlySet<string>;
  /** Clears the zone and takes its box off the stage. */
  remove(): void;
}

export interface ZoneSetDeps {
  /** Builds the presenter (and the box) of zone `zone`, 1 or more. */
  createPresenter(zone: number): ZonePresenter;
  /** Builds the loop of zone `zone`, 1 or more; the zone set starts it. */
  createLoop(
    zone: number,
    presenter: Presenter,
    loadActive: () => Promise<Manifest | null>,
    signal: AbortSignal,
  ): { start(): void; wake(): void };
  /** The session's signal: every zone stops with it. */
  readonly signal: AbortSignal;
}

/**
 * Where each zone's view starts in its publication's flat `assets` list: a zone's loop counts in
 * its view, a play record in the publication (stage-c-playback-report.md 2.2). Set by `adopt`;
 * a manifest that is not a zone view starts at 0.
 */
const VIEW_OFFSETS = new WeakMap<Manifest, number>();

/** The index in the publication's `assets` of the view's item 0. */
export function viewOffset(view: Manifest): number {
  return VIEW_OFFSETS.get(view) ?? 0;
}

/**
 * The content rectangle of the screen each view was published for. A zone's view carries the
 * zone's rectangle as its own `contentRect` (`manifestZones`), so the screen's is kept here.
 * Set by `adopt`.
 */
const DISPLAY_RECTS = new WeakMap<Manifest, Rect | null>();

/**
 * The content rectangle of the view's screen, or null when the screen has none (CMS-87). A
 * manifest that is not a zone view is its own answer.
 */
export function displayRectOf(view: Manifest): Rect | null {
  const rect = DISPLAY_RECTS.get(view);
  return rect === undefined ? view.contentRect : rect;
}

/** The views of a publication that is a layout: one zone or more beside the main one. Set by `adopt`. */
const LAYOUT_VIEWS = new WeakSet<Manifest>();

/**
 * True when the view is a zone of a layout, the main zone included; false for a publication
 * that fills the screen with one playlist. A web item in a layout is shown in a frame, never in
 * the device's second browser (docs/portal-v2/stage-c-web-pages.md, section 3).
 */
export function inLayout(view: Manifest): boolean {
  return LAYOUT_VIEWS.has(view);
}

interface Zone {
  readonly presenter: ZonePresenter;
  readonly loop: { start(): void; wake(): void };
  readonly abort: AbortController;
}

/**
 * Zones 1 and up of the active publication, each with its own presenter and loop; zone 0 is the
 * session's main loop, which calls `adopt` from its `loadActive`. Every zone plays a version 3
 * view of its own run (`manifestZones`), so the playback code has no zone branches. Built only by
 * PlaybackSession (session.ts), whose `wake()` wakes the main loop and every zone here.
 */
// shortcut: zones adopt a new publication at their own next item; for up to one video old and new geometry share the screen (a later zone draws on top), or, on another canvas or rotation, the old zone is hidden (LYX-01, layout-boxes.ts). Hand over atomically if operators notice.
// shortcut: removing a zone cuts a video playing in it.
export class ZoneSet {
  readonly #deps: ZoneSetDeps;
  #publicationId: string | null = null;
  /** The views of the adopted publication; [0] is the main zone's. */
  #views: Manifest[] = [];
  /** Zones 1 and up, by zone number. */
  readonly #zones = new Map<number, Zone>();

  constructor(deps: ZoneSetDeps) {
    this.#deps = deps;
  }

  /** The main zone's `loadActive` calls this with the active manifest; returns the main zone's view. */
  adopt(manifest: Manifest | null): Manifest | null {
    // Once the session has stopped nothing new may start (a read that was in flight then).
    const next = this.#deps.signal.aborted ? null : manifest;
    if ((next?.publicationId ?? null) === this.#publicationId) return this.#views[0] ?? null;
    this.#publicationId = next?.publicationId ?? null;
    this.#views = next === null ? [] : manifestZones(next);
    let from = 0;
    for (const view of this.#views) {
      VIEW_OFFSETS.set(view, from);
      if (this.#views.length > 1) LAYOUT_VIEWS.add(view);
      if (next !== null) DISPLAY_RECTS.set(view, next.contentRect);
      from += view.assets.length;
    }

    // Gone zones stop first, so their decoders are released before a new zone starts.
    for (const [n, zone] of this.#zones) {
      if (n < this.#views.length) continue;
      zone.abort.abort();
      zone.presenter.remove();
      this.#zones.delete(n);
    }
    for (let n = 1; n < this.#views.length; n += 1) {
      const kept = this.#zones.get(n);
      if (kept !== undefined) {
        // Its loadActive reads the new view at its next item; a still or an app ends now.
        kept.loop.wake();
        continue;
      }
      const abort = new AbortController();
      const presenter = this.#deps.createPresenter(n);
      const loop = this.#deps.createLoop(
        n,
        presenter,
        async () => this.#views[n] ?? null,
        AbortSignal.any([this.#deps.signal, abort.signal]),
      );
      this.#zones.set(n, { presenter, loop, abort });
      loop.start();
    }
    return this.#views[0] ?? null;
  }

  /** The adopted publication's id; null before the first and after `stopAll`. */
  get publicationId(): string | null {
    return this.#publicationId;
  }

  /** Wakes every zone's loop. Only the session calls this, from its own `wake()` (LYX-02). */
  wake(): void {
    for (const zone of this.#zones.values()) zone.loop.wake();
  }

  /**
   * Hashes zones 1 and up show or may still pick: what is on screen, and every file of their
   * adopted views (media, fallback images, maps). A zone plays its adopted view until the main zone adopts the next
   * publication, which can be a whole video after that publication was activated.
   */
  inUse(): ReadonlySet<string> {
    const set = new Set<string>();
    for (const zone of this.#zones.values()) for (const sha of zone.presenter.inUse()) set.add(sha);
    for (const view of this.#views.slice(1)) {
      for (const item of view.assets)
        for (const file of manifestItemDownloads(item)) set.add(file.sha256);
    }
    return set;
  }

  /** Stops every zone but the main one (revocation, reset). */
  stopAll(): void {
    this.adopt(null);
  }
}
