import type { WayfindingMapV2 } from '@tinnox/contracts';
import { CheckedWayfindingMap, findWayfindingRouteV2 } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import {
  formatAge,
  formatClearance,
  formatMetres,
  INITIAL_SESSION,
  isArrival,
  noRouteWords,
  parseHeightText,
  reduceSession,
  SESSION_LIMITS,
  viewSession,
  type SessionEvent,
  type SessionState,
} from './session.ts';
import {
  at,
  checkedOf,
  devChecked,
  fixAt,
  lineSite,
  mapOf,
  metresBetween,
  place,
  refOf,
  road,
  shoppingCentre,
} from './site.test-support.ts';

function run(events: readonly SessionEvent[], from: SessionState = INITIAL_SESSION): SessionState {
  return events.reduce(reduceSession, from);
}

/** A checked map and the events that name its places. */
function world(map: WayfindingMapV2 | CheckedWayfindingMap) {
  const checked = CheckedWayfindingMap.is(map) ? map : checkedOf(map);
  return {
    checked,
    load: { type: 'map_loaded', checked } satisfies SessionEvent,
    to: (name: string): SessionEvent => ({
      type: 'destination_chosen',
      ref: refOf(checked, name),
    }),
    from: (name: string): SessionEvent => ({
      type: 'start_chosen',
      start: { kind: 'place', ref: refOf(checked, name) },
    }),
  };
}

// A map of roads alone opens on the vehicle, which needs a height under any low road.
const HEIGHT: SessionEvent = { type: 'height_set', heightM: 3.5 };
const GPS: SessionEvent = { type: 'start_chosen', start: { kind: 'gps' } };
const track: SessionEvent = { type: 'tracking_requested' };
const fix = (east: number, north: number, time = 0, accuracyM = 5): SessionEvent => ({
  type: 'fix_received',
  fix: fixAt(east, north, time, accuracyM),
});

const DEV = world(devChecked());
const KIOSK_LINE = () => lineSite({ places: [place('Kiosk', 'kiosk', at(100, 5))] });

describe('before and after the map loads', () => {
  it('says it is loading, then asks where the person is, or where they are going', () => {
    expect(viewSession(INITIAL_SESSION, 0).status).toBe('Loading the map…');
    expect(viewSession(INITIAL_SESSION, 0).routeLength).toBeNull();
    // The development map has one kiosk: the start is chosen already.
    expect(viewSession(run([DEV.load]), 0)).toMatchObject({
      status: 'Choose where you are going.',
      statusDetail: null,
      steps: [],
      marker: null,
      destinationName: null,
      startName: 'Driver Kiosk',
    });
    expect(viewSession(run([world(lineSite()).load]), 0).status).toBe(
      'Choose where you are, then where you are going.',
    );
  });

  it('says the map cannot be shown when it failed, instead of loading for ever', () => {
    const failed = run([{ type: 'map_failed' }]);
    expect(viewSession(failed, 0)).toMatchObject({
      status: 'The map cannot be shown.',
      statusDetail: 'See the list below.',
      steps: [],
    });
    // A map that did load stays.
    const loaded = run([DEV.load, { type: 'map_failed' }]);
    expect(viewSession(loaded, 0).status).toBe('Choose where you are going.');
  });

  it('takes the kiosk as the start only when the map has exactly one', () => {
    const two = world(
      lineSite({
        places: [place('Kiosk A', 'kiosk', at(50, 5)), place('Kiosk B', 'kiosk', at(150, 5))],
      }),
    );
    expect(run([DEV.load]).site?.kiosk?.name).toBe('Driver Kiosk');
    expect(run([DEV.load]).start).toEqual({
      kind: 'place',
      ref: refOf(DEV.checked, 'Driver Kiosk'),
    });
    expect(run([two.load]).site?.kiosk).toBeNull();
    expect(run([two.load]).start).toBeNull();
    expect(run([world(lineSite()).load]).site?.kiosk).toBeNull();
  });

  it('ignores a destination or start that is not on the map, and a kiosk as a destination', () => {
    const loaded = run([DEV.load]);
    expect(reduceSession(loaded, { type: 'destination_chosen', ref: 'nowhere' })).toBe(loaded);
    expect(reduceSession(loaded, DEV.to('Driver Kiosk'))).toBe(loaded);
    expect(
      reduceSession(loaded, { type: 'start_chosen', start: { kind: 'place', ref: 'x' } }),
    ).toBe(loaded);
    expect(reduceSession(INITIAL_SESSION, DEV.to('Dock 1'))).toBe(INITIAL_SESSION);
    // A start may be a kiosk, and a reference is found whatever capitals it was written in.
    const upper = reduceSession(loaded, {
      type: 'destination_chosen',
      ref: refOf(DEV.checked, 'Dock 1').toUpperCase(),
    });
    expect(upper.destinationRef).toBe(refOf(DEV.checked, 'Dock 1'));
  });

  it('opens a map of roads alone on the vehicle, and a map with paths to walk on walking', () => {
    expect(run([DEV.load]).mode).toBe('vehicle');
    expect(run([world(shoppingCentre()).load]).mode).toBe('walk');
  });
});

describe('a route from a place, with no position', () => {
  it('starts the route at the one kiosk, from its place, and says so', () => {
    const map = world(KIOSK_LINE());
    const state = run([map.load, HEIGHT, map.to('East Dock')]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'place', offMap: false });
    if (state.plan.kind !== 'route') throw new Error('expected a route');
    expect(state.plan.route.lengthM).toBeCloseTo(100, 0);
    const view = viewSession(state, 0);
    expect(view.status).toBe('Route to East Dock');
    expect(view.routeLength).toBe('100 m');
    expect(view.statusDetail).toBe('From Kiosk.');
    expect(view.steps.length).toBeGreaterThanOrEqual(2);
    expect(view.drawing.routeLines).toHaveLength(1);
    expect(view.destinationName).toBe('East Dock');
  });

  it('starts at the kiosk of the development map', () => {
    const view = viewSession(run([DEV.load, HEIGHT, DEV.to('Dock 1')]), 0);
    expect(view.status).toBe('Route to Dock 1');
    expect(view.routeLength).toMatch(/^\d+ m$/);
    expect(view.statusDetail).toMatch(/^From Driver Kiosk\./);
  });

  it('starts at the place the person chose', () => {
    const map = world(KIOSK_LINE());
    const state = run([map.load, HEIGHT, map.from('West Dock'), map.to('East Dock')]);
    expect(viewSession(state, 0)).toMatchObject({
      routeLength: '200 m',
      statusDetail: 'From West Dock.',
      startName: 'West Dock',
    });
  });

  it.each([
    ['no kiosk', lineSite()],
    [
      'two kiosks',
      lineSite({
        places: [place('Kiosk A', 'kiosk', at(50, 5)), place('Kiosk B', 'kiosk', at(150, 5))],
      }),
    ],
  ])('with %s, draws no route and asks where the person is', (_case, source) => {
    const map = world(source);
    const state = run([map.load, HEIGHT, map.to('East Dock')]);
    expect(state.plan).toEqual({ kind: 'needs_start' });
    const view = viewSession(state, 0);
    expect(view.steps).toEqual([]);
    expect(view.status).toBe('Route to East Dock');
    expect(view.statusDetail).toBe('Choose where you are.');
  });

  it('says there is no route, and why in plain words, and draws none', () => {
    // One-way west to east; the kiosk is east of West Dock.
    const map = world(lineSite({ oneway: true, places: [place('Kiosk', 'kiosk', at(150, 5))] }));
    const view = viewSession(run([map.load, HEIGHT, map.to('West Dock')]), 0);
    expect(view.status).toBe('No route to West Dock');
    expect(view.statusDetail).toBe(
      'There is no way for a vehicle 3.5 m high between Kiosk and West Dock. Check the height, or choose Walking.',
    );
    expect(view.steps).toEqual([]);
    expect(view.drawing.routeLines).toEqual([]);
  });

  it('needs the height of a vehicle before it routes, and never guesses one', () => {
    const map = world(KIOSK_LINE());
    const state = run([map.load, map.to('East Dock')]);
    expect(state.plan).toEqual({ kind: 'needs_height' });
    expect(viewSession(state, 0).statusDetail).toBe(
      'Enter the height of your vehicle in metres, to find roads it fits under.',
    );
    expect(run([{ type: 'height_set', heightM: 3.5 }], state).plan.kind).toBe('route');
    // Not a height: no number, nothing, or one that no vehicle has.
    for (const bad of [null, 0, -2, Number.NaN, Number.POSITIVE_INFINITY, 1000]) {
      expect(run([{ type: 'height_set', heightM: bad }], state).plan).toEqual({
        kind: 'needs_height',
      });
    }
  });

  it('reads a height as typed', () => {
    expect(parseHeightText('4.2')).toBe(4.2);
    expect(parseHeightText(' 4,25 ')).toBe(4.25);
    expect(parseHeightText('.5')).toBe(0.5);
    // Whether it is a height a vehicle has is for the reducer: 0.42 is read, then refused.
    expect(parseHeightText('0.42')).toBe(0.42);
    for (const text of ['', ' ', 'abc', '4.2m', '1e1', '-3', '0', '4.2.1', '100', '4,2,1']) {
      expect(parseHeightText(text), text).toBeNull();
    }
  });
});

describe('following the position', () => {
  it('routes from each fix and shows the length', () => {
    const map = world(KIOSK_LINE());
    const state = run([map.load, HEIGHT, GPS, map.to('East Dock'), track, fix(50, 0, 1000)]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'position', offMap: false });
    if (state.plan.kind !== 'route') throw new Error('expected a route');
    expect(state.plan.route.lengthM).toBeCloseTo(150, 0);
    const view = viewSession(state, 3000);
    expect(view.status).toBe('Route to East Dock');
    expect(view.routeLength).toBe('150 m');
    expect(view.statusDetail).toBeNull();
    expect(view.marker).toMatchObject({ accuracyM: 5, stale: false });
    expect(view.positionDetail).toBe('Accuracy 5 m · last fix 2 s ago');
    expect(view.positionAlert).toBeNull();

    // The length changes with the fix; the announced status does not.
    const nearer = viewSession(reduceSession(state, fix(120, 0, 4000)), 4000);
    expect(nearer.status).toBe('Route to East Dock');
    expect(nearer.routeLength).toBe('80 m');
  });

  it('asks the GPS start for the position, and starts at the kiosk meanwhile when there is one', () => {
    const map = world(KIOSK_LINE());
    const kiosk = run([map.load, HEIGHT, GPS, map.to('East Dock')]);
    expect(kiosk.plan).toMatchObject({ kind: 'route', from: 'kiosk', offMap: false });
    expect(viewSession(kiosk, 0).statusDetail).toBe(
      'From Kiosk. Tap “Show my position” to follow it from where you are.',
    );
    expect(viewSession(reduceSession(kiosk, track), 0).statusDetail).toBe(
      'From Kiosk. Waiting for your position.',
    );
    const none = world(lineSite());
    const lonely = run([none.load, HEIGHT, GPS, none.to('East Dock')]);
    expect(lonely.plan).toEqual({ kind: 'needs_position' });
    expect(viewSession(lonely, 0).statusDetail).toBe(
      'Tap “Show my position” to start the route from where you are.',
    );
    expect(viewSession(reduceSession(lonely, track), 0)).toMatchObject({
      statusDetail: 'Waiting for your position.',
      positionAlert: 'Finding your position…',
      positionDetail: null,
      marker: null,
    });
  });

  it('works out the route when a fix came before the map', () => {
    const map = world(lineSite());
    const state = run([track, fix(50, 0), map.load, HEIGHT, GPS, map.to('East Dock')]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'position' });
  });

  it('says in words where the dot is, by the nearest place, and how exact that is', () => {
    const map = world(KIOSK_LINE());
    const near = (...fixes: SessionEvent[]) =>
      viewSession(run([map.load, HEIGHT, track, ...fixes]), 0).positionNear;
    expect(near(fix(88, 5))).toEqual([
      { kind: 'text', text: 'Your position is about 12 m from ' },
      { kind: 'name', text: 'Kiosk' },
      { kind: 'text', text: ', give or take 5 m.' },
    ]);
    // Within the accuracy a distance would say more than is known.
    expect(near(fix(96, 5))?.[0]).toEqual({ kind: 'text', text: 'Your position is at or near ' });
    expect(near(fix(88, 5, 0, 12))?.[0]?.text).toBe('Your position is at or near ');
    // The nearest of two, and it follows the dot.
    expect(near(fix(88, 5), fix(10, 0))?.[1]?.text).not.toBe('Kiosk');
  });

  it('says nothing of where the dot is when it is not known well, or by nothing near', () => {
    const map = world(KIOSK_LINE());
    const state = run([map.load, HEIGHT, track, fix(88, 5)]);
    const near = (event: SessionEvent) => viewSession(reduceSession(state, event), 0).positionNear;
    expect(near(fix(88, 5, 0, 30))).not.toBeNull();
    // One weak fix after a good one does not take the words away; weak ones for longer do.
    expect(near(fix(88, 5, 1000, 31))?.[2]?.text).toContain('give or take 5 m');
    expect(near(fix(88, 5, SESSION_LIMITS.keepBetterFixMs + 1, 31))).toBeNull();
    expect(near(fix(60, 0))).toBeNull();
    expect(near({ type: 'position_failed', reason: 'denied' })).toBeNull();
    expect(viewSession(state, SESSION_LIMITS.staleAfterMs + 1).positionNear).toBeNull();
    expect(viewSession(run([map.load, HEIGHT]), 0).positionNear).toBeNull();
  });

  it('says no position that is too old or indoors, of the fix it says and of the newest', () => {
    const map = world(KIOSK_LINE());
    // A good one, then weak ones while walking away, then none.
    const old = run([
      map.load,
      HEIGHT,
      track,
      fix(88, 5),
      fix(80, 5, 3000, 32),
      fix(70, 5, 5000, 32),
    ]);
    expect(viewSession(old, 10_000).positionNear?.[2]?.text).toContain('give or take 5 m');
    expect(viewSession(old, 10_001).positionNear).toBeNull();

    const { places } = shoppingCentre().map;
    const dock = places.features.find(({ properties }) => properties.name === 'Loading Dock');
    const [lon = 0, lat = 0] = dock?.geometry.coordinates ?? [];
    const outside = (accuracyM: number, at: number): SessionEvent => ({
      type: 'fix_received',
      fix: { lon, lat, accuracyM, at },
    });
    // 22 m to the south, through the centre's wall.
    const inside = (accuracyM: number, at: number): SessionEvent => ({
      type: 'fix_received',
      fix: { lon, lat: lat - 0.0002, accuracyM, at },
    });
    const nearDock = (...fixes: SessionEvent[]) =>
      viewSession(
        run([
          { type: 'map_loaded', checked: shoppingCentre() },
          { type: 'level_shown', ref: 'outside' },
          track,
          ...fixes,
        ]),
        1000,
      ).positionNear;
    expect(nearDock(outside(5, 0), outside(32, 1000))?.[1]?.text).toBe('Loading Dock');
    expect(nearDock(inside(5, 0), outside(32, 1000))).toBeNull();
    expect(nearDock(outside(5, 0), inside(32, 1000))).toBeNull();
  });

  it('never says that the position is on a level: GPS does not know it', () => {
    const { places } = shoppingCentre().map;
    const gate = places.features.find(({ properties }) => properties.name === 'Main Gate');
    const [lon = 0, lat = 0] = gate?.geometry.coordinates ?? [];
    const state = run([
      { type: 'map_loaded', checked: shoppingCentre() },
      { type: 'level_shown', ref: 'outside' },
      track,
      { type: 'fix_received', fix: { lon, lat, accuracyM: 5, at: 0 } },
    ]);
    expect(
      viewSession(state, 0)
        .positionNear?.map(({ text }) => text)
        .join(''),
    ).toBe(
      'Your position is at or near Main Gate, give or take 5 m. GPS does not show which level you are on.',
    );
    // On another level the dot is not drawn, and nothing is said of it.
    const inside = reduceSession(state, { type: 'level_shown', ref: 'g' });
    expect(viewSession(inside, 0).marker).toBeNull();
    expect(viewSession(inside, 0).positionNear).toBeNull();
    // With no map there is no dot and no level on screen: the words are all there is.
    expect(viewSession(inside, 0, false).positionNear).toEqual(viewSession(state, 0).positionNear);
  });

  it('says "No route to <place>" and never guesses one', () => {
    // On the one-way road, past West Dock: the only way there is against the arrows.
    const map = world(lineSite({ oneway: true, places: [place('Kiosk', 'kiosk', at(10, 5))] }));
    const state = run([map.load, HEIGHT, GPS, map.to('West Dock'), track, fix(150, 0)]);
    expect(state.plan).toMatchObject({ kind: 'no_route', from: 'position', offMap: false });
    const view = viewSession(state, 0);
    expect(view.status).toBe('No route to West Dock');
    expect(view.statusDetail).toMatch(/^There is no way for a vehicle 3.5 m high/);
    expect(view.steps).toEqual([]);
  });

  it('off every path, says so and falls back to the one kiosk', () => {
    const state = run([DEV.load, HEIGHT, GPS, DEV.to('Dock 1'), track, fix(0, 500)]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'kiosk', offMap: true });
    const view = viewSession(state, 0);
    expect(view.status).toBe('No road or path you can use is near you.');
    expect(view.statusDetail).toMatch(/^Showing the route from Driver Kiosk to Dock 1: \d+ m\.$/);
    expect(view.routeLength).toBeNull();
    expect(view.drawing.routeLines.length).toBeGreaterThan(0);
    expect(view.marker).not.toBeNull();
  });

  it('off every path with no single kiosk, says so and draws no route', () => {
    const map = world(lineSite());
    const state = run([map.load, HEIGHT, GPS, map.to('East Dock'), track, fix(100, 100)]);
    expect(state.plan).toEqual({ kind: 'off_map' });
    expect(viewSession(state, 0)).toMatchObject({
      status: 'No road or path you can use is near you.',
      statusDetail: 'No route to East Dock from here.',
      steps: [],
    });
  });

  it('counts a fix as on the map within its own accuracy radius (the route finder rule)', () => {
    const map = world(lineSite());
    const state = run([map.load, HEIGHT, GPS, map.to('East Dock'), track, fix(100, 40, 0, 45)]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'position' });
  });

  it('says "You have arrived: <place>" within 20 m', () => {
    const map = world(lineSite());
    const base = [map.load, HEIGHT, GPS, map.to('East Dock'), track] as const;
    const near = run([...base, fix(185, 0)]);
    expect(near.plan).toEqual({ kind: 'arrived' });
    expect(viewSession(near, 0)).toMatchObject({
      status: 'You have arrived: East Dock',
      arrived: true,
      steps: [],
    });
    // Held until the fix is clearly away: 30 m out still arrived, 45 m out a route again.
    const backing = reduceSession(near, fix(170, 0));
    expect(backing.plan).toEqual({ kind: 'arrived' });
    const far = reduceSession(backing, fix(155, 0));
    expect(far.plan.kind).toBe('route');
    expect(viewSession(far, 0).arrived).toBe(false);
  });

  it('decides arrival at exactly 20 m in, and leaves it at exactly 40 m out', () => {
    const never = () => Number.POSITIVE_INFINITY;
    const at20 = () => 20;
    expect(isArrival({ straightM: 20, byRouteM: at20 }, false)).toBe(true);
    expect(isArrival({ straightM: 20.01, byRouteM: at20 }, false)).toBe(false);
    expect(isArrival({ straightM: 20, byRouteM: () => 20.01 }, false)).toBe(false);
    expect(isArrival({ straightM: 5, byRouteM: never }, false)).toBe(false);
    expect(isArrival({ straightM: 40, byRouteM: never }, true)).toBe(true);
    expect(isArrival({ straightM: 40.01, byRouteM: never }, true)).toBe(false);
    expect(SESSION_LIMITS.leaveArrivalM).toBe(40);
  });

  it('does not arrive on a parallel road 15 m from the dock that is 815 m from it by road', () => {
    // The review's case: Public Road and Dock Lane, 15 m apart, joined only 500 m east.
    const map = world(
      mapOf(
        [
          road([at(0, 0), at(500, 0)]),
          road([at(500, 0), at(500, 15)]),
          road([at(500, 15), at(0, 15)]),
        ],
        [place('Dock', 'dock', at(100, 18))],
      ),
    );
    const state = run([map.load, HEIGHT, GPS, map.to('Dock'), track, fix(100, 0)]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'position' });
    if (state.plan.kind !== 'route') throw new Error('expected a route');
    expect(state.plan.route.lengthM).toBeCloseTo(815, 0);
    expect(viewSession(state, 0)).toMatchObject({ status: 'Route to Dock', arrived: false });
    // On Dock Lane itself, it arrives.
    expect(reduceSession(state, fix(100, 15, 1000)).plan).toEqual({ kind: 'arrived' });
  });

  it('does not flip between arrived and a route on fixes either side of 20 m (the review case)', () => {
    const map = world(lineSite());
    const base = run([map.load, HEIGHT, GPS, map.to('East Dock'), track]);
    const kinds = [180.5, 179.5, 180.5, 179.5].reduce<{ state: SessionState; kinds: string[] }>(
      ({ state, kinds: seen }, east, n) => {
        const next = reduceSession(state, fix(east, 0, n * 1000));
        return { state: next, kinds: [...seen, next.plan.kind] };
      },
      { state: base, kinds: [] },
    ).kinds;
    expect(kinds).toEqual(['arrived', 'arrived', 'arrived', 'arrived']);
  });

  it('drops a fix older than the newest one, and never shows arrived on a stale fix', () => {
    const map = world(lineSite());
    const base = run([map.load, HEIGHT, GPS, map.to('East Dock'), track]);
    const newest = reduceSession(base, fix(100, 0, 100_000));
    // The review's case: a fix from t = 1 s at the dock arrives after the one from t = 100 s.
    expect(reduceSession(newest, fix(195, 0, 1_000))).toBe(newest);
    // One of the same time is taken.
    expect(reduceSession(newest, fix(110, 0, 100_000)).fix?.at).toBe(100_000);

    const arrived = reduceSession(base, fix(195, 0, 1_000));
    expect(arrived.plan).toEqual({ kind: 'arrived' });
    expect(viewSession(arrived, 1_000 + SESSION_LIMITS.staleAfterMs).arrived).toBe(true);
    const stale = viewSession(arrived, 1_001 + SESSION_LIMITS.staleAfterMs);
    expect(stale).toMatchObject({
      arrived: false,
      status: 'Route to East Dock',
      statusDetail: 'Waiting for a recent position.',
      positionAlert: 'No recent position',
    });
  });

  it('arrives at a place by its own point too, not only by its point on the path', () => {
    const map = world(
      mapOf([road([at(0, 0), at(200, 0)])], [place('Office', 'office', at(200, 40))]),
    );
    // 38 m off the road (off the map for routing), 2 m from the place: arrived by the place.
    const state = run([map.load, HEIGHT, GPS, map.to('Office'), track, fix(200, 38)]);
    expect(state.plan).toEqual({ kind: 'arrived' });
  });

  it('keeps a trail of the last fixes, oldest first', () => {
    const map = world(lineSite());
    const fixes = Array.from({ length: 9 }, (_, n) => fix(10 * n, 0, n * 1000));
    const state = run([map.load, track, ...fixes]);
    expect(state.trail).toHaveLength(SESSION_LIMITS.trailLength);
    const view = viewSession(state, 9000);
    expect(view.trail).toHaveLength(SESSION_LIMITS.trailLength);
    expect(view.trail[view.trail.length - 1]).toEqual(at(80, 0));
    expect(view.trail[0]).toEqual(at(30, 0));
  });

  it('draws no trail from a single fix', () => {
    const view = viewSession(run([world(lineSite()).load, track, fix(0, 0)]), 0);
    expect(view.trail).toEqual([]);
    expect(view.marker).not.toBeNull();
  });

  it('ignores a fix that is not a usable position', () => {
    const start = run([track, fix(0, 0)]);
    for (const bad of [
      { lon: Number.NaN, lat: -30, accuracyM: 5, at: 0 },
      { lon: 135, lat: 91, accuracyM: 5, at: 0 },
      { lon: 135, lat: -30, accuracyM: -1, at: 0 },
      { lon: 135, lat: -30, accuracyM: Number.POSITIVE_INFINITY, at: 0 },
      { lon: 135, lat: -30, accuracyM: 5, at: Number.NaN },
    ]) {
      expect(reduceSession(start, { type: 'fix_received', fix: bad })).toBe(start);
    }
  });

  it('shows the position on an outdoor level only, and takes it to be on the one shown', () => {
    const centre = world(shoppingCentre());
    const state = run([centre.load, GPS, track, fix(0, 0, 0, 5)]);
    expect(state.shownLevel).toBe('outside');
    // The centre's origin is the middle of the site, on its outdoor level: the dot is shown.
    expect(viewSession(state, 0).marker).not.toBeNull();
    const inside = reduceSession(state, { type: 'level_shown', ref: 'g' });
    expect(viewSession(inside, 0).marker).toBeNull();
    expect(viewSession(inside, 0).trail).toEqual([]);
  });
});

describe('the lowest clearance on the route', () => {
  const low = mapOf(
    [road([at(0, 0), at(100, 0)]), road([at(100, 0), at(200, 0)], false, 4.2)],
    [place('Kiosk', 'kiosk', at(0, 5)), place('East Dock', 'dock', at(200, 5))],
  );

  it('is said with the route, once, and not with every fix', () => {
    const map = world(low);
    const fromKiosk = run([map.load, HEIGHT, map.to('East Dock')]);
    expect(viewSession(fromKiosk, 0).statusDetail).toBe(
      'From Kiosk. Lowest clearance on this route: 4.2 m.',
    );
    const moving = run([GPS, track, fix(20, 0, 1000)], fromKiosk);
    const first = viewSession(moving, 1000);
    expect(first.statusDetail).toBe('Lowest clearance on this route: 4.2 m.');
    // The next fix changes the length, not the announced lines.
    const next = viewSession(reduceSession(moving, fix(40, 0, 2000)), 2000);
    expect([next.status, next.statusDetail]).toEqual([first.status, first.statusDetail]);
    expect(next.routeLength).not.toBe(first.routeLength);
    // A destination short of the low road has no clearance line.
    const west = world(
      mapOf(low.paths.features, [...low.places.features, place('Mid Gate', 'gate', at(50, 5))]),
    );
    const plain = run([west.load, HEIGHT, GPS, west.to('Mid Gate'), track, fix(10, 0)]);
    expect(viewSession(plain, 0).statusDetail).toBeNull();
  });

  it('keeps a vehicle too high for the low road off it: no route', () => {
    const map = world(low);
    const tall = run([map.load, { type: 'height_set', heightM: 4.5 }, map.to('East Dock')]);
    expect(tall.plan).toMatchObject({ kind: 'no_route', reason: 'no_route' });
  });

  it('is shown rounded down to the centimetre', () => {
    expect(formatClearance(4.2)).toBe('4.2 m');
    expect(formatClearance(4.35)).toBe('4.35 m');
    expect(formatClearance(3.999)).toBe('3.99 m');
  });
});

describe('the quality of the position', () => {
  const line = world(lineSite());
  const base = run([line.load, HEIGHT, GPS, line.to('East Dock'), track]);

  it('greys the dot and says "No recent position" after 10 s without a fix', () => {
    const state = reduceSession(base, fix(50, 0, 1000));
    const fresh = viewSession(state, 1000 + SESSION_LIMITS.staleAfterMs);
    expect(fresh.marker?.stale).toBe(false);
    expect(fresh.positionAlert).toBeNull();
    const stale = viewSession(state, 1001 + SESSION_LIMITS.staleAfterMs);
    expect(stale.marker?.stale).toBe(true);
    expect(stale.positionAlert).toBe('No recent position');
    expect(stale.positionDetail).toBe('Last fix 10 s ago, accuracy 5 m');
    // The route from the last fix stays.
    expect(stale.steps.length).toBeGreaterThan(0);
    // A new fix makes it fresh again.
    expect(viewSession(reduceSession(state, fix(60, 0, 20_000)), 20_000).marker?.stale).toBe(false);
  });

  it('never routes from a rough fix (Precise Location off), and says why', () => {
    const kioskMap = world(KIOSK_LINE());
    // 2.1 km from the site with 3,000 m accuracy: the route stays at the kiosk.
    const far = run([
      kioskMap.load,
      HEIGHT,
      GPS,
      kioskMap.to('East Dock'),
      track,
      fix(2_100, 0, 0, 3_000),
    ]);
    expect(far.plan).toMatchObject({ kind: 'route', from: 'kiosk', offMap: false });
    const view = viewSession(far, 0);
    expect(view.status).toBe('Route to East Dock');
    expect(view.statusDetail).toBe('From Kiosk. Waiting for a more precise position.');
    expect(view.positionAlert).toBe(
      'Your position is too rough (± 3,000 m) to route from. Turn on precise location for this browser in your phone’s settings (on an iPhone: Settings > Privacy & Security > Location Services > Safari Websites > Precise Location), then reload this page.',
    );
    expect(view.marker).toMatchObject({ accuracyM: 3_000 });
    // With no kiosk there is nothing to route from.
    const noKiosk = reduceSession(base, fix(2_100, 0, 0, 3_000));
    expect(noKiosk.plan).toEqual({ kind: 'needs_position' });
    expect(viewSession(noKiosk, 0).statusDetail).toBe('Waiting for a more precise position.');
    // A precise fix after it routes from the position again.
    expect(reduceSession(far, fix(50, 0, 1000)).plan).toMatchObject({ from: 'position' });
  });

  it('never says "arrived" on a rough or a weak fix', () => {
    // At the dock, with 2,500 m accuracy: not used at all.
    expect(reduceSession(base, fix(198, 0, 0, 2_500)).plan).toEqual({ kind: 'needs_position' });
    // At the dock, with 40 m accuracy: routed, but not arrived.
    expect(reduceSession(base, fix(198, 0, 0, 40)).plan.kind).toBe('route');
    expect(reduceSession(base, fix(198, 0, 0, 30)).plan).toEqual({ kind: 'arrived' });
  });

  it('routes from a fix of exactly 50 m accuracy, not from one of 51 m', () => {
    expect(reduceSession(base, fix(50, 0, 0, 50)).plan).toMatchObject({ from: 'position' });
    expect(reduceSession(base, fix(50, 0, 0, 51)).plan).toEqual({ kind: 'needs_position' });
  });

  it('keeps the last better fix for 5 s, so one borderline fix flips nothing (the review case)', () => {
    // At the dock: ±30 (arrived), ±31, ±30, ±51, ±50, one second apart.
    const states = [30, 31, 30, 51, 50].reduce<SessionState[]>(
      (list, accuracyM, n) => [
        ...list,
        reduceSession(list.at(-1) ?? base, fix(190, 0, n * 1000, accuracyM)),
      ],
      [],
    );
    expect(states.map((state) => state.plan.kind)).toEqual([
      'arrived',
      'arrived',
      'arrived',
      'arrived',
      'arrived',
    ]);
    expect(states.map((state) => viewSession(state, 4000).positionAlert)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    // The dot and its detail are the newest fix's all the same.
    expect(viewSession(states[3] ?? base, 3000).marker?.accuracyM).toBe(51);
    expect(viewSession(states[3] ?? base, 3000).positionDetail).toBe(
      'Accuracy 51 m · last fix 0 s ago',
    );
  });

  it('takes the worse fixes once they have lasted more than 5 s', () => {
    const good = reduceSession(base, fix(100, 0, 0, 10));
    const within = reduceSession(good, fix(100, 0, SESSION_LIMITS.keepBetterFixMs, 40));
    expect(within.decidingFix?.accuracyM).toBe(10);
    const after = reduceSession(within, fix(100, 0, SESSION_LIMITS.keepBetterFixMs + 1, 40));
    expect(after.decidingFix?.accuracyM).toBe(40);
    expect(viewSession(after, SESSION_LIMITS.keepBetterFixMs + 1).positionAlert).toBe(
      'GPS is weak',
    );
    const rough = reduceSession(after, fix(100, 0, 20_000, 60));
    expect(rough.plan).toEqual({ kind: 'needs_position' });
  });

  it('says "GPS is weak" when the accuracy is worse than 30 m', () => {
    expect(viewSession(reduceSession(base, fix(50, 0, 0, 30)), 0).positionAlert).toBeNull();
    const weak = viewSession(reduceSession(base, fix(50, 0, 0, 31)), 0);
    expect(weak.positionAlert).toBe('GPS is weak');
    expect(weak.positionDetail).toBe('Accuracy 31 m · last fix 0 s ago');
  });

  it('says plainly what to do when permission is denied, on any phone, and where on an iPhone', () => {
    const map = world(KIOSK_LINE());
    const state = run([
      map.load,
      HEIGHT,
      GPS,
      map.to('East Dock'),
      track,
      fix(50, 0),
      { type: 'position_failed', reason: 'denied' },
    ]);
    expect(state.tracking).toBe('denied');
    const view = viewSession(state, 0);
    expect(view.positionAlert).toBe(
      'Location is blocked for this page. Allow it for this browser in your phone’s settings (on an iPhone: Settings > Privacy & Security > Location Services > Safari Websites), then reload this page and tap “Show my position” again.',
    );
    expect(view.marker).toBeNull();
    // The position is gone, so the route goes back to the kiosk start.
    expect(state.plan).toMatchObject({ kind: 'route', from: 'kiosk' });
    // Asking again starts over.
    expect(reduceSession(state, track).tracking).toBe('on');
  });

  it('explains that location needs a secure page, or is missing from the browser', () => {
    expect(
      viewSession(run([track, { type: 'position_failed', reason: 'insecure' }]), 0).positionAlert,
    ).toBe('Location only works on a secure page. Open the link that starts with https://.');
    expect(
      viewSession(run([track, { type: 'position_failed', reason: 'unsupported' }]), 0)
        .positionAlert,
    ).toBe('This browser cannot share its location.');
  });

  it('shows a passing failure until the next fix, and keeps watching', () => {
    const failed = run([track, { type: 'position_failed', reason: 'unavailable' }]);
    expect(failed.tracking).toBe('on');
    expect(viewSession(failed, 0).positionAlert).toBe(
      'Your position is not available yet. Stay in the open and wait.',
    );
    const timedOut = run([track, { type: 'position_failed', reason: 'timeout' }]);
    expect(timedOut.positionTrouble).toBe('timeout');
    const recovered = reduceSession(failed, fix(0, 0));
    expect(recovered.positionTrouble).toBeNull();
    expect(viewSession(recovered, 0).positionAlert).toBeNull();
  });

  it('shows nothing about the position before it is asked for', () => {
    const view = viewSession(run([line.load]), 0);
    expect(view).toMatchObject({
      positionAlert: null,
      positionDetail: null,
      wakeLockNote: null,
      marker: null,
    });
  });
});

describe('the wake lock', () => {
  it.each([
    ['held', 'The screen stays on while this page is open.'],
    ['released', 'The screen may turn off. Tap “Show my position” to keep it on.'],
    // Refused once (a low battery does that), it would be refused again: no advice to tap.
    ['refused', 'The screen may turn off: this phone did not let the page keep it on.'],
    ['unsupported', 'The screen may turn off: this browser cannot keep it on.'],
    ['off', null],
  ] as const)('%s: %s', (state, note) => {
    const tracked = run([track, { type: 'wake_lock_changed', state }]);
    expect(viewSession(tracked, 0).wakeLockNote).toBe(note);
    // Nothing is said about the screen until the position is asked for.
    expect(viewSession(run([{ type: 'wake_lock_changed', state }]), 0).wakeLockNote).toBeNull();
  });
});

describe('every destination of the development map from many positions', () => {
  it('draws a route from the fix to the destination, as long as it says, or arrives near it', () => {
    const loaded = run([DEV.load, HEIGHT, GPS, track]);
    const site = loaded.site;
    if (site === null) throw new Error('the development map did not load');
    expect(site.destinations).toHaveLength(5);
    const profile = { kind: 'vehicle', heightM: 3.5 } as const;
    const kinds = new Set<string>();
    for (const destination of site.destinations) {
      for (let east = -200; east <= 200; east += 25) {
        for (let north = -120; north <= 160; north += 20) {
          const state = run(
            [{ type: 'destination_chosen', ref: destination.ref }, fix(east, north)],
            loaded,
          );
          const plan = state.plan;
          kinds.add(plan.kind);
          const here = at(east, north);
          if (plan.kind === 'route') {
            const route = plan.route;
            // It ends at the destination, and is as long as it is drawn.
            expect(route.end.place?.ref).toBe(destination.ref);
            const drawn = route.legs
              .flatMap((leg) => [leg.coordinates])
              .reduce(
                (sum, line) =>
                  sum +
                  line
                    .slice(1)
                    .reduce((all, point, n) => all + metresBetween(line[n] ?? point, point), 0),
                0,
              );
            expect(Math.abs(drawn - route.lengthM)).toBeLessThan(0.05);
            // From the position, it starts on a path within 30 m of it.
            if (plan.from === 'position') {
              expect(metresBetween(route.start.point, here)).toBeLessThanOrEqual(30);
            }
          }
          if (plan.kind === 'arrived') {
            // Within 20 m of the place or of its door (its point on the path).
            const ref = { kind: 'place', ref: destination.ref } as const;
            const own = findWayfindingRouteV2(site.graph, { from: ref, to: ref, profile });
            if (own.kind !== 'route') throw new Error('a place has no route to itself');
            const near = Math.min(
              metresBetween(here, [destination.lon, destination.lat]),
              metresBetween(here, own.start.point),
            );
            expect(near).toBeLessThanOrEqual(20.05);
          }
        }
      }
    }
    // The sweep reaches every kind of answer it can on this map.
    expect([...kinds].sort()).toEqual(['arrived', 'route']);
  });
});

describe('formatting', () => {
  it('writes whole metres, grouped as en-AU does', () => {
    expect(formatMetres(0)).toBe('0 m');
    expect(formatMetres(99.5)).toBe('100 m');
    expect(formatMetres(1240.4)).toBe('1,240 m');
  });

  it('writes the age of a fix in seconds, then minutes', () => {
    expect(formatAge(-500)).toBe('0 s ago');
    expect(formatAge(2999)).toBe('2 s ago');
    expect(formatAge(119_999)).toBe('119 s ago');
    expect(formatAge(120_000)).toBe('2 min ago');
  });
});

describe('why there is no route, in plain words', () => {
  const context = { mode: 'walk', heightM: null, from: 'Shop A', to: 'Shop B' } as const;

  it('has a sentence for every reason the route finder gives, and none is empty', () => {
    for (const reason of [
      'invalid_profile',
      'invalid_vehicle_height',
      'invalid_position',
      'unknown_place',
      'unknown_level',
      'off_map',
      'no_route',
    ] as const) {
      expect(noRouteWords(reason, null, context).length, reason).toBeGreaterThan(10);
    }
  });

  it('says which end, and what to try, for each way of travelling', () => {
    expect(noRouteWords('no_route', 'to', { ...context, mode: 'step_free' })).toBe(
      'Shop B is not on a step-free path. Choose Walking to allow steps.',
    );
    expect(noRouteWords('no_route', 'from', context)).toBe('Shop A is not on a path for walking.');
    expect(noRouteWords('no_route', null, { ...context, mode: 'step_free' })).toBe(
      'There is no step-free way between Shop A and Shop B. Choose Walking to allow steps.',
    );
    expect(noRouteWords('no_route', null, { ...context, mode: 'vehicle', heightM: 4.2 })).toBe(
      'There is no way for a vehicle 4.2 m high between Shop A and Shop B. Check the height, or choose Walking.',
    );
  });
});
