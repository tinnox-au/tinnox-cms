// The watchdog ladder (docs/linux-player-build-plan.md, step 12; acceptance test OFF-08).
//
// No alive report for SILENCE_MS restarts the browser; a silence after three browser restarts in
// ten minutes restarts the device instead, once. Every event is one line in the persistent log.
//
// Two parts: a pure ladder (`ladderReport`, `ladderTick`, ...), which takes the monotonic time as
// an argument and returns its next state and what to do, and the `Watchdog`, which feeds it the
// page's reports and a tick every second, and carries out what it returns through injected parts:
// the clocks, the store of the armed flag (watchdog-store.ts), the two restart actions
// (restart-command.ts) and the event recorder (the persistent log, event-log.ts, and the journal).
//
// The bound on device restarts. A device restart is only asked while the ladder is armed, and
// asking it disarms the ladder first, in memory and on the data partition (the store's write must
// be confirmed before the action runs; a failed or slow write holds the device restart). The
// ladder is armed again only by REARM_MS of alive reports, with no gap of SILENCE_MS, in one run
// of the supervisor, measured on its monotonic clock. A missing or unreadable store reads as not
// armed. So between two device restarts the ladder asks for, the page has reported for at least
// REARM_MS without a silence, and a device that has never done so is never restarted by it. No
// wall-clock time is used: the device has no clock battery. The tests (watchdog.test.ts) drive
// random sequences of silences, faults of the store and restarts of the supervisor and the device
// against that bound.
//
// N2: a page on a fatal screen sends one `booting` report and then nothing, by design. The ladder
// restarts its browser at every silence, for as long as it lasts, and logs each restart; that
// never becomes a stream of device restarts, because such a page never reports for REARM_MS.
//
// A covered page (docs/wayfinding-kiosk-design.md, 8.11). On a touch image each report also says
// what the browser says of the page. Two reports in a row that say it is not in front restart the
// browser, counted in the ladder as a silence's restart is, and only once this load of the page has
// said that it is in front. It is OFF: no signal is known to be true of a healthy kiosk and to change
// when something covers it, so IN_FRONT_SIGNALS is empty.
//
// Only the page's alive reports reach the ladder: no route, header or body the page sends changes
// it in any other way, and the reports themselves sit behind every refusal of guard.ts.
import type { AlivePage } from '@tinnox/player-state/alive-route';

/** No alive report for this long is a silence. */
export const SILENCE_MS = 60_000;
/** After the watchdog starts, and after each restart it asked, the browser has this long to report. */
export const START_GRACE_MS = 120_000;
/** The window in which browser restarts are counted. */
export const RESTART_WINDOW_MS = 10 * 60_000;
/** A silence after this many browser restarts in the window asks for a device restart instead. */
export const RESTARTS_BEFORE_DEVICE = 3;
/** Reports with no silence for this long, in one run, arm the ladder again. */
export const REARM_MS = 60 * 60_000;
/**
 * What a page must say of itself to be in front: every signal in this list. EMPTY, so no page is
 * ever covered and the restart is off. Line 20 of the kiosk's escape list (step 4.5 of
 * docs/wayfinding-plan.md, on a real panel) decides what goes in: only a signal seen to say "in
 * front", and to stay so, on a healthy kiosk with nothing over it, and to change when a tab or a
 * window covers the page. This list is the one place that turns the restart on; what must be true
 * first is in docs/wayfinding-plan.md, 14.39.
 */
export const IN_FRONT_SIGNALS: readonly InFrontSignal[] = [];
export type InFrontSignal = 'visible' | 'focused';
/**
 * The second report that says "not in front" counts this long after the first: the page's 10 s
 * (ALIVE_INTERVAL_MS), less what a timer and a slow request may take from it.
 */
export const COVERED_MS = 9_000;
/** How often the watchdog looks at the time. */
export const TICK_MS = 1_000;
/** How long the watchdog waits for the store or the log before it goes on without them. */
export const WAIT_MS = 5_000;

export interface LadderSettings {
  readonly silenceMs: number;
  readonly startGraceMs: number;
  readonly restartWindowMs: number;
  readonly restartsBeforeDevice: number;
  readonly rearmMs: number;
  readonly inFrontSignals: readonly InFrontSignal[];
  /** How long after the watchdog's start a covered page is left alone: a judged run's trial. */
  readonly coveredHoldMs: number;
}

export const LADDER_SETTINGS: LadderSettings = {
  silenceMs: SILENCE_MS,
  startGraceMs: START_GRACE_MS,
  restartWindowMs: RESTART_WINDOW_MS,
  restartsBeforeDevice: RESTARTS_BEFORE_DEVICE,
  rearmMs: REARM_MS,
  inFrontSignals: IN_FRONT_SIGNALS,
  coveredHoldMs: 0,
};

/** What this load of the page has said of being in front. */
interface FrontState {
  /** It has said "in front" at least once. */
  readonly seen: boolean;
  /** The first of the reports in a row that say it is not; null after one that says it is. */
  readonly coveredSince: number | null;
  /** No restart is asked for it before this. */
  readonly notBefore: number;
}

/** The ladder's memory. Every time is on the monotonic clock of this run, in milliseconds. */
export interface LadderState {
  /** The watchdog's start, or the last restart it asked for (or its end, once the action settled). */
  readonly startedAt: number;
  /** The last alive report, or null when none has arrived in this run. */
  readonly lastReport: number | null;
  /** The first report of the current stretch with no silence, or null outside one. */
  readonly healthySince: number | null;
  /** The browser restarts asked within the window. */
  readonly restarts: readonly number[];
  /** Whether a device restart may be asked. */
  readonly armed: boolean;
  /** A re-arm was asked of the store and has not settled. */
  readonly rearming: boolean;
  /** Null until this load of the page has said something of itself. */
  readonly front: FrontState | null;
  /** The watchdog's start. */
  readonly openedAt: number;
}

export type HeldReason = 'not_armed' | 'store_failed';

/** A restart the ladder asks for. */
interface Restart {
  readonly restart: 'browser' | 'device';
  readonly sinceStartMs: number;
  /** Browser restarts in the window before this one. */
  readonly restartsInWindow: number;
  /** Set when a device restart was due and the ladder restarts the browser instead. */
  readonly held: HeldReason | null;
}

export type LadderDecision =
  | { readonly kind: 'none' }
  | { readonly kind: 'rearm' }
  | (Restart & {
      readonly kind: 'silence';
      /** Since the last report, or null when none arrived since the last start. */
      readonly sinceReportMs: number | null;
    })
  | (Restart & { readonly kind: 'covered' });

export interface LadderStep {
  readonly state: LadderState;
  readonly decision: LadderDecision;
}

const NONE: LadderDecision = { kind: 'none' };

export function ladderStart(now: number, armed: boolean): LadderState {
  return {
    startedAt: now,
    lastReport: null,
    healthySince: null,
    restarts: [],
    armed,
    rearming: false,
    front: null,
    openedAt: now,
  };
}

/** An alive report arrived at `now`, with what the page of a touch image says of itself. */
export function ladderReport(
  state: LadderState,
  now: number,
  settings: LadderSettings,
  page: AlivePage | null = null,
): LadderStep {
  const gap = state.lastReport === null ? Infinity : now - state.lastReport;
  const healthySince =
    state.healthySince === null || gap >= settings.silenceMs ? now : state.healthySince;
  const front = frontAfter(state.front, now, settings, page);
  const next = { ...state, lastReport: now, healthySince, front };
  if (
    front?.seen === true &&
    front.coveredSince !== null &&
    now - front.coveredSince >= COVERED_MS &&
    now >= Math.max(front.notBefore, state.openedAt + settings.coveredHoldMs)
  ) {
    const { state: after, ...restart } = ladderRestart(next, now, settings);
    // Should the restart fail, this load is still covered and still reports: ask again, but not
    // while the browser may be on its way down.
    const asked = { ...front, coveredSince: null, notBefore: now + settings.startGraceMs };
    return { state: { ...after, front: asked }, decision: { kind: 'covered', ...restart } };
  }
  if (!next.armed && !next.rearming && now - healthySince >= settings.rearmMs) {
    return { state: { ...next, rearming: true }, decision: { kind: 'rearm' } };
  }
  return { state: next, decision: NONE };
}

/**
 * A load's first report says nothing of the page (touchImageFacts, apps/player-web), so such a
 * report starts a new load: it must say "in front" for itself before it can be covered.
 */
function frontAfter(
  front: FrontState | null,
  now: number,
  settings: LadderSettings,
  page: AlivePage | null,
): FrontState | null {
  if (page === null) return null;
  const { seen, coveredSince, notBefore } = front ?? {
    seen: false,
    coveredSince: null,
    notBefore: -Infinity,
  };
  return settings.inFrontSignals.every((signal) => page[signal])
    ? { seen: true, coveredSince: null, notBefore }
    : { seen, coveredSince: coveredSince ?? now, notBefore };
}

/** Takes the next rung: the browser, or the device after RESTARTS_BEFORE_DEVICE of them. */
function ladderRestart(
  state: LadderState,
  now: number,
  settings: LadderSettings,
): Restart & { readonly state: LadderState } {
  const restarts = state.restarts.filter((at) => now - at < settings.restartWindowMs);
  const base = { sinceStartMs: now - state.startedAt, restartsInWindow: restarts.length };
  const after = { ...state, startedAt: now, healthySince: null };
  const deviceDue = restarts.length >= settings.restartsBeforeDevice;
  if (deviceDue && state.armed) {
    // Disarmed before anything is asked: whatever happens to the action or the store, this run
    // asks for no second device restart until it has re-armed.
    return { ...base, restart: 'device', held: null, state: { ...after, restarts, armed: false } };
  }
  return {
    ...base,
    restart: 'browser',
    held: deviceDue ? 'not_armed' : null,
    state: { ...after, restarts: [...restarts, now] },
  };
}

/** The store settled a re-arm: armed when it confirmed the write; otherwise try again after REARM_MS. */
export function ladderRearmed(state: LadderState, now: number, confirmed: boolean): LadderState {
  if (confirmed) return { ...state, armed: true, rearming: false };
  return { ...state, rearming: false, healthySince: state.healthySince === null ? null : now };
}

/**
 * The device restart the ladder asked for could not be asked (the store did not confirm the
 * disarm): the browser is restarted instead and counted as such. The ladder stays disarmed.
 */
export function ladderDeviceHeld(state: LadderState, now: number): LadderState {
  return { ...state, restarts: [...state.restarts, now] };
}

/** A restart action settled at `now`: the browser's grace counts from then. */
export function ladderActionSettled(state: LadderState, now: number): LadderState {
  return now > state.startedAt ? { ...state, startedAt: now } : state;
}

/** The time is `now`. */
export function ladderTick(state: LadderState, now: number, settings: LadderSettings): LadderStep {
  const silentFor = state.lastReport === null ? null : now - state.lastReport;
  const current =
    silentFor !== null && silentFor >= settings.silenceMs && state.healthySince !== null
      ? { ...state, healthySince: null }
      : state;
  const deadline = Math.max(
    current.startedAt + settings.startGraceMs,
    current.lastReport === null ? -Infinity : current.lastReport + settings.silenceMs,
  );
  if (now < deadline) return { state: current, decision: NONE };

  const { state: after, ...restart } = ladderRestart(current, now, settings);
  return {
    state: { ...after, front: null },
    decision: {
      kind: 'silence',
      sinceReportMs:
        current.lastReport === null || current.lastReport < current.startedAt ? null : silentFor,
      ...restart,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The driver.

/** What the store of the armed flag found at start. */
export type ArmedReading =
  | { readonly armed: true }
  | { readonly armed: false; readonly reason: 'absent' | 'disarmed' | 'unreadable' };

/** The armed flag on the data partition (watchdog-store.ts). */
export interface LadderStore {
  read(): Promise<ArmedReading>;
  /**
   * Resolves only once the flag is on the storage. Writes are applied in the order they were
   * asked, each after the one before has settled, even when the watchdog stopped waiting for
   * one: a slow write of `true` never lands after a later write of `false`.
   */
  write(armed: boolean): Promise<void>;
}

/** A restart that runs a fixed command; rejects with a RestartFailure when it fails. */
export type RestartAction = () => Promise<void>;

export type WatchdogEvent =
  | 'watchdog_started'
  | 'watchdog_silence'
  | 'watchdog_covered'
  | 'watchdog_browser_restart'
  | 'watchdog_device_restart'
  | 'watchdog_rearmed'
  | 'watchdog_rearm_failed'
  | 'watchdog_action_failed'
  | 'watchdog_stopped';

export type WatchdogFields = Readonly<Record<string, string | number | boolean | null>>;

/**
 * Writes one event to the persistent log and the journal. Resolves when the line is on the
 * storage, or rejects; the watchdog waits for it only before a device restart, and never longer
 * than WAIT_MS.
 */
export type WatchdogRecorder = (event: WatchdogEvent, fields: WatchdogFields) => Promise<void>;

/** Why a restart action failed: a short code and, for some, a number or a signal name. */
export interface RestartFailureInfo {
  readonly reason: string;
  readonly code: string | number | null;
}

export interface WatchdogTimers {
  readonly setInterval: (run: () => void, ms: number) => unknown;
  readonly clearInterval: (handle: unknown) => void;
}

export interface WatchdogOptions {
  /** A clock that only moves forward, in milliseconds (performance.now on the device). */
  readonly elapsed: () => number;
  readonly store: LadderStore;
  /** Null: not configured, so the watchdog logs what it would have done and runs nothing. */
  readonly restartBrowser: RestartAction | null;
  readonly restartDevice: RestartAction | null;
  readonly record: WatchdogRecorder;
  /** Whether the image takes touch: on any other, what a page says of itself is not heard. */
  readonly touchImage: boolean;
  readonly settings?: LadderSettings;
  readonly timers?: WatchdogTimers;
  readonly waitMs?: number;
}

const SYSTEM_TIMERS: WatchdogTimers = {
  setInterval: (run, ms) => {
    const handle = setInterval(run, ms);
    // The watchdog never keeps the process alive by itself.
    handle.unref();
    return handle;
  },
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

/** Resolves true when `promise` resolves within `ms`, false when it rejects or takes longer. */
async function settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([
      promise.then(
        () => true as const,
        () => false as const,
      ),
      late,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function failureInfo(error: unknown): RestartFailureInfo {
  if (
    typeof error === 'object' &&
    error !== null &&
    'reason' in error &&
    typeof error.reason === 'string'
  ) {
    const code = 'code' in error ? error.code : null;
    return {
      reason: error.reason,
      code: typeof code === 'string' || typeof code === 'number' ? code : null,
    };
  }
  return { reason: 'unknown', code: null };
}

export class Watchdog {
  readonly #options: WatchdogOptions;
  readonly #settings: LadderSettings;
  readonly #timers: WatchdogTimers;
  readonly #waitMs: number;
  #state: LadderState;
  /** Every input runs alone and in order, so a store write never overtakes the next decision. */
  #queue: Promise<void> = Promise.resolve();
  #tickQueued = false;
  #interval: unknown = null;
  #stopped = false;

  private constructor(options: WatchdogOptions, state: LadderState) {
    this.#options = options;
    this.#settings = options.settings ?? LADDER_SETTINGS;
    this.#timers = options.timers ?? SYSTEM_TIMERS;
    this.#waitMs = options.waitMs ?? WAIT_MS;
    this.#state = state;
  }

  /**
   * Reads the armed flag and records the start. A store that cannot be read, or does not answer
   * within the wait, reads as not armed.
   */
  static async open(options: WatchdogOptions): Promise<Watchdog> {
    const waitMs = options.waitMs ?? WAIT_MS;
    let reading: ArmedReading = { armed: false, reason: 'unreadable' };
    const read = options.store.read().then((value) => {
      reading = value;
    });
    await settledWithin(read, waitMs);
    const watchdog = new Watchdog(options, ladderStart(options.elapsed(), reading.armed));
    void watchdog.#record('watchdog_started', {
      armed: reading.armed,
      notArmedReason: reading.armed ? null : reading.reason,
      browserAction: options.restartBrowser ? 'on' : 'off',
      deviceAction: options.restartDevice ? 'on' : 'off',
    });
    return watchdog;
  }

  /** Starts the tick. */
  start(): void {
    if (this.#stopped || this.#interval !== null) return;
    this.#interval = this.#timers.setInterval(() => {
      void this.tick();
    }, TICK_MS);
  }

  /** An alive report arrived now, with what it said of the page. */
  report(said: AlivePage | null = null): void {
    if (this.#stopped) return;
    const now = this.#options.elapsed();
    const page = this.#options.touchImage ? said : null;
    void this.#enqueue(async () => {
      const { state, decision } = ladderReport(this.#state, now, this.#settings, page);
      this.#state = state;
      if (decision.kind === 'rearm') await this.#rearm();
      if (decision.kind === 'covered') {
        // Not what the page said: its focus can tell that somebody touched the screen.
        void this.#record('watchdog_covered', {
          sinceStartMs: decision.sinceStartMs,
          restartsInWindow: decision.restartsInWindow,
        });
        await this.#restart(decision);
      }
    });
  }

  /** Looks at the time; the timer calls it every TICK_MS, a test calls it by hand. */
  tick(): Promise<void> {
    if (this.#stopped || this.#tickQueued) return this.#queue;
    this.#tickQueued = true;
    return this.#enqueue(async () => {
      this.#tickQueued = false;
      const step = ladderTick(this.#state, this.#options.elapsed(), this.#settings);
      this.#state = step.state;
      if (step.decision.kind === 'silence') {
        void this.#record('watchdog_silence', {
          sinceReportMs: step.decision.sinceReportMs,
          sinceStartMs: step.decision.sinceStartMs,
          restartsInWindow: step.decision.restartsInWindow,
        });
        await this.#restart(step.decision);
      }
    });
  }

  /** The ladder's memory, for the tests. */
  state(): LadderState {
    return this.#state;
  }

  /**
   * Stops the tick and every new decision, and cancels a restart decided but not yet asked (one
   * waiting for the store or the log); a store write or a line already asked still finishes (see
   * `settled`).
   */
  stop(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    if (this.#interval !== null) this.#timers.clearInterval(this.#interval);
    this.#interval = null;
    void this.#record('watchdog_stopped', {});
  }

  /** Resolves when the input being handled has finished: each step waits at most WAIT_MS. */
  settled(): Promise<void> {
    return this.#queue;
  }

  #enqueue(run: () => Promise<void>): Promise<void> {
    this.#queue = this.#queue.then(run).catch(() => undefined);
    return this.#queue;
  }

  /** Records an event; a log that cannot be written changes nothing here. */
  #record(event: WatchdogEvent, fields: WatchdogFields): Promise<boolean> {
    let written: Promise<void>;
    try {
      written = this.#options.record(event, fields);
    } catch {
      return Promise.resolve(false);
    }
    return settledWithin(written, this.#waitMs);
  }

  async #rearm(): Promise<void> {
    const confirmed = await settledWithin(this.#options.store.write(true), this.#waitMs);
    this.#state = ladderRearmed(this.#state, this.#options.elapsed(), confirmed);
    if (confirmed) void this.#record('watchdog_rearmed', {});
    else void this.#record('watchdog_rearm_failed', {});
  }

  async #restart(decision: Restart): Promise<void> {
    if (decision.restart === 'device') {
      // The disarm must be on the storage before the device goes down: otherwise the next start
      // could read the old flag and restart the device again.
      const disarmed = await settledWithin(this.#options.store.write(false), this.#waitMs);
      // A stop that came while the disarm was written cancels the restart: the disarm stays on the
      // storage, which only means fewer device restarts. The same after the line below.
      if (this.#stopped) return;
      if (disarmed) {
        // The line is waited for (at most WAIT_MS), so it is on the storage before the restart.
        await this.#record('watchdog_device_restart', {
          action: this.#options.restartDevice ? 'on' : 'off',
          restartsInWindow: decision.restartsInWindow,
        });
        if (this.#stopped) return;
        this.#run('device', this.#options.restartDevice);
        return;
      }
      this.#state = ladderDeviceHeld(this.#state, this.#options.elapsed());
      this.#browserRestart(decision.restartsInWindow, 'store_failed');
      return;
    }
    this.#browserRestart(decision.restartsInWindow, decision.held);
  }

  #browserRestart(restartsInWindow: number, held: HeldReason | null): void {
    if (this.#stopped) return;
    void this.#record('watchdog_browser_restart', {
      action: this.#options.restartBrowser ? 'on' : 'off',
      restartsInWindow: restartsInWindow + 1,
      deviceRestartHeld: held,
    });
    this.#run('browser', this.#options.restartBrowser);
  }

  /** Runs an action without waiting for it; when it settles, the browser's grace starts again. */
  #run(action: 'browser' | 'device', run: RestartAction | null): void {
    if (run === null) return;
    let running: Promise<void>;
    try {
      running = run();
    } catch (error) {
      running = Promise.reject(error instanceof Error ? error : new Error('restart action threw'));
    }
    running
      .catch((error: unknown) => {
        const { reason, code } = failureInfo(error);
        void this.#record('watchdog_action_failed', { action, reason, code });
      })
      .finally(() => {
        if (this.#stopped) return;
        const now = this.#options.elapsed();
        void this.#enqueue(async () => {
          this.#state = ladderActionSettled(this.#state, now);
        });
      })
      .catch(() => undefined);
  }
}
