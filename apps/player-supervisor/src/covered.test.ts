// The restart of a page that something covers (docs/wayfinding-kiosk-design.md, 8.11), at the
// supervisor's own interface: POST /local/alive over HTTP, wired to the watchdog as main.ts wires
// it, on a scripted clock. The restart commands are held in memory: nothing is restarted.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALIVE_PATH, type AlivePage } from '@tinnox/player-state/alive-route';
import { afterEach, describe, expect, it } from 'vitest';
import { aliveRoute, AliveTracker } from './alive.ts';
import { startSupervisorServer } from './server.ts';
import { sameOriginHeaders } from './state-client.test-support.ts';
import { captureLog } from './state.test-support.ts';
import { request } from './test-http.test-support.ts';
import { ladderSettingsOf, type UpdateSettings } from './updater.ts';
import {
  IN_FRONT_SIGNALS,
  LADDER_SETTINGS,
  START_GRACE_MS,
  Watchdog,
  type LadderSettings,
  type WatchdogEvent,
  type WatchdogFields,
} from './watchdog.ts';

const FRONT: AlivePage = { visible: true, focused: true, touchPoints: 10 };
const COVERED: AlivePage = { visible: false, focused: true, touchPoints: 10 };
/** A healthy kiosk that no one has touched: on screen, and the compositor gave it no focus. */
const NO_FOCUS: AlivePage = { visible: true, focused: false, touchPoints: 10 };

const VISIBLE: Partial<LadderSettings> = { inFrontSignals: ['visible'] };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0)) await clean();
});

interface KioskOptions {
  readonly settings?: Partial<LadderSettings>;
  readonly touchImage?: boolean;
  readonly armed?: boolean;
  /** Runs at each browser restart: a command that fails throws. */
  readonly onRestart?: () => void;
}

async function kiosk(options: KioskOptions = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'supervisor-covered-'));
  const { log } = captureLog();
  const clock = { t: 5_000 };
  const start = clock.t;
  /** What was restarted, and when, in seconds since the start. */
  const restarts: (readonly ['browser' | 'device', number])[] = [];
  const events: { readonly event: WatchdogEvent; readonly fields: WatchdogFields }[] = [];
  const seconds = () => (clock.t - start) / 1_000;
  const alive = new AliveTracker({ now: () => new Date(0), elapsed: () => clock.t });
  const watchdog = await Watchdog.open({
    elapsed: () => clock.t,
    store: {
      read: async () =>
        options.armed === true ? { armed: true } : { armed: false, reason: 'absent' },
      write: async () => undefined,
    },
    restartBrowser: async () => {
      restarts.push(['browser', seconds()]);
      options.onRestart?.();
    },
    restartDevice: async () => {
      restarts.push(['device', seconds()]);
    },
    record: async (event, fields) => {
      events.push({ event, fields });
    },
    touchImage: options.touchImage ?? true,
    ...(options.settings && { settings: { ...LADDER_SETTINGS, ...options.settings } }),
  });
  alive.onReport((page) => watchdog.report(page));
  const server = await startSupervisorServer({
    host: '127.0.0.1',
    port: 0,
    bundleDir: dir,
    log,
    routes: [aliveRoute(alive, log)],
    alive,
    closeGraceMs: 100,
  });
  cleanups.push(async () => {
    watchdog.stop();
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  const post = async (page: AlivePage | null) => {
    const answer = await request(server.port, {
      method: 'POST',
      target: ALIVE_PATH,
      headers: [...sameOriginHeaders(server.port), ['Content-Type', 'application/json']],
      body: JSON.stringify({ state: 'playing', ...(page && { page }) }),
    });
    expect(answer.status).toBe(200);
    await watchdog.settled();
  };
  /** The time passes, with the watchdog's tick every second. */
  const wait = async (secs: number) => {
    for (let i = 0; i < secs; i += 1) {
      clock.t += 1_000;
      await watchdog.tick();
    }
  };
  return {
    restarts,
    events,
    post,
    wait,
    /** The page loads: its first report says nothing of itself yet (touchImageFacts). */
    load: () => post(null),
    /** The page's next reports, each 10 seconds after the one before. */
    async reports(...pages: (AlivePage | null)[]) {
      for (const page of pages) {
        await wait(10);
        await post(page);
      }
    },
  };
}

const times = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value);

describe('a covered page', () => {
  it('restarts the browser at the second report in a row that says so, 10 seconds after the first', async () => {
    const k = await kiosk({ settings: VISIBLE });
    await k.load();
    await k.reports(FRONT, FRONT, COVERED);
    expect(k.restarts).toEqual([]);
    await k.reports(COVERED);
    expect(k.restarts).toEqual([['browser', 40]]);
    expect(k.events.slice(-2)).toEqual([
      {
        event: 'watchdog_covered',
        fields: { sinceStartMs: 40_000, restartsInWindow: 0 },
      },
      {
        event: 'watchdog_browser_restart',
        fields: { action: 'on', restartsInWindow: 1, deviceRestartHeld: null },
      },
    ]);
  });

  it.each<[string, Partial<LadderSettings>, AlivePage, number]>([
    ['the focus alone', { inFrontSignals: ['focused'] }, NO_FOCUS, 1],
    ['the focus, when only visibility counts', VISIBLE, NO_FOCUS, 0],
    ['one of two signals', { inFrontSignals: ['visible', 'focused'] }, COVERED, 1],
  ])('is judged by the signals of the list: %s', async (_name, settings, page, count) => {
    const k = await kiosk({ settings });
    await k.load();
    await k.reports(FRONT, page, page);
    expect(k.restarts).toHaveLength(count);
  });

  it('is left alone while the page has never said that it is in front', async () => {
    const k = await kiosk({ settings: VISIBLE });
    await k.load();
    await k.reports(...times(360, COVERED));
    expect(k.restarts).toEqual([]);
  });

  it('must have been in front in this load of the page, not in an earlier one', async () => {
    const k = await kiosk({ settings: VISIBLE });
    await k.load();
    await k.reports(FRONT, COVERED);
    // The browser fell over and systemd started it again: another load.
    await k.load();
    await k.reports(...times(60, COVERED));
    expect(k.restarts).toEqual([]);
  });

  it('is left alone on an ordinary image, whatever the page says', async () => {
    const k = await kiosk({ settings: VISIBLE, touchImage: false });
    await k.load();
    await k.reports(FRONT, ...times(60, COVERED));
    expect(k.restarts).toEqual([]);
  });

  it('is left alone after one report, and when reports never say it twice in a row', async () => {
    const k = await kiosk({ settings: VISIBLE });
    await k.load();
    await k.reports(FRONT, ...times(60, [COVERED, FRONT]).flat());
    expect(k.restarts).toEqual([]);
  });

  it('is not judged by two reports that arrive together', async () => {
    const k = await kiosk({ settings: VISIBLE });
    await k.load();
    await k.reports(FRONT, COVERED);
    await k.wait(1);
    await k.post(COVERED);
    expect(k.restarts).toEqual([]);
    // A timer a little early still counts.
    await k.wait(8);
    await k.post(COVERED);
    expect(k.restarts).toHaveLength(1);
  });

  it('is restarted once, not for ever, when the page that comes back never says "in front"', async () => {
    const k = await kiosk({ settings: { inFrontSignals: ['focused'] } });
    await k.load();
    await k.reports(FRONT, NO_FOCUS, NO_FOCUS);
    expect(k.restarts).toHaveLength(1);
    await k.wait(15);
    await k.load();
    await k.reports(...times(360, NO_FOCUS));
    expect(k.restarts).toHaveLength(1);
  });

  it('leaves a healthy kiosk alone for a day', async () => {
    const k = await kiosk({ settings: { inFrontSignals: ['visible', 'focused'] } });
    await k.load();
    await k.reports(...times(8_640, FRONT));
    expect(k.restarts).toEqual([]);
  }, 60_000);

  it('is asked for again after the grace when the restart did not come', async () => {
    const k = await kiosk({
      settings: VISIBLE,
      onRestart: () => {
        throw new Error('the command failed');
      },
    });
    await k.load();
    await k.reports(FRONT, ...times(20, COVERED));
    expect(k.restarts).toEqual([
      ['browser', 30],
      ['browser', 30 + START_GRACE_MS / 1_000],
    ]);
  });

  it('counts in the ladder: the fourth in ten minutes restarts an armed device, once', async () => {
    const k = await kiosk({ settings: VISIBLE, armed: true });
    for (let i = 0; i < 6; i += 1) {
      await k.load();
      await k.reports(FRONT, COVERED, COVERED);
    }
    expect(k.restarts.map(([what]) => what)).toEqual([
      'browser',
      'browser',
      'browser',
      'device',
      'browser',
      'browser',
    ]);
    expect(k.events.at(-1)?.fields).toMatchObject({ deviceRestartHeld: 'not_armed' });
  });

  it('is left alone until a trial is over, so that covering it cannot fail an update', async () => {
    const judged = ladderSettingsOf({ judge: 'trial', healthyWithinMs: 150_000 } as UpdateSettings);
    expect(judged.inFrontSignals).toBe(IN_FRONT_SIGNALS);
    const k = await kiosk({ settings: { ...judged, ...VISIBLE } });
    await k.load();
    await k.reports(FRONT, ...times(20, COVERED));
    expect(k.restarts).toEqual([['browser', judged.startGraceMs / 1_000]]);
  });

  it('that stops reporting is the silence it was before: one restart, for one reason', async () => {
    const k = await kiosk({ settings: VISIBLE });
    await k.load();
    await k.reports(...times(20, FRONT), COVERED);
    await k.wait(100);
    expect(k.restarts).toHaveLength(1);
    expect(k.events.map((e) => e.event)).toEqual([
      'watchdog_started',
      'watchdog_silence',
      'watchdog_browser_restart',
    ]);
  });
});

describe("the ladder's memory across a restart", () => {
  it('forgets what a page said before its silence: one report after it is not the second in a row', async () => {
    const k = await kiosk({ settings: VISIBLE });
    await k.load();
    await k.reports(FRONT, COVERED);
    // Silent past the start grace: the browser is restarted. That fails, and the same load reports
    // again, still covered. It has not said "in front" since.
    await k.wait(START_GRACE_MS / 1_000);
    expect(k.restarts).toHaveLength(1);
    await k.reports(COVERED, COVERED, COVERED);
    expect(k.restarts).toHaveLength(1);
  });

  it('counts the hour that arms the device restart from the restart, not from before it', async () => {
    const k = await kiosk({ settings: VISIBLE });
    const armed = () => k.events.some((e) => e.event === 'watchdog_rearmed');
    await k.load();
    // 50 minutes of reports, a restart, and the new load is back within half a minute.
    await k.reports(...times(300, FRONT), COVERED, COVERED);
    expect(k.restarts).toHaveLength(1);
    await k.wait(20);
    await k.load();
    await k.reports(...times(350, FRONT));
    expect(armed()).toBe(false);
    await k.reports(...times(12, FRONT));
    expect(armed()).toBe(true);
  });
});

describe('the restart is off until step 4.5 has proved a signal', () => {
  it('has no signal that counts, so a covered page on a touch image restarts nothing', async () => {
    // Line 20 of the escape list decides what goes in here (docs/wayfinding-kiosk-design.md, 8.11
    // and 9.3). A signal that a healthy kiosk never gives would restart it for ever.
    expect(IN_FRONT_SIGNALS).toEqual([]);
    const k = await kiosk();
    await k.load();
    await k.reports(FRONT, ...times(60, { visible: false, focused: false, touchPoints: 10 }));
    expect(k.restarts).toEqual([]);
    expect(k.events.map((e) => e.event)).toEqual(['watchdog_started']);
  });
});
