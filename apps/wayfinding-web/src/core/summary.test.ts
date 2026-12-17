import { describe, expect, it } from 'vitest';
import { INITIAL_SESSION, reduceSession, viewSession, type SessionEvent } from './session.ts';
import { refOf, shoppingCentre } from './site.test-support.ts';
import { formatDistance, formatDuration, routeIsStepFree, routeSummary } from './summary.ts';

// The line above the steps: the route finder's own length and time, said plainly.

const CENTRE = shoppingCentre();

function routeOf(events: readonly SessionEvent[]) {
  const state = events.reduce(reduceSession, INITIAL_SESSION);
  if (state.plan.kind !== 'route') throw new Error(`no route: ${state.plan.kind}`);
  return { state, route: state.plan.route };
}

const load: SessionEvent = { type: 'map_loaded', checked: CENTRE };
const from = (name: string): SessionEvent => ({
  type: 'start_chosen',
  start: { kind: 'place', ref: refOf(CENTRE, name) },
});
const to = (name: string): SessionEvent => ({
  type: 'destination_chosen',
  ref: refOf(CENTRE, name),
});
const UPSTAIRS = [load, from('Information Desk'), to('Delphine Dresses')];

describe('the distance and the time', () => {
  it('says metres under a kilometre and kilometres from one', () => {
    expect(formatDistance(0)).toBe('0 m');
    expect(formatDistance(85.4)).toBe('85 m');
    expect(formatDistance(999.4)).toBe('999 m');
    expect(formatDistance(999.6)).toBe('1.0 km');
    expect(formatDistance(1240)).toBe('1.2 km');
    expect(formatDistance(12_960)).toBe('13.0 km');
  });

  it('says about how many minutes, at least one, and hours from sixty', () => {
    expect(formatDuration(0)).toBe('about 1 min');
    expect(formatDuration(89)).toBe('about 1 min');
    expect(formatDuration(91)).toBe('about 2 min');
    expect(formatDuration(59 * 60)).toBe('about 59 min');
    expect(formatDuration(3600)).toBe('about 1 h');
    expect(formatDuration(3900)).toBe('about 1 h 5 min');
  });
});

describe('the route summary', () => {
  it("takes the route finder's own length and time, and states the walking pace", () => {
    const { state, route } = routeOf(UPSTAIRS);
    const summary = routeSummary(route, CENTRE.map);
    expect(summary.distance).toBe(formatDistance(route.lengthM));
    expect(summary.time).toBe(formatDuration(route.timeS));
    expect(summary.pace).toBe('walking at 4.3 km/h');
    // The view gives the same summary, beside the length it has always shown.
    expect(viewSession(state, 0).summary).toEqual(summary);
  });

  it('says "no steps" for a route with none, and not for one by the stairs', () => {
    // On foot, the shortest way up from the information desk happens to be the lift.
    const byLift = routeOf(UPSTAIRS).route;
    expect(byLift.profile).toBe('walk');
    expect(byLift.changes.map((change) => change.kind)).toEqual(['lift']);
    expect(routeSummary(byLift, CENTRE.map).stepFree).toBe(true);
    const STAIRS = [load, from('Tidewater Travel'), to('Alder Outfitters')];
    const byStairs = routeOf(STAIRS).route;
    expect(byStairs.changes.map((change) => change.kind)).toEqual(['stairs']);
    expect(routeSummary(byStairs, CENTRE.map).stepFree).toBe(false);
    // Asked to avoid steps, the same trip takes the lift, and says so.
    const stepFree = routeOf([...STAIRS, { type: 'mode_chosen', mode: 'step_free' }]).route;
    expect(stepFree.changes.map((change) => change.kind)).toContain('lift');
    expect(routeSummary(stepFree, CENTRE.map).stepFree).toBe(true);
  });

  it('finds a walking route on one level step-free when its paths are', () => {
    const { route } = routeOf([load, from('Information Desk'), to('Marlow Threads')]);
    expect(route.profile).toBe('walk');
    expect(route.changes).toEqual([]);
    expect(routeIsStepFree(route, CENTRE.map)).toBe(true);
    // A path marked not step-free makes the same route one with steps.
    const piece = route.legs[0]?.pieces[0];
    if (piece === undefined) throw new Error('the route has no piece');
    const paths = CENTRE.map.paths.features.map((feature, index) =>
      index === piece.path
        ? { ...feature, properties: { ...feature.properties, step_free: false } }
        : feature,
    );
    const marked = { ...CENTRE.map, paths: { ...CENTRE.map.paths, features: paths } };
    expect(routeIsStepFree(route, marked)).toBe(false);
  });

  it('says nothing of steps for a vehicle, and states its speed', () => {
    const { route } = routeOf(UPSTAIRS);
    const summary = routeSummary({ ...route, profile: 'vehicle' }, CENTRE.map);
    expect(summary.stepFree).toBeNull();
    expect(summary.pace).toBe('driving at 15 km/h');
  });

  it('is null with no route, as the length is', () => {
    const none = [load].reduce(reduceSession, INITIAL_SESSION);
    expect(viewSession(none, 0).summary).toBeNull();
    expect(viewSession(none, 0).routeLength).toBeNull();
  });
});
