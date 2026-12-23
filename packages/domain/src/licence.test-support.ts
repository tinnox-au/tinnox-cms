// fast-check generators for licences (docs/licence-phase-1-build-spec.md section 4.2).
//
// Instants are drawn on a coarse grid around a fixed moment, so licences often touch, overlap
// and meet `now` exactly, which is where the half-open periods matter. A void licence (its end
// not after its start) is drawn on purpose as well as by chance.
import fc from 'fast-check';
import { LICENCE_SCREENS_MAX } from '@tinnox/contracts';
import type { LicenceGrant } from './licence.ts';

/** A fixed moment; every drawn instant is a whole number of steps from it. */
export const ORIGIN = Date.parse('2027-03-01T00:00:00.000Z');
/** The grid every drawn instant is on. */
export const STEP = 3_600_000;
// Short, so drawn instants collide: at 8 steps `now` falls on a start or an end in about 31 % of
// draws, and a licence starts at the latest end of those that count in about 8 %.
const SPAN = 8;

/** An instant within SPAN steps either side of ORIGIN. */
export const instantArb: fc.Arbitrary<number> = fc
  .integer({ min: -SPAN, max: SPAN })
  .map((n) => ORIGIN + n * STEP);

const screensArb = fc.integer({ min: 1, max: LICENCE_SCREENS_MAX });

/** Any licence the table can hold: `endsAt >= startsAt`, so some are void. */
export const grantArb: fc.Arbitrary<LicenceGrant> = fc
  .tuple(screensArb, instantArb, fc.integer({ min: 0, max: SPAN }), fc.boolean())
  .map(([screens, startsAt, length, trial]) => ({
    screens,
    startsAt,
    endsAt: startsAt + length * STEP,
    trial,
  }));

/** A void licence, including one whose end is before its start (never written, but harmless). */
export const voidGrantArb: fc.Arbitrary<LicenceGrant> = fc
  .tuple(screensArb, instantArb, fc.integer({ min: 0, max: SPAN }), fc.boolean())
  .map(([screens, startsAt, back, trial]) => ({
    screens,
    startsAt,
    endsAt: startsAt - back * STEP,
    trial,
  }));

export const grantsArb: fc.Arbitrary<LicenceGrant[]> = fc.array(grantArb, { maxLength: 8 });
