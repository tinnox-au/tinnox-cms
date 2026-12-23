import { describe, expect, it } from 'vitest';
import {
  closedAt,
  closureNote,
  inForce,
  NO_CLOSED,
  sameClosed,
  type ClosureWindow,
} from './closures.ts';

const closure = (overrides: Partial<ClosureWindow> = {}): ClosureWindow => ({
  pathRefs: ['p2', 'p1'],
  connectorRefs: ['lift-a'],
  reason: 'works',
  endsAtMs: 1_000,
  ...overrides,
});

describe('closures in force', () => {
  it('holds a closure until its end time, and not at it', () => {
    expect(inForce([closure()], 999)).toHaveLength(1);
    expect(inForce([closure()], 1_000)).toHaveLength(0);
    expect(inForce([closure()], 1_001)).toHaveLength(0);
  });

  it('closes each path and connector once, sorted, whichever closures name them', () => {
    const closed = closedAt(
      [closure(), closure({ pathRefs: ['p1', 'p3'], connectorRefs: [], endsAtMs: 5_000 })],
      0,
    );
    expect(closed).toEqual({ paths: ['p1', 'p2', 'p3'], connectors: ['lift-a'] });
  });

  it('opens what one closure closed when it ends, and keeps what a later one closes', () => {
    const windows = [closure(), closure({ pathRefs: ['p3'], connectorRefs: [], endsAtMs: 5_000 })];
    expect(closedAt(windows, 2_000)).toEqual({ paths: ['p3'], connectors: [] });
    expect(closedAt(windows, 5_000)).toBe(NO_CLOSED);
  });

  it('compares what is closed', () => {
    expect(sameClosed(closedAt([closure()], 0), closedAt([closure()], 0))).toBe(true);
    expect(sameClosed(closedAt([closure()], 0), NO_CLOSED)).toBe(false);
    expect(sameClosed(NO_CLOSED, closedAt([closure()], 5_000))).toBe(true);
  });
});

describe('the closure note', () => {
  /** A map that has p1 and lift-a, by any capitals, as the route finder finds them. */
  const map = {
    edgeIndex: (ref: string) => (ref.toLowerCase() === 'p1' ? 0 : undefined),
    connectorIndex: (ref: string) => (ref.toLowerCase() === 'lift-a' ? 0 : undefined),
  };
  const known = (overrides: Partial<ClosureWindow> = {}) =>
    closure({ pathRefs: ['P1'], ...overrides });

  it('is null with nothing in force', () => {
    expect(closureNote([], 0, map)).toBeNull();
    expect(closureNote([known()], 1_000, map)).toBeNull();
  });

  it('names the reasons from the closed list, in a fixed order, once each', () => {
    const note = closureNote(
      [
        known({ reason: 'lift_out_of_service' }),
        known({ reason: 'works' }),
        known({ reason: 'lift_out_of_service' }),
        known({ reason: 'hazard', endsAtMs: 10 }),
      ],
      500,
      map,
    );
    expect(note).toBe(
      'Some paths are closed for now (works, a lift out of service). Routes go around them. Follow the signs.',
    );
  });

  it('never says that a route goes round what the map does not have', () => {
    const gone = closure({ pathRefs: ['gone'], connectorRefs: [], reason: 'hazard' });
    expect(closureNote([gone], 0, map)).toBe(
      'Something here is closed for now (a hazard), but it could not be placed on this map, so a route may still lead that way. Follow the signs.',
    );
    const both =
      'Some paths are closed for now (works, a hazard). Routes go around those on this map. Something else that is closed could not be placed on it, so a route may still lead that way. Follow the signs.';
    expect(closureNote([known(), gone], 0, map)).toBe(both);
    // One closure of which the map has a part.
    expect(closureNote([closure({ pathRefs: ['p1', 'p2'] })], 0, map)).toBe(
      both.replace('works, a hazard', 'works'),
    );
    // A path's reference names no lift.
    expect(closureNote([closure({ pathRefs: [], connectorRefs: ['p1'] })], 0, map)).toMatch(
      /could not be placed/,
    );
  });
});
