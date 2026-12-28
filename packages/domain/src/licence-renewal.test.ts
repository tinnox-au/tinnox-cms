import { describe, expect, it } from 'vitest';
import type { LicenceInterval } from '@tinnox/contracts';
import { renewalByInvoice, type RenewalLicence, type RenewalOffer } from './licence-renewal.ts';

// docs/licence-stripe-design.md section 8.2. Every instant is Sydney's wall clock with its offset
// written out: +11:00 is summer time, which holds from 5 October 2031 to 4 April 2032.

const at = (sydney: string): number => Date.parse(sydney);

/** A licence by hand from `from` to `until`, written at its start, unless `facts` differ. */
const licence = (
  from: string,
  until: string,
  facts: { written?: string; offerId?: string; trial?: boolean } = {},
): RenewalLicence => ({
  screens: 5,
  startsAt: at(from),
  endsAt: at(until),
  createdAt: at(facts.written ?? from),
  trial: facts.trial ?? false,
  offerId: facts.offerId ?? null,
});

/** An open offer by the month, written on 10 December 2031, with nothing that says a first day. */
const offer = (
  id: string,
  facts: {
    interval?: LicenceInterval;
    firstDay?: string;
    follows?: string;
    written?: string;
    withdrawn?: string;
  } = {},
): RenewalOffer => ({
  id,
  interval: facts.interval ?? 'month',
  notBefore: facts.firstDay === undefined ? null : at(facts.firstDay),
  followsOfferId: facts.follows ?? null,
  createdAt: at(facts.written ?? '2031-12-10T10:00+11:00'),
  withdrawnAt: facts.withdrawn === undefined ? null : at(facts.withdrawn),
});

interface Story {
  readonly name: string;
  readonly now: string;
  readonly licences?: readonly RenewalLicence[];
  readonly offers: readonly RenewalOffer[];
  readonly answer: LicenceInterval | null;
}

/** The order in which the database lists the rows never matters, so each story is told both ways. */
function holds(stories: readonly Story[]): void {
  it.each(stories.map((story) => [story.name, story] as const))('%s', (_name, story) => {
    const { licences = [], offers, answer } = story;
    expect(renewalByInvoice({ licences, offers }, at(story.now))).toBe(answer);
    const turned = { licences: licences.toReversed(), offers: offers.toReversed() };
    expect(renewalByInvoice(turned, at(story.now))).toBe(answer);
  });
}

describe('in a try-out, an open offer always renews', () => {
  const now = '2031-12-20T12:00+11:00';
  holds([
    { name: 'no offer', now, offers: [], answer: null },
    { name: 'an offer by the month', now, offers: [offer('A')], answer: 'month' },
    {
      name: 'an offer by the year',
      now,
      offers: [offer('A', { interval: 'year' })],
      answer: 'year',
    },
    {
      name: 'an offer that staff withdrew',
      now,
      offers: [offer('A', { withdrawn: '2031-12-15T10:00+11:00' })],
      answer: null,
    },
    {
      name: 'an offer with a first day to come',
      now,
      offers: [offer('A', { firstDay: '2032-01-15T00:00+11:00' })],
      answer: 'month',
    },
  ]);
});

const TRIAL = licence('2031-12-12T09:30+11:00', '2032-01-12T00:00+11:00', { trial: true });

describe('a trial alone: an offer renews when paying it leaves no day without a licence', () => {
  const now = '2031-12-20T12:00+11:00';
  holds([
    { name: 'during a trial', now, licences: [TRIAL], offers: [offer('A')], answer: 'month' },
    {
      name: 'during a trial, with a first day before its end',
      now,
      licences: [TRIAL],
      offers: [offer('A', { interval: 'year', firstDay: '2031-12-20T00:00+11:00' })],
      answer: 'year',
    },
    {
      name: 'during a trial, with the day after its last as the first day',
      now,
      licences: [TRIAL],
      offers: [offer('A', { firstDay: '2032-01-12T00:00+11:00' })],
      answer: 'month',
    },
    {
      name: 'during a trial, with a first day a millisecond after its end',
      now,
      licences: [TRIAL],
      offers: [offer('A', { firstDay: '2032-01-12T00:00:00.001+11:00' })],
      answer: null,
    },
    {
      name: 'after a trial, at the first day',
      now: '2032-01-20T00:00+11:00',
      licences: [TRIAL],
      offers: [offer('A', { firstDay: '2032-01-20T00:00+11:00' })],
      answer: 'month',
    },
    {
      name: 'after a trial, a millisecond before the first day',
      now: '2032-01-19T23:59:59.999+11:00',
      licences: [TRIAL],
      offers: [offer('A', { firstDay: '2032-01-20T00:00+11:00' })],
      answer: null,
    },
    {
      name: 'after a trial, with a first day before its end',
      now: '2032-01-12T00:00+11:00',
      licences: [TRIAL],
      offers: [offer('A', { firstDay: '2031-12-20T00:00+11:00' })],
      answer: 'month',
    },
    {
      name: 'after a trial, for extra screens beside an offer withdrawn since',
      now: '2032-01-20T12:00+11:00',
      licences: [TRIAL],
      offers: [
        offer('A', { withdrawn: '2032-01-13T10:00+11:00' }),
        offer('B', { interval: 'year', written: '2031-12-11T10:00+11:00' }),
      ],
      answer: 'year',
    },
    {
      name: 'during a trial, with a licence on file from its end, and a first day before that one ends',
      now,
      licences: [
        TRIAL,
        licence('2032-01-12T00:00+11:00', '2032-02-12T00:00+11:00', {
          written: '2031-12-15T10:00+11:00',
        }),
      ],
      offers: [offer('A', { firstDay: '2032-02-01T00:00+11:00' })],
      answer: 'month',
    },
    {
      name: 'during a trial, withdrawn a millisecond from now by the clock of the database',
      now,
      licences: [TRIAL],
      offers: [offer('A', { withdrawn: '2031-12-20T12:00:00.001+11:00' })],
      answer: null,
    },
    {
      name: 'during a trial, but staff withdrew it',
      now,
      licences: [TRIAL],
      offers: [offer('A', { withdrawn: '2031-12-15T10:00+11:00' })],
      answer: null,
    },
  ]);
});

/** A licence by hand for January 2032. */
const JANUARY = licence('2032-01-01T00:00+11:00', '2032-02-01T00:00+11:00');
const OF_A = { offerId: 'A' };
const paid = (offerId: string) =>
  licence('2032-01-01T00:00+11:00', '2032-02-01T00:00+11:00', { offerId });

describe('while a licence counts, an offer renews whose next licence starts where cover ends', () => {
  const now = '2032-01-20T12:00+11:00';
  /** Within the last 7 days of January, in which the next month is taken (section 5.3). */
  const lastDays = '2032-01-26T12:00+11:00';
  holds([
    {
      name: 'the offer that paid for the licence, from the first day its next month is taken',
      now: '2032-01-25T00:00+11:00',
      licences: [paid('A')],
      offers: [offer('A')],
      answer: 'month',
    },
    {
      name: 'the same, a millisecond before that day',
      now: '2032-01-24T23:59:59.999+11:00',
      licences: [paid('A')],
      offers: [offer('A')],
      answer: null,
    },
    {
      name: 'the same by the year, from the first day its next year is taken',
      now: '2031-12-03T00:00+11:00',
      licences: [licence('2031-02-01T00:00+11:00', '2032-02-01T00:00+11:00', OF_A)],
      offers: [offer('A', { interval: 'year', written: '2031-01-20T10:00+11:00' })],
      answer: 'year',
    },
    {
      name: 'the same by the year, a millisecond before that day',
      now: '2031-12-02T23:59:59.999+11:00',
      licences: [licence('2031-02-01T00:00+11:00', '2032-02-01T00:00+11:00', OF_A)],
      offers: [offer('A', { interval: 'year', written: '2031-01-20T10:00+11:00' })],
      answer: null,
    },
    // A payment is judged from the end of what the offer waits for, so these are taken earlier.
    {
      name: 'an offer whose own licence ends 3 days after the trial that still runs beside it',
      now: '2032-01-05T12:00+11:00',
      licences: [TRIAL, licence('2032-01-01T00:00+11:00', '2032-01-15T00:00+11:00', OF_A)],
      offers: [offer('A', { written: '2031-12-20T10:00+11:00' })],
      answer: 'month',
    },
    {
      name: 'an offer whose own licence ends 4 days after its first day, which is still to come',
      now,
      licences: [JANUARY, licence('2032-02-01T00:00+11:00', '2032-02-05T00:00+11:00', OF_A)],
      offers: [offer('A', { firstDay: '2032-02-01T00:00+11:00' })],
      answer: 'month',
    },
    {
      name: 'an offer whose own licence ends 4 days after that of the offer it follows',
      now,
      licences: [
        paid('B'),
        licence('2032-02-01T00:00+11:00', '2032-02-05T00:00+11:00', {
          offerId: 'A',
          written: '2032-01-12T10:00+11:00',
        }),
      ],
      offers: [
        offer('A', { follows: 'B', written: '2032-01-11T10:00+11:00' }),
        offer('B', { withdrawn: '2032-01-11T10:00+11:00' }),
      ],
      answer: 'month',
    },
    {
      name: 'an offer by the month beside a longer licence by hand that ends the same day',
      now,
      licences: [
        licence('2031-12-11T00:00+11:00', '2032-02-01T00:00+11:00', {
          written: '2031-12-11T10:00+11:00',
        }),
        paid('A'),
      ],
      offers: [offer('A')],
      answer: null,
    },
    {
      name: 'the offer that follows that one, withdrawn since',
      now,
      licences: [paid('A')],
      offers: [
        offer('A', { withdrawn: '2032-01-10T10:00+11:00' }),
        offer('B', { interval: 'year', follows: 'A', written: '2032-01-10T10:00+11:00' }),
      ],
      answer: 'year',
    },
    {
      name: 'an offer with the day after the last as its first day',
      now,
      licences: [JANUARY],
      offers: [offer('A', { firstDay: '2032-02-01T00:00+11:00' })],
      answer: 'month',
    },
    {
      name: 'an offer whose first day is a millisecond after the end',
      now,
      licences: [JANUARY],
      offers: [offer('A', { firstDay: '2032-02-01T00:00:00.001+11:00' })],
      answer: null,
    },
    {
      name: 'an offer whose first day is a millisecond before the end',
      now,
      licences: [JANUARY],
      offers: [offer('A', { firstDay: '2032-01-31T23:59:59.999+11:00' })],
      answer: null,
    },
    {
      name: 'an offer whose own licence ends after its first day and after the offer it follows',
      now: lastDays,
      licences: [
        licence('2031-12-11T00:00+11:00', '2031-12-31T00:00+11:00', { offerId: 'A' }),
        paid('B'),
      ],
      offers: [
        offer('A', { withdrawn: '2031-12-20T10:00+11:00' }),
        offer('B', { follows: 'A', firstDay: '2031-12-25T00:00+11:00' }),
      ],
      answer: 'month',
    },
    {
      name: 'an offer with no first day, written before staff granted the licence by hand',
      now,
      licences: [JANUARY],
      offers: [offer('A')],
      answer: null,
    },
    {
      name: 'an offer whose customer staff bridged by hand, past the end of what it paid for',
      now,
      licences: [
        licence('2031-12-10T00:00+11:00', '2032-01-10T00:00+11:00', { offerId: 'A' }),
        licence('2032-01-10T00:00+11:00', '2032-02-01T00:00+11:00'),
      ],
      offers: [offer('A')],
      answer: null,
    },
    {
      name: 'an offer for extra screens beside a licence on paper that ends later',
      now,
      licences: [
        licence('2031-01-05T00:00+11:00', '2032-01-25T00:00+11:00', { offerId: 'A' }),
        licence('2031-01-01T00:00+11:00', '2032-02-01T00:00+11:00'),
      ],
      offers: [offer('A', { interval: 'year', written: '2031-01-04T10:00+11:00' })],
      answer: null,
    },
    {
      name: 'an offer for extra screens that end after the licence on paper beside them',
      now,
      licences: [JANUARY, licence('2032-01-10T00:00+11:00', '2032-02-05T00:00+11:00', OF_A)],
      offers: [offer('A', { interval: 'year', written: '2032-01-09T10:00+11:00' })],
      answer: null,
    },
    {
      name: 'the same, written in the same millisecond as the licence on paper',
      now,
      licences: [JANUARY, licence('2032-01-10T00:00+11:00', '2032-02-05T00:00+11:00', OF_A)],
      offers: [offer('A', { interval: 'year', written: '2032-01-01T00:00+11:00' })],
      answer: null,
    },
    {
      name: 'the same, at the instant the licence on paper ends',
      now: '2032-02-01T00:00+11:00',
      licences: [JANUARY, licence('2032-01-10T00:00+11:00', '2032-02-05T00:00+11:00', OF_A)],
      offers: [offer('A', { interval: 'year', written: '2032-01-09T10:00+11:00' })],
      answer: 'year',
    },
    {
      name: 'an offer whose licence ends with the licence on paper beside it',
      now,
      licences: [JANUARY, paid('A')],
      offers: [offer('A', { interval: 'year', written: '2032-01-09T10:00+11:00' })],
      answer: 'year',
    },
    {
      name: 'an offer whose customer staff gave extra screens by hand for a while',
      now: lastDays,
      licences: [paid('A'), licence('2032-01-10T00:00+11:00', '2032-01-30T00:00+11:00')],
      offers: [offer('A')],
      answer: 'month',
    },
    {
      name: 'an offer beside a licence on paper that is still to come and ends sooner',
      now: lastDays,
      licences: [
        paid('A'),
        licence('2032-01-28T00:00+11:00', '2032-01-30T00:00+11:00', {
          written: '2031-12-01T10:00+11:00',
        }),
      ],
      offers: [offer('A')],
      answer: 'month',
    },
    {
      name: 'an offer beside a licence that another offer paid for and that ends sooner',
      now,
      licences: [
        licence('2032-01-01T00:00+11:00', '2032-01-25T00:00+11:00', { offerId: 'B' }),
        licence('2032-01-10T00:00+11:00', '2032-02-05T00:00+11:00', OF_A),
      ],
      offers: [
        offer('A', { interval: 'year', written: '2032-01-09T10:00+11:00' }),
        offer('B', { withdrawn: '2032-01-12T10:00+11:00' }),
      ],
      answer: 'year',
    },
    {
      name: 'an offer whose licence a trial still runs beside',
      now: '2032-01-05T12:00+11:00',
      licences: [TRIAL, paid('A')],
      offers: [offer('A', { interval: 'year', written: '2031-12-20T10:00+11:00' })],
      answer: 'year',
    },
    {
      name: 'an offer whose own licence is not the last of the cover that runs on',
      now: lastDays,
      licences: [paid('A'), licence('2032-02-01T00:00+11:00', '2032-03-01T00:00+11:00')],
      offers: [offer('A')],
      answer: null,
    },
    {
      name: 'an offer whose later licence staff voided',
      now,
      licences: [
        licence('2031-12-10T00:00+11:00', '2032-01-25T00:00+11:00', { offerId: 'A' }),
        licence('2032-02-01T00:00+11:00', '2032-02-01T00:00+11:00', { offerId: 'A' }),
        JANUARY,
      ],
      offers: [offer('A')],
      answer: null,
    },
    {
      name: 'an offer beside the licence that another one paid for',
      now,
      licences: [paid('B')],
      offers: [offer('A'), offer('B', { withdrawn: '2032-01-10T10:00+11:00' })],
      answer: null,
    },
    {
      name: 'an offer with no first day while a trial counts beside a licence',
      now: '2032-01-05T12:00+11:00',
      licences: [TRIAL, JANUARY],
      offers: [offer('A')],
      answer: null,
    },
  ]);
});

describe('locked, an offer renews whose next licence starts at the payment, and not before cover ended', () => {
  const now = '2032-02-10T12:00+11:00';
  holds([
    {
      name: 'the offer that paid for the licence, at the instant it ends',
      now: '2032-02-01T00:00+11:00',
      licences: [paid('A')],
      offers: [offer('A')],
      answer: 'month',
    },
    {
      name: 'the offer that follows that one',
      now,
      licences: [paid('A')],
      offers: [
        offer('A', { withdrawn: '2032-02-05T10:00+11:00' }),
        offer('B', { interval: 'year', follows: 'A', written: '2032-02-05T10:00+11:00' }),
      ],
      answer: 'year',
    },
    {
      name: 'the offer that paid for the licence, once staff withdrew it',
      now,
      licences: [paid('A')],
      offers: [offer('A', { withdrawn: '2032-02-05T10:00+11:00' })],
      answer: null,
    },
    {
      name: 'an offer whose first day came after the end',
      now: '2032-02-10T00:00+11:00',
      licences: [JANUARY],
      offers: [offer('A', { firstDay: '2032-02-10T00:00+11:00' })],
      answer: 'month',
    },
    {
      name: 'the same, a millisecond before that day',
      now: '2032-02-09T23:59:59.999+11:00',
      licences: [JANUARY],
      offers: [offer('A', { firstDay: '2032-02-10T00:00+11:00' })],
      answer: null,
    },
    {
      name: 'an offer that waits for the old end of a licence that staff ended early',
      now,
      licences: [licence('2032-01-01T00:00+11:00', '2032-02-05T00:00+11:00')],
      offers: [offer('A', { firstDay: '2032-03-01T00:00+11:00' })],
      answer: null,
    },
    {
      name: 'an offer whose first day was a millisecond before the end',
      now,
      licences: [JANUARY],
      offers: [offer('A', { firstDay: '2032-01-31T23:59:59.999+11:00' })],
      answer: null,
    },
    {
      name: 'an offer whose customer staff bridged by hand, past the end of what it paid for',
      now,
      licences: [
        licence('2031-12-10T10:00+11:00', '2032-01-10T00:00+11:00', { offerId: 'A' }),
        licence('2032-01-10T00:00+11:00', '2032-02-01T00:00+11:00'),
      ],
      offers: [offer('A')],
      answer: null,
    },
  ]);
});

describe('locked, an offer with no next start renews when it was written with nothing beside it', () => {
  const now = '2032-02-10T12:00+11:00';
  /** The same offer in every story: its times differ, and what stands beside it. */
  const told = (
    name: string,
    answer: LicenceInterval | null,
    story: Partial<Pick<Story, 'licences' | 'offers'>> & { written?: string },
  ): Story => ({
    name,
    now,
    licences: story.licences ?? [JANUARY],
    offers: [
      offer('A', story.written === undefined ? {} : { written: story.written }),
      ...(story.offers ?? []),
    ],
    answer,
  });
  const VOID = licence('2032-01-25T00:00+11:00', '2032-01-25T00:00+11:00', {
    written: '2032-01-12T10:00+11:00',
  });
  holds([
    // Beside a licence.
    told('written before staff bridged the customer by hand', 'month', {}),
    told('written after the licence ended', 'month', { written: '2032-02-05T10:00+11:00' }),
    told('written at the instant the licence ended', 'month', {
      written: '2032-02-01T00:00+11:00',
    }),
    told('written a millisecond before the licence ended', null, {
      written: '2032-01-31T23:59:59.999+11:00',
    }),
    told('written while the licence ran', null, { written: '2032-01-20T10:00+11:00' }),
    told('written before the licence began, but after staff had granted it', null, {
      licences: [{ ...JANUARY, createdAt: at('2031-12-09T10:00+11:00') }],
    }),
    // The two instants are cut to the millisecond, so which came first is not known.
    told('written in the same millisecond as the licence', null, {
      licences: [{ ...JANUARY, createdAt: at('2031-12-10T10:00+11:00') }],
    }),
    told('written during a trial', 'month', {
      licences: [TRIAL, JANUARY],
      written: '2031-12-20T10:00+11:00',
    }),
    // When a licence became void is not stored, so it may have been to come at that moment.
    told('written after a licence that is void now', null, {
      licences: [JANUARY, VOID],
      written: '2032-02-05T10:00+11:00',
    }),
    told('written after a paid licence that is void now', null, {
      licences: [JANUARY, { ...VOID, offerId: 'B' }],
      written: '2032-02-05T10:00+11:00',
    }),
    told('written while a licence ran that an offer withdrawn by then had paid for', null, {
      licences: [paid('B')],
      offers: [
        offer('B', { written: '2031-12-09T10:00+11:00', withdrawn: '2032-01-05T10:00+11:00' }),
      ],
      written: '2032-01-20T10:00+11:00',
    }),
    told('written before a licence that is void now', 'month', { licences: [JANUARY, VOID] }),
    told('written after a trial that is void now', 'month', {
      licences: [JANUARY, { ...VOID, trial: true }],
      written: '2032-02-05T10:00+11:00',
    }),
    // Beside another offer. Every other one is withdrawn by now, or the answer could be its own.
    told('written while another offer was open', null, {
      offers: [
        offer('B', { written: '2031-12-09T10:00+11:00', withdrawn: '2031-12-15T10:00+11:00' }),
      ],
    }),
    told('written a millisecond before another offer was withdrawn', null, {
      offers: [
        offer('B', {
          written: '2031-12-09T10:00+11:00',
          withdrawn: '2031-12-10T10:00:00.001+11:00',
        }),
      ],
    }),
    told('written at the instant another offer was withdrawn', 'month', {
      offers: [
        offer('B', { written: '2031-12-09T10:00+11:00', withdrawn: '2031-12-10T10:00+11:00' }),
      ],
    }),
    told('written before another offer', 'month', {
      offers: [
        offer('B', { written: '2031-12-11T10:00+11:00', withdrawn: '2032-01-05T10:00+11:00' }),
      ],
    }),
    told('written in the same millisecond as another offer', null, {
      offers: [offer('B', { withdrawn: '2032-01-05T10:00+11:00' })],
    }),
    {
      name: 'written for extra screens beside an offer that is still open: the other one renews',
      now,
      licences: [JANUARY],
      offers: [
        offer('A', { interval: 'month' }),
        offer('B', { interval: 'year', written: '2031-12-11T10:00+11:00' }),
      ],
      answer: 'month',
    },
  ]);
});

describe('of several offers that renew, the one with the latest next start, then the one written last', () => {
  const now = '2031-12-20T12:00+11:00';
  const year = { interval: 'year' } as const;
  holds([
    {
      name: 'the later first day, though it was written first',
      now,
      offers: [
        offer('A', { ...year, firstDay: '2032-02-01T00:00+11:00' }),
        offer('B', { firstDay: '2032-01-01T00:00+11:00', written: '2031-12-11T10:00+11:00' }),
      ],
      answer: 'year',
    },
    {
      name: 'the one that has a next start, though it was written first',
      now,
      offers: [
        offer('A', { ...year, firstDay: '2032-01-01T00:00+11:00' }),
        offer('B', { written: '2031-12-11T10:00+11:00' }),
      ],
      answer: 'year',
    },
    {
      name: 'the later written, when both have the same next start',
      now,
      offers: [
        offer('A', { firstDay: '2032-01-01T00:00+11:00' }),
        offer('B', {
          ...year,
          firstDay: '2032-01-01T00:00+11:00',
          written: '2031-12-11T10:00+11:00',
        }),
      ],
      answer: 'year',
    },
    {
      name: 'the later written, when neither has a next start',
      now,
      offers: [offer('A', { written: '2031-12-11T10:00+11:00' }), offer('B', year)],
      answer: 'month',
    },
    {
      name: 'written in the same millisecond, the same one in whatever order they are read',
      now,
      offers: [offer('A'), offer('B', year)],
      answer: 'year',
    },
    {
      name: 'never one that does not renew, whatever its next start',
      now: '2032-01-26T12:00+11:00',
      licences: [paid('A')],
      offers: [
        offer('A'),
        offer('B', {
          ...year,
          firstDay: '2032-02-10T00:00+11:00',
          written: '2032-01-05T10:00+11:00',
        }),
      ],
      answer: 'month',
    },
  ]);
});

describe('refusing a row or a clock that is not one', () => {
  const NOW = at('2032-01-20T12:00+11:00');
  const facts = { licences: [paid('A')], offers: [offer('A')] };

  it.each([
    Number.NaN,
    Number.POSITIVE_INFINITY,
    NOW + 0.5,
    '2032-01-20' as unknown as number,
    new Date(NOW) as unknown as number,
    undefined as unknown as number,
  ])(
    'throws a RangeError for %s as when a row was written, or as an instant of an offer',
    (bad) => {
      const [row] = facts.licences;
      const [open] = facts.offers;
      if (row === undefined || open === undefined) throw new Error('no row to spoil');
      const licences = [row, { ...row, createdAt: bad }];
      expect(() => renewalByInvoice({ ...facts, licences }, NOW)).toThrow(RangeError);
      for (const field of ['createdAt', 'notBefore', 'withdrawnAt'] as const) {
        // An offer that would not renew otherwise, so that none is passed over unread.
        const offers = [
          open,
          { ...offer('B', { withdrawn: '2032-01-05T10:00+11:00' }), [field]: bad },
        ];
        expect(() => renewalByInvoice({ ...facts, offers }, NOW), field).toThrow(RangeError);
      }
    },
  );

  it('throws a RangeError for a clock or a licence that licenceStateOf refuses', () => {
    expect(() => renewalByInvoice(facts, Number.NaN)).toThrow(RangeError);
    const licences = facts.licences.map((row) => ({ ...row, endsAt: Number.NaN }));
    expect(() => renewalByInvoice({ ...facts, licences }, NOW)).toThrow(RangeError);
  });
});
