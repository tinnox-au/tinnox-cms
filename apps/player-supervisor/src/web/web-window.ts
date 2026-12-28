// The web window as the supervisor holds it (CMS-18; docs/portal-v2/stage-c-web-pages.md,
// section 3.2): one preparation at a time, named by a ticket, under a lease.
//
// The page asks through the routes of web-routes.ts; this file decides. It judges the address
// again under the supervisor's own rules, writes the request for root's service (root-files.ts),
// and reads the window's state only from root's file. It hides and stops the window:
//   - when the lease lapses: WEB_PREPARE_LEASE_MS after `prepare`, WEB_SHOW_LEASE_MS after the
//     last `show` (the page renews every WEB_SHOW_RENEW_MS by sending `show` again);
//   - on `hide`;
//   - when the page's alive reports stop (none for WEB_ALIVE_STOP_MS);
//   - when the supervisor orders a browser restart, and when the registration changes (main.ts);
//   - when the supervisor starts, and when it stops.
// Root holds the same lease a second time from the lease file, so a supervisor that hangs or dies
// cannot leave a page on the screen (root-files.ts says how).
//
// The address is in one place only, the request file. No log line, no answer and no error here
// carries it or any part of it: the lines below hold a reason code, a phase and nothing else.
import { randomInt } from 'node:crypto';
import { checkWebAddress, type WebAddressRules } from '@tinnox/contracts';
import { ALIVE_INTERVAL_MS } from '@tinnox/player-state/alive-route';
import {
  SOUND_IMAGE_FEATURE,
  TOUCH_IMAGE_FEATURE,
  WEB_PREPARE_LEASE_MS,
  WEB_SHOW_LEASE_MS,
  type WebPrepareRequest,
  type WebRouteError,
  type WebStatusResponse,
  type WebWindowState,
} from '@tinnox/player-state/web-routes';
import type { Log } from '../log.ts';
import type { WebRequests, WebRootState, WebStateReading } from './root-files.ts';

/** No alive report for this long stops the window: three reports missed. */
export const WEB_ALIVE_STOP_MS = 3 * ALIVE_INTERVAL_MS;
/** How often the lease and the alive reports are looked at. */
export const WEB_TICK_MS = 500;

/** Why a window was stopped: a code for the log. */
export type WebStopReason =
  'start' | 'stopping' | 'hide' | 'lease' | 'alive' | 'failed' | 'browser_restart' | 'registration';

/** What this device's image has, as the status route answers it. */
export interface WebFeatures {
  /** `web-window-1` in the image's list, and the supervisor has its request directory, its command and the state file. */
  readonly window: boolean;
  /** `web-frame-1` in the image's list. */
  readonly frame: boolean;
  /** `touch-1` in the image's list: the page may take a visitor's touches (CMS-118). */
  readonly touch: boolean;
  /** `sound-1` in the image's list: its browser may play sound (CMS-242). */
  readonly sound: boolean;
}

export interface WebWindowTimers {
  readonly setInterval: (run: () => void, ms: number) => unknown;
  readonly clearInterval: (handle: unknown) => void;
}

const SYSTEM_TIMERS: WebWindowTimers = {
  setInterval: (run, ms) => {
    const handle = setInterval(run, ms);
    // The lease never keeps the process alive by itself.
    handle.unref();
    return handle;
  },
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

export interface WebWindowOptions {
  readonly features: WebFeatures;
  /** The supervisor's own address rules (config.ts): no `.test` lift unless the build is a test build. */
  readonly rules: WebAddressRules;
  /** The request directory; null when the device has no window mode. */
  readonly requests: WebRequests | null;
  /** Root's state file; never anything the web browser's user can write. */
  readonly readState: () => Promise<WebStateReading>;
  /** A clock that only moves forward, in milliseconds. */
  readonly elapsed: () => number;
  /** How long ago the page last reported alive; null when it has not in this run. */
  readonly aliveAgeMs: () => number | null;
  readonly log: Log;
  readonly timers?: WebWindowTimers;
  /** The first ticket of this run; a random one unless a test gives it. */
  readonly firstTicket?: number;
}

export type PrepareResult =
  | { readonly ok: true; readonly ticket: number }
  | {
      readonly ok: false;
      readonly error: Extract<WebRouteError, 'address_refused' | 'window_unavailable'>;
    };

export type ShowResult =
  | { readonly ok: true; readonly state: WebWindowState }
  | {
      readonly ok: false;
      readonly error: Extract<WebRouteError, 'window_unavailable' | 'stale_ticket' | 'not_ready'>;
    };

interface Current {
  readonly ticket: number;
  phase: 'prepared' | 'shown';
  /** On the monotonic clock: the window is stopped at this time unless the lease is renewed. */
  leaseUntil: number;
  beat: number;
}

/**
 * A ticket no earlier run gave: tickets start at a random multiple of 2^20 and count up, so the
 * state root still holds of a window from before a restart of the supervisor is never taken for
 * the state of a new preparation. Below 2^51, a safe integer.
 */
function firstTicketOfRun(): number {
  return randomInt(1, 2 ** 31) * 2 ** 20 + 1;
}

export class WebWindow {
  readonly #options: WebWindowOptions;
  readonly #timers: WebWindowTimers;
  #current: Current | null = null;
  #nextTicket: number;
  /** True when the last request written was a stop and nothing was asked since. */
  #stopped = false;
  /** Every call runs alone and in order, so a late `show` never overtakes a `hide`. */
  #queue: Promise<unknown> = Promise.resolve();
  #interval: unknown = null;
  #faultLogged: string | null = null;

  constructor(options: WebWindowOptions) {
    this.#options = options;
    this.#timers = options.timers ?? SYSTEM_TIMERS;
    this.#nextTicket = options.firstTicket ?? firstTicketOfRun();
  }

  get features(): WebFeatures {
    return this.#options.features;
  }

  /** Stops whatever window an earlier run left, and starts the lease's tick. */
  start(): void {
    if (this.#interval !== null) return;
    void this.stopAll('start');
    this.#interval = this.#timers.setInterval(() => {
      void this.tick();
    }, WEB_TICK_MS);
  }

  /** Ends the tick and stops the window; resolves when the stop is written. */
  async stop(): Promise<void> {
    if (this.#interval !== null) this.#timers.clearInterval(this.#interval);
    this.#interval = null;
    await this.stopAll('stopping');
  }

  status(): Promise<WebStatusResponse> {
    return this.#enqueue(async () => {
      const features = {
        'web-window-1': this.#options.features.window,
        'web-frame-1': this.#options.features.frame,
        [TOUCH_IMAGE_FEATURE]: this.#options.features.touch,
        [SOUND_IMAGE_FEATURE]: this.#options.features.sound,
      };
      const current = this.#current;
      if (current === null) return { state: 'none', ticket: null, features };
      const state = this.#stateOf(current, await this.#rootState());
      return { state, ticket: current.ticket, features };
    });
  }

  prepare(request: WebPrepareRequest): Promise<PrepareResult> {
    return this.#enqueue(async () => {
      const { requests, features, rules } = this.#options;
      // Judged before anything else is said, so an address the supervisor refuses is refused the
      // same on every device.
      const checked = checkWebAddress(request.url, rules);
      if (!checked.ok || checked.href !== request.url) {
        return { ok: false, error: 'address_refused' };
      }
      if (!features.window || requests === null) return { ok: false, error: 'window_unavailable' };
      const ticket = this.#nextTicket;
      this.#nextTicket += 1;
      const replaced = this.#current !== null;
      const current: Current = {
        ticket,
        phase: 'prepared',
        leaseUntil: this.#options.elapsed() + WEB_PREPARE_LEASE_MS,
        beat: 1,
      };
      this.#current = current;
      this.#stopped = false;
      try {
        // The lease first: root never finds a request whose lease is not there yet.
        await requests.lease({ ticket, phase: 'prepared', beat: current.beat });
        await requests.submit({
          action: 'prepare',
          ticket,
          pageWidthPx: request.pageWidthPx,
          url: checked.href,
        });
      } catch (error) {
        this.#current = null;
        await this.#writeStop();
        throw error;
      }
      this.#options.log('web_prepared', { replaced });
      return { ok: true, ticket };
    });
  }

  /** Shows the prepared window, or renews the lease of the one showing. */
  show(ticket: number): Promise<ShowResult> {
    return this.#enqueue(async () => {
      const { requests, features } = this.#options;
      if (!features.window || requests === null) return { ok: false, error: 'window_unavailable' };
      const current = this.#current;
      if (current === null || current.ticket !== ticket)
        return { ok: false, error: 'stale_ticket' };
      const state = this.#stateOf(current, await this.#rootState());
      if (state === 'failed') {
        await this.#stop('failed');
        return { ok: true, state: 'failed' };
      }
      if (current.phase === 'prepared') {
        if (state !== 'ready') return { ok: false, error: 'not_ready' };
        current.phase = 'shown';
        current.beat += 1;
        current.leaseUntil = this.#options.elapsed() + WEB_SHOW_LEASE_MS;
        await requests.lease({ ticket, phase: 'shown', beat: current.beat });
        await requests.submit({ action: 'show', ticket });
        this.#options.log('web_shown');
        return { ok: true, state: 'showing' };
      }
      // A renewal: the lease file only, and no log line (the page sends one every two seconds).
      current.beat += 1;
      current.leaseUntil = this.#options.elapsed() + WEB_SHOW_LEASE_MS;
      await requests.lease({ ticket, phase: 'shown', beat: current.beat });
      return { ok: true, state: 'showing' };
    });
  }

  hide(): Promise<void> {
    return this.stopAll('hide');
  }

  /** Hides and stops whatever window there is. Never rejects. */
  stopAll(reason: WebStopReason): Promise<void> {
    return this.#enqueue(() => this.#stop(reason)).catch(() => undefined);
  }

  /** Looks at the lease and the alive reports; the timer calls it, a test calls it by hand. */
  tick(): Promise<void> {
    return this.#enqueue(async () => {
      const current = this.#current;
      if (current === null) return;
      if (this.#options.elapsed() >= current.leaseUntil) {
        await this.#stop('lease');
        return;
      }
      const age = this.#options.aliveAgeMs();
      if (age !== null && age > WEB_ALIVE_STOP_MS) await this.#stop('alive');
    }).catch(() => undefined);
  }

  /** The preparation there is and its phase, for the tests. */
  current(): { readonly ticket: number; readonly phase: 'prepared' | 'shown' } | null {
    return this.#current === null
      ? null
      : { ticket: this.#current.ticket, phase: this.#current.phase };
  }

  #enqueue<T>(run: () => Promise<T>): Promise<T> {
    const done = this.#queue.then(run, run);
    this.#queue = done.catch(() => undefined);
    return done;
  }

  async #rootState(): Promise<WebRootState | null> {
    const reading = await this.#options.readState();
    if (reading.ok) {
      this.#faultLogged = null;
      return reading.state;
    }
    // Once for each kind of trouble in a row: the page asks several times a second.
    if (reading.fault !== 'missing' && this.#faultLogged !== reading.fault) {
      this.#faultLogged = reading.fault;
      this.#options.log('web_state_unreadable', { fault: reading.fault });
    }
    return null;
  }

  /**
   * The state of the current preparation. Root's word counts only when it names this ticket: a
   * file that cannot be read, or that still names another preparation, means root has not caught
   * up, which reads as `preparing` (the lease bounds how long). A shown window stays `showing`
   * until root says it failed or is gone.
   */
  #stateOf(current: Current, root: WebRootState | null): WebWindowState {
    const mine = root !== null && root.ticket === current.ticket ? root.state : null;
    if (mine === 'failed' || mine === 'none') return 'failed';
    if (current.phase === 'shown') return 'showing';
    return mine === 'ready' || mine === 'showing' ? 'ready' : 'preparing';
  }

  async #stop(reason: WebStopReason): Promise<void> {
    const current = this.#current;
    this.#current = null;
    if (current !== null) this.#options.log('web_stopped', { reason, phase: current.phase });
    if (current === null && this.#stopped) return;
    await this.#writeStop();
  }

  async #writeStop(): Promise<void> {
    const { requests } = this.#options;
    if (requests === null) return;
    try {
      await requests.lease(null);
      await requests.submit({ action: 'stop' });
      this.#stopped = true;
    } catch (error) {
      // Root's own timer still ends the window: the lease is gone or will lapse.
      this.#options.log('web_stop_failed', {
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
}
