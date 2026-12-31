import {
  renderApp,
  renderWayfinding,
  renderWayfindingKiosk,
  wayfindingKioskFits,
  type AppView,
  type WayfindingAppView,
} from '@tinnox/app-render';
import {
  isAppItem,
  isMediaItem,
  isWebItem,
  manifestPlaylists,
  manifestV2Facts,
  type FitMode,
  type ManifestAppItem,
  type ManifestAssetV1,
  type Manifest,
  type ManifestItem,
  type ManifestWayfindingItem,
  type ManifestWebItem,
  type Transition,
  type WayfindingKioskEnv,
  type WayfindingTouch,
} from '@tinnox/contracts';
import type { Size, WayfindingKiosk, WayfindingKioskResult } from '@tinnox/domain';
import type { MapClosures } from '../core/closures.ts';
import { AbortedError, PlayerFault, throwIfAborted } from '../core/errors.ts';
import { KioskDriver, type KioskClock, type KioskSessions } from '../core/kiosk.ts';
import type { MapScreens } from '../core/maps.ts';
import type { Presenter, ShownItem } from '../core/playback.ts';
import type { ScreenSound, VideoTurn } from '../core/sound.ts';
import type { AssetUrl } from '../core/types.ts';
import {
  awaitWindowReady,
  chooseWebMode,
  keepWindowShown,
  WEB_READY_LIMIT_MS,
  type PlatformWeb,
  type WebGate,
  type WebMode,
  type WebTurnTimers,
  type WebWindowTurns,
} from '../core/web.ts';
import { displayRectOf, inLayout } from '../core/zones.ts';
import { releaseVideo } from '../platform/media.ts';
import { el } from './dom.ts';
import { holdInput } from './input-rules.ts';
import type { DomStage } from './stage.ts';
import { createWebFrame, type WebFrame } from './web-frame.ts';

/** Longest wait for an item to become displayable before it is skipped. */
const READY_TIMEOUT_MS = 15_000;
/**
 * Longest wait for `play()` to answer, once a video can play. It answers in milliseconds. A guard:
 * the one that never answered was a second `play()` of an element that had had sound, on a broken
 * output (docs/linux-player-sound.md section 5), and only new, muted elements are started here.
 */
const PLAY_LIMIT_MS = 5_000;

/**
 * What a presenter needs to show web items (CMS-18; docs/portal-v2/stage-c-web-pages.md, section
 * 3). One for the session, shared by every zone's presenter.
 */
export interface PresenterWeb {
  readonly platform: PlatformWeb;
  /** The device's one window; null in a Chrome tab. */
  readonly turns: WebWindowTurns | null;
  /** The emergency rule (section 3.3). */
  readonly gate: WebGate;
  readonly timers: WebTurnTimers;
  /** Builds a frame; `createWebFrame` unless a test gives its own. */
  readonly createFrame?: (url: string, pageWidthPx: number) => WebFrame;
  /** The ready rule's limit; WEB_READY_LIMIT_MS unless a test gives its own. */
  readonly readyLimitMs?: number;
}

/**
 * How long a map's turn waits for the device to say whether its image takes touches. After it the
 * last answer stands, so that a slow supervisor ends nobody's session.
 */
const TOUCH_ANSWER_LIMIT_MS = 1_000;

/**
 * What a presenter needs to let visitors use a map by touch (CMS-118;
 * docs/wayfinding-kiosk-design.md, sections 6.3 and 6.4). One for the session, shared by every
 * zone's presenter; `PresenterWeb.platform` says whether the device's image takes touches.
 */
export interface PresenterKiosk {
  readonly clock: KioskClock;
  readonly sessions: KioskSessions;
  /** A fault ended a visitor's session. Told nothing of it. */
  readonly onFault: () => void;
  /** The panel's size in CSS px. */
  readonly panel: () => Size;
}

/** The file an image layer shows: a media item, or a web item's fallback image. */
interface ImageFile {
  readonly assetId: string;
  readonly sha256: string;
  readonly fit: FitMode;
}

/** A web item loaded ahead of its turn (`prepare`): a hidden frame, or a window being prepared. */
type PreparedWeb = {
  readonly url: string;
  readonly pageWidthPx: number;
  /** True once an emergency message took it away: its frame is out of the document, its window hidden. */
  gone(): boolean;
  /** Takes it away unseen. */
  dispose(): void;
} & (
  | { readonly mode: 'frame'; readonly frame: MountedFrame }
  | { readonly mode: 'window'; readonly ticket: Promise<number | null> }
);

/** A frame in its layer, hidden until it is revealed. */
interface MountedFrame {
  readonly layer: NewLayer;
  readonly loaded: Promise<void>;
  /** True once the emergency rule took the frame out of its layer. */
  removed(): boolean;
}

/** A map's drawing; `view.drawn` is known once it is ready. */
interface BuiltMap {
  layer: NewLayer;
  ready: Promise<void>;
  finished: null;
  view: { drawn: boolean };
}

/** What `#showWeb` hands back: a layer that is ready, and whether it stands in for the page. */
interface BuiltWeb {
  readonly layer: NewLayer;
  readonly substitute: boolean;
}

/** Resolves true when `work` does within `ms`, false after it; rejects when `signal` aborts. */
function within(work: Promise<void>, ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    const done = (value: boolean): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new AbortedError());
    };
    const timer = setTimeout(
      () => {
        done(false);
      },
      Math.max(0, ms),
    );
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    void work.then(
      () => {
        done(true);
      },
      () => {
        done(false);
      },
    );
  });
}
/** Matches the fade animations in styles.css. */
export const FADE_MS = 500;

interface Layer {
  /** Null for an app: it has no cached bytes. */
  readonly sha256: string | null;
  readonly kind: ManifestItem['kind'];
  readonly holder: HTMLElement;
  /** True for a web item shown in the device's window: this layer is what lies under it. */
  readonly window?: boolean;
  /**
   * For a map that takes touches: when `key` names what it shows and it was drawn, it goes on as
   * it is, a visitor's session with it, and the answer is true.
   */
  readonly keep?: (key: string) => boolean;
  dispose(): void;
}

type NewLayer = Layer & { reveal(fade: boolean): void };

function withTimeout<T>(work: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(onTimeout());
    }, ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error('media failed to load'));
      },
    );
  });
}

/**
 * A video element that any browser lets start unattended: muted, inline, no controls. Its sound,
 * if it has any, comes when it is revealed (core/sound.ts).
 */
function videoElement(): HTMLVideoElement {
  const video = document.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.controls = false;
  video.loop = false;
  video.preload = 'auto';
  video.disablePictureInPicture = true;
  return video;
}

function mapReady(ready: Promise<void>): Promise<void> {
  return withTimeout(ready, READY_TIMEOUT_MS, () => new Error('map took too long to draw')).catch(
    (cause: unknown) => {
      throw new PlayerFault('playback_error', 'map could not be drawn', { cause });
    },
  );
}

/** What each prepared map without touch last became round what is closed, for its next turn. */
const roundClosures = new WeakMap<WayfindingKiosk, WayfindingKiosk>();

/**
 * Draws one zone: its items appear only inside the zone's box on the stage (for zone 0 of a
 * manifest without zones, the content rectangle). Two stacked layers give a cut without a black
 * frame: the next item is prepared hidden on top, revealed when it can be displayed, and only
 * then is the old one released (after a 500 ms fade, for image to image when the item's
 * playlist asks for it).
 *
 * A layer's media is loaded from the URL its store opens for it (PlayerAssetStore.openUrl: a
 * blob URL in the browser, the supervisor's address on the device, where the element streams the
 * file and no copy of it is made). Every URL opened here is released when its layer is disposed,
 * and elements are removed from the document, so nothing accumulates however long the loop runs.
 *
 * A web item (CMS-18; docs/portal-v2/stage-c-web-pages.md, section 3) is shown in a frame of
 * this page (ui/web-frame.ts) or in the device's second browser, whichever `chooseWebMode` says;
 * `#showWeb` below holds the ready rule, the fallback image and the emergency rule. A web item's
 * address never reaches an error message, a console line or a data attribute here.
 */
export class DomPresenter implements Presenter {
  readonly #stage: DomStage;
  readonly #zone: number;
  readonly #openUrl: (sha256: string) => Promise<AssetUrl | null>;
  readonly #contentEl: HTMLDivElement;
  /** The view this zone's box was last placed from. */
  #view: Manifest | null = null;
  /** Set by `remove`: a show that was still preparing must not touch a new zone with this number. */
  #removed = false;
  #current: Layer | null = null;
  /** The previous image while it fades out under the current one. */
  #leaving: Layer | null = null;
  #leavingTimer: ReturnType<typeof setTimeout> | undefined;
  #pendingSha: string | null = null;
  /** The server-corrected clock, for Clock, Date and Countdown apps. */
  readonly #now: () => number;
  /** Null in a test that shows no web item: a web item then fails as it cannot be shown. */
  readonly #web: PresenterWeb | null;
  /** The next web item, loaded ahead of its turn. */
  #prepared: PreparedWeb | null = null;
  /** Names the `prepare` whose answer is still awaited; a later call or a `show` replaces it. */
  #preparing: object | null = null;
  /** Each map made ready, shared by the session's zones; null draws every map's plain state. */
  readonly #maps: Pick<MapScreens, 'kioskFor'> | null;
  /** Null in a test that takes no touch: every map is then the resting view. */
  readonly #kiosk: PresenterKiosk | null;
  /** Null in a test that plays no sound: every video is then muted. */
  readonly #sound: Pick<ScreenSound, 'add'> | null;
  /** What is closed on each map; null in a test that is told nothing of it. */
  readonly #closures: Pick<MapClosures, 'watch'> | null;
  /** The device's last answer about touch; false before the first. */
  #takesTouch = false;

  constructor(
    stage: DomStage,
    zone: number,
    openUrl: (sha256: string) => Promise<AssetUrl | null>,
    now: () => number,
    web: PresenterWeb | null = null,
    maps: Pick<MapScreens, 'kioskFor'> | null = null,
    kiosk: PresenterKiosk | null = null,
    sound: Pick<ScreenSound, 'add'> | null = null,
    closures: Pick<MapClosures, 'watch'> | null = null,
  ) {
    this.#stage = stage;
    this.#zone = zone;
    this.#openUrl = openUrl;
    this.#now = now;
    this.#web = web;
    this.#maps = maps;
    this.#kiosk = kiosk;
    this.#sound = sound;
    this.#closures = closures;
    this.#contentEl = stage.box(zone);
  }

  /** Hashes of the assets on screen or being prepared; these must not be garbage-collected. */
  inUse(): ReadonlySet<string> {
    const set = new Set<string>();
    for (const sha of [this.#current?.sha256, this.#leaving?.sha256, this.#pendingSha]) {
      if (sha !== null && sha !== undefined) set.add(sha);
    }
    return set;
  }

  /** Geometry only changes with a new publication. */
  #applyGeometry(view: Manifest): void {
    if (this.#removed) return;
    this.#view = view;
    this.#stage.place(this.#zone, view);
  }

  async show(
    asset: ManifestItem,
    manifest: Manifest,
    signal: AbortSignal,
    transition: Transition,
  ): Promise<ShownItem> {
    this.#dropLeaving();
    let layer: NewLayer | null = null;
    // The view the item on screen was laid out with; an app changes it before it is ready.
    const shownView = this.#view;
    // Asked once the item is ready: a map's drawing may fail while it is laid out.
    let substitute = (): boolean => false;
    // What was loaded ahead is for this item or for none.
    const prepared = isWebItem(asset) ? this.#takePrepared(asset) : null;
    if (prepared === null) this.#dropPrepared();
    try {
      let built: { layer: NewLayer; ready: Promise<void>; finished: Promise<void> | null };
      if (isMediaItem(asset)) {
        this.#pendingSha = asset.sha256;
        const source = await this.#openUrl(asset.sha256);
        if (source === null) {
          throwIfAborted(signal);
          throw new PlayerFault(
            'storage_error',
            'asset is missing from the local cache (evicted by the browser?)',
            {
              assetId: asset.assetId,
            },
          );
        }
        try {
          throwIfAborted(signal);
          built = asset.kind === 'image' ? this.#image(asset, source) : this.#video(asset, source);
        } catch (err) {
          // No layer took the URL, so nothing else will release it.
          source.release();
          throw err;
        }
      } else if (isAppItem(asset)) {
        // An app sizes itself from its box, and a hidden canvas has none: its `ready`
        // would never resolve. Lay the stage out and show it before mounting.
        this.#applyGeometry(manifest);
        built = this.#app(asset, manifest);
      } else if (isWebItem(asset)) {
        // A frame is laid out at its box's size, and a hidden canvas has none: lay the stage out
        // first, as for an app.
        this.#applyGeometry(manifest);
        const web = await this.#showWeb(asset, manifest, signal, prepared);
        substitute = () => web.substitute;
        built = { layer: web.layer, ready: Promise.resolve(), finished: null };
      } else {
        // A map (manifest version 7): worked out while the item before it is still on screen,
        // then laid out and drawn as an app is.
        this.#pendingSha = asset.map.sha256;
        const map = await this.#showMap(asset, manifest, signal);
        if (map === null) return { finished: null };
        built = map;
        // The plain state stands in for the map: the turn runs, and no play record is written.
        substitute = () => !map.view.drawn;
      }
      layer = built.layer;
      await built.ready;
      throwIfAborted(signal);

      // Swap: geometry first, then reveal, then release.
      this.#applyGeometry(manifest);
      const previous = this.#current;
      // Only image to image fades; the first item and anything with video cut. On a change of
      // playlist the incoming playlist's transition decides, as on a publication switch.
      const fade = transition === 'fade' && asset.kind === 'image' && previous?.kind === 'image';
      layer.reveal(fade);
      this.#current = layer;
      layer = null;
      if (fade && previous !== null) {
        previous.holder.removeAttribute('data-testid');
        previous.holder.classList.add('fade-out');
        this.#leaving = previous;
        this.#leavingTimer = setTimeout(() => {
          this.#dropLeaving();
        }, FADE_MS);
      } else {
        previous?.dispose();
      }
      return substitute() ? { finished: null, substitute: true } : { finished: built.finished };
    } catch (err) {
      layer?.dispose();
      // An app lays out and shows the canvas before it is ready: put back what was on screen.
      if (this.#removed) {
        // The box is gone, and the zone number may belong to a new presenter.
      } else if (this.#current === null) {
        this.#stage.release(this.#zone);
      } else if (this.#view !== shownView && shownView !== null) {
        this.#view = shownView;
        this.#stage.place(this.#zone, shownView);
      }
      throw err;
    } finally {
      this.#pendingSha = null;
    }
  }

  /**
   * Loads a web item ahead of its turn, unseen (section 3.1, "Loading and preloading"): a frame
   * mounted hidden over the item that shows, or a window prepared in the device's second
   * browser. `show` takes it over when the item's turn comes and drops it when another item's
   * does. Nothing is loaded while an emergency message is active.
   */
  prepare(item: ManifestItem, manifest: Manifest): void {
    const web = this.#web;
    if (web === null || this.#removed || !isWebItem(item)) return;
    if (this.#prepared !== null) {
      if (this.#prepared.url === item.url && this.#prepared.pageWidthPx === item.pageWidthPx) {
        return;
      }
      this.#dropPrepared();
    }
    if (web.gate.blocked) {
      web.gate.noteWithheld();
      return;
    }
    const asked = {};
    this.#preparing = asked;
    void this.#modeOf(web, manifest, null)
      .then((mode) => {
        if (this.#preparing !== asked || this.#removed || web.gate.blocked) return;
        this.#preparing = null;
        if (mode === 'frame') {
          const frame = this.#mountFrame(web, item);
          this.#prepared = {
            mode,
            url: item.url,
            pageWidthPx: item.pageWidthPx,
            frame,
            gone: () => frame.removed(),
            dispose: () => {
              frame.layer.dispose();
            },
          };
          return;
        }
        // shortcut: the device has one web window, so a web item that follows another one shown in the window (a one-item playlist too) is not prepared ahead: its window starts at its turn, and the fallback image or black shows meanwhile. Give root's service a second, hidden unit if operators notice the gap.
        if (mode !== 'window' || web.turns === null || this.#current?.window === true) return;
        const turns = web.turns;
        const ticket = turns.prepare(item.url, item.pageWidthPx);
        // The emergency rule hides whatever window there is: this preparation is then void.
        let hidden = false;
        const leaveGate = web.gate.add(() => {
          hidden = true;
        });
        this.#prepared = {
          mode,
          url: item.url,
          pageWidthPx: item.pageWidthPx,
          ticket,
          gone: () => hidden,
          dispose: () => {
            leaveGate();
            void ticket.then((value) => {
              if (value !== null) turns.end(value);
            });
          },
        };
      })
      .catch(() => undefined);
  }

  /** Drops the web page loaded ahead, if any (`ZoneSet.holdWeb`). What is on screen stays. */
  dropAhead(): void {
    this.#dropPrepared();
  }

  clear(): void {
    this.#dropPrepared();
    this.#dropLeaving();
    this.#current?.dispose();
    this.#current = null;
    this.#stage.release(this.#zone);
  }

  /** Clears the zone and takes its box off the stage (zones 1 and up). */
  remove(): void {
    this.clear();
    this.#stage.remove(this.#zone);
    this.#removed = true;
  }

  #dropLeaving(): void {
    clearTimeout(this.#leavingTimer);
    this.#leaving?.dispose();
    this.#leaving = null;
  }

  /** The prepared web item when it is `item`'s; any other one is dropped. */
  #takePrepared(item: ManifestWebItem): PreparedWeb | null {
    const prepared = this.#prepared;
    this.#preparing = null;
    if (prepared === null) return null;
    this.#prepared = null;
    // Loaded ahead and then taken away by an emergency message: the turn loads the page afresh.
    const usable =
      !prepared.gone() && prepared.url === item.url && prepared.pageWidthPx === item.pageWidthPx;
    if (usable) return prepared;
    prepared.dispose();
    return null;
  }

  #dropPrepared(): void {
    this.#preparing = null;
    this.#prepared?.dispose();
    this.#prepared = null;
  }

  /** The mode of section 3's table for an item of `view`. Rejects only when `signal` aborts. */
  async #modeOf(web: PresenterWeb, view: Manifest, signal: AbortSignal | null): Promise<WebMode> {
    const features = await web.platform.features(signal ?? undefined);
    if (signal !== null) throwIfAborted(signal);
    return chooseWebMode(features, {
      inLayout: inLayout(view),
      contentRect: displayRectOf(view),
      rotation: manifestV2Facts(view).rotation,
    });
  }

  /**
   * A web item, ready to be revealed: the page in a frame, the layer under the page's window, or
   * what stands in for the page (`substitute`): its fallback image, or nothing at all while an
   * emergency message is active. Throws a `playback_error` when the page cannot be shown and has
   * no fallback image, so the loop goes on to the next item (sections 3.1, 3.2 and 3.6).
   */
  async #showWeb(
    item: ManifestWebItem,
    manifest: Manifest,
    signal: AbortSignal,
    prepared: PreparedWeb | null,
  ): Promise<BuiltWeb> {
    const web = this.#web;
    let ahead = prepared;
    try {
      if (web === null) {
        throw new PlayerFault('playback_error', 'this player cannot show a web page');
      }
      const deadline = web.timers.now() + (web.readyLimitMs ?? WEB_READY_LIMIT_MS);
      if (web.gate.blocked) return await this.#withheld(web, item);
      const mode = await this.#modeOf(web, manifest, signal);
      // A message may have arrived while the device was asked for its features.
      if (web.gate.blocked) return await this.#withheld(web, item);
      if (ahead !== null && ahead.mode !== mode) {
        ahead.dispose();
        ahead = null;
      }
      if (mode === 'frame') {
        const frame = ahead?.mode === 'frame' ? ahead.frame : this.#mountFrame(web, item);
        ahead = null;
        let loaded: boolean;
        try {
          loaded = await within(frame.loaded, deadline - web.timers.now(), signal);
        } catch (err) {
          frame.layer.dispose();
          throw err;
        }
        if (web.gate.blocked || frame.removed()) {
          frame.layer.dispose();
          return await this.#withheld(web, item);
        }
        if (loaded) return { layer: frame.layer, substitute: false };
        frame.layer.dispose();
        return await this.#standIn(item, 'the web page was not ready in time');
      }
      if (mode === 'window' && web.turns !== null) {
        const turns = web.turns;
        const ticket =
          ahead?.mode === 'window'
            ? await ahead.ticket
            : await turns.prepare(item.url, item.pageWidthPx, signal);
        ahead = null;
        return await this.#showWindow(web, turns, item, ticket, deadline, signal);
      }
      return await this.#standIn(item, 'this screen cannot show a web page');
    } finally {
      ahead?.dispose();
    }
  }

  /**
   * Window mode (section 3.2): waits for the prepared window, puts the layer that lies under it
   * on this page (the fallback image, or black), then has the window shown and keeps its lease.
   * The window is hidden when the layer is disposed, which is when the next item is revealed.
   */
  async #showWindow(
    web: PresenterWeb,
    turns: WebWindowTurns,
    item: ManifestWebItem,
    ticket: number | null,
    deadline: number,
    signal: AbortSignal,
  ): Promise<BuiltWeb> {
    if (ticket === null) return this.#standIn(item, 'the web page could not be opened');
    let under: NewLayer | null = null;
    try {
      const ready = await awaitWindowReady(turns.control, ticket, deadline, web.timers, signal);
      if (web.gate.blocked) {
        turns.end(ticket);
        return await this.#withheld(web, item);
      }
      if (!ready) {
        turns.end(ticket);
        return await this.#standIn(item, 'the web page was not ready in time');
      }
      under = await this.#underlay(item);
      throwIfAborted(signal);
      // A message that arrived meanwhile has had the window hidden: it is not shown after that.
      const answer = web.gate.blocked
        ? ('failed' as const)
        : await turns.control.show(ticket, signal).catch(() => 'failed' as const);
      throwIfAborted(signal);
      if (answer !== 'showing' || web.gate.blocked) {
        turns.end(ticket);
        if (web.gate.blocked) {
          // The gate's own hide voided the ticket, so `end` sent nothing; and if this `show`
          // crossed it, the window is up. Hidden again, whatever became of the first hide.
          void turns.control.hide();
          web.gate.noteWithheld();
        }
        if (item.fallback !== null || web.gate.blocked) return { layer: under, substitute: true };
        throw new PlayerFault('playback_error', 'the web page could not be shown');
      }
    } catch (err) {
      under?.dispose();
      turns.end(ticket);
      throw err instanceof AbortedError || signal.aborted ? new AbortedError() : err;
    }
    // A window that ended by itself leaves this layer showing for the rest of the turn.
    const stopRenewing = keepWindowShown(turns.control, ticket, () => undefined);
    // The emergency rule has already told the window to hide; the renewals stop here.
    const leaveGate = web.gate.add(stopRenewing);
    const layer = under;
    layer.holder.dataset.web = 'window';
    return {
      substitute: false,
      layer: {
        sha256: layer.sha256,
        kind: layer.kind,
        holder: layer.holder,
        window: true,
        reveal: (fade) => {
          layer.reveal(fade);
        },
        dispose: () => {
          leaveGate();
          stopRenewing();
          turns.end(ticket);
          layer.dispose();
        },
      },
    };
  }

  /** A frame of the page in a hidden layer of this zone; it loads from now. */
  #mountFrame(web: PresenterWeb, item: ManifestWebItem): MountedFrame {
    const frame = (web.createFrame ?? createWebFrame)(item.url, item.pageWidthPx);
    const holder = el('div', { className: 'layer pending' }, [frame.element]);
    holder.dataset.web = 'frame';
    const fit = (): void => {
      frame.fit({ width: holder.clientWidth, height: holder.clientHeight });
    };
    const observer = new ResizeObserver(fit);
    let removed = false;
    // The emergency rule: the frame leaves the document at once; its empty layer stays until the
    // loop replaces it.
    const leaveGate = web.gate.add(() => {
      removed = true;
      holder.dataset.web = 'withheld';
      observer.disconnect();
      frame.remove();
    });
    const layer = this.#mount(holder, null, 'web', () => {
      leaveGate();
      observer.disconnect();
      frame.remove();
    });
    observer.observe(holder);
    fit();
    return { layer, loaded: frame.loaded, removed: () => removed };
  }

  /** Nothing of the page while an emergency message is active: the fallback image, or an empty layer. */
  async #withheld(web: PresenterWeb, item: ManifestWebItem): Promise<BuiltWeb> {
    web.gate.noteWithheld();
    const layer = await this.#underlay(item);
    layer.holder.dataset.web = 'withheld';
    return { layer, substitute: true };
  }

  /** The fallback image in place of the page; with none, the item fails and the loop goes on. */
  async #standIn(item: ManifestWebItem, why: string): Promise<BuiltWeb> {
    if (item.fallback === null) throw new PlayerFault('playback_error', why);
    const layer = await this.#underlay(item);
    layer.holder.dataset.web = 'fallback';
    return { layer, substitute: true };
  }

  /** The web item's fallback image, decoded, in a hidden layer; an empty black layer without one. */
  async #underlay(item: ManifestWebItem): Promise<NewLayer> {
    const fallback = item.fallback;
    if (fallback === null) {
      return this.#mount(el('div', { className: 'layer pending' }), null, 'web', () => undefined);
    }
    this.#pendingSha = fallback.sha256;
    const source = await this.#openUrl(fallback.sha256);
    if (source === null) {
      throw new PlayerFault('storage_error', 'the fallback image is missing from the local cache', {
        assetId: fallback.assetId,
      });
    }
    let built: { layer: NewLayer; ready: Promise<void> };
    try {
      built = this.#image(fallback, source, 'web');
    } catch (err) {
      source.release();
      throw err;
    }
    try {
      await built.ready;
    } catch (err) {
      built.layer.dispose();
      throw err;
    }
    return built.layer;
  }

  #mountMedia(
    media: HTMLElement,
    asset: ImageFile,
    kind: ManifestItem['kind'],
    onDispose: () => void,
  ): NewLayer {
    media.classList.add(asset.fit === 'cover' ? 'fit-cover' : 'fit-contain');
    const holder = el('div', { className: 'layer pending' }, [media]);
    holder.dataset.assetId = asset.assetId;
    holder.dataset.fit = asset.fit;
    return this.#mount(holder, asset.sha256, kind, onDispose);
  }

  #mount(
    holder: HTMLElement,
    sha256: string | null,
    kind: ManifestItem['kind'],
    onDispose: () => void,
  ): NewLayer {
    holder.dataset.kind = kind;
    this.#contentEl.append(holder);
    let disposed = false;
    return {
      sha256,
      kind,
      holder,
      // Not at mount: the layer stays hidden until decoded, and the fade starts when it shows.
      reveal: (fade) => {
        holder.classList.remove('pending');
        if (fade) holder.classList.add('fade-in');
        holder.setAttribute(
          'data-testid',
          this.#zone === 0 ? 'active-layer' : `zone-${this.#zone}-active-layer`,
        );
      },
      dispose: () => {
        if (disposed) return;
        disposed = true;
        onDispose();
        holder.remove();
      },
    };
  }

  #image(
    asset: ImageFile,
    source: AssetUrl,
    kind: ManifestItem['kind'] = 'image',
  ): { layer: NewLayer; ready: Promise<void>; finished: null } {
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    const layer = this.#mountMedia(img, asset, kind, () => {
      img.removeAttribute('src');
      source.release();
    });
    img.src = source.url;
    const ready = withTimeout(
      img.decode(),
      READY_TIMEOUT_MS,
      () => new Error('image took too long to decode'),
    ).catch((err: unknown) => {
      throw new PlayerFault('decode_failed', 'image could not be displayed', {
        assetId: asset.assetId,
        cause: err,
      });
    });
    return { layer, ready, finished: null };
  }

  /**
   * A video, in one element or in several: one whose sound cannot be played, or that does not
   * start, is played on in a new element, because the old one may never go again
   * (docs/linux-player-sound.md section 5).
   */
  #video(
    asset: ManifestAssetV1,
    source: AssetUrl,
  ): {
    layer: NewLayer;
    ready: Promise<void>;
    finished: Promise<void>;
  } {
    /** The element in the layer, and the one that is to take its place. */
    let video = videoElement();
    let next: HTMLVideoElement | null = null;
    let disposed = false;
    let turn: VideoTurn | undefined;
    const mounted = this.#mountMedia(video, asset, 'video', () => {
      disposed = true;
      turn?.leave();
      releaseVideo(video);
      if (next !== null) releaseVideo(next);
      source.release();
    });

    let end!: { resolve: () => void; reject: (err: PlayerFault) => void };
    const finished = new Promise<void>((resolve, reject) => {
      end = { resolve, reject };
    });
    // The loop may not be listening yet (the item is still being prepared).
    finished.catch(() => undefined);
    const stopped = ({ error }: HTMLVideoElement): PlayerFault =>
      new PlayerFault(
        'playback_error',
        `video playback stopped with media error ${error?.code ?? 0}`,
        { assetId: asset.assetId },
      );
    const follow = (element: HTMLVideoElement): void => {
      element.addEventListener('ended', () => {
        if (element === video) end.resolve();
      });
      element.addEventListener('error', () => {
        if (disposed || element !== video || next !== null || turn?.failed() === true) return;
        end.reject(stopped(element));
      });
    };

    /** Loads `element` and plays it, muted. False when `play()` gave no answer in time. */
    const start = async (element: HTMLVideoElement, from: number): Promise<boolean> => {
      const canPlay = new Promise<void>((resolve, reject) => {
        element.addEventListener('canplay', () => {
          resolve();
        });
        element.addEventListener('error', () => {
          reject(stopped(element));
        });
      });
      element.src = source.url;
      element.load();
      if (from > 0) element.currentTime = from;
      await withTimeout(
        canPlay,
        READY_TIMEOUT_MS,
        () => new Error('video took too long to start'),
      ).catch((err: unknown) => {
        throw new PlayerFault('decode_failed', 'video could not be prepared for playback', {
          assetId: asset.assetId,
          cause: err,
        });
      });
      let late = false;
      try {
        await withTimeout(element.play(), PLAY_LIMIT_MS, () => {
          late = true;
          return new Error('play() gave no answer');
        });
      } catch (err) {
        if (late) return false;
        const blocked = err instanceof DOMException && err.name === 'NotAllowedError';
        throw new PlayerFault(
          'playback_error',
          blocked ? 'the browser blocked autoplay of the video' : 'the video could not be started',
          { assetId: asset.assetId, cause: err },
        );
      }
      return true;
    };
    const swap = (element: HTMLVideoElement): void => {
      element.className = video.className;
      video.replaceWith(element);
      releaseVideo(video);
      video = element;
    };

    /** Goes on where the video is, in a new element, muted; the old one stays until that plays. */
    const again = async (): Promise<void> => {
      const element = videoElement();
      follow(element);
      next = element;
      const started = await start(element, video.currentTime).catch(() => false);
      next = null;
      if (disposed) return;
      if (started && !video.ended) {
        swap(element);
        listen();
        return;
      }
      releaseVideo(element);
      // One that only stands still is the loop's to time out.
      if (video.error !== null) end.reject(stopped(video));
    };
    const listen = (): void => {
      turn = this.#sound?.add(this.#zone, video, () => void again());
    };
    const layer: NewLayer = {
      ...mounted,
      reveal: (fade) => {
        mounted.reveal(fade);
        listen();
      },
    };

    follow(video);
    const ready = start(video, 0).then(async (started) => {
      if (started) return;
      const element = videoElement();
      follow(element);
      swap(element);
      if (await start(element, 0)) return;
      throw new PlayerFault('playback_error', 'the video could not be started', {
        assetId: asset.assetId,
      });
    });
    return { layer, ready, finished };
  }

  /**
   * A map, laid out and drawn as an app is, once it is worked out; null when the drawing that is
   * on screen goes on.
   */
  async #showMap(
    item: ManifestWayfindingItem,
    manifest: Manifest,
    signal: AbortSignal,
  ): Promise<BuiltMap | null> {
    const touch = await this.#touchOf(item, manifest, signal);
    const kiosk = await this.#kioskOf(item);
    throwIfAborted(signal);
    this.#applyGeometry(manifest);
    const env = touch === null ? null : this.#kioskEnv(touch);
    if (kiosk.ok && env !== null) {
      // The same map again, on the same place of the panel: its drawing goes on, and so does
      // whoever is using it. The turn, its time and its play record are as they always are.
      // `env` holds the box only by its height on the panel: the place is the zone's own
      // rectangle and the way the screen is turned.
      const { hereRef, facingDegrees, categories, code } = item;
      const place =
        manifest.schemaVersion === 1
          ? null
          : [manifest.canvas, manifest.contentRect, manifest.rotation];
      const key = JSON.stringify([
        [item.map, hereRef, facingDegrees, categories, code],
        touch,
        env,
        place,
      ]);
      if (this.#current?.keep?.(key) === true) return null;
      return this.#touchMap(item, kiosk.kiosk, env, key);
    }
    return this.#map(item, kiosk);
  }

  /**
   * The item's touch settings when a visitor may use it by touch here, as far as can be told
   * before it is laid out; else null (section 6.3, conditions 1 to 3). On a device the image must
   * say so, and until it has the answer is no: the next turn asks again. An image does not change
   * while it runs, so an answer that is late leaves the last one standing.
   */
  async #touchOf(
    item: ManifestWayfindingItem,
    manifest: Manifest,
    signal: AbortSignal,
  ): Promise<WayfindingTouch | null> {
    if (item.touch === undefined || this.#kiosk === null || this.#web === null) return null;
    const alone = manifestPlaylists(manifest).some(
      ({ from, count }) => count === 1 && manifest.assets[from] === item,
    );
    if (!alone) return null;
    const asked = this.#web.platform.features(signal).then(({ touch }) => {
      this.#takesTouch = touch === true;
    });
    await within(asked, TOUCH_ANSWER_LIMIT_MS, signal);
    return this.#takesTouch ? item.touch : null;
  }

  /**
   * `item`'s map read back from the store, checked and made ready once (MapScreens). Anything that
   * keeps it from being shown, or a read that has not answered in READY_TIMEOUT_MS, is the
   * renderer's plain state for the item's time: a map never fails its turn, never blanks the zone
   * and never holds up the loop.
   */
  async #kioskOf(item: ManifestWayfindingItem): Promise<WayfindingKioskResult> {
    const unreadable: WayfindingKioskResult = { ok: false, reason: 'failed' };
    if (this.#maps === null) return unreadable;
    return withTimeout(
      this.#maps.kioskFor(item),
      READY_TIMEOUT_MS,
      () => new Error('the map took too long to read'),
    ).catch(() => unreadable);
  }

  /**
   * What the kiosk's drawing is told of the panel, or null when this box takes no session: the
   * panel's size is not known, or the controls would be too small or out of reach (section 6.3,
   * conditions 4 and 5). Asked once the zone is laid out.
   */
  #kioskEnv(touch: WayfindingTouch): WayfindingKioskEnv | null {
    const box = this.#stage.boxInView(this.#zone);
    if (box === null || this.#kiosk === null || touch.panelDiagonalMm === null) return null;
    const { width, height } = this.#kiosk.panel();
    const pxPerMm = Math.hypot(width, height) / touch.panelDiagonalMm;
    const place = {
      pxPerMm,
      panelHeightMm: box.viewHeight / pxPerMm,
      boxAboveEdgeMm: box.above / pxPerMm,
    };
    if (!wayfindingKioskFits(box, place)) return null;
    return {
      ...place,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      touchPanel: navigator.maxTouchPoints > 0,
    };
  }

  /** A map that visitors use by touch: the kiosk's drawing, and the driver of its sessions. */
  #touchMap(
    item: ManifestWayfindingItem,
    kiosk: WayfindingKiosk,
    env: WayfindingKioskEnv,
    key: string,
  ): BuiltMap {
    const shared = this.#kiosk;
    if (shared === null) throw new PlayerFault('playback_error', 'this player takes no touch');
    const view = renderWayfindingKiosk(
      env,
      (action) => {
        driver.act(action);
      },
      () => {
        driver.touch();
      },
      () => {
        driver.fault();
      },
    );
    const driver = new KioskDriver({
      kiosk,
      draw: (next, notice) => {
        view.update(next, notice);
      },
      clock: shared.clock,
      onFault: shared.onFault,
      held: () => shared.sessions.held,
      touched: () => view.touched,
    });
    const leave = shared.sessions.add(() => {
      driver.end();
    });
    const releaseInput = holdInput();
    const releaseControls = this.#stage.holdControls();
    const holder = el('div', { className: 'layer pending' }, [view.element]);
    holder.dataset.appType = 'wayfinding';
    const unwatch = this.#closures?.watch(item.map.assetId, (closed, notice) => {
      driver.hear(closed, notice);
    });
    const layer = this.#mount(holder, item.map.sha256, 'wayfinding', () => {
      unwatch?.();
      leave();
      driver.dispose();
      view.dispose();
      releaseInput();
      releaseControls();
    });
    driver.refresh();
    return {
      layer: {
        ...layer,
        keep: (other) => {
          if (other !== key || !view.drawn) return false;
          driver.refresh();
          return true;
        },
      },
      ready: mapReady(view.ready),
      finished: null,
      view,
    };
  }

  /** A map drawn by the renderer (packages/app-render/src/wayfinding.ts), as an app layer. */
  #map(
    item: ManifestWayfindingItem,
    kiosk: WayfindingKioskResult,
  ): { layer: NewLayer; ready: Promise<void>; finished: null; view: WayfindingAppView } {
    const view = renderWayfinding(kiosk.ok ? { ok: true, view: kiosk.kiosk.screen } : kiosk, {
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    });
    const holder = el('div', { className: 'layer pending' }, [view.element]);
    holder.dataset.appType = 'wayfinding';
    const unwatch =
      kiosk.ok &&
      this.#closures?.watch(item.map.assetId, (closed, notice) => {
        const last = roundClosures.get(kiosk.kiosk) ?? kiosk.kiosk;
        // As the driver does: what cannot be worked out leaves the ways as they are.
        const next = last.withClosures(last.rest, closed)?.kiosk;
        if (next !== undefined) roundClosures.set(kiosk.kiosk, next);
        const isSure = next !== undefined && !next.lacks(closed);
        view.update((next ?? last).screen, isSure ? notice : 'may_not_know');
      });
    const layer = this.#mount(holder, item.map.sha256, 'wayfinding', () => {
      if (unwatch) unwatch();
      view.dispose();
    });
    return { layer, ready: mapReady(view.ready), finished: null, view };
  }

  #app(
    item: ManifestAppItem,
    manifest: Manifest,
  ): { layer: NewLayer; ready: Promise<void>; finished: null } {
    const fault = (cause: unknown): PlayerFault =>
      new PlayerFault('playback_error', 'app could not be drawn', { cause });
    let view: AppView;
    try {
      view = renderApp(item.content, {
        now: this.#now,
        timeZone: manifest.schemaVersion === 1 ? null : manifest.timeZone,
        reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      });
    } catch (err) {
      throw fault(err);
    }
    const holder = el('div', { className: 'layer pending' }, [view.element]);
    holder.dataset.appType = item.content.type;
    // Disposing the view stops its timers, animations and observers.
    const layer = this.#mount(holder, null, 'app', () => {
      view.dispose();
    });
    const ready = withTimeout(
      view.ready,
      READY_TIMEOUT_MS,
      () => new Error('app took too long to draw'),
    ).catch((err: unknown) => {
      throw fault(err);
    });
    return { layer, ready, finished: null };
  }
}
