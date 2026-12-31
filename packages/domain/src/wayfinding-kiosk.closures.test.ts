// What closures do to a visit at a touch kiosk (CMS-168): the rows of section 6 of
// docs/wayfinding-kiosk-closures-design.md, by the engine's interface. The times are worked out by
// hand in the header of wayfinding-closures.test-support.ts.
import {
  WayfindingKioskViewSchema,
  type WayfindingKioskAction,
  type WayfindingKioskFindView,
  type WayfindingKioskRouteView,
  type WayfindingKioskView,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  closuresMap,
  DESK,
  detourMap,
  GYM,
  ISLAND,
  landingMap,
  MIDDLE,
  studyMap,
} from './wayfinding-closures.test-support.ts';
import { prepareWayfindingKioskV2, type WayfindingKioskSettingsV2 } from './wayfinding-kiosk.ts';
import type { WayfindingClosuresV2 } from './wayfinding-route-v2.ts';
import { prepareWayfindingScreenV2, type WayfindingHeardClosures } from './wayfinding-screen-v2.ts';
import { connectorV2, pathV2, placeV2, type Metres } from './wayfinding-v2.test-support.ts';

const LINK = `https://maps.example.com/#t=${'A'.repeat(43)}`;
const SETTINGS: WayfindingKioskSettingsV2 = {
  hereRef: 'kiosk',
  facingDegrees: 90,
  categories: [],
  code: LINK,
  idleSeconds: 60,
};
const OPEN = { kind: 'open' } as const;
const BACK = { kind: 'back' } as const;
const DONE = { kind: 'done' } as const;
const place = (ref: string) => ({ kind: 'place', ref }) as const;
const avoid = (on: boolean) => ({ kind: 'avoid_steps', on }) as const;
const level = (ref: string) => ({ kind: 'level', ref }) as const;

/** A visitor at a kiosk whose player hears what is closed. */
function visitor(map: WayfindingMapV2 = closuresMap(), hereRef = SETTINGS.hereRef) {
  const made = prepareWayfindingKioskV2(map, { ...SETTINGS, hereRef });
  if (!made.ok) throw new Error(made.reason);
  let { kiosk } = made;
  let state = kiosk.rest;
  const self = {
    atMs: 1_000_000,
    get kiosk() {
      return kiosk;
    },
    get state() {
      return state;
    },
    get view(): WayfindingKioskView {
      const view = kiosk.view(state);
      WayfindingKioskViewSchema.parse(view);
      return view;
    },
    act(...actions: WayfindingKioskAction[]) {
      for (const action of actions) {
        state = kiosk.step(state, { kind: 'act', action, atMs: self.atMs });
      }
      return self;
    },
    /** A place chosen by the letters of its name. */
    choose(ref: string) {
      const keys = Array.from(ref.toUpperCase(), (key) => ({ kind: 'key', key }));
      return self.act(OPEN, ...(keys as WayfindingKioskAction[]), place(ref));
    },
    /** A touch that hits no control. */
    touch() {
      state = kiosk.step(state, { kind: 'touch', atMs: self.atMs });
      return self;
    },
    wait(seconds: number) {
      for (let n = 0; n < seconds; n += 1) {
        self.atMs += 1000;
        state = kiosk.step(state, { kind: 'tick', atMs: self.atMs });
      }
      return self;
    },
    /** The player hears that this, and nothing else, is closed. */
    closed(...paths: string[]) {
      return self.hears({ paths });
    },
    hears({ paths = [], connectors = [] }: WayfindingClosuresV2) {
      const next = kiosk.withClosures(state, { paths, connectors });
      if (next === null) throw new Error('expected a kiosk');
      ({ kiosk, state } = next);
      return self;
    },
    get find(): WayfindingKioskFindView {
      const view = self.view;
      if (view.screen !== 'find') throw new Error(`expected Find, got ${view.screen}`);
      return view;
    },
    get route(): WayfindingKioskRouteView {
      const view = self.view;
      if (view.screen !== 'route') throw new Error(`expected Route, got ${view.screen}`);
      return view;
    },
  };
  return self;
}

describe('"Avoid steps" is on, and the step-free way is closed', () => {
  it('goes by another without steps, and says that the route has changed', () => {
    const at = visitor().choose('shop').act(avoid(true));
    expect(at.route.route?.minutes).toBe(6);
    expect(at.closed('long').route).toMatchObject({
      route: { minutes: 8, stepsPage: { page: 0 } },
      avoidSteps: { on: true, action: avoid(false) },
      changed: true,
      code: `${LINK}&from=kiosk&to=shop&step-free=1`,
    });
  });

  it('stays on when none is left, with no way shown, and never goes by steps by itself', () => {
    const at = visitor().choose('shop').act(avoid(true)).closed('long', 'back');
    expect(at.route).toMatchObject({
      to: { ref: 'shop' },
      route: null,
      avoidSteps: { on: true, action: avoid(false), times: null },
      code: null,
    });
    expect(at.route).not.toHaveProperty('changed');
    // The visitor may choose the steps.
    expect(at.act(avoid(false)).route).toMatchObject({
      route: { minutes: 3 },
      avoidSteps: { on: false, action: null, times: null },
      code: `${LINK}&from=kiosk&to=shop`,
    });
  });

  it('is drawn again when a step-free way comes back', () => {
    const at = visitor().choose('shop').act(avoid(true));
    const before = at.route;
    expect(at.closed('long', 'back').closed('back').route).toEqual(before);
  });
});

describe('a place chosen by its name', () => {
  it('has no way left: no line, no code, no control, and nothing of a change', () => {
    const at = visitor().choose('shop').closed('shop');
    expect(at.route).toMatchObject({
      to: { ref: 'shop' },
      route: null,
      avoidSteps: null,
      code: null,
    });
    expect(at.route).not.toHaveProperty('changed');
    // And one again: from its first step, with nothing to say.
    at.closed();
    expect(at.route).toEqual(visitor().choose('shop').route);
  });

  it('keeps the way on foot, its level and its page when only the ways without steps are closed', () => {
    const at = visitor().choose('office').act(level('l1'), { kind: 'steps_next' });
    const before = at.route;
    expect(before).toMatchObject({
      route: { minutes: 4, stepsPage: { page: 1 } },
      avoidSteps: { times: { walkMinutes: 4, stepFreeMinutes: 8 } },
    });
    expect(at.closed('long', 'back').route).toEqual({
      ...before,
      avoidSteps: { on: false, action: null, times: null },
    });
    expect(at.route.route?.line).toBe(before.route?.line);
  });

  it('is given the new time without steps beside the way that is shown', () => {
    const at = visitor().choose('shop');
    const { line } = at.route.route ?? {};
    expect(at.route.avoidSteps?.times).toEqual({ walkMinutes: 3, stepFreeMinutes: 6 });
    expect(at.closed('long').route.avoidSteps?.times).toEqual({
      walkMinutes: 3,
      stepFreeMinutes: 8,
    });
    expect(at.route.route?.line).toBe(line);
    expect(at.route).not.toHaveProperty('changed');
    // The control goes by what is closed now.
    expect(at.act(avoid(true)).route.route?.minutes).toBe(8);
  });

  it('is shown another way from its first step when something on the way is closed', () => {
    const at = visitor().choose('office').act(level('l1'), { kind: 'steps_next' });
    // By the stairs' reference in other letters: 180 s + 36 s + 60 s by the lift.
    expect(at.hears({ connectors: ['STAIRS'] }).route).toMatchObject({
      route: {
        minutes: 5,
        levels: [{ ref: 'g', showing: true }, { ref: 'l1' }],
        stepsPage: { page: 0 },
      },
      changed: true,
    });
  });

  it('is shown another way when a path it goes only a part of is closed', () => {
    const at = visitor(closuresMap(MIDDLE), 'middle').choose('shop');
    expect(at.route.route?.minutes).toBe(2);
    expect(at.closed('hall').route).toMatchObject({ route: null, avoidSteps: null });
  });

  it('leaves the visit as it is when nothing on the screen changes', () => {
    const at = visitor().choose('shop');
    const { state } = at;
    // Neither way goes by these.
    expect(at.closed('west', 'back', 'upper').state).toBe(state);
    expect(at.closed().state).toBe(state);
  });

  it('keeps its way when a better one opens, until the visitor chooses again', () => {
    const at = visitor().closed('hall').choose('shop');
    expect(at.route).toMatchObject({ route: { minutes: 6 }, avoidSteps: { times: null } });
    const { state } = at;
    expect(at.closed().state).toBe(state);
    expect(at.act(avoid(true)).route).toMatchObject({
      route: { minutes: 6 },
      avoidSteps: { times: { walkMinutes: 3, stepFreeMinutes: 6 } },
    });
    expect(at.act(avoid(false)).route.route?.minutes).toBe(3);
  });

  it('loses a way that nobody else is given any more, though nothing on it is closed', () => {
    // The Head stands at the head of the stairs: its door is the end of 'upper'.
    const map = () => closuresMap(placeV2('head', 'l1', 'office', 'Head', [215, 1]));
    const at = visitor(map()).choose('head');
    expect(at.route).toMatchObject({ route: { minutes: 3 }, avoidSteps: { times: {} } });
    const none = { route: null, avoidSteps: null, code: null };
    expect(at.closed('upper').route).toMatchObject(none);
    expect(at.route).not.toHaveProperty('changed');
    expect(at.act(DONE).choose('head').route).toMatchObject(none);
    // The kiosk itself stands there.
    const upstairs = visitor(map(), 'head').choose('shop');
    expect(upstairs.route.route?.minutes).toBe(1);
    expect(upstairs.closed('upper').route).toMatchObject(none);
    expect(upstairs.kiosk.screen.directory.map(({ walkMinutes }) => walkMinutes)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('loses a way of no length when the path under the kiosk is closed', () => {
    const at = visitor(closuresMap(DESK), 'shop').choose('desk');
    expect(at.route.route?.minutes).toBe(1);
    expect(at.closed('west').route.route?.minutes).toBe(1);
    expect(at.closed('shop').route.route).toBeNull();
  });
});

describe('a way without steps is the quickest that is left', () => {
  it.each([
    ['no other', ['up', 'on']],
    ['a long one by steps', ['up']],
  ])('is the way on foot too, for anybody can walk it: beside %s', (_, paths) => {
    const at = visitor(landingMap())
      .act(OPEN, place('landing'))
      .closed(...paths);
    expect(at.route).toMatchObject({
      to: { ref: 'landing' },
      route: { minutes: 1, metres: 30 },
      changed: true,
      avoidSteps: { on: false, action: avoid(true), times: null },
      // A phone that is asked for a way with steps finds none, or the long one.
      code: `${LINK}&from=kiosk&to=landing&step-free=1`,
    });
    expect(at.route).not.toHaveProperty('nearest');
    // "Avoid steps" goes the same way, and goes off again.
    const { line } = at.route.route ?? {};
    expect(at.act(avoid(true)).route).toMatchObject({ route: { line }, avoidSteps: { on: true } });
    expect(at.act(avoid(false)).route).toMatchObject({
      route: { line },
      avoidSteps: { on: false, action: avoid(true) },
    });
  });
});

describe('the two times, on foot and avoiding steps', () => {
  type Points = readonly (readonly [number, number])[];
  /** Another path from the Kiosk, clear of the others. */
  const withPath = (map: WayfindingMapV2, ref: string, points: Points, stepFree = true) => {
    map.paths.features.push(pathV2('g', [[0, 0], ...points], { ref, step_free: stepFree }));
    return map;
  };
  // Round to the Gym: 158 + 94 + 150 = 402 m, 6 min. By 'west' it is 2 min.
  const ROUND: Points = [
    [-50, 150],
    [-144, 150],
    [-144, 0],
  ];
  // To a door 155 + 90 = 245 m off: 3 min.
  const YARD: Points = [
    [-150, -40],
    [-150, -130],
  ];
  const yard = (ref: string) => placeV2(ref, 'g', 'aed', ref, [-152, -130]);
  const on = (minutes: number, times: object | null) => ({
    route: { minutes },
    avoidSteps: { on: true, times },
  });

  it('are not said when the time on foot is that to another, which opened while the nearest stays', () => {
    // The Loft is half way along 'long', 180 m: 3 min.
    const loft = placeV2('loft', 'g', 'aed', 'Loft', [72, 110]);
    const map = withPath(closuresMap(GYM, loft), 'round', ROUND);
    const at = visitor(map).act(OPEN, place('gym'), avoid(true)).closed('west', 'long');
    expect(at.route).toMatchObject({ to: { ref: 'gym' }, ...on(6, null) });
    expect(at.closed('west').route).toMatchObject({ to: { ref: 'gym' }, ...on(6, null) });
    expect(at.route.avoidSteps).not.toHaveProperty('other');
    expect(at.act(avoid(false)).route).toMatchObject({
      to: { ref: 'loft' },
      route: { minutes: 3 },
    });
  });

  it('are not said when a shorter way without steps opened while the long one stays', () => {
    const map = () => withPath(closuresMap(GYM), 'round', ROUND);
    for (const at of [visitor(map()).choose('gym'), visitor(map()).act(OPEN, place('gym'))]) {
      expect(at.act(avoid(true)).closed('west').route).toMatchObject(on(6, null));
      // The 2 min on foot have no steps either.
      expect(at.closed().route).toMatchObject(on(6, null));
      expect(at.act({ kind: 'steps_next' }).closed('hall').route).toMatchObject(on(6, null));
      expect(at.act(avoid(false), avoid(true)).route).toMatchObject(on(2, null));
    }
    // Nor where the way on foot does have steps: without them it is 6 min now, not 8.
    const shop = visitor().choose('shop').act(avoid(true)).closed('long');
    expect(shop.route).toMatchObject(on(8, { walkMinutes: 3, stepFreeMinutes: 8 }));
    expect(shop.closed().route).toMatchObject(on(8, null));
    expect(shop.act(avoid(false), avoid(true)).route).toMatchObject(
      on(6, { walkMinutes: 3, stepFreeMinutes: 6 }),
    );
  });

  it('are not said when the nearest without steps is another than the nearest on foot now', () => {
    // The Cellar is by steps only. The Desk is 3 min off by the hall's steps, and 6 min without.
    const map = () => withPath(closuresMap(DESK, yard('cellar')), 'yard', YARD, false);
    const near = (...closed: string[]) =>
      visitor(map())
        .closed(...closed)
        .act(OPEN, place('desk'));
    expect(near('hall').act(avoid(true)).route).toMatchObject({
      to: { ref: 'desk' },
      ...on(6, null),
    });
    const during = near().act(avoid(true));
    expect(during.route).toMatchObject(on(6, { walkMinutes: 3, stepFreeMinutes: 6 }));
    expect(during.closed('hall').route).toMatchObject({ to: { ref: 'desk' }, ...on(6, null) });
  });

  it('are those of the way on foot that is shown, though a quicker one has opened', () => {
    // Beside the hall, by other steps: 215 m and 72 m, 4 min.
    const dip = pathV2(
      'g',
      [
        [0, 0],
        [72, -80],
        [144, 0],
      ],
      { ref: 'dip', step_free: false },
    );
    const map = closuresMap();
    map.paths.features.push(dip);
    const shop = { route: { minutes: 4 }, avoidSteps: { on: false } };
    const times = { avoidSteps: { times: { walkMinutes: 4, stepFreeMinutes: 6 } } };
    const at = visitor(map).closed('hall').choose('shop');
    for (const route of [at.route, at.closed().route]) {
      expect(route).toMatchObject(shop);
      expect(route).toMatchObject(times);
    }
  });

  it('are said of a place that stays, when the way on foot leads there too', () => {
    // The Porch is the nearest, by steps only; without steps it is the Annex. With both closed it
    // is the Desk, and it stays when the Annex opens.
    const porch = placeV2('porch', 'g', 'aed', 'Porch', [-62, 62]);
    const map = withPath(closuresMap(DESK, porch, yard('annex')), 'yard', YARD);
    withPath(map, 'porch', [[-60, 60]], false);
    const at = visitor(map).act(OPEN, place('porch'), avoid(true));
    expect(at.route.to.ref).toBe('annex');
    const desk = { to: { ref: 'desk' }, ...on(6, { walkMinutes: 3, stepFreeMinutes: 6 }) };
    expect(at.closed('porch', 'yard').route).toMatchObject(desk);
    expect(at.closed('porch').route).toMatchObject(desk);
  });
});

describe('the code of a way on foot', () => {
  it('asks a phone for a way without steps only where that is the quicker one', () => {
    // The ramp is the way on foot and without steps, as quick for both.
    const at = visitor(landingMap()).act(OPEN, place('landing')).closed('landing');
    expect(at.route).toMatchObject({
      route: { minutes: 1 },
      code: `${LINK}&from=kiosk&to=landing`,
    });
  });

  it('asks for what a phone finds now, though the way shown stays', () => {
    const at = visitor(landingMap()).act(OPEN, place('landing')).closed('landing');
    const { line } = at.route.route ?? {};
    // The Landing's own path is open again, and no way on foot leads to it: only the way without
    // steps still ends on the ramp beside it.
    at.closed('up', 'on');
    expect(at.route.route?.line).toBe(line);
    expect(at.route.code).toBe(`${LINK}&from=kiosk&to=landing&step-free=1`);
    for (const paths of [['landing'], []]) {
      expect(at.closed(...paths).route.code).toBe(`${LINK}&from=kiosk&to=landing`);
      expect(at.route.route?.line).toBe(line);
    }
  });
});

describe('a way that looks like the closed one', () => {
  it('takes its place in the visit, so that the next answer does not call it closed again', () => {
    // A second lift on the spot of the first, and no stairs: on the glass both ways are one.
    const map = closuresMap();
    map.connectors.features = ['lift', 'twin'].map((ref) =>
      connectorV2(ref, 'lift', [
        ['g', [216, 0]],
        ['l1', [216, 0]],
      ]),
    );
    const at = visitor(map).choose('office').closed('hall');
    at.hears({ paths: ['hall'], connectors: ['lift'] });
    expect(at.route.changed).toBe(true);
    at.act({ kind: 'steps_next' });
    expect(at.route).not.toHaveProperty('changed');
    const { state } = at;
    // Nobody goes by 'west'.
    expect(at.hears({ paths: ['hall', 'west'], connectors: ['lift'] }).state).toBe(state);
  });
});

describe('"This route has changed"', () => {
  const changed = () => visitor().choose('office').closed('hall');

  it.each([
    ['another level', level('l1')],
    ['more steps', { kind: 'steps_next' }],
    ['"Avoid steps"', avoid(true)],
  ] as const)('goes at %s', (_, action) => {
    const at = changed();
    expect(at.route.changed).toBe(true);
    expect(at.act(action).route).not.toHaveProperty('changed');
  });

  it('stays while the visitor chooses nothing, and while other paths are closed', () => {
    const at = changed();
    at.act(place('shop'), level('gone'), { kind: 'key', key: 'A' }).wait(10);
    expect(at.route.changed).toBe(true);
    expect(at.closed('hall', 'west').route.changed).toBe(true);
  });

  it('goes when nothing is closed any more, and the way stays', () => {
    const at = changed();
    const { route, changed: _, ...rest } = at.route;
    expect(at.closed().route).toEqual({ ...rest, route });
    expect(at.route.route?.line).toBe(route?.line);
  });
});

describe('the kiosk itself is cut off', () => {
  it('has no way to any place, and says so of the nearest too', () => {
    const at = visitor(closuresMap(MIDDLE, GYM)).closed('hall', 'long', 'back', 'west');
    expect(at.kiosk.screen.directory.map(({ walkMinutes }) => walkMinutes)).toEqual([
      null,
      null,
      null,
      null,
    ]);
    for (const ref of ['shop', 'office', 'gym']) {
      expect(at.choose(ref).route, ref).toMatchObject({
        to: { ref },
        route: null,
        avoidSteps: null,
        code: null,
      });
      at.act(DONE);
    }
  });
});

describe('the way to the nearest defibrillator is closed', () => {
  it('leads to the next when the nearest was asked for, and says which one is closed', () => {
    const at = visitor(closuresMap(GYM, DESK)).act(OPEN, place('gym'));
    expect(at.route).toMatchObject({ to: { ref: 'gym' }, route: { minutes: 2 } });
    expect(at.closed('west').route).toMatchObject({
      to: { ref: 'desk', name: { map: 'Desk' } },
      route: { minutes: 3 },
      nearest: {
        kind: 'aed',
        closed: { name: { map: 'Gym' }, level: { map: 'Ground' }, stepFree: false },
      },
      changed: true,
      code: `${LINK}&from=kiosk&to=desk`,
    });
  });

  it('is not said while that way is open, though another place is quicker to reach now', () => {
    const at = visitor(studyMap()).act(OPEN, place('gym'));
    expect(at.route).toMatchObject({ to: { ref: 'gym' }, route: { minutes: 2 } });
    const { state } = at;
    // The Study is 42 s off now, and the Gym as near as ever.
    expect(at.closed('corridor').state).toBe(state);
    expect(at.kiosk.screen.directory.map(({ ref, walkMinutes }) => [ref, walkMinutes])).toEqual([
      ['study', 1],
      ['gym', 2],
    ]);
    at.act(DONE, OPEN, place('gym'));
    expect(at.route).toMatchObject({ to: { ref: 'gym' }, route: { minutes: 2 } });
    expect(at.route).not.toHaveProperty('nearest');
    expect(at.act(avoid(true)).route.to.ref).toBe('gym');
    // With the way to the Gym closed too, the Study takes its place.
    expect(at.closed('corridor', 'west').route).toMatchObject({
      to: { ref: 'study' },
      route: { minutes: 1 },
      nearest: { closed: { name: { map: 'Gym' }, stepFree: true } },
    });
  });

  it('keeps to the one that was chosen by its name', () => {
    const at = visitor(closuresMap(GYM, DESK)).choose('gym');
    expect(at.route).toMatchObject({ to: { ref: 'gym' }, route: { minutes: 2 } });
    at.closed('west');
    expect(at.route).toMatchObject({
      to: { ref: 'gym' },
      route: null,
      avoidSteps: null,
      code: null,
    });
    expect(at.route).not.toHaveProperty('nearest');
    expect(at.route).not.toHaveProperty('changed');
  });
});

describe('the nearest of a kind, asked for as that', () => {
  const aeds = () => closuresMap(MIDDLE, GYM, DESK);
  const nearestTo = (map: WayfindingMapV2, ref = 'middle') => visitor(map).act(OPEN, place(ref));

  it('is found before the visit too, and nothing has changed for this visitor', () => {
    const at = visitor(closuresMap(GYM, DESK)).closed('west').act(OPEN);
    // The row still means the nearest with nothing closed.
    expect(at.find.list).toMatchObject({ nearest: [{ kind: 'aed', action: place('gym') }] });
    at.act(place('gym'));
    expect(at.route).toMatchObject({
      to: { ref: 'desk' },
      nearest: { closed: { name: { map: 'Gym' }, stepFree: false } },
    });
    expect(at.route).not.toHaveProperty('changed');
  });

  // On level 1: 7 min by 'long' and the stairs, and 8 min without steps.
  const WARD = placeV2('ward', 'l1', 'aed', 'Ward', [288, -2]);

  it('is not gone to under a reading visitor when a nearer one opens', () => {
    const at = nearestTo(closuresMap(MIDDLE, GYM, WARD))
      .closed('hall', 'west')
      .act(level('l1'));
    const before = at.route;
    expect(before).toMatchObject({
      to: { ref: 'ward' },
      route: { minutes: 7, levels: [{ showing: false }, { showing: true }] },
      nearest: { closed: { name: { map: 'Middle' }, stepFree: false } },
      code: `${LINK}&from=kiosk&to=ward`,
    });
    // The Gym, 2 min off, is open again. The way to the Middle is not.
    expect(at.closed('hall').route).toEqual({
      ...before,
      avoidSteps: { on: false, action: avoid(true), other: true, times: null },
    });
    // The visitor's next choice goes by what is open now.
    expect(at.act(avoid(true)).route).toMatchObject({ to: { ref: 'gym' }, route: { minutes: 2 } });
    expect(at.act(avoid(false)).route).toMatchObject({ to: { ref: 'gym' }, route: { minutes: 2 } });
  });

  it('is not said to be closed when its way is open again and the visitor is led elsewhere', () => {
    const at = nearestTo(closuresMap(GYM, DESK), 'gym').closed('west');
    const { nearest, changed, ...before } = at.route;
    expect(before.to.ref).toBe('desk');
    expect([nearest?.closed?.name, changed]).toEqual([{ map: 'Gym' }, true]);
    const now = {
      ...before,
      avoidSteps: { on: false, action: avoid(true), other: true, times: null },
    };
    expect(at.closed('upper').route).toEqual({ ...now, changed: true });
    expect(at.closed().route).toEqual(now);
    expect(at.act(BACK, place('gym')).route).toMatchObject({ to: { ref: 'gym' } });
    // The way that stayed is closed in its turn.
    at.closed('west').closed().closed('shop');
    expect(at.route).toMatchObject({ to: { ref: 'gym' }, route: { minutes: 2 } });
  });

  it('is not said to be the one shown, without steps, when it is open again', () => {
    const at = nearestTo(aeds()).act(avoid(true)).closed('west');
    const { nearest, changed, ...before } = at.route;
    expect(before).toMatchObject({ to: { ref: 'desk' }, avoidSteps: { on: true, other: true } });
    expect([nearest?.closed?.name, changed]).toEqual([{ map: 'Gym' }, true]);
    // The Gym is nearer without steps than the Desk, and the time on foot is that to the Middle.
    expect(at.closed().route).toEqual({
      ...before,
      avoidSteps: { on: true, action: avoid(false), times: null },
    });
  });

  it('is not said to be the nearest without steps when it stays by a detour and another opens', () => {
    // Round to the Gym it is 8 min. Without steps the Desk is 6 min off.
    const at = nearestTo(detourMap()).act(avoid(true)).closed('west', 'shop');
    const gym = { to: { ref: 'gym' }, route: { minutes: 8 } };
    expect(at.route).toMatchObject({ ...gym, avoidSteps: { on: true, other: true } });
    expect(at.closed('west').route).toMatchObject({ ...gym, changed: true });
    expect(at.route.avoidSteps).toEqual({ on: true, action: avoid(false), times: null });
    expect(at.route).not.toHaveProperty('nearest');
    // The next visitor is led to the Desk, and told that the way to the Gym is closed.
    expect(at.act(DONE, OPEN, place('middle'), avoid(true)).route).toMatchObject({
      to: { ref: 'desk' },
      route: { minutes: 6 },
      nearest: { closed: { name: { map: 'Gym' }, stepFree: true } },
    });
  });

  it('is left for another when its way is open but nobody else is given one there', () => {
    // The Head stands at the head of the stairs: its door is the end of 'upper'.
    const head = placeV2('head', 'l1', 'aed', 'Head', [215, 1]);
    const at = nearestTo(closuresMap(MIDDLE, head)).closed('hall');
    expect(at.route.to.ref).toBe('head');
    expect(at.closed('hall', 'upper').route).toMatchObject({
      to: { ref: 'middle' },
      route: null,
      nearest: { kind: 'aed' },
    });
  });

  it('is said to be closed when only the path at its door is closed, which no way goes along', () => {
    // The Head is at the head of the stairs, 195 s; the South is half way along 'back', 210 s.
    const head = placeV2('head', 'l1', 'aed', 'Head', [215, 1]);
    const south = placeV2('south', 'g', 'aed', 'South', [72, -182]);
    const at = nearestTo(closuresMap(head, south), 'head').closed('upper');
    expect(at.route).toMatchObject({
      to: { ref: 'south' },
      route: { minutes: 4 },
      nearest: { closed: { name: { map: 'Head' }, stepFree: false } },
    });
  });

  it('is not left for another while a way without steps gets there soon', () => {
    const at = visitor(landingMap(GYM)).act(OPEN, place('landing')).closed('up');
    // Round by the top it is 340 s, and the Gym 120 s off. Up the ramp it is 26 s.
    expect(at.route).toMatchObject({ to: { ref: 'landing' }, route: { minutes: 1 } });
    expect(at.route).not.toHaveProperty('nearest');
  });

  it('gives way without steps when its way without steps is closed, though its steps are open', () => {
    // The Annex is 404 s off by a path of its own. The Desk is 180 s off by the hall's steps, and
    // without steps 360 s by 'long' and 480 s by 'back'.
    const map = closuresMap(DESK, placeV2('annex', 'g', 'aed', 'Annex', [-22, -60]));
    const yard = [
      [0, 0],
      [-150, -40],
      [-150, -150],
      [-20, -150],
      [-20, -60],
    ] as const;
    map.paths.features.push(pathV2('g', yard, { ref: 'yard' }));
    const at = nearestTo(map, 'desk').act(avoid(true));
    expect(at.route).toMatchObject({ to: { ref: 'desk' }, route: { minutes: 6 } });
    expect(at.closed('long').route).toMatchObject({
      to: { ref: 'annex' },
      route: { minutes: 7 },
      nearest: { closed: { name: { map: 'Desk' }, stepFree: true } },
    });
  });

  it('is not said to be out of reach when not every one was asked for', () => {
    // 120 in the hall, as many as one question asks for, and the Desk behind them.
    const hall = Array.from({ length: 120 }, (_, n) =>
      placeV2(`hall-${String(n)}`, 'g', 'aed', `Hall ${String(n)}`, [20 + n * 0.8, 2]),
    );
    const none = { to: { ref: 'hall-0' }, route: null, avoidSteps: null, code: null };
    const more = nearestTo(closuresMap(...hall, DESK), 'hall-0').closed('hall');
    expect(more.route).toMatchObject(none);
    expect(more.route.nearest).toEqual({ kind: 'aed', unsure: true });
    // By its name it is found.
    expect(more.act(DONE).choose('desk').route.route?.minutes).toBe(6);
    const all = nearestTo(closuresMap(...hall), 'hall-0').closed('hall');
    expect(all.route).toMatchObject(none);
    expect(all.route.nearest).toEqual({ kind: 'aed' });
  });

  it('is not said to have no way without steps when not every one was asked for', () => {
    // Every door in the hall has steps before it. The Gym is the 120th asked for, and the Desk
    // is left.
    const hall = Array.from({ length: 119 }, (_, n) =>
      placeV2(`hall-${String(n)}`, 'g', 'aed', `Hall ${String(n)}`, [20 + n * 0.8, 2]),
    );
    const at = nearestTo(closuresMap(...hall, GYM, DESK), 'hall-0').closed('west');
    const unsure = { times: null, unsure: true };
    expect(at.route).toMatchObject({ to: { ref: 'hall-0' }, route: { minutes: 1 } });
    expect(at.route.avoidSteps).toEqual({ on: false, action: null, ...unsure });
    // Somebody who was led to the Gym without steps is told the same.
    at.closed().act(avoid(true));
    expect(at.route).toMatchObject({ to: { ref: 'gym' }, route: { minutes: 2 } });
    expect(at.closed('west').route).toMatchObject({ to: { ref: 'gym' }, route: null, code: null });
    expect(at.route.avoidSteps).toEqual({ on: true, action: avoid(false), ...unsure });
    // One that was chosen from the list was asked for itself.
    const emergency = { kind: 'group', group: { by: 'emergency' } } as const;
    at.act(DONE, OPEN, emergency, place('hall-0'));
    expect(at.route.avoidSteps).toEqual({ on: false, action: null, times: null });
    // It is the same while nothing is closed.
    const more = placeV2('hall-119', 'g', 'aed', 'Hall 119', [116, 2]);
    const open = nearestTo(closuresMap(...hall, more, DESK), 'hall-0');
    expect(open.route.avoidSteps).toEqual({ on: false, action: null, ...unsure });
    const all = nearestTo(closuresMap(...hall, GYM), 'hall-0').closed('west');
    expect(all.route.avoidSteps).toEqual({ on: false, action: null, times: null });
  });

  it('is judged without steps while the visitor avoids them, and is still said to be another', () => {
    const at = nearestTo(aeds());
    expect(at.route).toMatchObject({ to: { ref: 'middle' }, avoidSteps: { other: true } });
    expect(at.act(avoid(true)).route).toMatchObject({
      to: { ref: 'gym' },
      route: { minutes: 2 },
      avoidSteps: { on: true, other: true },
    });
    expect(at.route).not.toHaveProperty('nearest');
    expect(at.closed('west').route).toMatchObject({
      to: { ref: 'desk' },
      route: { minutes: 6 },
      changed: true,
      nearest: {
        kind: 'aed',
        closed: { name: { map: 'Gym' }, level: { map: 'Ground' }, stepFree: true },
      },
      // The Gym is only the nearest without steps: the Middle is nearer, and open.
      avoidSteps: { on: true, action: avoid(false), other: true },
      code: `${LINK}&from=kiosk&to=desk&step-free=1`,
    });
    // On foot the nearest is as open as it was.
    expect(at.act(avoid(false)).route).toMatchObject({
      to: { ref: 'middle' },
      route: { minutes: 1 },
      avoidSteps: { on: false, other: true },
    });
    expect(at.route).not.toHaveProperty('nearest');
  });

  it('says on foot that it is closed, and still that "Avoid steps" goes to another', () => {
    const map = aeds();
    map.places.features.push(placeV2('attic', 'g', 'aed', 'Attic', [-60, 62]));
    // Up steps of their own, 85 m from the kiosk: 71 s.
    const steps = [
      [0, 0],
      [-60, 60],
    ] as const;
    map.paths.features.push(pathV2('g', steps, { step_free: false }));
    expect(nearestTo(map).closed('hall').route).toMatchObject({
      to: { ref: 'attic' },
      route: { minutes: 1 },
      nearest: { closed: { name: { map: 'Middle' }, stepFree: false } },
      avoidSteps: { on: false, other: true, times: null },
    });
  });

  it('is no other place without steps when it is the nearest of all, whatever is closed', () => {
    // The Desk is the nearest, 180 s on foot, and without steps. The Attic is up steps of its own,
    // 183 s: less than the 360 s to the Desk once the hall is closed.
    const map = closuresMap(DESK, placeV2('attic', 'g', 'aed', 'Attic', [-160, 152]));
    const hill = [
      [0, 0],
      [-160, 150],
    ] as const;
    map.paths.features.push(pathV2('g', hill, { step_free: false }));
    const at = nearestTo(map, 'desk').closed('hall');
    expect(at.route).toMatchObject({
      to: { ref: 'attic' },
      nearest: { closed: { name: { map: 'Desk' }, stepFree: false } },
      avoidSteps: { on: false, other: true },
    });
    at.act(avoid(true));
    expect(at.route).toMatchObject({
      to: { ref: 'desk' },
      route: { minutes: 6 },
      avoidSteps: { on: true },
    });
    expect(at.route.avoidSteps).not.toHaveProperty('other');
    expect(at.route).not.toHaveProperty('nearest');
  });

  it('is still said to be another without steps when the way on foot is closed', () => {
    // The Middle is the nearest, and the Gym the nearest without steps.
    const at = nearestTo(closuresMap(MIDDLE, GYM)).act(avoid(true));
    const before = at.route;
    expect(before).toMatchObject({ to: { ref: 'gym' }, avoidSteps: { on: true, other: true } });
    expect(at.closed('hall').route).toEqual({
      ...before,
      avoidSteps: { ...before.avoidSteps, times: null },
    });
  });

  it('keeps the way without steps to one that cannot be reached on foot any more', () => {
    // The Booth's door is on a lane with steps, 1 m nearer than 'west', which stands in for it.
    const map = closuresMap(MIDDLE, placeV2('booth', 'g', 'aed', 'Booth', [-72, 2.5]));
    const lane = (ref: string, from: Metres, to: Metres) =>
      map.paths.features.push(pathV2('g', [from, to], { ref, step_free: false }));
    lane('ramp', [0, 0], [-4, 4]);
    lane('lane', [-4, 4], [-100, 4]);
    const at = nearestTo(map).act(avoid(true));
    const before = at.route;
    expect(before).toMatchObject({ to: { ref: 'booth' }, route: { minutes: 1 } });
    // Nobody can get to the lane, and nobody to the Middle: on foot there is no way to either.
    const { route } = at.closed('hall', 'ramp');
    expect(route).toMatchObject({ to: { ref: 'booth' }, avoidSteps: { on: true, times: null } });
    expect(route.route).toEqual(before.route);
    expect(route).not.toHaveProperty('nearest');
  });

  it('has no way at all: its name is said, and that none of its kind can be reached', () => {
    const at = nearestTo(aeds()).act(avoid(true));
    at.closed('hall', 'long', 'back', 'west');
    expect(at.route).toMatchObject({
      to: { ref: 'middle' },
      route: null,
      nearest: { kind: 'aed' },
      avoidSteps: null,
      code: null,
    });
    expect(at.route.nearest).not.toHaveProperty('closed');
    expect(at.route).not.toHaveProperty('changed');
    // The visitor still avoids steps when there is a way again.
    expect(at.closed('west').route).toMatchObject({
      to: { ref: 'desk' },
      route: { minutes: 6 },
      avoidSteps: { on: true },
    });
  });

  it('keeps the way on foot when none can be reached without steps', () => {
    const at = nearestTo(closuresMap(MIDDLE, GYM));
    const before = at.route;
    expect(at.closed('west').route).toEqual({
      ...before,
      avoidSteps: { on: false, action: null, times: null },
    });
  });

  it('shows no way when none can be reached without steps and the visitor avoids them', () => {
    const at = nearestTo(closuresMap(MIDDLE, GYM)).act(avoid(true)).closed('west');
    expect(at.route).toMatchObject({
      to: { ref: 'gym' },
      route: null,
      avoidSteps: { on: true, action: avoid(false), times: null },
      code: null,
    });
    expect(at.route.avoidSteps).not.toHaveProperty('other');
    // One can be reached by steps.
    expect(at.route).not.toHaveProperty('nearest');
    expect(at.act(avoid(false)).route).toMatchObject({
      to: { ref: 'middle' },
      route: { minutes: 1 },
    });
  });

  it('is the nearest first aid as well', () => {
    const aid = placeV2('aid', 'g', 'first_aid', 'Aid room', [-144, 2]);
    const next = placeV2('nurse', 'l1', 'first_aid', 'Nurse', [288, -2]);
    const at = visitor(closuresMap(aid, next)).act(OPEN, place('aid')).closed('west');
    expect(at.route).toMatchObject({
      to: { ref: 'nurse' },
      nearest: { kind: 'first_aid', closed: { name: { map: 'Aid room' } } },
    });
  });
});

describe('what a closure leaves as it is', () => {
  it('leaves Find: the letters, the group, the rows, the page', () => {
    const at = visitor(closuresMap(GYM, DESK));
    const finds = [
      [OPEN],
      [OPEN, { kind: 'list_next' }],
      [OPEN, { kind: 'key', key: 'S' }],
      [OPEN, { kind: 'group', group: { by: 'emergency' } }],
    ] as const;
    for (const actions of finds) {
      const { state } = at.act(...actions);
      expect(at.closed('west').state).toBe(state);
      const [view, open] = [at.find, at.closed().find];
      expect(view).toEqual(open);
      expect(view.list.rows).toBe(open.list.rows);
      at.act(DONE);
    }
  });

  it('leaves the row of a kind that nothing reaches with nothing closed', () => {
    const at = visitor(closuresMap(ISLAND)).act(OPEN);
    const nearest = [{ kind: 'aed', action: null }];
    expect(at.find.list).toMatchObject({ nearest });
    expect(at.closed('west').find.list).toMatchObject({ nearest });
  });

  it('goes back to the list a route was chosen from, and to a place of it', () => {
    const at = visitor().act(OPEN, { kind: 'key', key: 'S' });
    const { list } = at.find;
    at.act(place('shop')).closed('hall').act(BACK);
    expect(at.find.list).toBe(list);
    expect(at.act(place('shop')).route.route?.minutes).toBe(6);
  });

  it('gives a session the same map object, and the resting view the new directory', () => {
    const at = visitor();
    const open = at.view.map;
    at.closed('hall');
    const { map } = at.view;
    expect(map).not.toBe(open);
    expect(map.directory.map(({ ref, walkMinutes }) => [ref, walkMinutes])).toEqual([
      ['office', 7],
      ['shop', 6],
    ]);
    expect(map.levels).toBe(open.levels);
    expect(map.here).toBe(open.here);
    const round = prepareWayfindingScreenV2(closuresMap(), SETTINGS, {
      paths: ['hall'],
      connectors: [],
    });
    expect(round).toEqual({ ok: true, view: map });
    expect(at.kiosk.screen).toBe(map);
    expect(at.choose('shop').view.map).toBe(open);
    expect(at.closed('long').view.map).toBe(open);
    expect(at.closed().act(DONE).view.map).toBe(open);
  });

  it('gives back the same resting view when no row of the directory changes', () => {
    const at = visitor();
    const open = at.view.map;
    // Nobody goes by 'island'.
    expect(at.closed('island').view.map).toBe(open);
    const round = at.closed('hall').view.map;
    expect(at.closed('hall', 'island').view.map).toBe(round);
    expect(at.closed('island').view.map).toBe(open);
    expect(at.closed().view.map).toBe(open);
  });

  it('gives back this very kiosk and state when the same is closed as before', () => {
    const at = visitor();
    for (const [closed, again] of [
      [
        { paths: [], connectors: [] },
        { paths: ['gone'], connectors: [] },
      ],
      [
        { paths: ['hall', 'back'], connectors: ['lift'] },
        { paths: new Set(['BACK', 'hall', 'gone']), connectors: ['lift', 'lift'] },
      ],
    ] as const) {
      const { kiosk, state } = at.hears(closed).choose('shop');
      expect(kiosk.withClosures(state, again)).toEqual({ kiosk, state });
      expect(at.hears(again).kiosk).toBe(kiosk);
      expect(at.state).toBe(state);
      at.act(DONE);
    }
    // One more, one less and another each make a kiosk of their own.
    for (const paths of [['hall', 'back', 'long'], ['hall'], ['hall', 'long']]) {
      const { kiosk } = at;
      expect(at.closed(...paths).kiosk).not.toBe(kiosk);
    }
  });

  it('gives a state that is frozen whole, as every other', () => {
    const { state } = visitor().choose('shop').closed('hall');
    const thawed = (value: unknown): unknown[] =>
      typeof value !== 'object' || value === null
        ? []
        : [...(Object.isFrozen(value) ? [] : [value]), ...Object.values(value).flatMap(thawed)];
    expect(state).toMatchObject({ screen: 'open', route: { changed: true } });
    expect(thawed(state)).toEqual([]);
  });

  it('is no touch: the warning comes as long after the last one as without it', () => {
    const at = visitor().choose('shop').wait(30).closed('hall').wait(29);
    expect(at.route.warning).toBeNull();
    expect(at.wait(1).route).toMatchObject({ changed: true, warning: { secondsLeft: 20 } });
    // Nor does it move the ten minutes that touches on no control may add up to.
    const other = visitor().choose('shop').wait(30).closed('hall');
    for (let n = 0; n < 19; n += 1) other.wait(30).touch();
    expect(other.route.warning).toMatchObject({ secondsLeft: 20 });
  });

  it('moves no clock, and ends no visit', () => {
    const at = visitor().choose('shop').wait(65);
    expect(at.route.warning?.secondsLeft).toBe(15);
    expect(at.closed('hall').route).toMatchObject({ changed: true, warning: { secondsLeft: 15 } });
    expect(at.wait(14).route.warning?.secondsLeft).toBe(1);
    expect(at.wait(1).state).toBe(at.kiosk.rest);
    expect(at.closed('long').state).toBe(at.kiosk.rest);
  });

  it('leaves the kiosk it was asked of as it was', () => {
    const at = visitor();
    const { kiosk } = at;
    at.closed('hall');
    const open = kiosk.step(kiosk.rest, { kind: 'act', action: OPEN, atMs: 0 });
    const key = { kind: 'key', key: 'S' } as const;
    const found = kiosk.step(open, { kind: 'act', action: key, atMs: 0 });
    const view = kiosk.view(kiosk.step(found, { kind: 'act', action: place('shop'), atMs: 0 }));
    expect(view).toMatchObject({ route: { minutes: 3 } });
  });

  it('holds what was closed, whatever becomes of the lists', () => {
    const paths = ['hall'];
    const at = visitor().hears({ paths });
    paths.pop();
    expect(at.choose('shop').route.route?.minutes).toBe(6);
  });
});

describe('closures that cannot be worked out', () => {
  it.each([
    ['a word', { paths: 'hall', connectors: [] }],
    ['a list of numbers', { paths: [], connectors: [7] }],
    ['no object', null],
    ['no list', {}],
    ['one list only', { paths: ['hall'] }],
    ['a list that is not there', { paths: undefined, connectors: ['lift'] }],
    ['a list on its own', ['hall']],
    ['a map that the answer lacks', undefined],
  ])('give no kiosk, and leave this one to be used: %s', (_, closed) => {
    const at = visitor().closed('hall').choose('shop');
    const { kiosk, state } = at;
    expect(kiosk.withClosures(state, closed as unknown as WayfindingHeardClosures)).toBeNull();
    expect(at.act(BACK, place('shop')).route.route?.minutes).toBe(6);
  });
});

describe('an answer that names something this map does not have', () => {
  it.each([
    [false, 'nothing', {}],
    [false, 'a path and a lift it has', { paths: ['hall'], connectors: ['lift'] }],
    [false, 'one it has, in capitals', { paths: ['HALL'] }],
    [true, 'a path it lacks', { paths: ['hall', 'gone'] }],
    [true, 'a lift it lacks', { connectors: ['gone'] }],
    [true, 'a lift among the paths', { paths: ['lift'] }],
  ])('is told: %s for %s', (lacks, _, closed) => {
    const { kiosk } = visitor();
    const heard = { paths: [], connectors: [], ...closed };
    expect(kiosk.lacks(heard)).toBe(lacks);
    // Whatever is closed already.
    expect(kiosk.withClosures(kiosk.rest, heard)?.kiosk.lacks(heard)).toBe(lacks);
  });
});
