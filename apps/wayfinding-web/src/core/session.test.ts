import { describe, expect, it } from 'vitest';
import {
  formatAge,
  formatMetres,
  INITIAL_SESSION,
  reduceSession,
  SESSION_LIMITS,
  viewSession,
  type SessionEvent,
  type SessionState,
} from './session.ts';
import { at, devMap, fixAt, lineSite, mapOf, place, road } from './site.test-support.ts';

function run(events: readonly SessionEvent[], from: SessionState = INITIAL_SESSION): SessionState {
  return events.reduce(reduceSession, from);
}

const DEV = devMap();
const loadedDev: SessionEvent = { type: 'map_loaded', map: DEV };
const choose = (name: string): SessionEvent => ({ type: 'destination_chosen', name });
const track: SessionEvent = { type: 'tracking_requested' };
const fix = (east: number, north: number, time = 0, accuracyM = 5): SessionEvent => ({
  type: 'fix_received',
  fix: fixAt(east, north, time, accuracyM),
});

describe('before and after the map loads', () => {
  it('says it is loading, then asks for a destination', () => {
    expect(viewSession(INITIAL_SESSION, 0).status).toBe('Loading the map…');
    expect(viewSession(INITIAL_SESSION, 0).routeLength).toBeNull();
    const loaded = run([loadedDev]);
    expect(viewSession(loaded, 0)).toMatchObject({
      status: 'Choose a destination below the map.',
      statusDetail: null,
      route: null,
      marker: null,
      destinationName: null,
    });
  });

  it('says the map cannot be shown when it failed, instead of loading for ever', () => {
    const failed = run([{ type: 'map_failed' }]);
    expect(viewSession(failed, 0)).toMatchObject({
      status: 'The map cannot be shown.',
      statusDetail: 'See the list below.',
      route: null,
    });
    // A map that did load stays.
    const loaded = run([loadedDev, { type: 'map_failed' }]);
    expect(viewSession(loaded, 0).status).toBe('Choose a destination below the map.');
  });

  it('lists every place but the kiosk, grouped by kind in a fixed order with a heading each', () => {
    const groups = run([loadedDev]).site?.destinations ?? [];
    expect(
      groups.map((group) => [group.heading, group.places.map((p) => p.properties.name)]),
    ).toEqual([
      ['Gates', ['Main Gate']],
      ['Docks', ['Dock 1']],
      ['Parking', ['Truck Parking']],
      ['Weighbridges', ['Weighbridge']],
      ['Offices', ['Site Office']],
    ]);
  });

  it('sorts names in a group as people count: Dock 2 before Dock 10', () => {
    const map = lineSite({
      places: [
        place('Dock 10', 'dock', at(100, 5)),
        place('Dock 2', 'dock', at(50, 5)),
        place('dock 3', 'dock', at(60, 5)),
      ],
    });
    const docks = run([{ type: 'map_loaded', map }]).site?.destinations[0]?.places ?? [];
    expect(docks.map((p) => p.properties.name)).toEqual([
      'Dock 2',
      'dock 3',
      'Dock 10',
      'East Dock',
      'West Dock',
    ]);
  });

  it('takes the kiosk as the start only when the map has exactly one', () => {
    const one = lineSite({ places: [place('Kiosk', 'kiosk', at(100, 5))] });
    const two = lineSite({
      places: [place('Kiosk A', 'kiosk', at(50, 5)), place('Kiosk B', 'kiosk', at(150, 5))],
    });
    expect(run([{ type: 'map_loaded', map: DEV }]).site?.kiosk?.properties.name).toBe(
      'Driver Kiosk',
    );
    expect(run([{ type: 'map_loaded', map: one }]).site?.kiosk?.properties.name).toBe('Kiosk');
    expect(run([{ type: 'map_loaded', map: two }]).site?.kiosk).toBeNull();
    expect(run([{ type: 'map_loaded', map: lineSite() }]).site?.kiosk).toBeNull();
  });

  it('ignores a destination that is not on the list, the kiosk included', () => {
    const loaded = run([loadedDev]);
    expect(reduceSession(loaded, choose('Nowhere'))).toBe(loaded);
    expect(reduceSession(loaded, choose('Driver Kiosk'))).toBe(loaded);
    expect(reduceSession(INITIAL_SESSION, choose('Dock 1'))).toBe(INITIAL_SESSION);
  });
});

describe('choosing a destination with no position yet', () => {
  it('starts the route at the one kiosk and says so', () => {
    const map = lineSite({ places: [place('Kiosk', 'kiosk', at(100, 5))] });
    const state = run([{ type: 'map_loaded', map }, choose('East Dock')]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'kiosk', offMap: false });
    if (state.plan.kind !== 'route') throw new Error('expected a route');
    expect(state.plan.lengthM).toBeCloseTo(100, 0);
    const view = viewSession(state, 0);
    expect(view.status).toBe('Route to East Dock');
    expect(view.routeLength).toBe('100 m');
    expect(view.statusDetail).toBe(
      'From Kiosk. Tap “Show my position” to follow it from where you are.',
    );
    expect(view.route?.coordinates.length).toBeGreaterThanOrEqual(2);
    expect(view.destinationName).toBe('East Dock');
  });

  it('starts at the kiosk of the development map', () => {
    const view = viewSession(run([loadedDev, choose('Dock 1')]), 0);
    expect(view.status).toBe('Route to Dock 1');
    expect(view.routeLength).toMatch(/^\d+ m$/);
    expect(view.statusDetail).toMatch(/^From Driver Kiosk\./);
  });

  it.each([
    ['no kiosk', lineSite()],
    [
      'two kiosks',
      lineSite({
        places: [place('Kiosk A', 'kiosk', at(50, 5)), place('Kiosk B', 'kiosk', at(150, 5))],
      }),
    ],
  ])('with %s, draws no route and asks for the position', (_case, map) => {
    const state = run([{ type: 'map_loaded', map }, choose('East Dock')]);
    expect(state.plan).toEqual({ kind: 'needs_position' });
    const view = viewSession(state, 0);
    expect(view.route).toBeNull();
    expect(view.status).toBe('Route to East Dock');
    expect(view.statusDetail).toBe('Tap “Show my position” to start the route from where you are.');
  });

  it('says it is waiting once the position is asked for', () => {
    const state = run([{ type: 'map_loaded', map: lineSite() }, choose('East Dock'), track]);
    expect(viewSession(state, 0)).toMatchObject({
      statusDetail: 'Waiting for your position.',
      positionAlert: 'Finding your position…',
      positionDetail: null,
      marker: null,
    });
    const kiosk = run([loadedDev, choose('Dock 1'), track]);
    expect(viewSession(kiosk, 0).statusDetail).toBe(
      'From Driver Kiosk. Waiting for your position.',
    );
  });

  it('says there is no route from the kiosk, and draws none', () => {
    // One-way west to east; the kiosk is east of West Dock.
    const map = lineSite({ oneway: true, places: [place('Kiosk', 'kiosk', at(150, 5))] });
    const view = viewSession(run([{ type: 'map_loaded', map }, choose('West Dock')]), 0);
    expect(view.status).toBe('No route to West Dock');
    expect(view.statusDetail).toBe('There is no way by road from Kiosk.');
    expect(view.route).toBeNull();
  });
});

describe('following the position', () => {
  it('routes from each fix and shows the length', () => {
    const map = lineSite({ places: [place('Kiosk', 'kiosk', at(100, 5))] });
    const state = run([{ type: 'map_loaded', map }, choose('East Dock'), track, fix(50, 0, 1000)]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'position', offMap: false });
    if (state.plan.kind !== 'route') throw new Error('expected a route');
    expect(state.plan.lengthM).toBeCloseTo(150, 0);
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

  it('works out the route when a fix came before the map', () => {
    const state = run([
      track,
      fix(50, 0),
      { type: 'map_loaded', map: lineSite() },
      choose('East Dock'),
    ]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'position' });
  });

  it('says "No route to <place>" and never guesses one', () => {
    // On the one-way road, past West Dock: the only way there is against the arrows.
    const map = lineSite({ oneway: true, places: [place('Kiosk', 'kiosk', at(10, 5))] });
    const state = run([{ type: 'map_loaded', map }, choose('West Dock'), track, fix(150, 0)]);
    expect(state.plan).toEqual({ kind: 'no_route', from: 'position', offMap: false });
    const view = viewSession(state, 0);
    expect(view.status).toBe('No route to West Dock');
    expect(view.statusDetail).toBeNull();
    expect(view.route).toBeNull();
  });

  it('off every road, says so and falls back to the one kiosk', () => {
    const state = run([loadedDev, choose('Dock 1'), track, fix(0, 500)]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'kiosk', offMap: true });
    const view = viewSession(state, 0);
    expect(view.status).toBe('You are not on a mapped road');
    expect(view.statusDetail).toMatch(/^Showing the route from Driver Kiosk to Dock 1: \d+ m\.$/);
    expect(view.routeLength).toBeNull();
    expect(view.route).not.toBeNull();
    expect(view.marker).not.toBeNull();
  });

  it('off every road with no single kiosk, says so and draws no route', () => {
    const state = run([
      { type: 'map_loaded', map: lineSite() },
      choose('East Dock'),
      track,
      fix(100, 100),
    ]);
    expect(state.plan).toEqual({ kind: 'off_map' });
    expect(viewSession(state, 0)).toMatchObject({
      status: 'You are not on a mapped road',
      statusDetail: 'No route to East Dock from here.',
      route: null,
    });
  });

  it('counts a fix as on the map within its own accuracy radius (the route finder rule)', () => {
    const state = run([
      { type: 'map_loaded', map: lineSite() },
      choose('East Dock'),
      track,
      fix(100, 40, 0, 45),
    ]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'position' });
  });

  it('says "You have arrived: <place>" within 20 m', () => {
    const map = lineSite();
    const near = run([{ type: 'map_loaded', map }, choose('East Dock'), track, fix(185, 0)]);
    expect(near.plan).toEqual({ kind: 'arrived' });
    expect(viewSession(near, 0)).toMatchObject({
      status: 'You have arrived: East Dock',
      arrived: true,
      route: null,
    });
    const far = reduceSession(near, fix(170, 0));
    expect(far.plan.kind).toBe('route');
    expect(viewSession(far, 0).arrived).toBe(false);
  });

  it('arrives at a place by its own point too, not only by its point on the road', () => {
    const map = mapOf([road([at(0, 0), at(200, 0)])], [place('Office', 'office', at(200, 40))]);
    // 38 m off the road (off the map for routing), 2 m from the place: arrived by the place.
    const state = run([{ type: 'map_loaded', map }, choose('Office'), track, fix(200, 38)]);
    expect(state.plan).toEqual({ kind: 'arrived' });
  });

  it('keeps a trail of the last fixes, oldest first', () => {
    const fixes = Array.from({ length: 9 }, (_, n) => fix(10 * n, 0, n * 1000));
    const state = run([{ type: 'map_loaded', map: lineSite() }, track, ...fixes]);
    expect(state.trail).toHaveLength(SESSION_LIMITS.trailLength);
    const view = viewSession(state, 9000);
    expect(view.trail).toHaveLength(SESSION_LIMITS.trailLength);
    expect(view.trail[view.trail.length - 1]).toEqual(at(80, 0));
    expect(view.trail[0]).toEqual(at(30, 0));
  });

  it('draws no trail from a single fix', () => {
    const view = viewSession(run([track, fix(0, 0)]), 0);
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
});

describe('the quality of the position', () => {
  const base = run([{ type: 'map_loaded', map: lineSite() }, choose('East Dock'), track]);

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
    expect(stale.route).not.toBeNull();
    // A new fix makes it fresh again.
    expect(viewSession(reduceSession(state, fix(60, 0, 20_000)), 20_000).marker?.stale).toBe(false);
  });

  it('never routes from a rough fix (Precise Location off), and says why', () => {
    const kioskSite = lineSite({ places: [place('Kiosk', 'kiosk', at(100, 5))] });
    // 2.1 km from the site with 3,000 m accuracy: the route stays at the kiosk.
    const far = run([
      { type: 'map_loaded', map: kioskSite },
      choose('East Dock'),
      track,
      fix(2_100, 0, 0, 3_000),
    ]);
    expect(far.plan).toMatchObject({ kind: 'route', from: 'kiosk', offMap: false });
    const view = viewSession(far, 0);
    expect(view.status).toBe('Route to East Dock');
    expect(view.statusDetail).toBe('From Kiosk. Waiting for a more precise position.');
    expect(view.positionAlert).toBe(
      'Your position is too rough (± 3,000 m) to route from. On an iPhone: Settings > Privacy & Security > Location Services > Safari Websites, turn on Precise Location, then reload this page.',
    );
    expect(view.marker).toMatchObject({ accuracyM: 3_000 });
    // With no kiosk there is nothing to route from.
    const noKiosk = run([
      { type: 'map_loaded', map: lineSite() },
      choose('East Dock'),
      track,
      fix(2_100, 0, 0, 3_000),
    ]);
    expect(noKiosk.plan).toEqual({ kind: 'needs_position' });
    expect(viewSession(noKiosk, 0).statusDetail).toBe('Waiting for a more precise position.');
    // A precise fix after it routes from the position again.
    expect(reduceSession(far, fix(50, 0, 1000)).plan).toMatchObject({ from: 'position' });
  });

  it('never says "arrived" on a rough or a weak fix', () => {
    const base = run([{ type: 'map_loaded', map: lineSite() }, choose('East Dock'), track]);
    // At the dock, with 2,500 m accuracy: not used at all.
    expect(reduceSession(base, fix(198, 0, 0, 2_500)).plan).toEqual({ kind: 'needs_position' });
    // At the dock, with 40 m accuracy: routed, but not arrived.
    expect(reduceSession(base, fix(198, 0, 0, 40)).plan.kind).toBe('route');
    expect(reduceSession(base, fix(198, 0, 0, 30)).plan).toEqual({ kind: 'arrived' });
  });

  it('says "GPS is weak" when the accuracy is worse than 30 m', () => {
    expect(viewSession(reduceSession(base, fix(50, 0, 0, 30)), 0).positionAlert).toBeNull();
    const weak = viewSession(reduceSession(base, fix(50, 0, 0, 31)), 0);
    expect(weak.positionAlert).toBe('GPS is weak');
    expect(weak.positionDetail).toBe('Accuracy 31 m · last fix 0 s ago');
  });

  it('says plainly what to do when permission is denied, and how on an iPhone', () => {
    const map = lineSite({ places: [place('Kiosk', 'kiosk', at(100, 5))] });
    const state = run([
      { type: 'map_loaded', map },
      choose('East Dock'),
      track,
      fix(50, 0),
      { type: 'position_failed', reason: 'denied' },
    ]);
    expect(state.tracking).toBe('denied');
    const view = viewSession(state, 0);
    expect(view.positionAlert).toMatch(/Location is blocked for this page/);
    expect(view.positionAlert).toMatch(/Precise Location on/);
    expect(view.positionAlert).toMatch(/Safari Websites/);
    expect(view.marker).toBeNull();
    // The position is gone, so the route goes back to the kiosk start.
    expect(state.plan).toMatchObject({ kind: 'route', from: 'kiosk' });
    // Asking again starts over.
    expect(reduceSession(state, track).tracking).toBe('on');
  });

  it('explains that location needs a secure page, or is missing from the browser', () => {
    expect(
      viewSession(run([track, { type: 'position_failed', reason: 'insecure' }]), 0).positionAlert,
    ).toMatch(/https:\/\//);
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
    const view = viewSession(run([{ type: 'map_loaded', map: lineSite() }]), 0);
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
    ['refused', 'The screen may turn off. Tap “Show my position” to keep it on.'],
    [
      'unsupported',
      'This browser cannot keep the screen on. Set Auto-Lock to Never while testing.',
    ],
    ['off', null],
  ] as const)('%s: %s', (state, note) => {
    const tracked = run([track, { type: 'wake_lock_changed', state }]);
    expect(viewSession(tracked, 0).wakeLockNote).toBe(note);
    // Nothing is said about the screen until the position is asked for.
    expect(viewSession(run([{ type: 'wake_lock_changed', state }]), 0).wakeLockNote).toBeNull();
  });
});

describe('every destination of the development map from many positions', () => {
  it('always gives a status, and a route only with a plan that has one', () => {
    const loaded = run([loadedDev, track]);
    const names = (loaded.site?.destinations ?? []).flatMap((g) =>
      g.places.map((p) => p.properties.name),
    );
    expect(names).toHaveLength(5);
    for (const name of names) {
      for (let east = -200; east <= 200; east += 25) {
        for (let north = -120; north <= 160; north += 20) {
          const state = run([choose(name), fix(east, north)], loaded);
          const view = viewSession(state, 0);
          expect(view.status.length).toBeGreaterThan(0);
          expect(view.route === null).toBe(state.plan.kind !== 'route');
          if (view.route !== null) expect(view.route.coordinates.length).toBeGreaterThanOrEqual(2);
        }
      }
    }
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
