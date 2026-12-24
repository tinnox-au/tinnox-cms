// POST /local/alive: the device player reports every ALIVE_INTERVAL_MS that it still runs, and
// in which coarse state (@tinnox/player-state/alive-route). The supervisor keeps the last report
// in memory only and shows it in the health answer (health.ts), and tells the watchdog of step 12
// of docs/linux-player-build-plan.md (watchdog.ts) that a report arrived: it acts when they stop.
//
// The route sits behind every refusal of guard.ts, the custom header included, so only a script
// of the device's own page can report. The state is logged on a change only: a report every ten
// seconds would fill the journal with lines that say nothing new.
//
// What the page of a touch image says of itself (AlivePageSchema) is kept in the same way, in
// memory, with the time of the report that said it, and logged on a change only. The watchdog
// hears it with the report, and restarts a covered page once a signal is proved (watchdog.ts).
//
// The release (docs/linux-player-update-design.md, section 7.1). A supervisor started by the
// launcher knows its release's sequence (TINNOX_RELEASE_SEQUENCE), and the page sends the sequence
// of the bundle it was loaded from. A report with another sequence, or with none, comes from a
// page of another release (one the browser kept after a switch): it is answered 409 and reaches
// neither the tracker, so not the watchdog, nor an update's trial. A supervisor with no sequence
// (one started without the launcher, or a factory release whose manifest could not be read) takes
// every report, as before.
import { performance } from 'node:perf_hooks';
import {
  ALIVE_PATH,
  ALIVE_REQUEST_MAX_BYTES,
  AliveRequestSchema,
  type AliveIdleReason,
  type AlivePage,
  type AlivePageRecord,
  type AliveRecord,
  type AliveState,
} from '@tinnox/player-state/alive-route';
import type { Log } from './log.ts';
import type { LocalRoute } from './routes.ts';

export interface AliveClocks {
  /** The wall clock, for the time a report arrived. */
  readonly now: () => Date;
  /** A clock that only moves forward, in milliseconds, for how long ago that was. */
  readonly elapsed: () => number;
}

const SYSTEM_CLOCKS: AliveClocks = { now: () => new Date(), elapsed: () => performance.now() };

/**
 * The most `player_page` lines in an hour. Facts that keep changing (a focus that comes and goes
 * by itself on some panel, a cover that is put on and taken off) would write a line at every
 * report for as long as they do, and every line of the journal costs the device's card.
 */
export const PAGE_LINES_AN_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;

/** The last report of the page. */
export class AliveTracker {
  readonly #clocks: AliveClocks;
  #listener: ((page: AlivePage | null) => void) | null = null;
  #last: { readonly state: AliveState; readonly at: string; readonly elapsed: number } | null =
    null;

  #page: AlivePageRecord | null = null;
  /** The `player_page` lines of the hour that began with the first of them. */
  #pageLines = { sinceMs: -Infinity, count: 0 };

  constructor(clocks: AliveClocks = SYSTEM_CLOCKS) {
    this.#clocks = clocks;
  }

  /** Records a report, with what it said of the page; true when the state differs from the last. */
  record(state: AliveState, page: AlivePage | null = null): boolean {
    const changed = this.#last?.state !== state;
    this.#last = {
      state,
      at: this.#clocks.now().toISOString(),
      elapsed: this.#clocks.elapsed(),
    };
    this.#listener?.(page);
    return changed;
  }

  /** Keeps what the page said of itself; returns true when any of it differs from the last. */
  recordPage({ visible, focused, touchPoints }: AlivePage): boolean {
    const last = this.#page;
    this.#page = { visible, focused, touchPoints, at: this.#clocks.now().toISOString() };
    return (
      last?.visible !== visible || last.focused !== focused || last.touchPoints !== touchPoints
    );
  }

  /**
   * Whether a change of the page's facts may be logged now: 'last' for the last line this hour
   * has, null past it. What the page said is kept either way.
   */
  pageLine(): 'line' | 'last' | null {
    const now = this.#clocks.elapsed();
    if (now - this.#pageLines.sinceMs >= HOUR_MS) this.#pageLines = { sinceMs: now, count: 0 };
    const count = (this.#pageLines.count += 1);
    if (count > PAGE_LINES_AN_HOUR) return null;
    return count === PAGE_LINES_AN_HOUR ? 'last' : 'line';
  }

  /** What the page last said of itself; null until it has. */
  page(): AlivePageRecord | null {
    return this.#page;
  }

  /** Calls `listener` at every report from now on (the watchdog); one listener at a time. */
  onReport(listener: (page: AlivePage | null) => void): void {
    this.#listener = listener;
  }

  /** The last report and how long ago it arrived; null until the page has reported once. */
  last(): AliveRecord | null {
    if (this.#last === null) return null;
    const { state, at, elapsed } = this.#last;
    return { state, at, ageMs: Math.max(0, Math.round(this.#clocks.elapsed() - elapsed)) };
  }
}

const INVALID: { status: number; json: unknown } = {
  status: 400,
  json: { error: 'invalid_request' },
};

const OTHER_RELEASE: { status: number; json: unknown } = {
  status: 409,
  json: { error: 'other_release' },
};

/** A report the supervisor counts: of this release's page. */
export interface AliveReport {
  readonly state: AliveState;
  readonly reason: AliveIdleReason | null;
}

export interface AliveRouteOptions {
  /** This release's sequence; null takes every report. */
  readonly sequence?: number | null;
  /** Hears every counted report, after the tracker (an update's trial, trial.ts). */
  readonly onReport?: (report: AliveReport) => void;
}

export function aliveRoute(
  tracker: AliveTracker,
  log: Log,
  options: AliveRouteOptions = {},
): LocalRoute {
  const sequence = options.sequence ?? null;
  // Logged once a run: a page of another release reports every ten seconds until the browser
  // restarts.
  let otherLogged = false;
  return {
    method: 'POST',
    path: ALIVE_PATH,
    name: 'alive',
    // Every ALIVE_INTERVAL_MS: the watchdog logs what the reports mean, not each one.
    routine: true,
    body: { kind: 'buffered', maxBytes: ALIVE_REQUEST_MAX_BYTES },
    handle: async (request) => {
      let body: unknown;
      try {
        body = JSON.parse((request.body ?? Buffer.alloc(0)).toString('utf8'));
      } catch {
        return INVALID;
      }
      const parsed = AliveRequestSchema.safeParse(body);
      if (!parsed.success) return INVALID;
      if (sequence !== null && parsed.data.sequence !== sequence) {
        if (!otherLogged) log('alive_other_release', { sequence: parsed.data.sequence ?? null });
        otherLogged = true;
        return OTHER_RELEASE;
      }
      // The state is one of a closed list of words, so it may be logged.
      const { state, page } = parsed.data;
      if (tracker.record(state, page)) log('player_state', { state });
      if (page !== undefined && tracker.recordPage(page)) {
        const line = tracker.pageLine();
        if (line !== null) log('player_page', { ...page, noMoreThisHour: line === 'last' });
      }
      options.onReport?.({ state, reason: parsed.data.reason ?? null });
      return { status: 200, json: {} };
    },
  };
}
