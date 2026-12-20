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
  it('is null with nothing in force', () => {
    expect(closureNote([], 0)).toBeNull();
    expect(closureNote([closure()], 1_000)).toBeNull();
  });

  it('names the reasons from the closed list, in a fixed order, once each', () => {
    const note = closureNote(
      [
        closure({ reason: 'lift_out_of_service' }),
        closure({ reason: 'works' }),
        closure({ reason: 'lift_out_of_service' }),
        closure({ reason: 'hazard', endsAtMs: 10 }),
      ],
      500,
    );
    expect(note).toBe(
      'Some paths are closed for now (works, a lift out of service). Routes go around them.',
    );
  });
});
