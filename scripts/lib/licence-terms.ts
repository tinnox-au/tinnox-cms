/**
 * When a licence or a trial starts and ends, and what licence-end may make of its end: rules over
 * instants, which read no clock and no database (docs/licence-phase-1-build-spec.md section 4.4;
 * docs/licence-trials-design.md section 3.3). ./provision.ts gives them the database's now.
 */
import { LICENCE_TERM_MAX_DAYS, LICENCE_TRIAL_DAYS } from '@tinnox/contracts';
import {
  endOfSydneyDay,
  lastSydneyDayOf,
  startOfSydneyDay,
  sydneyDateOf,
  sydneyHourOn,
  type LicenceGrant,
} from '@tinnox/domain';
import {
  RefusedError,
  type LicenceEnd,
  type LicenceTerms,
  type TrialDays,
} from './provision-args.ts';

/** The longest term of one licence in milliseconds: LICENCE_TERM_MAX_DAYS days of 24 hours. */
export const LICENCE_TERM_MAX_MS = LICENCE_TERM_MAX_DAYS * 86_400_000;

export const iso = (at: number): string => new Date(at).toISOString();

/** Where a licence starts and ends, in epoch milliseconds. */
export interface LicencePeriod {
  readonly startsAt: number;
  readonly endsAt: number;
}

/**
 * A trial that counts now (docs/licence-trials-design.md section 3.6): a licence granted without
 * --from starts at its end, so the customer keeps the rest of the trial and the cover runs on.
 */
export interface RunningTrial {
  readonly licenceNumber: string;
  readonly screens: number;
  readonly endsAt: number;
  /** The organisation's other licences. */
  readonly others: readonly LicenceGrant[];
}

/**
 * The period the dates name, before it is judged: a repeat is compared on this. Without --from it
 * starts at `start`: now, or the end of the trial that counts now.
 */
export function periodNamed(
  terms: Pick<LicenceTerms, 'from' | 'until'>,
  start: number,
): LicencePeriod {
  return {
    startsAt: terms.from === null ? start : startOfSydneyDay(terms.from),
    endsAt: endOfSydneyDay(terms.until),
  };
}

function refuseTerm(startsAt: number, endsAt: number): void {
  // In milliseconds, as the database's licence_grant_term_max compares two instants: a term
  // that crosses a change of Sydney's clocks is an hour longer or shorter than its calendar days.
  if (endsAt - startsAt > LICENCE_TERM_MAX_MS) {
    throw new RefusedError(
      `the licence would run from ${iso(startsAt)} to ${iso(endsAt)}, more than ${String(LICENCE_TERM_MAX_DAYS)} days of 24 hours; nothing was written`,
    );
  }
}

/** The end of the Sydney day `days` after the Sydney day of `at`. */
function endOfDayAfter(at: number, days: number): number {
  return sydneyHourOn(sydneyDateOf(at), 0, days + 1);
}

/** The longest trial, in Sydney days after its first day: also how far its end may move. */
const TRIAL_DAYS_MAX = Math.max(...LICENCE_TRIAL_DAYS);

/**
 * The latest end of a trial that starts at `startsAt` (docs/licence-trials-design.md section 3.3):
 * the end of the 30th Sydney day after its first day. No trial is longer, extended or not.
 */
export function trialLatestEnd(startsAt: number): number {
  return endOfDayAfter(startsAt, TRIAL_DAYS_MAX);
}

/**
 * The period of a trial granted at the database's `now` (docs/licence-trials-design.md section
 * 3.3): from now to the end of the 7th or 30th Sydney day after today, so the customer has every
 * day in full and the rest of today besides. Within licence_grant_trial_term's 32 days of 24
 * hours (0029), across a change of Sydney's clocks too.
 */
export function trialPeriod(days: TrialDays, now: number): LicencePeriod {
  return { startsAt: now, endsAt: endOfDayAfter(now, days) };
}

/**
 * The period of a new licence at the database's `now` (spec 4.4): from the first instant of
 * --from in Sydney, or from now, to the first instant of the day after --until. Without --from
 * while `trial` counts, it starts when that trial ends instead (docs/licence-trials-design.md
 * section 3.6), and the refusals below judge that start. Refuses a --from before today in Sydney
 * (the history must read as it happened, spec 4.1), an end at or before the start (a licence that
 * never counts is made with licence-end --void), and a term over LICENCE_TERM_MAX_DAYS days of 24
 * hours.
 */
export function licencePeriod(
  terms: Pick<LicenceTerms, 'from' | 'until'>,
  now: number,
  trial?: RunningTrial,
): LicencePeriod {
  if (terms.from !== null && endOfSydneyDay(terms.from) <= now) {
    throw new RefusedError(
      `--from ${terms.from} is before today in Sydney (${sydneyDateOf(now)}): a licence starts today or later, so its history reads as it happened; nothing was written`,
    );
  }
  const period = periodNamed(terms, trial?.endsAt ?? now);
  if (period.endsAt <= period.startsAt) {
    const moved =
      terms.from === null && trial !== undefined
        ? `: without --from it starts when trial ${trial.licenceNumber} ends`
        : '';
    throw new RefusedError(
      `--until ${terms.until} ends the licence at or before its start (${iso(period.startsAt)})${moved}; nothing was written. To undo a licence that has not started, use licence-end --void`,
    );
  }
  refuseTerm(period.startsAt, period.endsAt);
  return period;
}

/** What licence-end does: set the end, or nothing because it is already so. */
type PlannedEnd =
  | { readonly change: true; readonly endsAt: number }
  | { readonly change: false; readonly why: string };

/**
 * The new end of a licence at the database's `now` (spec section 5), or why nothing changes.
 * Refuses, before anything is written: a void licence, which is never changed again; --void for a
 * licence that has started (its start at or before `now`: a licence that counted is ended, never
 * undone, so a used trial cannot be voided back into try-out, docs/licence-trials-design.md
 * section 3.5); --now for a licence that has not started (it must never count: --void); --until
 * for a licence that has already ended (a renewal is a new licence, spec 3.5 item 12, so the
 * history reads as it happened), or for an end at or before its start (--void, or --now once it
 * has started) or before now (--now); and a term over the bound.
 */
export function plannedEnd(
  licence: LicencePeriod & { readonly trial?: boolean },
  end: LicenceEnd,
  now: number,
): PlannedEnd {
  const { startsAt, endsAt } = licence;
  const isVoid = endsAt <= startsAt;
  if (end.how === 'void') {
    if (isVoid) return { change: false, why: 'is already void: it never counted' };
    if (startsAt <= now) {
      throw new RefusedError(
        `the licence has started (it started ${iso(startsAt)}): only a licence that never counted may be voided; ${endsAt <= now ? `it ended at ${iso(endsAt)}` : 'end it with --now'}`,
      );
    }
    return { change: true, endsAt: startsAt };
  }
  if (isVoid) {
    throw new RefusedError(
      'the licence is void: it never counted, and a void licence is never changed again. Grant a new licence instead',
    );
  }
  if (end.how === 'now') {
    if (startsAt >= now) {
      throw new RefusedError(
        `the licence has not started (it starts ${iso(startsAt)}), so it cannot end now: use --void, so it never counts`,
      );
    }
    if (endsAt <= now) return { change: false, why: `already ended at ${iso(endsAt)}` };
    return { change: true, endsAt: now };
  }
  const target = endOfSydneyDay(end.until);
  if (target === endsAt) {
    return {
      change: false,
      why: `already ends at ${iso(endsAt)} (last day ${end.until}, Sydney)`,
    };
  }
  if (endsAt <= now) {
    throw new RefusedError(
      `the licence ended at ${iso(endsAt)}: an ended licence is not given a new end, so its history reads as it happened. Grant a new licence for the new period`,
    );
  }
  if (target <= startsAt) {
    throw new RefusedError(
      `--until ${end.until} would end the licence at or before its start (${iso(startsAt)}): ${startsAt <= now ? 'use --now to end it now' : 'use --void, so it never counts'}`,
    );
  }
  if (target <= now) {
    throw new RefusedError(
      `--until ${end.until} would end the licence before now (${iso(now)}): use --now to end it now`,
    );
  }
  // A trial's last day moves up to the 30th day after its first, and no further: more is a
  // licence (docs/licence-trials-design.md section 3.3).
  if (licence.trial === true && target > trialLatestEnd(startsAt)) {
    throw new RefusedError(
      `--until ${end.until} is past a trial's longest: its last day can be ${lastSydneyDayOf(trialLatestEnd(startsAt))} (Sydney) at the latest, the ${String(TRIAL_DAYS_MAX)}th day after its first; nothing was written. More than that is a licence`,
    );
  }
  refuseTerm(startsAt, target);
  return { change: true, endsAt: target };
}
