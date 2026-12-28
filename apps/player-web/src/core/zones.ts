import {
  isWebItem,
  manifestItemDownloads,
  manifestLayoutZones,
  manifestZones,
  MANIFEST_SCHEMA_VERSION_V9,
  type Manifest,
  type Rect,
} from '@tinnox/contracts';
import type { Presenter } from './playback.ts';
import type { Scene } from './time-rules.ts';

/** A zone's presenter as the zone set uses it: DomPresenter, or a fake in tests. */
export interface ZonePresenter extends Presenter {
  inUse(): ReadonlySet<string>;
  /** Clears the zone and takes its box off the stage. */
  remove(): void;
  /** Drops the web page `prepare` loaded ahead, if any. What is on screen stays. */
  dropAhead?(): void;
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

/** The views of the layouts a schedule names, by manifest and layout: one object for each zone. */
const SCENE_VIEWS = new WeakMap<Manifest, Map<number, readonly Manifest[]>>();

/**
 * The zones of layout `layout` of `manifest`'s schedule as views (`manifestLayoutZones`), `[0]`
 * the main zone's; none when the manifest has no such layout. The same objects at every call, as
 * a presenter tells by its view whether its box moved; each is marked as a zone of a layout, with
 * its place in the flat list and the screen's own content rectangle.
 */
function sceneViews(manifest: Manifest, layout: number): readonly Manifest[] {
  if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION_V9) return [];
  let byLayout = SCENE_VIEWS.get(manifest);
  if (byLayout === undefined) {
    byLayout = new Map();
    SCENE_VIEWS.set(manifest, byLayout);
  }
  let views = byLayout.get(layout);
  if (views === undefined) {
    views = manifestLayoutZones(manifest, layout).map(({ view, from }) => {
      VIEW_OFFSETS.set(view, from);
      LAYOUT_VIEWS.add(view);
      DISPLAY_RECTS.set(view, manifest.contentRect);
      return view;
    });
    byLayout.set(layout, views);
  }
  return views;
}

interface Zone {
  readonly presenter: ZonePresenter;
  readonly loop: { start(): void; wake(): void };
  readonly abort: AbortController;
  /** Its loop was stopped by `holdWeb`: what it shows stays, and `release` starts it again. */
  readonly held?: boolean;
}

/**
 * Zones 1 and up of the active publication, each with its own presenter and loop; zone 0 is the
 * session's main loop, which calls `adopt` from its `loadActive`. Every zone plays a version 3
 * view of its own run (`manifestZones`), so the playback code has no zone branches. Built only by
 * PlaybackSession (session.ts), whose `wake()` wakes the main loop and every zone here.
 *
 * A publication with a schedule has no zones of its own. Those of a layout its schedule names
 * (CMS-203) come and go with the scene the main zone shows (`show`): every one is removed when
 * the scene changes, and the new scene's are started. They outlive their publication until the
 * main zone has revealed an item of the next one, so the old scene stays whole until then.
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
  /**
   * The scene whose other zones `#zones` holds, as its publication and its id; null when no scene
   * was shown yet, and for a publication with zones of its own.
   */
  #scene: string | null = null;
  /** The views of that scene's other zones. */
  #sceneViews: readonly Manifest[] = [];
  #onStage: readonly Manifest[] = [];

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
    if (this.#scene !== null) {
      // A scene's zones stay until the main zone has revealed an item of the new publication
      // (`show`), unless nothing is active or the new publication brings zones of its own.
      if (this.#views.length === 1) return this.#views[0] ?? null;
      this.#dropScene();
    }
    this.#onStage = this.#views;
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

  /**
   * The main zone has revealed an item of `scene`, or shows nothing with `scene` still on air (a
   * default layout whose main zone has nothing; null outside working hours). Another scene than
   * the one on the stage: every other zone is removed, also one with the same number in the new
   * scene, and then the new scene's other zones start at their first item. The same scene:
   * nothing restarts. A publication with zones of its own keeps them whatever `scene` is.
   */
  show(scene: Scene | null): void {
    if (this.#deps.signal.aborted || this.#views.length > 1) return;
    const key = this.#keyOf(scene);
    if (key === this.#scene) return;
    // Gone zones stop first, so their decoders and pages are released before a new zone starts.
    this.#dropScene();
    this.#onStage = this.#views;
    const manifest = this.#views[0];
    if (manifest === undefined || scene === null) return;
    this.#scene = key;
    if (scene.layout === null) return;
    const views = sceneViews(manifest, scene.layout);
    this.#onStage = views;
    this.#sceneViews = views.slice(1);
    for (let n = 1; n < views.length; n += 1) {
      this.#start(n, views[n] ?? null, this.#deps.createPresenter(n));
    }
  }

  /** True when `scene` of the adopted publication is the one whose other zones are on the stage. */
  shows(scene: Scene | null): boolean {
    return this.#views.length > 1 || this.#keyOf(scene) === this.#scene;
  }

  /**
   * The view the main zone shows an item of `scene` with: the main zone of the scene's layout,
   * whose content rectangle is the zone's box, or `manifest` itself for a playlist on the whole
   * screen.
   */
  mainView(manifest: Manifest, scene: Scene | null): Manifest {
    if (scene === null || scene.layout === null) return manifest;
    return sceneViews(manifest, scene.layout)[0] ?? manifest;
  }

  /**
   * Holds every other zone of the scene on the stage that plays web pages, before the main zone
   * prepares a web page of the next scene: the zone keeps the page it shows, drops the one it
   * loaded ahead and starts nothing new, so that no more than two web pages are alive at once
   * (section 3.4). Its box stays: the old scene looks whole until the main zone's reveal removes
   * it (`show`), or until `release`. True when a zone is held.
   */
  holdWeb(): boolean {
    let held = false;
    for (const [n, zone] of this.#zones) {
      const view = this.#sceneViews[n - 1];
      if (view === undefined || !view.assets.some((item) => isWebItem(item))) continue;
      held = true;
      if (zone.held === true) continue;
      // Stops its loop, also in the middle of preparing its next page; what is revealed stays.
      zone.abort.abort();
      zone.presenter.dropAhead?.();
      this.#zones.set(n, { ...zone, held: true });
    }
    return held;
  }

  /**
   * The web page the zones were held for could not be shown: they play on, each from the first
   * item of its playlist, over the page it still shows.
   */
  release(): void {
    if (this.#deps.signal.aborted) return;
    for (const [n, zone] of this.#zones) {
      if (zone.held !== true) continue;
      this.#start(n, this.#sceneViews[n - 1] ?? null, zone.presenter);
    }
  }

  /** Starts a loop for zone `n` of the scene on the stage over `view`, with `presenter`. */
  #start(n: number, view: Manifest | null, presenter: ZonePresenter): void {
    const abort = new AbortController();
    const loop = this.#deps.createLoop(
      n,
      presenter,
      async () => view,
      AbortSignal.any([this.#deps.signal, abort.signal]),
    );
    this.#zones.set(n, { presenter, loop, abort });
    loop.start();
  }

  #keyOf(scene: Scene | null): string | null {
    const manifest = this.#views[0];
    return manifest === undefined || scene === null
      ? null
      : `${manifest.publicationId}:${String(scene.id)}`;
  }

  /** Stops and removes the zones of the scene on the stage. */
  #dropScene(): void {
    if (this.#scene === null) return;
    this.#scene = null;
    this.#sceneViews = [];
    for (const [n, zone] of this.#zones) {
      zone.abort.abort();
      zone.presenter.remove();
      this.#zones.delete(n);
    }
  }

  /**
   * The views of the zones on the stage, the main one first: the adopted publication's, or those of
   * the layout of its schedule that the main zone shows. The old scene's until `show`.
   */
  get onStage(): readonly Manifest[] {
    return this.#onStage;
  }

  /** The adopted publication's id; null before the first and after `stopAll`. */
  get publicationId(): string | null {
    return this.#publicationId;
  }

  /**
   * Wakes every zone's loop. Only the session calls this, from its own `wake()` (LYX-02). With
   * `next`, the version the main zone has just read and is about to adopt: a scene's zones are
   * left alone when it is another publication. They play fixed views of the old one until the
   * main zone's reveal removes them, so a wake would only cut their item for another old one.
   */
  wake(next?: Manifest | null): void {
    if (
      this.#scene !== null &&
      next !== undefined &&
      (next?.publicationId ?? null) !== this.#publicationId
    ) {
      return;
    }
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
    for (const view of [...this.#views.slice(1), ...this.#sceneViews]) {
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
