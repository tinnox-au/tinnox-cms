// POST /local/alive: the device player reports every ALIVE_INTERVAL_MS that it still runs, and
// in which coarse state (@tinnox/player-state/alive-route). The supervisor keeps the last report
// in memory only and shows it in the health answer (health.ts), and tells the watchdog of step 12
// of docs/linux-player-build-plan.md (watchdog.ts) that a report arrived: it acts when they stop.
//
// The route sits behind every refusal of guard.ts, the custom header included, so only a script
// of the device's own page can report. The state is logged on a change only: a report every ten
// seconds would fill the journal with lines that say nothing new.
import { performance } from 'node:perf_hooks';
import {
  ALIVE_PATH,
  ALIVE_REQUEST_MAX_BYTES,
  AliveRequestSchema,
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

/** The last report of the page. */
export class AliveTracker {
  readonly #clocks: AliveClocks;
  #listener: (() => void) | null = null;
  #last: { readonly state: AliveState; readonly at: string; readonly elapsed: number } | null =
    null;

  constructor(clocks: AliveClocks = SYSTEM_CLOCKS) {
    this.#clocks = clocks;
  }

  /** Records a report; returns true when the state differs from the last one. */
  record(state: AliveState): boolean {
    const changed = this.#last?.state !== state;
    this.#last = {
      state,
      at: this.#clocks.now().toISOString(),
      elapsed: this.#clocks.elapsed(),
    };
    this.#listener?.();
    return changed;
  }

  /** Calls `listener` at every report from now on (the watchdog); one listener at a time. */
  onReport(listener: () => void): void {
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

export function aliveRoute(tracker: AliveTracker, log: Log): LocalRoute {
  return {
    method: 'POST',
    path: ALIVE_PATH,
    name: 'alive',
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
      // The state is one of a closed list of words, so it may be logged.
      if (tracker.record(parsed.data.state)) log('player_state', { state: parsed.data.state });
      return { status: 200, json: {} };
    },
  };
}
