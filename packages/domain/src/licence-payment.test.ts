import { describe, expect, it } from 'vitest';
import type { LicenceInterval } from '@tinnox/contracts';
import { paidPeriodOf, type LicencePeriod, type PaidOffer } from './licence-payment.ts';
import { PAID_PERIOD_CASES, type Span } from './licence-payment.test-support.ts';

// docs/licence-stripe-design.md section 5.3.

const NOW = Date.parse('2031-12-17T14:00+11:00');
const OFFER: PaidOffer = { interval: 'month', notBefore: null, own: [], followed: [], trials: [] };

const period = ([from, to]: Span): LicencePeriod => ({
  startsAt: Date.parse(from),
  endsAt: Date.parse(to),
});

describe('paidPeriodOf: the case table', () => {
  it.each(PAID_PERIOD_CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const { notBefore, own = [], followed = [], trials = [], expected } = c;
    const offer = {
      interval: c.interval,
      notBefore: notBefore === undefined ? null : Date.parse(notBefore),
      own: own.map(period),
      followed: followed.map(period),
      trials: trials.map(period),
    };
    // The order of a list never matters, so each case is asked with its lists turned round too.
    const turned = {
      ...offer,
      own: offer.own.toReversed(),
      followed: offer.followed.toReversed(),
      trials: offer.trials.toReversed(),
    };
    for (const facts of [offer, turned]) {
      expect(paidPeriodOf(facts, Date.parse(c.now))).toEqual(
        expected === 'too_far_ahead' ? { refused: expected } : period(expected),
      );
    }
  });
});

describe('refusing an offer or a clock that is not one', () => {
  const licence = period(['2031-11-17T14:00+11:00', '2031-12-18T00:00+11:00']);

  it.each([
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    NOW + 0.5,
    '2031-12-18' as unknown as number,
    // As the database driver hands over a number of 64 bits.
    '1955277600000' as unknown as number,
    undefined as unknown as number,
  ])('throws a RangeError for %s as any instant', (bad) => {
    expect(() => paidPeriodOf({ ...OFFER, notBefore: NOW }, bad)).toThrow(RangeError);
    expect(() => paidPeriodOf({ ...OFFER, notBefore: bad }, NOW)).toThrow(RangeError);
    for (const list of ['own', 'followed', 'trials'] as const) {
      for (const end of ['startsAt', 'endsAt'] as const) {
        const offer = { ...OFFER, [list]: [licence, { ...licence, [end]: bad }] };
        expect(() => paidPeriodOf(offer, NOW), `${list} ${end}`).toThrow(RangeError);
      }
    }
  });

  it('throws a RangeError for an interval that is neither a month nor a year', () => {
    const interval = 'week' as LicenceInterval;
    expect(() => paidPeriodOf({ ...OFFER, interval }, NOW)).toThrow(RangeError);
  });
});
