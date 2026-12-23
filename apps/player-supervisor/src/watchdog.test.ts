// The watchdog ladder (docs/linux-player-build-plan.md, step 12; OFF-08), on a fake monotonic
// clock, with a store, actions and a recorder held in memory: no process is started or restarted.
import { describe, expect, it } from 'vitest';
import {
  LADDER_SETTINGS,
  ladderActionSettled,
  ladderRearmed,
  ladderReport,
  ladderStart,
  ladderTick,
  REARM_MS,
  RESTART_WINDOW_MS,
  SILENCE_MS,
  START_GRACE_MS,
  TICK_MS,
  Watchdog,
  type ArmedReading,
  type LadderState,
  type LadderStore,
  type RestartAction,
  type WatchdogEvent,
  type WatchdogFields,
  type WatchdogOptions,
} from './watchdog.ts';

const S = LADDER_SETTINGS;

describe('the ladder', () => {
  const tick = (state: LadderState, now: number) => ladderTick(state, now, S);
  const report = (state: LadderState, now: number) => ladderReport(state, now, S).state;

  it('gives the browser START_GRACE_MS for its first report, counted from the start', () => {
    const start = ladderStart(1_000, true);
    expect(tick(start, 1_000 + START_GRACE_MS - 1).decision.kind).toBe('none');
    const step = tick(start, 1_000 + START_GRACE_MS);
    expect(step.decision).toEqual({
      kind: 'silence',
      restart: 'browser',
      sinceReportMs: null,
      sinceStartMs: START_GRACE_MS,
      restartsInWindow: 0,
      held: null,
    });
    expect(step.state.startedAt).toBe(1_000 + START_GRACE_MS);
    expect(step.state.restarts).toEqual([1_000 + START_GRACE_MS]);
  });

  it('restarts the browser SILENCE_MS after the last report, once the grace is over', () => {
    let state = ladderStart(0, true);
    for (let t = 10_000; t <= 300_000; t += 10_000) state = report(state, t);
    expect(tick(state, 300_000 + SILENCE_MS - 1).decision.kind).toBe('none');
    const step = tick(state, 300_000 + SILENCE_MS);
    expect(step.decision).toMatchObject({ restart: 'browser', sinceReportMs: SILENCE_MS });
  });

  it('never acts inside the grace, even when the one report since the start is old', () => {
    // N2: a fatal screen sends one report and then nothing.
    const state = report(ladderStart(0, true), 5_000);
    expect(tick(state, 5_000 + SILENCE_MS).decision.kind).toBe('none');
    expect(tick(state, START_GRACE_MS).decision).toMatchObject({
      restart: 'browser',
      sinceReportMs: START_GRACE_MS - 5_000,
    });
  });

  it('counts the grace again from when a restart action settled', () => {
    const asked = tick(ladderStart(0, true), START_GRACE_MS).state;
    const settled = ladderActionSettled(asked, START_GRACE_MS + 20_000);
    expect(tick(settled, 2 * START_GRACE_MS).decision.kind).toBe('none');
    expect(tick(settled, 2 * START_GRACE_MS + 20_000).decision.kind).toBe('silence');
    // A settle from before the last start moves nothing.
    expect(ladderActionSettled(asked, 10)).toBe(asked);
  });

  it('asks for the device after three browser restarts in the window, and disarms', () => {
    let state = ladderStart(0, true);
    const decisions = [];
    for (let i = 0; i < 4; i += 1) {
      const step = tick(state, state.startedAt + START_GRACE_MS);
      state = step.state;
      decisions.push(step.decision);
    }
    expect(decisions.map((d) => (d.kind === 'silence' ? d.restart : d.kind))).toEqual([
      'browser',
      'browser',
      'browser',
      'device',
    ]);
    expect(decisions[3]).toMatchObject({ restartsInWindow: 3, held: null });
    expect(state.armed).toBe(false);
    // Disarmed, the next silence restarts the browser and says why the device was not.
    const next = tick(state, state.startedAt + START_GRACE_MS);
    expect(next.decision).toMatchObject({ restart: 'browser', held: 'not_armed' });
  });

  it('counts only the restarts of the last ten minutes', () => {
    let state = ladderStart(0, true);
    state = tick(state, START_GRACE_MS).state;
    state = tick(state, 2 * START_GRACE_MS).state;
    // The page reports for a while; the two restarts leave the window.
    for (let t = 2 * START_GRACE_MS + 10_000; t <= RESTART_WINDOW_MS + 300_000; t += 10_000) {
      state = report(state, t);
    }
    const step = tick(state, RESTART_WINDOW_MS + 300_000 + SILENCE_MS);
    expect(step.decision).toMatchObject({ restart: 'browser', restartsInWindow: 0 });
  });

  it('re-arms after REARM_MS of reports with no silence, and only then', () => {
    let state = ladderStart(0, false);
    let t = 0;
    for (; t < REARM_MS; t += 10_000) {
      const step = ladderReport(state, t, S);
      expect(step.decision.kind).toBe('none');
      state = step.state;
    }
    const step = ladderReport(state, t, S);
    expect(step.decision).toEqual({ kind: 'rearm' });
    expect(step.state.rearming).toBe(true);
    // No second ask while the first is open.
    expect(ladderReport(step.state, t + 10_000, S).decision.kind).toBe('none');
    expect(ladderRearmed(step.state, t, true).armed).toBe(true);
  });

  it('starts the stretch again after a gap of SILENCE_MS', () => {
    let state = ladderStart(0, false);
    for (let t = 0; t < REARM_MS / 2; t += 10_000) state = report(state, t);
    const resumed = REARM_MS / 2 - 10_000 + SILENCE_MS;
    for (let t = resumed; t < resumed + REARM_MS; t += 10_000) {
      const step = ladderReport(state, t, S);
      expect(step.decision.kind).toBe('none');
      state = step.state;
    }
    expect(ladderReport(state, resumed + REARM_MS, S).decision.kind).toBe('rearm');
  });

  it('waits another REARM_MS after a re-arm the store did not confirm', () => {
    let state = ladderStart(0, false);
    for (let t = 0; t <= REARM_MS; t += 10_000) state = report(state, t);
    state = ladderRearmed(state, REARM_MS, false);
    expect(state).toMatchObject({ armed: false, rearming: false, healthySince: REARM_MS });
    for (let t = REARM_MS + 10_000; t < 2 * REARM_MS; t += 10_000) {
      const step = ladderReport(state, t, S);
      expect(step.decision.kind).toBe('none');
      state = step.state;
    }
    expect(ladderReport(state, 2 * REARM_MS, S).decision.kind).toBe('rearm');
  });
});

// ---------------------------------------------------------------------------------------------

type Disk = 'absent' | 'armed' | 'disarmed' | 'corrupt';

/** The armed flag in memory, with the faults a test asks for. */
class MemoryStore implements LadderStore {
  disk: Disk;
  /** The next writes reject; `land` says whether the flag changes all the same. */
  failWrites: { readonly land: boolean } | null = null;
  hangWrites = false;
  readThrows = false;
  readonly written: boolean[] = [];

  constructor(disk: Disk = 'absent') {
    this.disk = disk;
  }

  async read(): Promise<ArmedReading> {
    if (this.readThrows) throw new Error('EIO');
    switch (this.disk) {
      case 'armed':
        return { armed: true };
      case 'disarmed':
        return { armed: false, reason: 'disarmed' };
      case 'absent':
        return { armed: false, reason: 'absent' };
      case 'corrupt':
        return { armed: false, reason: 'unreadable' };
    }
  }

  write(armed: boolean): Promise<void> {
    this.written.push(armed);
    if (this.hangWrites) return new Promise(() => undefined);
    if (this.failWrites) {
      if (this.failWrites.land) this.disk = armed ? 'armed' : 'disarmed';
      return Promise.reject(new Error('EIO'));
    }
    this.disk = armed ? 'armed' : 'disarmed';
    return Promise.resolve();
  }
}

interface Recorded {
  readonly event: WatchdogEvent;
  readonly fields: WatchdogFields;
  readonly at: number;
}

interface Rig {
  readonly clock: { t: number };
  readonly store: MemoryStore;
  readonly events: Recorded[];
  /** Every action asked, in order, with the time. */
  readonly asked: { readonly action: 'browser' | 'device'; readonly at: number }[];
  watchdog: Watchdog;
  advance(ms: number, reportEveryMs?: number | null): Promise<void>;
  named(event: WatchdogEvent): Recorded[];
}

interface RigOptions {
  readonly disk?: Disk;
  readonly store?: MemoryStore;
  readonly browser?: RestartAction | null;
  readonly device?: RestartAction | null;
  readonly record?: WatchdogOptions['record'];
  readonly waitMs?: number;
  readonly startAt?: number;
}

async function rig(options: RigOptions = {}): Promise<Rig> {
  const clock = { t: options.startAt ?? 50_000 };
  const store = options.store ?? new MemoryStore(options.disk ?? 'armed');
  const events: Recorded[] = [];
  const asked: Rig['asked'] = [];
  const action = (
    name: 'browser' | 'device',
    inner: RestartAction | null | undefined,
  ): RestartAction | null =>
    inner === null
      ? null
      : () => {
          asked.push({ action: name, at: clock.t });
          return inner ? inner() : Promise.resolve();
        };
  const make = () =>
    Watchdog.open({
      elapsed: () => clock.t,
      touchImage: false,
      store,
      restartBrowser: action('browser', options.browser),
      restartDevice: action('device', options.device),
      record:
        options.record ??
        (async (event, fields) => {
          events.push({ event, fields, at: clock.t });
        }),
      ...(options.waitMs === undefined ? {} : { waitMs: options.waitMs }),
    });
  const result: Rig = {
    clock,
    store,
    events,
    asked,
    watchdog: await make(),
    async advance(ms, reportEveryMs = null) {
      const end = clock.t + ms;
      let nextReport = reportEveryMs === null ? Infinity : clock.t + reportEveryMs;
      while (clock.t < end) {
        clock.t += TICK_MS;
        if (clock.t >= nextReport) {
          result.watchdog.report();
          nextReport += reportEveryMs ?? Infinity;
        }
        await result.watchdog.tick();
      }
    },
    named: (event) => events.filter((e) => e.event === event),
  };
  return result;
}

describe('the watchdog', () => {
  it('records its start, armed or not and why, and whether each action is configured', async () => {
    const armed = await rig({ disk: 'armed' });
    expect(armed.events[0]).toMatchObject({
      event: 'watchdog_started',
      fields: { armed: true, notArmedReason: null, browserAction: 'on', deviceAction: 'on' },
    });
    for (const [disk, reason] of [
      ['absent', 'absent'],
      ['corrupt', 'unreadable'],
      ['disarmed', 'disarmed'],
    ] as const) {
      const r = await rig({ disk, browser: null, device: null });
      expect(r.events[0]?.fields).toEqual({
        armed: false,
        notArmedReason: reason,
        browserAction: 'off',
        deviceAction: 'off',
      });
    }
  });

  it('reads a store that throws, or does not answer, as not armed', async () => {
    const throwing = new MemoryStore('armed');
    throwing.readThrows = true;
    expect((await rig({ store: throwing })).watchdog.state().armed).toBe(false);
    const hanging: LadderStore = {
      read: () => new Promise(() => undefined),
      write: () => Promise.resolve(),
    };
    const r = await rig({ store: hanging as MemoryStore, waitMs: 10 });
    expect(r.watchdog.state().armed).toBe(false);
    expect(r.events[0]?.fields).toMatchObject({ armed: false, notArmedReason: 'unreadable' });
  });

  it('restarts a frozen page SILENCE_MS after its last report (OFF-08)', async () => {
    const r = await rig();
    await r.advance(5 * 60_000, 10_000);
    const lastReport = r.clock.t;
    await r.advance(2 * 60_000);
    expect(r.asked).toEqual([{ action: 'browser', at: lastReport + SILENCE_MS }]);
    expect(r.named('watchdog_silence')[0]?.fields).toEqual({
      sinceReportMs: SILENCE_MS,
      sinceStartMs: lastReport + SILENCE_MS - 50_000,
      restartsInWindow: 0,
    });
    expect(r.named('watchdog_browser_restart')[0]?.fields).toEqual({
      action: 'on',
      restartsInWindow: 1,
      deviceRestartHeld: null,
    });
  });

  it('counts a missing first report from its own start, not from earlier', async () => {
    const r = await rig({ startAt: 7_777_000 });
    await r.advance(START_GRACE_MS - TICK_MS);
    expect(r.asked).toEqual([]);
    await r.advance(TICK_MS);
    expect(r.asked).toEqual([{ action: 'browser', at: 7_777_000 + START_GRACE_MS }]);
    expect(r.named('watchdog_silence')[0]?.fields).toMatchObject({ sinceReportMs: null });
  });

  it('restarts the device once after three browser restarts, disarming first', async () => {
    const order: string[] = [];
    const store = new MemoryStore('armed');
    const write = store.write.bind(store);
    store.write = (armed) => {
      order.push(`store:${armed}`);
      return write(armed);
    };
    const r = await rig({
      store,
      record: async (event) => {
        order.push(event);
      },
      device: async () => {
        order.push('device');
      },
    });
    await r.advance(60_000, 10_000);
    await r.advance(60 * 60_000);
    expect(r.asked.map((a) => a.action)).toEqual([
      'browser',
      'browser',
      'browser',
      'device',
      ...Array<string>(r.asked.length - 4).fill('browser'),
    ]);
    // The flag is on the storage, then the line, then the restart.
    const at = order.indexOf('store:false');
    expect(order.slice(at, at + 3)).toEqual(['store:false', 'watchdog_device_restart', 'device']);
    expect(store.disk).toBe('disarmed');
    expect(order.filter((o) => o === 'device')).toHaveLength(1);
  });

  it('holds the device restart while not armed, and says so on each browser restart', async () => {
    const r = await rig({ disk: 'absent' });
    await r.advance(30 * 60_000);
    expect(r.asked.every((a) => a.action === 'browser')).toBe(true);
    const held = r.named('watchdog_browser_restart').map((e) => e.fields['deviceRestartHeld']);
    expect(held.slice(0, 3)).toEqual([null, null, null]);
    expect(held.slice(3).every((h) => h === 'not_armed')).toBe(true);
    expect(r.store.written).toEqual([]);
  });

  it('holds the device restart when the store cannot confirm the disarm, and stays disarmed', async () => {
    for (const land of [false, true]) {
      const store = new MemoryStore('armed');
      store.failWrites = { land };
      const r = await rig({ store });
      await r.advance(30 * 60_000);
      expect(r.asked.every((a) => a.action === 'browser')).toBe(true);
      const held = r.named('watchdog_browser_restart').map((e) => e.fields['deviceRestartHeld']);
      expect(held[3]).toBe('store_failed');
      expect(held.slice(4).every((h) => h === 'not_armed')).toBe(true);
      expect(store.written).toEqual([false]);
    }
  });

  it('holds the device restart when the store does not answer', async () => {
    const store = new MemoryStore('armed');
    store.hangWrites = true;
    const r = await rig({ store, waitMs: 5 });
    await r.advance(10 * 60_000);
    expect(r.asked.every((a) => a.action === 'browser')).toBe(true);
    expect(r.named('watchdog_browser_restart')[3]?.fields['deviceRestartHeld']).toBe(
      'store_failed',
    );
  });

  it('asks for no restart decided before a stop, while the disarm or the line is pending', async () => {
    for (const pending of ['disarm', 'line', 'held'] as const) {
      const store = new MemoryStore('armed');
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const write = store.write.bind(store);
      store.write = (armed) =>
        pending === 'line'
          ? write(armed)
          : gate.then(() => (pending === 'held' ? Promise.reject(new Error('EIO')) : write(armed)));
      const r = await rig({
        store,
        record: async (event) => {
          if (pending === 'line' && event === 'watchdog_device_restart') await gate;
        },
      });
      // Three browser restarts, then the fourth silence waits on the disarm or the line.
      while (r.asked.length < 3) {
        r.clock.t += TICK_MS;
        await r.watchdog.tick();
      }
      for (let i = 0; i < 3 * 60 && r.watchdog.state().armed; i += 1) {
        r.clock.t += TICK_MS;
        void r.watchdog.tick();
        await Promise.resolve();
      }
      expect(r.watchdog.state().armed, pending).toBe(false);
      r.watchdog.stop();
      release();
      await r.watchdog.settled();
      expect(
        r.asked.map((a) => a.action),
        pending,
      ).toEqual(['browser', 'browser', 'browser']);
    }
  });

  it('re-arms after an hour of reports and writes the flag', async () => {
    const r = await rig({ disk: 'absent' });
    await r.advance(REARM_MS + 30_000, 10_000);
    expect(r.store.disk).toBe('armed');
    expect(r.watchdog.state().armed).toBe(true);
    expect(r.named('watchdog_rearmed')).toHaveLength(1);
  });

  it('stays disarmed when the re-arm cannot be written', async () => {
    const store = new MemoryStore('absent');
    store.failWrites = { land: false };
    const r = await rig({ store });
    await r.advance(REARM_MS + 30_000, 10_000);
    expect(r.watchdog.state().armed).toBe(false);
    expect(r.named('watchdog_rearm_failed')).toHaveLength(1);
  });

  it('logs each browser restart of a page on a fatal screen and restarts the device once (N2)', async () => {
    // The page sends one report 15 s after each restart, then nothing; the device restart is a
    // new run of the supervisor on the same store, which keeps the flag.
    const store = new MemoryStore('armed');
    let deviceRestarts = 0;
    let browserRestarts = 0;
    let runs = 0;
    for (let run = 0; run < 3; run += 1) {
      runs += 1;
      const r = await rig({ store, startAt: 3_000 });
      let pageStart = r.clock.t;
      let reported = false;
      let rebooted = false;
      for (let step = 0; step < (24 * 3_600_000) / TICK_MS && !rebooted; step += 1) {
        r.clock.t += TICK_MS;
        if (!reported && r.clock.t - pageStart >= 15_000) {
          reported = true;
          r.watchdog.report();
        }
        const before = r.asked.length;
        await r.watchdog.tick();
        for (const a of r.asked.slice(before)) {
          if (a.action === 'browser') {
            browserRestarts += 1;
            pageStart = r.clock.t;
            reported = false;
          } else {
            deviceRestarts += 1;
            rebooted = true;
          }
        }
      }
      r.watchdog.stop();
      if (!rebooted) break;
    }
    expect(runs).toBe(2);
    expect(deviceRestarts).toBe(1);
    // About one restart every START_GRACE_MS for the rest of the day, each one logged.
    expect(browserRestarts).toBeGreaterThan(600);
  });

  it('goes on when an action fails, throws, hangs or is busy', async () => {
    const cases: { name: string; action: RestartAction; reason: string }[] = [
      {
        name: 'rejects',
        action: () => Promise.reject(Object.assign(new Error('x'), { reason: 'exit', code: 1 })),
        reason: 'exit',
      },
      {
        name: 'throws',
        action: () => {
          throw new Error('boom');
        },
        reason: 'unknown',
      },
    ];
    for (const c of cases) {
      const r = await rig({ browser: c.action });
      await r.advance(10 * 60_000);
      expect(r.asked.length, c.name).toBeGreaterThan(3);
      expect(r.named('watchdog_action_failed')[0]?.fields, c.name).toEqual({
        action: 'browser',
        reason: c.reason,
        code: c.name === 'rejects' ? 1 : null,
      });
    }
    // A hanging action never settles: the ladder goes on from the time it was asked.
    const hanging = await rig({ browser: () => new Promise(() => undefined) });
    await hanging.advance(10 * 60_000);
    expect(hanging.asked.length).toBeGreaterThan(3);
  });

  it('goes on when the log cannot be written, throws or does not answer', async () => {
    for (const record of [
      () => Promise.reject(new Error('ENOSPC')),
      () => {
        throw new Error('ENOSPC');
      },
      () => new Promise<void>(() => undefined),
    ] satisfies WatchdogOptions['record'][]) {
      const r = await rig({ record, waitMs: 5 });
      await r.advance(10 * 60_000);
      expect(r.asked.map((a) => a.action).slice(0, 4)).toEqual([
        'browser',
        'browser',
        'browser',
        'device',
      ]);
    }
  });

  it('runs nothing when no action is configured, and logs what it would have done', async () => {
    const r = await rig({ browser: null, device: null });
    await r.advance(10 * 60_000);
    expect(r.asked).toEqual([]);
    expect(r.named('watchdog_browser_restart')[0]?.fields['action']).toBe('off');
    expect(r.named('watchdog_device_restart')[0]?.fields['action']).toBe('off');
  });

  it('ticks on its timer, and stops cleanly', async () => {
    const intervals: { run: () => void; ms: number; cleared: boolean }[] = [];
    const clock = { t: 0 };
    const events: string[] = [];
    const watchdog = await Watchdog.open({
      elapsed: () => clock.t,
      touchImage: false,
      store: new MemoryStore('armed'),
      restartBrowser: null,
      restartDevice: null,
      record: async (event) => {
        events.push(event);
      },
      timers: {
        setInterval: (run, ms) => {
          const entry = { run, ms, cleared: false };
          intervals.push(entry);
          return entry;
        },
        clearInterval: (handle) => {
          (handle as { cleared: boolean }).cleared = true;
        },
      },
    });
    watchdog.start();
    watchdog.start();
    expect(intervals).toHaveLength(1);
    expect(intervals[0]?.ms).toBe(TICK_MS);
    clock.t = START_GRACE_MS;
    intervals[0]?.run();
    await watchdog.settled();
    expect(events).toContain('watchdog_browser_restart');
    watchdog.stop();
    expect(intervals[0]?.cleared).toBe(true);
    const count = events.length;
    clock.t = 10 * START_GRACE_MS;
    watchdog.report();
    await watchdog.tick();
    await watchdog.settled();
    expect(events.slice(count)).toEqual([]);
    expect(events.at(-1)).toBe('watchdog_stopped');
  });
});

// ---------------------------------------------------------------------------------------------
// The bound: between two device restarts the ladder asks for, the page reported for at least
// REARM_MS with no silence, in one run of the supervisor; on a device that never did, none.

/** A small seeded random number generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

type PageMode = 'healthy' | 'frozen' | 'fatal' | 'flaky';

interface Outcome {
  deviceRestarts: number;
  browserRestarts: number;
  coveredRestarts: number;
  violations: string[];
}

/** With `touch`, a kiosk whose page a visitor covers, and one signal that counts. */
async function simulate(seed: number, hours: number, touch = false): Promise<Outcome> {
  const rand = random(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
  const store = new MemoryStore(pick(['absent', 'armed', 'disarmed', 'corrupt'] as const));
  const outcome: Outcome = {
    deviceRestarts: 0,
    browserRestarts: 0,
    coveredRestarts: 0,
    violations: [],
  };
  const STEP = 5_000;

  let clock = { t: 0 };
  let asked: ('browser' | 'device')[] = [];
  const action = (name: 'browser' | 'device'): RestartAction => {
    return () => {
      asked.push(name);
      const roll = rand();
      if (roll < 0.1) return Promise.reject(Object.assign(new Error('x'), { reason: 'exit' }));
      return Promise.resolve();
    };
  };
  const newRun = async () => {
    clock = { t: Math.floor(rand() * 100_000) };
    asked = [];
    const run = clock;
    return Watchdog.open({
      elapsed: () => run.t,
      touchImage: touch,
      settings: { ...LADDER_SETTINGS, inFrontSignals: ['visible'] },
      store,
      restartBrowser: action('browser'),
      restartDevice: action('device'),
      record: async (event) => {
        if (event === 'watchdog_covered') outcome.coveredRestarts += 1;
      },
    });
  };

  let watchdog = await newRun();
  let mode: PageMode = pick(['healthy', 'frozen', 'fatal', 'flaky'] as const);
  let pageStart = clock.t;
  let lastPageReport: number | null = null;
  let nextFlaky = 0;
  let visitor = false;
  let covered = false;
  let lastSaid: number | null = null;
  // The world's own measure of the reports, per run: the stretch with no silence.
  let streakStart: number | null = null;
  // A flag armed before the simulation counts as a stretch earned before it.
  let longestSinceDevice = store.disk === 'armed' ? REARM_MS : 0;

  const restartRun = async () => {
    watchdog.stop();
    watchdog = await newRun();
    pageStart = clock.t;
    lastPageReport = null;
    streakStart = null;
  };

  for (let step = 0; step < (hours * 3_600_000) / STEP; step += 1) {
    clock.t += STEP;
    const t = clock.t;
    let reports = false;
    switch (mode) {
      case 'healthy':
        reports = lastPageReport === null || t - lastPageReport >= 10_000;
        break;
      case 'frozen':
        break;
      case 'fatal':
        reports =
          t - pageStart >= 15_000 && (lastPageReport === null || lastPageReport < pageStart);
        break;
      case 'flaky':
        reports = t >= nextFlaky;
        if (reports) nextFlaky = t + 5_000 + Math.floor(rand() * 90_000);
        break;
    }
    if (reports) {
      if (streakStart === null || lastPageReport === null || t - lastPageReport >= SILENCE_MS) {
        streakStart = t;
      }
      lastPageReport = t;
      longestSinceDevice = Math.max(longestSinceDevice, t - streakStart);
      if (touch) {
        // A load's first report says nothing of the page.
        const first = lastSaid === null || lastSaid < pageStart;
        lastSaid = t;
        // Someone comes now and then, and covers the page again and again while there.
        if (rand() < 1 / 200) visitor = !visitor;
        if (visitor && rand() < 0.5) covered = true;
        watchdog.report(first ? null : { visible: !covered, focused: true, touchPoints: 1 });
      } else {
        watchdog.report();
      }
    }
    await watchdog.tick();

    let rebooted = false;
    for (const a of asked.splice(0)) {
      if (a === 'browser') {
        outcome.browserRestarts += 1;
        pageStart = t;
        covered = false;
        if (mode === 'frozen' && rand() < 0.5) mode = 'healthy';
        if (mode === 'fatal' && rand() < 0.05) mode = 'healthy';
      } else {
        outcome.deviceRestarts += 1;
        if (longestSinceDevice < REARM_MS) {
          outcome.violations.push(
            `seed ${seed}: device restart ${outcome.deviceRestarts} after a stretch of ${longestSinceDevice} ms`,
          );
        }
        longestSinceDevice = 0;
        // Most device restarts happen; some commands fail and the run goes on.
        if (rand() < 0.9) rebooted = true;
      }
    }

    // Faults of the store, and restarts nobody asked for.
    if (rand() < 0.01) store.failWrites = rand() < 0.5 ? null : { land: rand() < 0.5 };
    if (rebooted) {
      if (rand() < 0.3) mode = pick(['healthy', 'frozen', 'fatal', 'flaky'] as const);
      await restartRun();
    } else if (rand() < 1 / 2_000) {
      // The supervisor restarts (a crash, an update), or the power is cut.
      if (rand() < 0.2) store.disk = pick(['absent', 'corrupt'] as const);
      await restartRun();
    }
    if (rand() < 1 / 300) mode = pick(['healthy', 'frozen', 'fatal', 'flaky'] as const);
  }
  watchdog.stop();
  return outcome;
}

describe('the bound on device restarts', () => {
  it('holds over random silences, store faults and restarts of the supervisor and the device', async () => {
    let devices = 0;
    let browsers = 0;
    const violations: string[] = [];
    for (let seed = 1; seed <= 24; seed += 1) {
      const outcome = await simulate(seed, 24);
      devices += outcome.deviceRestarts;
      browsers += outcome.browserRestarts;
      violations.push(...outcome.violations);
    }
    expect(violations).toEqual([]);
    // Not vacuous: the runs restarted the device and the browser.
    expect(devices).toBeGreaterThan(5);
    expect(browsers).toBeGreaterThan(devices * 3);
  }, 60_000);

  it('holds on a kiosk whose page is covered again and again', async () => {
    let devices = 0;
    let covered = 0;
    const violations: string[] = [];
    for (let seed = 1; seed <= 24; seed += 1) {
      const outcome = await simulate(seed, 24, true);
      devices += outcome.deviceRestarts;
      covered += outcome.coveredRestarts;
      violations.push(...outcome.violations);
    }
    expect(violations).toEqual([]);
    // Not vacuous: covering the page restarted browsers, and devices went down.
    expect(covered).toBeGreaterThan(100);
    expect(devices).toBeGreaterThan(5);
  }, 60_000);

  it('never restarts a device that has not reported for REARM_MS, whatever the store says first', async () => {
    for (const disk of ['absent', 'corrupt', 'disarmed'] as const) {
      const r = await rig({ disk });
      await r.advance(6 * 3_600_000, null);
      expect(r.asked.some((a) => a.action === 'device')).toBe(false);
      expect(r.store.written).toEqual([]);
    }
  });
});
