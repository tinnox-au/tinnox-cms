import type { LicenceInterval } from '@tinnox/contracts';
import {
  endOfSydneyDay,
  lastSydneyDayOf,
  startOfSydneyDay,
  sydneyDateOf,
  sydneyHourOn,
} from './licence.ts';

// The period a payment buys (docs/licence-stripe-design.md section 5.3). Every payment here is a
// one-off: the section's rules for a renewal belong to the full version. Pure: the clock is always
// a parameter, and instants are epoch milliseconds.

/**
 * The half-open period `[startsAt, endsAt)` of a licence. One whose `endsAt` is not after its
 * `startsAt` is void, and counts as no licence.
 */
export interface LicencePeriod {
  /** Epoch milliseconds. */
  readonly startsAt: number;
  /** Epoch milliseconds. */
  readonly endsAt: number;
}

/** A paid offer, as far as its period needs it. The order of the lists does not matter. */
export interface PaidOffer {
  readonly interval: LicenceInterval;
  /** The offer's `not_before` (epoch milliseconds), or null when it names no first day. */
  readonly notBefore: number | null;
  /** The licences this offer has been paid for. */
  readonly own: readonly LicencePeriod[];
  /** The licences of the offer it follows; empty when it follows none. */
  readonly followed: readonly LicencePeriod[];
  /** The organisation's trials. */
  readonly trials: readonly LicencePeriod[];
}

/** The licence a payment buys, or why it buys none. */
export type PaidPeriod = LicencePeriod | { readonly refused: 'too_far_ahead' };

/** The calendar months one payment buys. */
const MONTHS: { readonly [K in LicenceInterval]: number } = { month: 1, year: 12 };

/**
 * How many days before a licence ends the next payment is taken: from the day the ending banner
 * shows for a licence as a payment writes it. A property test holds these equal to the banner's own
 * days (endingBannerFromOf). The banner shows earlier for a month that staff lengthened to 60 days
 * or more, and when a longer licence ends at the same instant.
 */
const LEAD_DAYS: { readonly [K in LicenceInterval]: number } = { month: 7, year: 60 };

/** The ends of the licences among `periods`: a void one is no licence. */
function endsOf(periods: readonly LicencePeriod[]): number[] {
  return periods.filter((p) => p.startsAt < p.endsAt).map((p) => p.endsAt);
}

/**
 * The Sydney midnight `months` calendar months after the Sydney midnight `midnight`. When that
 * month has no such date, it is the month's last: a month after 31 January is 28 or 29 February.
 */
export function monthsAfter(midnight: number, months: number): number {
  const [year = 0, month = 0, day = 0] = sydneyDateOf(midnight).split('-').map(Number);
  // Date.UTC carries a day the month does not have into the next month, so past the last day.
  const date = Math.min(Date.UTC(year, month - 1 + months, day), Date.UTC(year, month + months, 0));
  return startOfSydneyDay(new Date(date).toISOString().slice(0, 10));
}

/**
 * The licence that a payment of `offer`, handled at `now`, buys. The offer's earliest instant is
 * the latest of `now`, the end of the followed offer's last licence, and the offer's first day or,
 * when it names none, the end of a trial that runs at `now`. The licence starts then, or where the
 * offer's own last licence ends when that is later: a payment in advance adds on, and one after a
 * lapse starts now. It ends one month or year after the first Sydney midnight at or after its
 * start.
 *
 * `too_far_ahead` keeps payments from piling up, however many arrive: a licence may end at most
 * LEAD_DAYS and one month or year after the Sydney day of the offer's earliest instant.
 *
 * Throws a RangeError when an instant is not a whole number of milliseconds or the interval is
 * neither a month nor a year, so a badly mapped row is refused rather than read as no licence.
 */
export function paidPeriodOf(offer: PaidOffer, now: number): PaidPeriod {
  const { interval, notBefore, own, followed, trials } = offer;
  const instants = [...own, ...followed, ...trials].flatMap((p) => [p.startsAt, p.endsAt]);
  for (const t of [now, notBefore ?? now, ...instants]) {
    if (!Number.isInteger(t)) throw new RangeError(`expected an instant, got ${String(t)}`);
  }
  const running = trials.filter((trial) => trial.startsAt <= now && now < trial.endsAt);
  const earliest = Math.max(
    now,
    ...(notBefore === null ? endsOf(running) : [notBefore]),
    ...endsOf(followed),
  );
  const startsAt = Math.max(earliest, ...endsOf(own));
  const firstMidnight = endOfSydneyDay(lastSydneyDayOf(startsAt));
  const endsAt = monthsAfter(firstMidnight, MONTHS[interval]);
  // The days go first and then the month or year, so a payment is taken on every day the banner
  // shows. A licence that ends on 1 May shows it from 24 April: 7 days and a month on is 1 June,
  // where the next licence ends, but a month and 7 days on is 31 May.
  const limit = monthsAfter(
    sydneyHourOn(sydneyDateOf(earliest), 0, LEAD_DAYS[interval]),
    MONTHS[interval],
  );
  return endsAt > limit ? { refused: 'too_far_ahead' } : { startsAt, endsAt };
}
