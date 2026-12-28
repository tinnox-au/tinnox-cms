import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LICENCE_INTERVALS, type LicenceInterval } from '@tinnox/contracts';
import { sydneyDateOf, sydneyHourOn } from './licence.ts';
import { endingBannerFromOf } from './licence-notices.ts';
import { paidPeriodOf, type LicencePeriod, type PaidOffer } from './licence-payment.ts';

// docs/licence-stripe-design.md section 5.3, and D11: every run draws a fresh seed, and a failure
// prints the seed and the shrunk counterexample. A counterexample is committed below as a plain
// example test with its fix, never as a seed or path. The expected dates come from Sydney's clock
// and plain calendar arithmetic, not from the code under test. Some draws that matter are rare, such
// as a licence that ends on the 31st, so most properties run 1,000 times: 100 runs would often miss
// a fault there.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Each kind of offer: its lead in days, and the kind of cover it buys. */
const KINDS = {
  month: { lead: 7, cover: 'monthly' },
  year: { lead: 60, cover: 'yearly' },
} as const;

/**
 * An offer and the instant of a payment for it. Every instant is one of a few within 100 days of
 * each other, from 2026 to 2036, so periods often touch, overlap and meet `now`. Each is a Sydney
 * midnight or any minute, as staff can end a licence at once. A period takes two of them in either
 * order, so more than half of the periods are void.
 */
const paymentArb = fc
  .tuple(
    fc.nat({ max: 3_650 }),
    fc.array(
      fc.tuple(fc.nat({ max: 100 }), fc.oneof(fc.constant(0), fc.nat({ max: 24 * 60 - 1 }))),
      { minLength: 2, maxLength: 8 },
    ),
  )
  .chain(([from, marks]) => {
    const instantArb = fc.constantFrom(
      ...marks.map(([day, minute]) => sydneyHourOn('2026-01-01', 0, from + day) + minute * MINUTE),
    );
    const periodsArb = fc.array(fc.record({ startsAt: instantArb, endsAt: instantArb }), {
      maxLength: 4,
    });
    return fc.record({
      now: instantArb,
      offer: fc.record({
        interval: fc.constantFrom(...LICENCE_INTERVALS),
        notBefore: fc.option(instantArb, { freq: 2 }),
        own: periodsArb,
        followed: periodsArb,
        trials: periodsArb,
      }),
    });
  });

const isReal = (p: LicencePeriod): boolean => p.startsAt < p.endsAt;

const runsAt =
  (now: number) =>
  (trial: LicencePeriod): boolean =>
    trial.startsAt <= now && now < trial.endsAt;

/** The licence of a payment that must buy one. */
function bought(offer: PaidOffer, now: number): LicencePeriod {
  const paid = paidPeriodOf(offer, now);
  if ('refused' in paid) throw new Error(`the payment was refused: ${paid.refused}`);
  return paid;
}

const clock = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Sydney',
  hourCycle: 'h23',
  timeStyle: 'medium',
});

/** The Sydney date of `t`, as the midnight in UTC of that date. */
const dateOf = (t: number): number => Date.parse(sydneyDateOf(t));

const dayOfMonth = (t: number): number => new Date(dateOf(t)).getUTCDate();

/** The date a month or year after `date`: the day steps back until the month has it. */
function onward(date: number, interval: LicenceInterval): number {
  const from = new Date(date);
  const year = from.getUTCFullYear() + (interval === 'year' ? 1 : 0);
  const month = from.getUTCMonth() + (interval === 'month' ? 1 : 0);
  let day = from.getUTCDate();
  while (new Date(Date.UTC(year, month, day)).getUTCDate() !== day) day -= 1;
  return Date.UTC(year, month, day);
}

describe('paidPeriodOf: properties', () => {
  // The whole rule, whatever the facts. A paid licence starts the instant the last of what comes
  // before it ends, which a running trial does only when the offer names no first day. It ends at
  // the midnight one month or year after the first midnight from its start. It is refused only when
  // that lies past the limit, which the offer's own licences do not move.
  it('starts where all that comes before it ends, runs a month or year, and is refused past the limit', () => {
    fc.assert(
      fc.property(paymentArb, ({ offer, now }) => {
        const { interval, notBefore, own, followed } = offer;
        const trials = notBefore === null ? offer.trials.filter(runsAt(now)) : [];
        const lastEnd = (from: number, periods: readonly LicencePeriod[]): number =>
          Math.max(from, ...periods.filter(isReal).map((p) => p.endsAt));
        const earliest = lastEnd(Math.max(now, notBefore ?? now), [...followed, ...trials]);
        const startsAt = lastEnd(earliest, own);
        const partDay = clock.format(startsAt) === '00:00:00' ? 0 : DAY;
        const endDate = onward(dateOf(startsAt) + partDay, interval);
        const paid = paidPeriodOf(offer, now);
        if (endDate > onward(dateOf(earliest) + KINDS[interval].lead * DAY, interval)) {
          expect(paid).toEqual({ refused: 'too_far_ahead' });
        } else {
          expect(paid).toEqual({ startsAt, endsAt: expect.any(Number) as number });
          const { endsAt } = paid as LicencePeriod;
          expect([dateOf(endsAt), clock.format(endsAt)]).toEqual([endDate, '00:00:00']);
        }
      }),
      { numRuns: 1_000 },
    );
  });

  // The portal invites the next payment from the instant the ending banner shows. The rule takes it
  // from that instant, with no day lost or gained, and not a millisecond before. Only when the
  // licence ends on the 29th to the 31st can that be earlier, by at most three days, because the
  // dates just before it come to the same date a month or year on: outside a leap year, 28 to
  // 31 January all come to 28 February. An offer that names no first day starts after a trial that
  // runs when it is paid for, and an organisation has only one (docs/licence-trials-design.md
  // section 3.5), so its next payment is drawn with none.
  it('takes the next payment from the instant the ending banner shows', () => {
    fc.assert(
      fc.property(paymentArb, ({ offer, now }) => {
        const last = bought({ ...offer, own: [] }, now);
        const trials = offer.notBefore === null ? [] : offer.trials;
        const again = { ...offer, own: [last], trials };
        const shows = endingBannerFromOf(KINDS[offer.interval].cover, last.endsAt);
        const next = bought(again, shows);
        expect(next.startsAt).toBe(last.endsAt);
        const early = dayOfMonth(last.endsAt) - dayOfMonth(next.endsAt);
        expect([0, 1, 2, 3]).toContain(early);
        const opens = shows - early * DAY;
        expect(paidPeriodOf(again, opens)).toEqual(next);
        expect(paidPeriodOf(again, opens - 1)).toEqual({ refused: 'too_far_ahead' });
      }),
      { numRuns: 1_000 },
    );
  });

  // Whatever has been paid before, a second payment at the same instant buys nothing.
  it('refuses the second of two payments at the same instant', () => {
    fc.assert(
      fc.property(paymentArb, ({ offer, now }) => {
        const first = paidPeriodOf(offer, now);
        const own = 'refused' in first ? offer.own : [...offer.own, first];
        expect(paidPeriodOf({ ...offer, own }, now)).toEqual({ refused: 'too_far_ahead' });
      }),
      { numRuns: 1_000 },
    );
  });

  // However many payments arrive, the cover of an offer never runs past the limit worked out for
  // the latest: the lead, and then one month or year, after the date a first payment would start
  // now. A payment arrives on every day from the first until the licence it bought ends.
  it('never lets the cover of an offer run past the limit, however many payments arrive', () => {
    fc.assert(
      fc.property(paymentArb, ({ offer, now }) => {
        const first = bought({ ...offer, own: [] }, now);
        const own = [first];
        for (let at = now; at < first.endsAt; at += DAY) {
          const paid = paidPeriodOf({ ...offer, own }, at);
          if ('refused' in paid) continue;
          own.push(paid);
          const earliest = bought({ ...offer, own: [] }, at).startsAt;
          expect(dateOf(paid.endsAt)).toBeLessThanOrEqual(
            onward(dateOf(earliest) + KINDS[offer.interval].lead * DAY, offer.interval),
          );
        }
        expect(own.length).toBeGreaterThan(1);
      }),
      { numRuns: 50 },
    );
  });

  // The facts decide, not the order in which the database lists them.
  it('does not depend on the order of the licences in a list', () => {
    fc.assert(
      fc.property(paymentArb, ({ offer, now }) => {
        const turned = {
          ...offer,
          own: offer.own.toReversed(),
          followed: offer.followed.toReversed(),
          trials: offer.trials.toReversed(),
        };
        expect(paidPeriodOf(turned, now)).toEqual(paidPeriodOf(offer, now));
      }),
      { numRuns: 1_000 },
    );
  });

  // A void licence is no licence, and a trial counts only while it runs: the answer is the same
  // with them as without them.
  it('never changes when a void licence, or a trial that does not run, is added', () => {
    fc.assert(
      fc.property(paymentArb, ({ offer, now }) => {
        const without = {
          ...offer,
          own: offer.own.filter(isReal),
          followed: offer.followed.filter(isReal),
          trials: offer.trials.filter(runsAt(now)),
        };
        expect(paidPeriodOf(offer, now)).toEqual(paidPeriodOf(without, now));
      }),
      { numRuns: 1_000 },
    );
  });
});
