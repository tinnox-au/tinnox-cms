/**
 * The case table of the period a payment buys (docs/licence-stripe-design.md section 5.3): one
 * line for each thing the rule must get right. ./licence-payment.test.ts holds paidPeriodOf to it.
 *
 * Every instant is Sydney's wall clock with its offset written out, worked out by hand from a
 * calendar and never with the code under test: +11:00 is summer time, +10:00 the rest of the year.
 * Summer time ends on 6 April 2031, 4 April 2032 and 3 April 2033, and begins on 5 October 2031.
 * 2032 is a leap year.
 */
import type { LicenceInterval } from '@tinnox/contracts';

/** The first instant a licence counts and the first instant after it. */
export type Span = readonly [from: string, to: string];

export interface PaidPeriodCase {
  readonly name: string;
  readonly interval: LicenceInterval;
  /** When the payment is handled. */
  readonly now: string;
  /** The offer's `not_before`. */
  readonly notBefore?: string;
  /** The licences this offer has already been paid for. */
  readonly own?: readonly Span[];
  /** The licences of the offer this one follows. */
  readonly followed?: readonly Span[];
  /** The organisation's trials. */
  readonly trials?: readonly Span[];
  readonly expected: Span | 'too_far_ahead';
}

const FIRST_MONTH: Span = ['2031-12-17T14:00+11:00', '2032-01-18T00:00+11:00'];
const FIRST_YEAR: Span = ['2031-12-17T14:00+11:00', '2032-12-18T00:00+11:00'];
const TRIAL: Span = ['2031-12-10T09:30+11:00', '2032-01-10T00:00+11:00'];

export const PAID_PERIOD_CASES: readonly PaidPeriodCase[] = [
  // One payment, and nothing else.
  {
    name: 'a first month runs from the payment to the end of the same date next month',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    expected: FIRST_MONTH,
  },
  {
    name: 'a first year runs from the payment to the end of the same date next year',
    interval: 'year',
    now: '2031-12-17T14:00+11:00',
    expected: FIRST_YEAR,
  },
  {
    name: 'a payment at midnight itself has no part day to give',
    interval: 'month',
    now: '2031-12-17T00:00+11:00',
    expected: ['2031-12-17T00:00+11:00', '2032-01-17T00:00+11:00'],
  },
  {
    name: 'a payment in the last minute of a day gets that minute and a month',
    interval: 'month',
    now: '2031-12-17T23:59+11:00',
    expected: ['2031-12-17T23:59+11:00', '2032-01-18T00:00+11:00'],
  },
  {
    name: 'a payment a millisecond before midnight gets that millisecond and a month',
    interval: 'month',
    now: '2031-12-16T23:59:59.999+11:00',
    expected: ['2031-12-16T23:59:59.999+11:00', '2032-01-17T00:00+11:00'],
  },
  {
    name: 'a payment a millisecond after midnight gets the rest of that day and a month',
    interval: 'month',
    now: '2031-12-17T00:00:00.001+11:00',
    expected: ['2031-12-17T00:00:00.001+11:00', '2032-01-18T00:00+11:00'],
  },

  // The end of a month, and leap years: a date the month does not have is its last day.
  {
    name: 'a month from 31 January ends on 28 February',
    interval: 'month',
    now: '2031-01-30T10:00+11:00',
    expected: ['2031-01-30T10:00+11:00', '2031-02-28T00:00+11:00'],
  },
  {
    name: 'a month from 31 January ends on 29 February in a leap year',
    interval: 'month',
    now: '2032-01-30T10:00+11:00',
    expected: ['2032-01-30T10:00+11:00', '2032-02-29T00:00+11:00'],
  },
  {
    name: 'the month after a short month keeps the short date',
    interval: 'month',
    now: '2031-02-27T10:00+11:00',
    own: [['2031-01-30T10:00+11:00', '2031-02-28T00:00+11:00']],
    expected: ['2031-02-28T00:00+11:00', '2031-03-28T00:00+11:00'],
  },
  {
    name: 'a month from 31 May ends on 30 June',
    interval: 'month',
    now: '2031-05-30T10:00+10:00',
    expected: ['2031-05-30T10:00+10:00', '2031-06-30T00:00+10:00'],
  },
  {
    name: 'a year from 29 February ends on 28 February',
    interval: 'year',
    now: '2032-02-28T10:00+11:00',
    expected: ['2032-02-28T10:00+11:00', '2033-02-28T00:00+11:00'],
  },
  {
    name: 'a year from 28 February ends on 28 February, in a leap year too',
    interval: 'year',
    now: '2031-02-27T10:00+11:00',
    expected: ['2031-02-27T10:00+11:00', '2032-02-28T00:00+11:00'],
  },

  // The clock changes: a licence ends at midnight in Sydney on both sides of one.
  {
    name: 'a month across the start of summer time still ends at midnight',
    interval: 'month',
    now: '2031-09-17T14:00+10:00',
    expected: ['2031-09-17T14:00+10:00', '2031-10-18T00:00+11:00'],
  },
  {
    name: 'a month across the end of summer time still ends at midnight',
    interval: 'month',
    now: '2032-03-17T14:00+11:00',
    expected: ['2032-03-17T14:00+11:00', '2032-04-18T00:00+10:00'],
  },
  {
    name: 'a payment in the hour that comes twice, the second time round',
    interval: 'month',
    now: '2032-04-04T02:30+10:00',
    expected: ['2032-04-04T02:30+10:00', '2032-05-05T00:00+10:00'],
  },

  // The next period of the same offer: accepted from the day the ending banner shows.
  {
    name: 'the next month, paid at the first instant of the 7 days, starts where the last one ends',
    interval: 'month',
    now: '2032-01-11T00:00+11:00',
    own: [FIRST_MONTH],
    expected: ['2032-01-18T00:00+11:00', '2032-02-18T00:00+11:00'],
  },
  {
    name: 'the next month, paid a minute before the 7 days, is refused',
    interval: 'month',
    now: '2032-01-10T23:59+11:00',
    own: [FIRST_MONTH],
    expected: 'too_far_ahead',
  },
  {
    name: 'the third month starts where the second ends',
    interval: 'month',
    now: '2032-02-11T00:00+11:00',
    own: [FIRST_MONTH, ['2032-01-18T00:00+11:00', '2032-02-18T00:00+11:00']],
    expected: ['2032-02-18T00:00+11:00', '2032-03-18T00:00+11:00'],
  },
  {
    name: 'the next year, paid at the first instant of the 60 days, starts where the last one ends',
    interval: 'year',
    now: '2032-10-19T00:00+11:00',
    own: [FIRST_YEAR],
    expected: ['2032-12-18T00:00+11:00', '2033-12-18T00:00+11:00'],
  },
  {
    name: 'the next year, paid a minute before the 60 days, is refused',
    interval: 'year',
    now: '2032-10-18T23:59+11:00',
    own: [FIRST_YEAR],
    expected: 'too_far_ahead',
  },
  {
    name: 'the year after one that ends at the start of 1 March of a leap year, paid a minute too early',
    interval: 'year',
    now: '2031-12-31T23:59+11:00',
    own: [['2031-02-28T10:00+11:00', '2032-03-01T00:00+11:00']],
    expected: 'too_far_ahead',
  },
  // The limit is the days first and then the month or year, on Sydney's calendar. These four catch
  // the other order, both added at once, days of 24 hours and the calendar of UTC.
  {
    name: 'the next month across the end of February, at the first instant of the 7 days',
    interval: 'month',
    now: '2031-02-22T00:00+11:00',
    own: [['2031-01-31T10:00+11:00', '2031-03-01T00:00+11:00']],
    expected: ['2031-03-01T00:00+11:00', '2031-04-01T00:00+11:00'],
  },
  {
    name: 'the next year before a leap year, at the first instant of the 60 days',
    interval: 'year',
    now: '2031-02-14T00:00+11:00',
    own: [['2030-04-14T10:00+10:00', '2031-04-15T00:00+10:00']],
    expected: ['2031-04-15T00:00+10:00', '2032-04-15T00:00+10:00'],
  },
  {
    name: 'the next month, with the end of summer time inside the 7 days',
    interval: 'month',
    now: '2032-04-01T00:00+11:00',
    own: [['2032-03-07T10:00+11:00', '2032-04-08T00:00+10:00']],
    expected: ['2032-04-08T00:00+10:00', '2032-05-08T00:00+10:00'],
  },
  {
    name: 'a minute before the 7 days, with the start of summer time inside them, is refused',
    interval: 'month',
    now: '2031-10-02T23:59+10:00',
    own: [['2031-09-09T10:00+10:00', '2031-10-10T00:00+11:00']],
    expected: 'too_far_ahead',
  },
  // The earliest the rule ever takes one: 28 January, 7 days after the payment, and 31 January,
  // where the licence ends, both come to 28 February a month on.
  {
    name: 'the month after one that ends on 31 January, paid three days before the 7 days',
    interval: 'month',
    now: '2031-01-21T00:00+11:00',
    own: [['2030-12-30T10:00+11:00', '2031-01-31T00:00+11:00']],
    expected: ['2031-01-31T00:00+11:00', '2031-02-28T00:00+11:00'],
  },
  {
    name: 'the month after one that ends on 31 January, paid a minute earlier still, is refused',
    interval: 'month',
    now: '2031-01-20T23:59+11:00',
    own: [['2030-12-30T10:00+11:00', '2031-01-31T00:00+11:00']],
    expected: 'too_far_ahead',
  },
  {
    name: 'a second payment for the same month is refused',
    interval: 'month',
    now: '2031-12-17T14:05+11:00',
    own: [FIRST_MONTH],
    expected: 'too_far_ahead',
  },
  {
    name: 'a second payment for the same year is refused',
    interval: 'year',
    now: '2031-12-17T14:05+11:00',
    own: [FIRST_YEAR],
    expected: 'too_far_ahead',
  },
  {
    name: 'the latest end of the offer counts, in whatever order its licences come',
    interval: 'month',
    now: '2032-01-12T09:00+11:00',
    own: [['2032-01-18T00:00+11:00', '2032-02-18T00:00+11:00'], FIRST_MONTH],
    expected: 'too_far_ahead',
  },
  {
    name: 'a payment after the licence ended starts now: the days without are not given back',
    interval: 'month',
    now: '2032-02-03T09:30+11:00',
    own: [FIRST_MONTH],
    expected: ['2032-02-03T09:30+11:00', '2032-03-04T00:00+11:00'],
  },

  // Staff ended, voided or lengthened a paid licence.
  {
    name: 'a licence staff ended early does not hold the next one back',
    interval: 'month',
    now: '2031-12-28T10:00+11:00',
    own: [['2031-12-17T14:00+11:00', '2031-12-25T16:20+11:00']],
    expected: ['2031-12-28T10:00+11:00', '2032-01-29T00:00+11:00'],
  },
  {
    name: 'a payment on the day staff ended the licence starts then',
    interval: 'month',
    now: '2031-12-25T18:00+11:00',
    own: [['2031-12-17T14:00+11:00', '2031-12-25T16:20+11:00']],
    expected: ['2031-12-25T18:00+11:00', '2032-01-26T00:00+11:00'],
  },
  {
    name: 'a licence staff ended on the day it was paid counts to that midnight, though it is shorter than a day',
    interval: 'month',
    now: '2031-12-17T15:00+11:00',
    own: [['2031-12-17T14:00+11:00', '2031-12-18T00:00+11:00']],
    expected: ['2031-12-18T00:00+11:00', '2032-01-18T00:00+11:00'],
  },
  {
    name: 'a licence staff ended early does not hide the next one, paid in advance and still to come',
    interval: 'month',
    now: '2032-01-14T10:00+11:00',
    own: [
      ['2031-12-17T14:00+11:00', '2032-01-13T16:20+11:00'],
      ['2032-01-18T00:00+11:00', '2032-02-18T00:00+11:00'],
    ],
    expected: 'too_far_ahead',
  },
  {
    name: 'a licence staff lengthened ends last, though the next one began later',
    interval: 'month',
    now: '2032-02-15T09:00+11:00',
    own: [
      ['2031-12-17T14:00+11:00', '2032-03-01T00:00+11:00'],
      ['2032-01-18T00:00+11:00', '2032-02-18T00:00+11:00'],
    ],
    expected: 'too_far_ahead',
  },
  {
    name: 'a void licence of the offer is no licence',
    interval: 'month',
    now: '2031-12-20T10:00+11:00',
    own: [['2032-01-18T00:00+11:00', '2032-01-18T00:00+11:00']],
    expected: ['2031-12-20T10:00+11:00', '2032-01-21T00:00+11:00'],
  },
  {
    name: 'a void licence does not hide the one before it, which still runs',
    interval: 'month',
    now: '2032-01-12T09:00+11:00',
    own: [FIRST_MONTH, ['2032-01-18T00:00+11:00', '2032-01-18T00:00+11:00']],
    expected: ['2032-01-18T00:00+11:00', '2032-02-18T00:00+11:00'],
  },

  // An offer that names its first day.
  {
    name: 'an offer from a later day starts on that day, however early it is paid',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    notBefore: '2032-03-01T00:00+11:00',
    expected: ['2032-03-01T00:00+11:00', '2032-04-01T00:00+11:00'],
  },
  {
    name: 'a second payment before that day is refused',
    interval: 'month',
    now: '2031-12-20T10:00+11:00',
    notBefore: '2032-03-01T00:00+11:00',
    own: [['2032-03-01T00:00+11:00', '2032-04-01T00:00+11:00']],
    expected: 'too_far_ahead',
  },
  {
    name: 'an offer from a later day, paid again after staff voided its licence, still starts on that day',
    interval: 'month',
    now: '2031-12-20T10:00+11:00',
    notBefore: '2032-03-01T00:00+11:00',
    own: [['2032-03-01T00:00+11:00', '2032-03-01T00:00+11:00']],
    expected: ['2032-03-01T00:00+11:00', '2032-04-01T00:00+11:00'],
  },
  {
    name: 'a first day that has passed changes nothing',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    notBefore: '2031-12-01T00:00+11:00',
    expected: FIRST_MONTH,
  },
  {
    name: 'a year from a later day',
    interval: 'year',
    now: '2031-12-17T14:00+11:00',
    notBefore: '2032-07-01T00:00+10:00',
    expected: ['2032-07-01T00:00+10:00', '2033-07-01T00:00+10:00'],
  },

  // An offer that follows another.
  {
    name: 'an offer that follows another starts where the other ends, however early it is paid',
    interval: 'month',
    now: '2031-12-20T10:00+11:00',
    followed: [['2031-04-01T00:00+11:00', '2032-04-01T00:00+11:00']],
    expected: ['2032-04-01T00:00+11:00', '2032-05-01T00:00+10:00'],
  },
  {
    name: 'a second payment before the other ends is refused',
    interval: 'month',
    now: '2031-12-20T10:05+11:00',
    followed: [['2031-04-01T00:00+11:00', '2032-04-01T00:00+11:00']],
    own: [['2032-04-01T00:00+11:00', '2032-05-01T00:00+10:00']],
    expected: 'too_far_ahead',
  },
  {
    name: 'the followed offer counts after the first payment too, when staff moved its end later',
    interval: 'month',
    now: '2032-04-28T09:00+10:00',
    own: [['2032-04-01T00:00+11:00', '2032-05-01T00:00+10:00']],
    followed: [['2031-04-01T00:00+11:00', '2032-06-01T00:00+10:00']],
    expected: ['2032-06-01T00:00+10:00', '2032-07-01T00:00+10:00'],
  },
  {
    name: 'a payment on the day staff ended the followed licence starts then',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    followed: [['2031-04-01T00:00+11:00', '2031-12-17T10:20+11:00']],
    expected: FIRST_MONTH,
  },
  {
    name: 'an offer that follows one that is over starts now',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    followed: [['2030-12-01T00:00+11:00', '2031-12-01T00:00+11:00']],
    expected: FIRST_MONTH,
  },
  {
    name: 'an offer that follows one whose only licence is void starts now',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    followed: [['2032-04-01T00:00+11:00', '2032-04-01T00:00+11:00']],
    expected: FIRST_MONTH,
  },
  {
    name: 'the latest end of the followed offer counts, in whatever order its licences come',
    interval: 'month',
    now: '2032-01-26T10:00+11:00',
    followed: [
      ['2032-02-01T00:00+11:00', '2032-03-01T00:00+11:00'],
      ['2032-01-01T00:00+11:00', '2032-02-01T00:00+11:00'],
    ],
    expected: ['2032-03-01T00:00+11:00', '2032-04-01T00:00+11:00'],
  },
  {
    name: 'a year that follows another, across the end of summer time',
    interval: 'year',
    now: '2032-03-10T10:00+11:00',
    followed: [['2031-04-19T10:00+10:00', '2032-04-20T00:00+10:00']],
    expected: ['2032-04-20T00:00+10:00', '2033-04-20T00:00+10:00'],
  },
  {
    name: 'a first day before the followed offer ends does not count',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    notBefore: '2032-01-01T00:00+11:00',
    followed: [['2031-04-01T00:00+11:00', '2032-04-01T00:00+11:00']],
    expected: ['2032-04-01T00:00+11:00', '2032-05-01T00:00+10:00'],
  },
  {
    name: 'a first day after the followed offer ends is the later, and counts',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    notBefore: '2032-03-01T00:00+11:00',
    followed: [['2031-02-01T00:00+11:00', '2032-02-01T00:00+11:00']],
    expected: ['2032-03-01T00:00+11:00', '2032-04-01T00:00+11:00'],
  },

  // A trial.
  {
    name: 'a payment during a trial starts the day after the trial',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    trials: [TRIAL],
    expected: ['2032-01-10T00:00+11:00', '2032-02-10T00:00+11:00'],
  },
  {
    name: 'a year paid during a trial starts the day after the trial',
    interval: 'year',
    now: '2031-12-17T14:00+11:00',
    trials: [TRIAL],
    expected: ['2032-01-10T00:00+11:00', '2033-01-10T00:00+11:00'],
  },
  {
    name: 'a second payment during the trial is refused',
    interval: 'month',
    now: '2031-12-17T14:05+11:00',
    trials: [TRIAL],
    own: [['2032-01-10T00:00+11:00', '2032-02-10T00:00+11:00']],
    expected: 'too_far_ahead',
  },
  {
    name: 'a payment during the trial, after staff voided the first licence, starts the day after it too',
    interval: 'month',
    now: '2031-12-20T10:00+11:00',
    own: [['2032-01-10T00:00+11:00', '2032-01-10T00:00+11:00']],
    trials: [TRIAL],
    expected: ['2032-01-10T00:00+11:00', '2032-02-10T00:00+11:00'],
  },
  {
    name: 'a trial that ends before the followed offer does not count',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    followed: [['2031-04-01T00:00+11:00', '2032-04-01T00:00+11:00']],
    trials: [TRIAL],
    expected: ['2032-04-01T00:00+11:00', '2032-05-01T00:00+10:00'],
  },
  {
    name: 'a trial that ends after the followed offer counts',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    followed: [['2030-12-01T00:00+11:00', '2031-12-01T00:00+11:00']],
    trials: [TRIAL],
    expected: ['2032-01-10T00:00+11:00', '2032-02-10T00:00+11:00'],
  },
  {
    name: 'an offer that names its first day is not held back by the trial',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    notBefore: '2031-12-17T00:00+11:00',
    trials: [TRIAL],
    expected: FIRST_MONTH,
  },
  {
    name: 'a first day that lies ahead, inside the trial, counts and not the trial',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    notBefore: '2032-01-01T00:00+11:00',
    trials: [TRIAL],
    expected: ['2032-01-01T00:00+11:00', '2032-02-01T00:00+11:00'],
  },
  {
    name: 'a first day that lies after the trial counts and not the trial',
    interval: 'month',
    now: '2031-12-17T14:00+11:00',
    notBefore: '2032-03-01T00:00+11:00',
    trials: [TRIAL],
    expected: ['2032-03-01T00:00+11:00', '2032-04-01T00:00+11:00'],
  },
  {
    name: 'a payment at the first instant of a trial starts the day after the trial',
    interval: 'month',
    now: '2031-12-10T09:30+11:00',
    trials: [TRIAL],
    expected: ['2032-01-10T00:00+11:00', '2032-02-10T00:00+11:00'],
  },
  {
    name: 'a trial that begins a minute after the payment changes nothing',
    interval: 'month',
    now: '2031-12-10T09:29+11:00',
    trials: [TRIAL],
    expected: ['2031-12-10T09:29+11:00', '2032-01-11T00:00+11:00'],
  },
  {
    name: 'a trial that is over changes nothing',
    interval: 'month',
    now: '2032-01-20T09:00+11:00',
    trials: [TRIAL],
    expected: ['2032-01-20T09:00+11:00', '2032-02-21T00:00+11:00'],
  },
];
