import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LICENCE_SCREENS_MAX } from '@tinnox/contracts';
import { counts, licenceStateOf, limitDropsOf, trialCoverOf } from './licence.ts';
import { STEP, grantArb, grantsArb, instantArb, voidGrantArb } from './licence.test-support.ts';

// docs/licence-phase-1-build-spec.md section 4.2, and D11: every run draws a fresh seed, and a
// failure prints the seed and the shrunk counterexample. A counterexample is committed below as
// a plain example test with its fix, never as a seed or path.

describe('licenceStateOf: properties', () => {
  it('draws void licences as void and the others as not', () => {
    fc.assert(
      fc.property(voidGrantArb, grantArb, (v, g) => {
        expect(v.endsAt <= v.startsAt).toBe(true);
        expect(g.endsAt >= g.startsAt).toBe(true);
      }),
    );
  });

  it('does not depend on the order of the licences', () => {
    fc.assert(
      fc.property(
        grantsArb.chain((grants) =>
          fc.tuple(
            fc.constant(grants),
            fc.shuffledSubarray(grants, {
              minLength: grants.length,
            }),
          ),
        ),
        instantArb,
        ([grants, shuffled], now) => {
          expect(licenceStateOf(shuffled, now)).toEqual(licenceStateOf(grants, now));
          expect(licenceStateOf([...grants].reverse(), now)).toEqual(licenceStateOf(grants, now));
        },
      ),
    );
  });

  it('never changes when a void licence is added', () => {
    fc.assert(
      fc.property(grantsArb, voidGrantArb, fc.nat(), instantArb, (grants, v, at, now) => {
        const withVoid = [...grants];
        withVoid.splice(at % (grants.length + 1), 0, v);
        expect(licenceStateOf(withVoid, now)).toEqual(licenceStateOf(grants, now));
      }),
    );
  });

  it('limits to the sum of the screens of the licences that count', () => {
    fc.assert(
      fc.property(grantsArb, instantArb, (grants, now) => {
        const sum = grants
          .filter((grant) => counts(grant, now))
          .reduce((total, grant) => total + grant.screens, 0);
        expect(licenceStateOf(grants, now).limit).toBe(sum);
      }),
    );
  });

  it('when active, is active at every instant before activeUntil and not at activeUntil', () => {
    fc.assert(
      fc.property(
        grantsArb,
        instantArb,
        fc.array(fc.double({ min: 0, max: 1, noNaN: true })),
        (grants, now, fractions) => {
          const result = licenceStateOf(grants, now);
          if (result.state !== 'active' || result.activeUntil === null) return;
          const until = result.activeUntil;
          expect(until).toBeGreaterThan(now);
          expect(licenceStateOf(grants, until).state).not.toBe('active');
          const samples = [now, until - 1, ...grants.flatMap((g) => [g.startsAt, g.endsAt - 1])];
          for (const f of fractions) samples.push(now + Math.floor(f * (until - now)));
          for (const t of samples) {
            if (t < now || t >= until) continue;
            expect(licenceStateOf(grants, t).state, String(t)).toBe('active');
          }
        },
      ),
    );
  });

  it('when locked, was locked since an instant at or before now', () => {
    fc.assert(
      fc.property(grantsArb, instantArb, (grants, now) => {
        const result = licenceStateOf(grants, now);
        if (result.state !== 'locked') return;
        expect(result.lockedSince).not.toBeNull();
        expect(result.lockedSince ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(now);
        expect(result.limit).toBe(0);
        expect(result.activeUntil).toBeNull();
      }),
    );
  });
});

describe('trialCoverOf: properties (docs/licence-trials-design.md section 4.3)', () => {
  it('leaves the state alone: marking licences as trials changes no state, limit or end', () => {
    fc.assert(
      fc.property(grantsArb, instantArb, (grants, now) => {
        const asTrials = grants.map((grant) => ({ ...grant, trial: true }));
        const asLicences = grants.map((grant) => ({ ...grant, trial: false }));
        expect(licenceStateOf(asTrials, now)).toEqual(licenceStateOf(asLicences, now));
      }),
    );
  });

  it('is false in a try-out, and false with no trial at all', () => {
    fc.assert(
      fc.property(grantsArb, instantArb, (grants, now) => {
        if (licenceStateOf(grants, now).state === 'tryout') {
          expect(trialCoverOf(grants, now)).toBe(false);
        }
        const asLicences = grants.map((grant) => ({ ...grant, trial: false }));
        expect(trialCoverOf(asLicences, now)).toBe(false);
      }),
    );
  });

  it('never changes when a void licence is added, a void trial included', () => {
    fc.assert(
      fc.property(grantsArb, voidGrantArb, instantArb, (grants, v, now) => {
        expect(trialCoverOf([...grants, v], now)).toBe(trialCoverOf(grants, now));
      }),
    );
  });
});

describe('limitDropsOf: properties (docs/licence-parked-screens-design.md section 3.10)', () => {
  it('names the drops that a walk of every step finds, up to the lock', () => {
    fc.assert(
      fc.property(
        grantsArb,
        instantArb,
        fc.integer({ min: 0, max: 2 * LICENCE_SCREENS_MAX }),
        (grants, now, inUse) => {
          // Every drawn instant is on the grid, so the limit changes nowhere between two steps.
          const found: { at: number; limit: number }[] = [];
          let state = licenceStateOf(grants, now);
          let parked = Math.max(0, inUse - state.limit);
          for (let at = now + STEP; state.state === 'active'; at += STEP) {
            state = licenceStateOf(grants, at);
            if (state.state === 'active' && inUse - state.limit > parked) {
              parked = inUse - state.limit;
              found.push({ at, limit: state.limit });
            }
          }
          expect(limitDropsOf(grants, now, inUse)).toEqual(found);
        },
      ),
    );
  });
});
