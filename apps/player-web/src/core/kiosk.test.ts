// Seam S3 of docs/wayfinding-kiosk-design.md 11.4: the driver of a visitor's session, on a clock
// the test moves and a drawing that keeps what it was given.
import type {
  WayfindingKioskAction,
  WayfindingKioskView,
  WayfindingPathsNotice,
} from '@tinnox/contracts';
import { prepareWayfindingKioskV2, type WayfindingKiosk } from '@tinnox/domain';
import { describe, expect, it, vi } from 'vitest';
import {
  atMostHourly,
  KIOSK_ACTION_GAP_MS,
  KIOSK_CHANGE_GAP_MS,
  KIOSK_ROUTE_GAP_MS,
  KioskDriver,
  KioskSessions,
} from './kiosk.ts';
import { inventedMapDocument } from './maps.test-support.ts';

function yard(document: unknown = inventedMapDocument()): WayfindingKiosk {
  const result = prepareWayfindingKioskV2(document, {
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
  const said: (WayfindingPathsNotice | null)[] = [];
  const faults: unknown[][] = [];
  const sessions = new KioskSessions();
  /** Whether a finger is on the glass. */
  const glass = { finger: false };
  const driver = new KioskDriver({
    kiosk: over.kiosk ?? yard(),
    draw: (view, notice) => {
      drawn.push(view);
      said.push(notice);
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
    touched: () => glass.finger,
  });
  const self = {
    driver,
    drawn,
    faults,
    sessions,
    timers,
    said,
    glass,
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
    /** One action by a finger that lands `ms` after what was last, and lifts `held` ms later. */
    tap: (ms: number, action: WayfindingKioskAction, held = 150) => {
      nowMs += ms;
      driver.touch();
      return self.after(held, action);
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

describe('what is closed (CMS-168)', () => {
  /** The yard with two ways from the kiosk to the café: `short`, 29 m, and `long`, round it. */
  function twoWays(): WayfindingKiosk {
    const document = inventedMapDocument();
    const { features } = document['paths'] as { features: [Record<string, object>] };
    const [path] = features;
    const along = (ref: string, coordinates: number[][]) => ({
      ...path,
      geometry: { type: 'LineString', coordinates },
      properties: { ...path['properties'], ref },
    });
    return yard({
      ...document,
      paths: {
        type: 'FeatureCollection',
        features: [
          along('short', [
            [135.0003, -30],
            [135.0006, -30],
          ]),
          along('long', [
            [135.0003, -30],
            [135.0003, -30.0004],
            [135.0006, -30.0004],
            [135.0006, -30],
          ]),
        ],
      },
    });
  }
  const NOTHING = { paths: [], connectors: [] };
  const SHORT = { paths: ['short'], connectors: [] };
  const BOTH = { paths: ['short', 'long'], connectors: [] };
  /** On the route to the café by the short way. */
  const onRoute = () => rig({ kiosk: twoWays() }).act(OPEN).act(key('C')).act(CAFE);
  const metres = (at: ReturnType<typeof rig>) => {
    const view = at.drawn.at(-1);
    return view?.screen === 'route' ? (view.route?.metres ?? null) : undefined;
  };
  const last = (at: ReturnType<typeof rig>) => [at.drawn.at(-1), at.said.at(-1)] as const;

  it('changes the resting screen at once, under a finger too, and drops no touch for it', () => {
    const at = rig({ kiosk: twoWays() });
    const before = at.drawn.at(-1)?.map.directory.find(({ ref }) => ref === 'cafe');
    at.glass.finger = true;
    at.driver.hear(SHORT, 'some_closed');
    expect(last(at)).toMatchObject([{ screen: 'rest' }, 'some_closed']);
    const after = at.drawn.at(-1)?.map.directory.find(({ ref }) => ref === 'cafe');
    expect(after?.arrowDegrees).not.toBe(before?.arrowDegrees);
    expect(at.timers.size).toBe(0);
    at.glass.finger = false;
    at.after(1, OPEN);
    expect(at.screen).toBe('find');
  });

  it('gives the visit another way at once when no finger is down', () => {
    const at = onRoute();
    const short = metres(at);
    at.driver.hear(SHORT, 'some_closed');
    expect(last(at)).toMatchObject([{ screen: 'route', changed: true }, 'some_closed']);
    expect(metres(at)).toBeGreaterThan(Number(short));
  });

  it('waits while a finger is down, and is there within a second after', () => {
    const at = onRoute();
    const short = metres(at);
    at.glass.finger = true;
    at.driver.hear(SHORT, 'some_closed');
    at.driver.touch();
    at.wait(3);
    expect(last(at)).toMatchObject([{ screen: 'route', route: { metres: short } }, null]);
    expect(at.drawn.some((view) => 'changed' in view)).toBe(false);
    at.glass.finger = false;
    at.wait(1);
    expect(last(at)).toMatchObject([{ changed: true }, 'some_closed']);
  });

  it('waits for the finger with a second closure too, when the screen says one already', () => {
    const at = onRoute();
    at.driver.hear(SHORT, 'some_closed');
    const [view] = last(at);
    at.glass.finger = true;
    at.driver.hear(BOTH, 'some_closed');
    at.wait(3);
    expect(last(at)).toEqual([view, 'some_closed']);
    at.glass.finger = false;
    at.wait(1);
    expect(last(at)).toMatchObject([{ screen: 'route', route: null }, 'some_closed']);
  });

  it('keeps only the last answer that came while a finger was down', () => {
    const at = onRoute();
    const { length } = at.drawn;
    at.glass.finger = true;
    at.driver.hear(SHORT, 'some_closed');
    at.driver.hear(NOTHING, null);
    at.glass.finger = false;
    at.wait(1);
    expect(at.drawn.slice(length).some((view) => 'changed' in view)).toBe(false);
    expect(at.said.at(-1)).toBeNull();
  });

  it('takes a press for the screen that the visitor saw, and then says what has changed', () => {
    const at = onRoute();
    at.glass.finger = true;
    at.driver.hear(SHORT, 'some_closed');
    at.glass.finger = false;
    // Its own button on the screen before. Judged on the new one it would hide that sentence.
    at.act({ kind: 'level', ref: 'ground' });
    expect(last(at)).toMatchObject([{ screen: 'route', changed: true }, 'some_closed']);
    at.act({ kind: 'back' });
    expect(at.screen).toBe('find');
  });

  it.each([
    ['a place', CAFE],
    ['"Avoid steps"', { kind: 'avoid_steps', on: true }],
  ] as const)('works a new choice out round what is closed: %s', (_, action) => {
    const at = action === CAFE ? rig({ kiosk: twoWays() }).act(OPEN).act(key('C')) : onRoute();
    const short = metres(onRoute());
    at.glass.finger = true;
    at.driver.hear(SHORT, 'some_closed');
    at.glass.finger = false;
    const { length } = at.drawn;
    at.act(action);
    // Once: a second drawing would be a change, after which the next press does nothing.
    expect(at.drawn).toHaveLength(length + 1);
    expect(metres(at)).toBeGreaterThan(Number(short));
    // This way is the first the visitor sees of that choice: nothing on it has changed.
    expect(at.drawn.at(-1)).not.toHaveProperty('changed');
    expect(at.said.at(-1)).toBe('some_closed');
  });

  it.each([true, false])(
    'shows it when the press can do nothing any more: "Avoid steps", %s',
    (on) => {
      const at = onRoute();
      if (!on) at.act({ kind: 'avoid_steps', on: true });
      at.glass.finger = true;
      at.driver.hear(BOTH, 'some_closed');
      at.glass.finger = false;
      at.act({ kind: 'avoid_steps', on });
      expect(last(at)).toMatchObject([{ screen: 'route', route: null }, 'some_closed']);
    },
  );

  it('drops a press whose finger landed within half a second after the change, however long it was down', () => {
    for (const [action, screen] of [
      [{ kind: 'back' }, 'route'],
      [{ kind: 'done' }, 'rest'],
    ] as const) {
      const at = onRoute().wait(5);
      at.driver.hear(SHORT, 'some_closed');
      at.tap(KIOSK_CHANGE_GAP_MS - 1, action);
      expect(at.screen).toBe(screen);
      // The next is taken: on the screen that it is meant for, and in the next session.
      expect(at.tap(1_000, action.kind === 'done' ? OPEN : action).screen).toBe('find');
    }
    const late = onRoute().wait(5);
    late.driver.hear(SHORT, 'some_closed');
    expect(late.tap(KIOSK_CHANGE_GAP_MS, { kind: 'back' }).screen).toBe('find');
  });

  it('drops one press for such a finger, and none of the warning or of the next session', () => {
    const late = () => {
      const at = onRoute().wait(5);
      at.driver.hear(SHORT, 'some_closed');
      at.driver.touch();
      return at;
    };
    const at = late();
    // The second is by a keyboard, which lands no finger.
    expect(at.after(2_000, { kind: 'back' }).screen).toBe('route');
    expect(at.after(1_000, { kind: 'back' }).screen).toBe('find');
    const warned = late().wait(60);
    expect(warned.drawn.at(-1)).toHaveProperty('warning.secondsLeft');
    warned.driver.hear(BOTH, 'some_closed');
    warned.after(1, { kind: 'stay' });
    expect(warned.drawn.at(-1)).toMatchObject({ warning: null });
    const next = late();
    next.driver.end();
    expect(next.after(KIOSK_CHANGE_GAP_MS, OPEN).screen).toBe('find');
  });

  it('counts from the end of the drawing', () => {
    const at = rig({ kiosk: twoWays(), drawMs: KIOSK_CHANGE_GAP_MS })
      .act(OPEN)
      .act(key('C'))
      .act(CAFE)
      .wait(5);
    at.driver.hear(SHORT, 'some_closed');
    at.after(1, { kind: 'back' });
    expect(at.screen).toBe('route');
  });

  it('drops a press within half a second after the change, except "Done"', () => {
    for (const [action, screen] of [
      [{ kind: 'back' }, 'route'],
      [{ kind: 'done' }, 'rest'],
    ] as const) {
      const at = onRoute().wait(5);
      at.driver.hear(SHORT, 'some_closed');
      at.after(KIOSK_CHANGE_GAP_MS - 1, action);
      expect(at.screen).toBe(screen);
    }
    const at = onRoute().wait(5);
    at.driver.hear(SHORT, 'some_closed');
    at.after(KIOSK_CHANGE_GAP_MS, { kind: 'back' });
    expect(at.screen).toBe('find');
  });

  it('drops a press after another way too, when the screen says no more than before', () => {
    const at = onRoute();
    at.driver.hear(NOTHING, 'some_closed');
    at.wait(5).driver.hear(SHORT, 'some_closed');
    expect(at.after(KIOSK_CHANGE_GAP_MS - 1, { kind: 'back' }).screen).toBe('route');
  });

  it('drops no press where the visitor sees no change', () => {
    // On Find, which says nothing of closed paths.
    const find = rig({ kiosk: twoWays() }).act(OPEN).wait(5);
    find.driver.hear(SHORT, 'some_closed');
    find.after(1, key('C'));
    expect(find.typed).toBe('C');
    // And on a route, by an answer that is the same again.
    const route = onRoute();
    route.driver.hear(SHORT, 'some_closed');
    route.wait(5).driver.hear(SHORT, 'some_closed');
    route.after(1, { kind: 'back' });
    expect(route.screen).toBe('find');
  });

  it('drops a press too when only what it says of closed paths has changed', () => {
    const at = onRoute().wait(5);
    at.driver.hear(NOTHING, 'may_not_know');
    expect(at.said.at(-1)).toBe('may_not_know');
    at.after(KIOSK_CHANGE_GAP_MS - 1, { kind: 'back' });
    expect(at.screen).toBe('route');
  });

  it('does not keep "Done", the warning, the idle time or an ending from outside waiting', () => {
    const waiting = () => {
      const at = onRoute();
      at.glass.finger = true;
      at.driver.hear(BOTH, 'some_closed');
      return at;
    };
    const done = waiting().act({ kind: 'done' });
    expect(last(done)).toMatchObject([{ screen: 'rest' }, 'some_closed']);
    const ended = waiting();
    ended.driver.end();
    expect(last(ended)).toMatchObject([{ screen: 'rest' }, 'some_closed']);
    expect(ended.timers.size).toBe(0);
    const idle = waiting().wait(60);
    expect(idle.drawn.at(-1)).toMatchObject({ warning: { secondsLeft: 20 } });
    expect(idle.said.at(-1)).toBeNull();
    expect(last(idle.wait(20))).toMatchObject([{ screen: 'rest' }, 'some_closed']);
  });

  it('puts neither the idle time nor the warning off', () => {
    const at = onRoute().wait(50);
    at.driver.hear(SHORT, 'some_closed');
    at.wait(10);
    expect(at.drawn.at(-1)).toMatchObject({ changed: true, warning: { secondsLeft: 20 } });
    at.driver.hear(BOTH, 'some_closed');
    expect(at.drawn.at(-1)).toMatchObject({ route: null, warning: { secondsLeft: 20 } });
    expect(at.wait(20).screen).toBe('rest');
  });

  it('is known to the next visitor too', () => {
    const at = onRoute();
    at.driver.hear(SHORT, 'some_closed');
    const long = metres(at);
    at.act({ kind: 'done' }).act(OPEN).act(key('C')).act(CAFE);
    expect(metres(at)).toBe(long);
    expect(at.drawn.at(-1)).not.toHaveProperty('changed');
  });

  it('says that the screen may not know, and keeps the ways, for what it cannot work out', () => {
    const at = onRoute();
    at.driver.hear(SHORT, 'some_closed');
    const long = metres(at);
    at.driver.hear({ paths: null, connectors: [] } as never, 'some_closed');
    expect(at.said.at(-1)).toBe('may_not_know');
    expect(metres(at)).toBe(long);
    expect(at.faults).toEqual([]);
  });

  it('says that the screen may not know when a name is not on this map, and closes the others', () => {
    const at = onRoute();
    const { paths, connectors } = SHORT;
    at.driver.hear({ paths: [...paths, 'gone'], connectors }, 'some_closed');
    expect(at.said.at(-1)).toBe('may_not_know');
    expect(at.drawn.at(-1)).toMatchObject({ changed: true });
    at.driver.hear(SHORT, 'some_closed');
    expect(at.said.at(-1)).toBe('some_closed');
  });

  it('is heard while a message holds the sessions, and not once the map has gone', () => {
    const at = onRoute();
    at.sessions.hold();
    at.driver.end();
    at.driver.hear(SHORT, 'some_closed');
    expect(last(at)).toMatchObject([{ screen: 'rest' }, 'some_closed']);
    at.driver.dispose();
    const { length } = at.drawn;
    at.driver.hear(NOTHING, null);
    expect(at.drawn).toHaveLength(length);
  });

  it('is still there after a fault, also when it waited for a finger', () => {
    for (const finger of [false, true]) {
      const at = onRoute();
      at.glass.finger = finger;
      at.driver.hear(SHORT, 'some_closed');
      at.driver.fault();
      expect(last(at)).toMatchObject([{ screen: 'rest' }, 'some_closed']);
    }
  });

  it('draws nothing for an answer that changes nothing', () => {
    const at = onRoute();
    const { length } = at.drawn;
    at.driver.hear(NOTHING, null);
    at.wait(5);
    expect(at.drawn).toHaveLength(length);
    at.driver.hear(SHORT, 'some_closed');
    at.driver.hear(SHORT, 'some_closed');
    expect(at.drawn).toHaveLength(length + 1);
  });

  it('works each answer out once', () => {
    const withClosures = vi.fn(() => null);
    const at = rig({ kiosk: { ...twoWays(), withClosures } }).act(OPEN);
    at.driver.hear(SHORT, 'some_closed');
    at.wait(5).act(key('C'));
    expect(withClosures).toHaveBeenCalledTimes(1);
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
