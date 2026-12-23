// Seam S3 of docs/wayfinding-kiosk-design.md 11.4: the driver of a visitor's session, on a clock
// the test moves and a drawing that keeps what it was given.
import type { WayfindingKioskAction, WayfindingKioskView } from '@tinnox/contracts';
import { prepareWayfindingKioskV2, type WayfindingKiosk } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import {
  atMostHourly,
  KIOSK_ACTION_GAP_MS,
  KIOSK_ROUTE_GAP_MS,
  KioskDriver,
  KioskSessions,
} from './kiosk.ts';
import { inventedMapDocument } from './maps.test-support.ts';

function yard(): WayfindingKiosk {
  const result = prepareWayfindingKioskV2(inventedMapDocument(), {
    hereRef: 'kiosk',
    facingDegrees: 0,
    categories: [],
    code: null,
    idleSeconds: 60,
  });
  if (!result.ok) throw new Error(result.reason);
  return result.kiosk;
}

function rig(
  over: {
    kiosk?: WayfindingKiosk;
    draw?: (view: WayfindingKioskView) => void;
    /** How long each drawing takes. */
    drawMs?: number;
    /** What telling of a fault does besides being counted. */
    told?: () => void;
  } = {},
) {
  let nowMs = 5_000;
  const timers = new Set<{ ms: number; run: () => void }>();
  const drawn: WayfindingKioskView[] = [];
  const faults: unknown[][] = [];
  const sessions = new KioskSessions();
  const driver = new KioskDriver({
    kiosk: over.kiosk ?? yard(),
    draw: (view) => {
      drawn.push(view);
      nowMs += over.drawMs ?? 0;
      over.draw?.(view);
    },
    clock: {
      now: () => nowMs,
      every: (ms, run) => {
        const timer = { ms, run };
        timers.add(timer);
        return () => {
          timers.delete(timer);
        };
      },
    },
    onFault: (...args: unknown[]) => {
      faults.push(args);
      over.told?.();
    },
    held: () => sessions.held,
  });
  const self = {
    driver,
    drawn,
    faults,
    sessions,
    timers,
    get screen() {
      return drawn.at(-1)?.screen;
    },
    get typed() {
      const view = drawn.at(-1);
      return view?.screen === 'find' ? view.typed : null;
    },
    /** One action, long enough after the one before. */
    act: (action: WayfindingKioskAction) => {
      nowMs += 1_000;
      driver.act(action);
      return self;
    },
    /** One action, `ms` after the one before. */
    after: (ms: number, action: WayfindingKioskAction) => {
      nowMs += ms;
      driver.act(action);
      return self;
    },
    /** Seconds going by, with every timer that runs. */
    wait: (seconds: number) => {
      for (let n = 0; n < seconds; n += 1) {
        nowMs += 1_000;
        for (const { run } of [...timers]) run();
      }
      return self;
    },
  };
  driver.refresh();
  return self;
}

const OPEN = { kind: 'open' } as const;
const key = (letter: 'C' | 'A' | 'F') => ({ kind: 'key', key: letter }) as const;
const CAFE = { kind: 'place', ref: 'cafe' } as const;

describe('the tick', () => {
  it('runs once a second while a session is open, and not at rest', () => {
    const at = rig();
    expect(at.screen).toBe('rest');
    expect(at.timers.size).toBe(0);
    at.driver.touch();
    expect(at.timers.size).toBe(0);
    at.act(OPEN).act(key('C')).act(CAFE);
    expect(at.screen).toBe('route');
    expect([...at.timers].map(({ ms }) => ms)).toEqual([1_000]);
  });

  it('brings the warning, counts it down, and ends the session with no timer left', () => {
    const at = rig().act(OPEN).act(key('C')).wait(59);
    const before = at.drawn.length;
    at.wait(1);
    expect(at.drawn.at(-1)).toMatchObject({ screen: 'find', warning: { secondsLeft: 20 } });
    at.wait(19);
    expect(at.drawn.at(-1)).toMatchObject({ warning: { secondsLeft: 1 } });
    // Drawn once a second in the warning, and not at all while nothing changes.
    expect(at.drawn.length - before).toBe(20);
    at.wait(1);
    expect(at.screen).toBe('rest');
    expect(at.timers.size).toBe(0);
  });

  it('a touch on no control puts the warning off', () => {
    const at = rig().act(OPEN).wait(50);
    at.driver.touch();
    expect(at.wait(50).drawn.at(-1)).toMatchObject({ screen: 'find', warning: null });
  });
});

describe('a second session of the same driver', () => {
  it.each([
    ['"Done"', (at: ReturnType<typeof rig>) => at.act({ kind: 'done' })],
    ['the idle time', (at: ReturnType<typeof rig>) => at.wait(80)],
    ['an ending from outside', (at: ReturnType<typeof rig>) => (at.driver.end(), at)],
  ])('has its tick, its warning and its end, after %s ended the first', (_how, end) => {
    const at = end(rig().act(OPEN).act(key('C')));
    expect(at.screen).toBe('rest');
    expect(at.timers.size).toBe(0);
    at.act(OPEN).act(key('F'));
    expect([...at.timers].map(({ ms }) => ms)).toEqual([1_000]);
    at.wait(60);
    expect(at.drawn.at(-1)).toMatchObject({ screen: 'find', warning: { secondsLeft: 20 } });
    at.wait(20);
    expect(at.screen).toBe('rest');
    expect(at.timers.size).toBe(0);
  });
});

describe('the limits (I8)', () => {
  it('[B29.7] drops an action that comes too soon after the last one, and keeps none for later', () => {
    const at = rig().act(OPEN).act(key('C'));
    at.after(KIOSK_ACTION_GAP_MS - 1, key('A'));
    expect(at.typed).toBe('C');
    at.after(1, key('F'));
    expect(at.typed).toBe('CF');
    expect(at.wait(3).typed).toBe('CF');
  });

  it('drops a tap that waited while the page was busy: it was meant for the screen before', () => {
    const at = rig({ drawMs: 800 }).act(OPEN);
    at.after(1, key('C'));
    expect(at.typed).toBe('');
    at.after(KIOSK_ACTION_GAP_MS, key('C')).after(KIOSK_ACTION_GAP_MS, CAFE);
    expect(at.screen).toBe('route');
    at.after(1, { kind: 'back' });
    expect(at.screen).toBe('route');
    // A route's own limit counts from its end too.
    at.after(KIOSK_ROUTE_GAP_MS - 2, { kind: 'avoid_steps', on: true });
    expect(at.drawn.at(-1)).toMatchObject({ avoidSteps: { on: false } });
    at.after(1, { kind: 'avoid_steps', on: true });
    expect(at.drawn.at(-1)).toMatchObject({ avoidSteps: { on: true } });
  });

  it('never drops "Done": it means the same on every screen, and works nothing out', () => {
    const at = rig({ drawMs: 800 }).act(OPEN).act(key('C'));
    at.after(KIOSK_ACTION_GAP_MS, CAFE);
    expect(at.screen).toBe('route');
    // Pressed while the route was being worked out, so it arrives right behind it.
    at.after(1, { kind: 'done' });
    expect(at.screen).toBe('rest');
    expect(at.timers.size).toBe(0);
  });

  it('[B29.7] works out at most one route in half a second', () => {
    const at = rig().act(OPEN).act(key('C')).act(CAFE);
    at.after(KIOSK_ACTION_GAP_MS, { kind: 'back' });
    at.after(KIOSK_ACTION_GAP_MS, CAFE);
    expect(at.screen).toBe('find');
    at.after(KIOSK_ROUTE_GAP_MS - 2 * KIOSK_ACTION_GAP_MS, CAFE);
    expect(at.screen).toBe('route');
    at.after(KIOSK_ROUTE_GAP_MS - 1, { kind: 'avoid_steps', on: true });
    expect(at.drawn.at(-1)).toMatchObject({ avoidSteps: { on: false } });
    at.after(1, { kind: 'avoid_steps', on: true });
    expect(at.drawn.at(-1)).toMatchObject({ avoidSteps: { on: true } });
  });
});

describe('an ending from outside', () => {
  it('rests at once, with no warning, and leaves no timer', () => {
    const at = rig().act(OPEN).act(key('C')).act(CAFE);
    at.driver.end();
    expect(at.screen).toBe('rest');
    expect(at.timers.size).toBe(0);
    // The next visitor begins with nothing.
    expect(at.act(OPEN).drawn.at(-1)).toMatchObject({ typed: '', list: { of: 'groups' } });
  });

  it('draws nothing at rest, where there is nothing to end', () => {
    const at = rig();
    at.driver.end();
    expect(at.drawn).toHaveLength(1);
  });

  it('dispose leaves no timer, and nothing moves it after', () => {
    const at = rig().act(OPEN).act(key('C'));
    const ticks = [...at.timers].map(({ run }) => run);
    at.driver.dispose();
    const { length } = at.drawn;
    expect(at.timers.size).toBe(0);
    for (const run of ticks) run();
    at.act(OPEN).act(key('A'));
    at.driver.touch();
    at.driver.end();
    at.driver.fault();
    at.driver.refresh();
    expect(at.drawn).toHaveLength(length);
    expect(at.faults).toEqual([]);
    expect(at.timers.size).toBe(0);
  });
});

describe('a fault', () => {
  const secret = () => {
    throw new Error('Yard café');
  };

  it('[B29.7] in the engine rests, and is told with nothing of what it was', () => {
    const real = yard();
    const at = rig({
      kiosk: {
        ...real,
        view: (state) => {
          const view = real.view(state);
          return view.screen === 'route' ? secret() : view;
        },
      },
    });
    at.act(OPEN).act(key('C')).act(CAFE);
    expect(at.screen).toBe('rest');
    expect(at.faults).toEqual([[]]);
    expect(at.timers.size).toBe(0);
  });

  it('in the engine’s step is told once', () => {
    const at = rig().act(OPEN);
    const broken = {
      get kind(): 'back' {
        return secret();
      },
    };
    at.act(broken);
    expect(at.screen).toBe('rest');
    expect(at.faults).toEqual([[]]);
    expect(at.timers.size).toBe(0);
  });

  it('[B29.7] in the drawing rests, whether it throws or says so', () => {
    const throwing = rig({ draw: (view) => (view.screen === 'route' ? secret() : undefined) });
    throwing.act(OPEN).act(key('C')).act(CAFE);
    expect(throwing.screen).toBe('rest');
    expect(throwing.faults).toEqual([[]]);

    const saying = rig({
      draw: (view) => {
        if (view.screen === 'route') saying.driver.fault();
      },
    });
    saying.act(OPEN).act(key('C')).act(CAFE);
    expect(saying.screen).toBe('rest');
    expect(saying.faults).toEqual([[]]);
    expect(saying.timers.size).toBe(0);
    // And the kiosk goes on.
    expect(saying.act(OPEN).screen).toBe('find');
  });

  it('rests and draws the resting screen also when telling of it throws', () => {
    const at = rig({
      draw: (view) => (view.screen === 'route' ? secret() : undefined),
      told: secret,
    });
    at.act(OPEN).act(key('C')).act(CAFE);
    expect(at.screen).toBe('rest');
    expect(at.faults).toEqual([[]]);
    expect(at.timers.size).toBe(0);
    // And the kiosk goes on.
    expect(at.act(OPEN).screen).toBe('find');
  });

  it('of a drawing that cannot draw at all ends there, with no loop', () => {
    const at = rig({ draw: secret });
    at.act(OPEN);
    expect(at.screen).toBe('rest');
    expect(at.faults).toEqual([[]]);
    expect(at.timers.size).toBe(0);
  });
});

describe('KioskSessions', () => {
  it('ends every session, and only those that are still there', () => {
    const [one, two] = [rig().act(OPEN), rig().act(OPEN)];
    const sessions = new KioskSessions();
    sessions.add(() => {
      one.driver.end();
    });
    const leave = sessions.add(() => {
      two.driver.end();
    });
    leave();
    sessions.endAll();
    expect([one.screen, two.screen]).toEqual(['rest', 'find']);
  });

  it('lets none begin while an emergency message holds them', () => {
    const at = rig().act(OPEN);
    at.sessions.add(() => {
      at.driver.end();
    });
    at.sessions.hold();
    expect(at.act(OPEN).screen).toBe('rest');
    at.sessions.release();
    expect(at.act(OPEN).screen).toBe('find');
  });
});

describe('atMostHourly', () => {
  it('runs at most once an hour', () => {
    let at = 0;
    let runs = 0;
    const run = atMostHourly(
      () => at,
      () => {
        runs += 1;
      },
    );
    for (at = 0; at < 3 * 60 * 60 * 1000; at += 60_000) run();
    expect(runs).toBe(3);
  });
});
