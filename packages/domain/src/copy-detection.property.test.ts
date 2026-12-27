import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_RUN_STATE,
  RECENT_RUNS_MAX,
  RUN_WINDOW_MS,
  reduceRuns,
  type RunEvent,
  type RunState,
} from './copy-detection.ts';

// Properties of the copy-detection rule (docs/licence-copied-players-design.md section 6.3). Every
// run draws a fresh seed; a counterexample is committed as a plain example test in
// copy-detection.test.ts with its fix.

const REG_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const REG_B = 'aaaaaaaa-0000-4000-8000-000000000002';
const REGS = [REG_A, REG_B];
const ONE_RUN = '00000000-0000-4000-8000-000000000000';
const RUNS = Array.from(
  { length: 20 },
  (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
);
const T0 = Date.parse('2026-12-20T00:00:00.000Z');

/** A step: who reports, with which run, how long after the step before (negative: a clock step back). */
const stepArb = fc.record({
  reg: fc.constantFrom(...REGS),
  run: fc.option(fc.constantFrom(...RUNS), { nil: null }),
  gapMs: fc.oneof(
    fc.integer({ min: 0, max: 20_000 }),
    fc.integer({ min: 0, max: 2 * RUN_WINDOW_MS }),
    fc.integer({ min: 0, max: 30 * 60 * 60_000 }),
    fc.integer({ min: -5_000, max: 0 }),
  ),
});

function events(steps: readonly { reg: string; run: string | null; gapMs: number }[]): RunEvent[] {
  let t = T0;
  return steps.map((s) => {
    t += s.gapMs;
    return { registrationId: s.reg, run: s.run, receivedAt: new Date(t) };
  });
}

function check(state: RunState): void {
  expect(state.recentRuns.length).toBe(state.recentRunsAt.length);
  expect(state.recentRuns.length).toBeLessThanOrEqual(RECENT_RUNS_MAX);
  expect(new Set(state.recentRuns).size).toBe(state.recentRuns.length);
  expect(Number.isInteger(state.runReturns) && state.runReturns >= 0).toBe(true);
  expect(state.runReturns === 0 || state.runReturnsSince !== null).toBe(true);
  expect(state.copiesFirstSeenAt === null).toBe(state.copiesLastSeenAt === null);
}

describe('reduceRuns properties', () => {
  it('keeps its invariants, and the report it was given is first', () => {
    fc.assert(
      fc.property(fc.array(stepArb, { maxLength: 200 }), (steps) => {
        let state = EMPTY_RUN_STATE;
        for (const e of events(steps)) {
          state = reduceRuns(state, e);
          check(state);
          expect(state.registrationId).toBe(e.registrationId);
          expect(state.recentRuns[0]).toBe(e.run);
          expect(state.recentRunsAt[0]).toEqual(e.receivedAt);
        }
      }),
    );
  });

  it('one run, or runs that never repeat, never return', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 2 * RUN_WINDOW_MS }), { maxLength: 100 }),
        fc.boolean(),
        (gaps, distinct) => {
          let state = EMPTY_RUN_STATE;
          let t = T0;
          gaps.forEach((gap, i) => {
            t += gap;
            const run = distinct
              ? `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
              : ONE_RUN;
            state = reduceRuns(state, {
              registrationId: REG_A,
              run,
              receivedAt: new Date(t),
            });
          });
          expect(state.runReturns).toBe(0);
          expect(state.copiesFirstSeenAt).toBeNull();
        },
      ),
    );
  });

  it('within one registration, no run a report chooses lowers a live count or ends an episode', () => {
    fc.assert(
      fc.property(
        fc.array(stepArb, { maxLength: 150 }),
        fc.option(fc.constantFrom(...RUNS), { nil: null }),
        fc.integer({ min: 0, max: 20_000 }),
        (steps, chosen, gapMs) => {
          let state = EMPTY_RUN_STATE;
          for (const e of events(steps)) state = reduceRuns(state, { ...e, registrationId: REG_A });
          const last = state.recentRunsAt[0]?.getTime() ?? T0;
          const receivedAt = new Date(last + gapMs);
          const next = reduceRuns(state, { registrationId: REG_A, run: chosen, receivedAt });
          const since = state.runReturnsSince;
          if (since !== null && receivedAt.getTime() - since.getTime() <= RUN_WINDOW_MS) {
            expect(next.runReturns).toBeGreaterThanOrEqual(state.runReturns);
            expect(next.runReturnsSince).toEqual(since);
          }
          // An episode is kept, or a new one starts at this report; it is never cleared.
          if (state.copiesFirstSeenAt !== null) {
            const kept = [state.copiesFirstSeenAt.getTime(), receivedAt.getTime()];
            expect(kept).toContain(next.copiesFirstSeenAt?.getTime());
            const seen = [state.copiesLastSeenAt?.getTime(), receivedAt.getTime()];
            expect(seen).toContain(next.copiesLastSeenAt?.getTime());
          }
        },
      ),
    );
  });

  it("another registration's report only ever starts afresh, whatever its run", () => {
    fc.assert(
      fc.property(
        fc.array(stepArb, { maxLength: 150 }),
        fc.option(fc.constantFrom(...RUNS), { nil: null }),
        (steps, chosen) => {
          let state = EMPTY_RUN_STATE;
          for (const e of events(steps)) state = reduceRuns(state, { ...e, registrationId: REG_A });
          const receivedAt = new Date((state.recentRunsAt[0]?.getTime() ?? T0) + 1);
          expect(reduceRuns(state, { registrationId: REG_B, run: chosen, receivedAt })).toEqual(
            reduceRuns(EMPTY_RUN_STATE, { registrationId: REG_B, run: chosen, receivedAt }),
          );
        },
      ),
    );
  });
});
