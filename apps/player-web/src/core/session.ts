import type { Manifest } from '@tinnox/contracts';
import {
  DEFAULT_PLAYBACK_TIMINGS,
  PlaybackLoop,
  type PlaybackEvent,
  type PlaybackTimings,
  type Presenter,
} from './playback.ts';
import type { ZonePlayEvent } from './play-recorder.ts';
import type { ScreenSound } from './sound.ts';
import type { Clock, Sleep } from './types.ts';
import { viewOffset, ZoneSet, type ZonePresenter } from './zones.ts';

export interface PlaybackSessionDeps {
  /** The active version from durable state; the main zone reads it at every item boundary. */
  loadActive(): Promise<Manifest | null>;
  /** The main zone's presenter. */
  readonly presenter: Presenter & { inUse(): ReadonlySet<string> };
  /** Builds the presenter (and the box) of zone `zone`, 1 or more. */
  createPresenter(zone: number): ZonePresenter;
  readonly clock: Clock;
  readonly sleep: Sleep;
  readonly random: () => number;
  /** The session's signal: every loop stops with it. */
  readonly signal: AbortSignal;
  /** What the main zone plays; it speaks for the screen. */
  onEvent(event: PlaybackEvent): void;
  /** What zone `zone` (1 or more) plays. */
  onZoneEvent(zone: number, event: PlaybackEvent): void;
  readonly timings?: PlaybackTimings;
  /** Told the publication the main zone reads, which says whose videos are heard (CMS-242). */
  readonly sound?: Pick<ScreenSound, 'adopt'>;
  /**
   * Play records (CMS-16): what every zone reveals, ends and clears, with the item's index in the
   * publication, and the stop of each zone's loop. A reveal is told after `onEvent` and
   * `onZoneEvent`, so a slate the app takes down for it is gone before its record opens; every
   * other event before them, so a clear closes the record before a slate goes up. A fault here
   * never reaches the loops.
   */
  readonly plays?: { onZoneEvent(zone: number, event: ZonePlayEvent): void };
}

/** A loop's event as a play record sees it; null for the events it does not need. */
function playEventOf(event: PlaybackEvent, loop: PlaybackLoop): ZonePlayEvent | null {
  switch (event.type) {
    case 'item_started': {
      // A web page's fallback image, or nothing under an emergency message, was revealed in the
      // page's place: whatever was on screen is gone, and no record says the page was shown
      // (docs/portal-v2/stage-c-web-pages.md, section 4.1).
      if (event.substitute === true) return { type: 'cleared' };
      // The position is the step just revealed: a zone's loop counts in its own view.
      const view = loop.position?.manifest;
      const offset = view === undefined ? 0 : viewOffset(view);
      return {
        type: 'shown',
        publicationId: event.publicationId,
        itemIndex: offset + event.index,
        itemDurationMs: view?.assets[event.index]?.durationMs ?? 0,
      };
    }
    case 'item_ended':
      return { type: 'ended', end: event.end };
    case 'no_content':
    case 'all_failed':
      return { type: 'cleared' };
    case 'version_adopted':
    case 'item_failed':
      return null;
  }
}

/**
 * The playback of one registered session: the main loop (zone 0) and the zone set of zones 1 and
 * up, all built here and nowhere else, so that `wake()` reaches every loop that plays (LYX-02).
 * Lint holds the "nowhere else": a PlaybackLoop or ZoneSet built outside this file is refused
 * (`NO_LOOSE_PLAYBACK`, eslint.config.js).
 */
export class PlaybackSession {
  readonly #main: PlaybackLoop;
  readonly #zones: ZoneSet;
  readonly #presenter: Presenter & { inUse(): ReadonlySet<string> };
  readonly #loadActive: () => Promise<Manifest | null>;
  /** A wake has come that the zones have not had yet: they get it at the main loop's next read. */
  #zonesDue = false;

  constructor(deps: PlaybackSessionDeps) {
    const { clock, sleep, random, signal, plays } = deps;
    const timings = deps.timings ?? DEFAULT_PLAYBACK_TIMINGS;
    let warned = false;
    const tell = (zone: number, played: ZonePlayEvent): void => {
      try {
        plays?.onZoneEvent(zone, played);
      } catch (err) {
        // Never an item failure, never a missed screen update: log once and play on.
        if (!warned) console.error('player: play records failed; playback goes on', err);
        warned = true;
      }
    };
    /** Tells the recorder about `event`, around the screen's own handling of it (`handle`). */
    const handled = (
      zone: number,
      event: PlaybackEvent,
      loop: PlaybackLoop,
      handle: () => void,
    ): void => {
      let played: ZonePlayEvent | null;
      try {
        played = plays === undefined ? null : playEventOf(event, loop);
      } catch {
        played = null;
      }
      if (played !== null && played.type !== 'shown') tell(zone, played);
      handle();
      if (played?.type === 'shown') tell(zone, played);
    };
    const recordStop = (zone: number, loopSignal: AbortSignal): void => {
      if (plays === undefined) return;
      loopSignal.addEventListener(
        'abort',
        () => {
          tell(zone, { type: 'stopped' });
        },
        { once: true },
      );
    };
    this.#presenter = deps.presenter;
    this.#loadActive = () => deps.loadActive();
    this.#zones = new ZoneSet({
      createPresenter: (zone) => deps.createPresenter(zone),
      createLoop: (zone, presenter, loadActive, zoneSignal) => {
        recordStop(zone, zoneSignal);
        const loop: PlaybackLoop = new PlaybackLoop(
          {
            loadActive,
            presenter,
            clock,
            sleep,
            random,
            signal: zoneSignal,
            onEvent: (event) => {
              handled(zone, event, loop, () => {
                deps.onZoneEvent(zone, event);
              });
            },
          },
          timings,
        );
        return loop;
      },
      signal,
    });
    const zones = this.#zones;
    recordStop(0, signal);
    const main: PlaybackLoop = new PlaybackLoop(
      {
        loadActive: async () => {
          // Taken before the read: a wake during it is for the next read, which sees its version.
          const due = this.#zonesDue;
          this.#zonesDue = false;
          let manifest: Manifest | null;
          try {
            manifest = await deps.loadActive();
          } catch (err) {
            // The main loop plays on with what it last read; the zones keep the wake for its next
            // read, or a band waiting out a round that failed whole would miss a repair.
            if (due) this.#zonesDue = true;
            throw err;
          }
          deps.sound?.adopt(manifest);
          // Before adopt, which runs before any woken zone reads: so a zone reads the views of
          // the version just read, and a zone that adopt creates is not woken before its first item.
          if (due) zones.wake();
          return zones.adopt(manifest);
        },
        presenter: deps.presenter,
        clock,
        sleep,
        random,
        signal,
        onEvent: (event) => {
          handled(0, event, main, () => {
            deps.onEvent(event);
          });
        },
      },
      timings,
    );
    this.#main = main;
  }

  /** Starts the main loop; it starts the zones of each publication it adopts. */
  start(): void {
    this.#main.start();
  }

  /**
   * A version was activated: the main loop and every zone end an idle wait (nothing to show, or
   * a round that failed whole) or a still's or an app's hold, and read the active version again;
   * a video is never cut.
   *
   * `activated` is the id of a publication that has just replaced another. An item of it is not
   * cut: the main loop may have read it before this wake came. The zones need no wake of their
   * own then: the zone set wakes them when the main loop adopts the publication.
   *
   * Without it, every zone is woken here: for a repair of the publication already playing, which
   * the zone set's own adopt does not see, so that a band whose media had gone tries again now,
   * not after `allFailedRetryMs` (LYX-02); and for the end of an emergency message.
   *
   * The zones are woken just after the main loop has read the active version and before it hands
   * it to the zone set: woken first, a band would read the views of the publication being
   * replaced and show its item once more. While the main zone plays a video it reads nothing
   * until the video ends: the session then reads the active version itself, and wakes the zones
   * at once when it is the publication they play (a repair). A new publication reaches them when
   * the main zone adopts it after its video, as before.
   */
  wake(activated?: string): void {
    if (activated !== undefined) this.#main.wake(activated);
    else if (this.#main.wake()) this.#zonesDue = true;
    else void this.#wakeZonesForRepair();
  }

  async #wakeZonesForRepair(): Promise<void> {
    const before = this.#zones.publicationId;
    let active: Manifest | null;
    try {
      active = await this.#loadActive();
    } catch {
      // The main loop reads again when its video ends, and reports a failed read then.
      return;
    }
    // Unchanged across the read: had the main zone adopted meanwhile, adopt has woken them.
    const playing = this.#zones.publicationId;
    if (playing !== null && playing === before && active?.publicationId === playing) {
      this.#zones.wake();
    }
  }

  /** Hashes on screen or still to be picked, in every zone: these must not be collected. */
  inUse(): ReadonlySet<string> {
    return new Set([...this.#presenter.inUse(), ...this.#zones.inUse()]);
  }

  /** Clears the main zone and stops every other zone (revocation, reset). */
  clear(): void {
    this.#presenter.clear();
    this.#zones.stopAll();
  }
}
