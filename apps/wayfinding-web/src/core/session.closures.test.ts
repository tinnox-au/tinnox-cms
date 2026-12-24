import { describe, expect, it } from 'vitest';
import type { ClosureWindow } from './closures.ts';
import {
  INITIAL_SESSION,
  reduceSession,
  viewSession,
  type SessionEvent,
  type SessionState,
} from './session.ts';
import { refOf, shoppingCentre } from './site.test-support.ts';

// Closures on the phone page (plan 6.4): routes go around what is closed, and use it again when
// the closure ends, with no request to the server.

const CENTRE = shoppingCentre();
const NOW = 1_000_000;
const ENDS = NOW + 60_000;

const events: readonly SessionEvent[] = [
  { type: 'map_loaded', checked: CENTRE },
  {
    type: 'start_chosen',
    start: { kind: 'place', ref: refOf(CENTRE, 'Information Desk') },
  },
  { type: 'destination_chosen', ref: refOf(CENTRE, 'Delphine Dresses') },
];
const run = (list: readonly SessionEvent[], from: SessionState = INITIAL_SESSION) =>
  list.reduce(reduceSession, from);

/** The paths the open route uses, by reference. */
function pathsOf(state: SessionState): string[] {
  if (state.plan.kind !== 'route') throw new Error('expected a route');
  return state.plan.route.legs.flatMap((leg) =>
    leg.pieces.flatMap((piece) => (piece.ref === null ? [] : [piece.ref])),
  );
}

const closing = (pathRefs: string[], connectorRefs: string[] = []): ClosureWindow => ({
  pathRefs,
  connectorRefs,
  reason: 'works',
  endsAtMs: ENDS,
});

describe('closures on a route', () => {
  const open = run(events);

  it('has a route to start with, and nothing closed', () => {
    expect(open.plan.kind).toBe('route');
    expect(open.closed).toEqual({ paths: [], connectors: [] });
    expect(open.closures).toEqual([]);
  });

  it('plans around a closed path: the route no longer uses it', () => {
    const [first] = pathsOf(open);
    if (first === undefined) throw new Error('the test route has no path');
    const closed = reduceSession(open, {
      type: 'closures_set',
      closures: [closing([first])],
      now: NOW,
    });
    expect(closed.closed.paths).toEqual([first]);
    if (closed.plan.kind === 'route') expect(pathsOf(closed)).not.toContain(first);
    else expect(closed.plan.kind).toBe('no_route');
    expect(closed.plan).not.toEqual(open.plan);
  });

  it('says there is no route when every path is closed, and finds it again when they open', () => {
    const everyPath = CENTRE.map.paths.features.flatMap(({ properties }) =>
      properties.ref === null ? [] : [properties.ref],
    );
    const closed = reduceSession(open, {
      type: 'closures_set',
      closures: [closing(everyPath)],
      now: NOW,
    });
    expect(closed.plan.kind).toBe('no_route');
    expect(reduceSession(closed, { type: 'closures_checked', now: ENDS }).plan).toEqual(open.plan);
  });

  it('says in the words of the failed route that paths are closed, and only then', () => {
    const everyPath = CENTRE.map.paths.features.flatMap(({ properties }) =>
      properties.ref === null ? [] : [properties.ref],
    );
    const closed = reduceSession(open, {
      type: 'closures_set',
      closures: [closing(everyPath)],
      now: NOW,
    });
    const text = (state: SessionState) => viewSession(state, NOW).statusDetail ?? '';
    expect(text(closed)).toContain('Some paths are closed for now.');
    const opened = reduceSession(closed, { type: 'closures_checked', now: ENDS });
    expect(text(opened)).not.toContain('closed');
  });

  it('says which two places have no step-free way when every lift is closed, and that it is for now', () => {
    const lifts = CENTRE.map.connectors.features.flatMap(({ properties }) =>
      properties.kind === 'lift' ? [properties.ref] : [],
    );
    const upstairs = reduceSession(
      reduceSession(open, { type: 'closures_set', closures: [closing([], lifts)], now: NOW }),
      { type: 'mode_chosen', mode: 'step_free' },
    );
    if (upstairs.plan.kind !== 'no_route') throw new Error('expected no step-free route');
    expect(viewSession(upstairs, NOW).statusDetail).toMatch(
      /^There is no step-free way between .+ and .+\. Choose Walking to allow steps\. Some paths are closed for now\.$/,
    );
    // On foot there are still the stairs.
    expect(reduceSession(upstairs, { type: 'mode_chosen', mode: 'walk' }).plan.kind).toBe('route');
  });

  it('plans around a closed connector', () => {
    if (open.plan.kind !== 'route') throw new Error('expected a route');
    const used = open.plan.route.changes.map((change) => change.ref);
    expect(used.length).toBeGreaterThan(0);
    const closed = reduceSession(open, {
      type: 'closures_set',
      closures: [closing([], used)],
      now: NOW,
    });
    expect(closed.plan).not.toEqual(open.plan);
    if (closed.plan.kind === 'route') {
      expect(closed.plan.route.changes.map((change) => change.ref)).not.toEqual(used);
    }
  });

  it('opens them again at their end time, with the same route as before', () => {
    const [first] = pathsOf(open);
    if (first === undefined) throw new Error('the test route has no path');
    const closed = reduceSession(open, {
      type: 'closures_set',
      closures: [closing([first])],
      now: NOW,
    });
    // One second before the end the path is still closed, and the state is the same object.
    expect(reduceSession(closed, { type: 'closures_checked', now: ENDS - 1 })).toBe(closed);
    const later = reduceSession(closed, { type: 'closures_checked', now: ENDS });
    expect(later.closed).toEqual({ paths: [], connectors: [] });
    expect(later.closures).toEqual([]);
    expect(later.plan).toEqual(open.plan);
    // And a further check changes nothing.
    expect(reduceSession(later, { type: 'closures_checked', now: ENDS + 1 })).toBe(later);
  });

  it('drops a closure that has ended already when the answer is read', () => {
    const [first] = pathsOf(open);
    if (first === undefined) throw new Error('the test route has no path');
    const state = reduceSession(open, {
      type: 'closures_set',
      closures: [{ ...closing([first]), endsAtMs: NOW - 1 }],
      now: NOW,
    });
    expect(state.closures).toEqual([]);
    expect(state.plan).toEqual(open.plan);
  });

  it('keeps the closures through a later choice, and plans every route around them', () => {
    const [first] = pathsOf(open);
    if (first === undefined) throw new Error('the test route has no path');
    const closed = reduceSession(open, {
      type: 'closures_set',
      closures: [closing([first])],
      now: NOW,
    });
    const other = reduceSession(closed, { type: 'mode_chosen', mode: 'step_free' });
    expect(other.closed.paths).toEqual([first]);
    if (other.plan.kind === 'route') expect(pathsOf(other)).not.toContain(first);
  });

  it('closes a reference the map has not got as nothing at all', () => {
    const state = reduceSession(open, {
      type: 'closures_set',
      closures: [closing(['no-such-path'], ['no-such-connector'])],
      now: NOW,
    });
    expect(state.plan).toEqual(open.plan);
  });
});
