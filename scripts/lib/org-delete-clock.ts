/**
 * When a customer's deletion may be announced and started (docs/customer-deletion-design.md
 * section 2): the dates, and in plain words what stands in the way. Pure: every instant is epoch
 * milliseconds and the clock is the database's, read by ./org-delete.ts under its locks.
 */
import type { DeletionBasis } from '@tinnox/contracts';
import { isVoid, licenceStateOf, type LicenceGrant } from '@tinnox/domain';
import { iso } from './licence-terms.ts';

/** Ninety full 24-hour periods: the wait before the notice, and the wait after it. */
const WAIT_MS = 90 * 24 * 60 * 60 * 1000;
const LINE_MAX_AGE_MS = 60 * 60 * 1000;

export interface Notice {
  readonly requestRef: string;
  readonly at: number;
  /** The start of the clock it covers. */
  readonly clockFrom: number;
}

export interface Facts {
  readonly now: number;
  readonly createdAt: number;
  /** The newest successful sign-in of any member. */
  readonly lastSignIn: number | null;
  readonly licences: readonly LicenceGrant[];
  /** The ids of the offers that are not withdrawn, paid or not. */
  readonly openOffers: readonly string[];
  readonly processingMedia: number;
  /** The newest audit row, without the licence ends and offer withdrawals of this case. */
  readonly newestAudit: number | null;
  readonly notice: Notice | null;
}

export interface Clock {
  readonly kind: 'locked' | 'tryout';
  readonly from: number;
}

/** The clock that runs now; null while a licence does. */
export function clockOf(facts: Facts): Clock | null {
  const { state, lockedSince } = licenceStateOf(facts.licences, facts.now);
  if (state === 'active') return null;
  if (lockedSince !== null) return { kind: 'locked', from: lockedSince };
  return { kind: 'tryout', from: facts.lastSignIn ?? facts.createdAt };
}

export interface Dates {
  /** From when the notice may be recorded; null while a licence runs. */
  readonly noticeFrom: number | null;
  /** From when the start is allowed on the notice route; null without a notice for this clock. */
  readonly startFrom: number | null;
}

export function datesOf(facts: Facts): Dates {
  const clock = clockOf(facts);
  const { notice } = facts;
  return {
    noticeFrom: clock === null ? null : clock.from + WAIT_MS,
    startFrom: clock === null || notice?.clockFrom !== clock.from ? null : notice.at + WAIT_MS,
  };
}

/** A licence that runs now or starts later. */
function licenceProblem({ licences, now }: Facts): string[] {
  const open = licences.filter((licence) => !isVoid(licence) && licence.endsAt > now);
  if (open.length === 0) return [];
  const end = Math.max(...open.map((licence) => licence.endsAt));
  return [`a licence runs now or starts later: it ends on ${iso(end)}`];
}

function firstWaitProblem(facts: Facts): string[] {
  const clock = clockOf(facts);
  if (clock === null || facts.now >= clock.from + WAIT_MS) return [];
  return [
    `the first 90 days have not passed: they run from ${iso(clock.from)} to ${iso(clock.from + WAIT_MS)}`,
  ];
}

/** Why the notice cannot be recorded now, under this case; empty when it can. */
export function noticeProblems(facts: Facts, requestRef: string): string[] {
  const problems = [...licenceProblem(facts), ...firstWaitProblem(facts)];
  const { notice } = facts;
  if (notice === null) return problems;
  if (notice.requestRef !== requestRef) {
    problems.push(`the notice of case ${notice.requestRef} is still recorded: withdraw it first`);
  } else if (notice.clockFrom !== clockOf(facts)?.from) {
    problems.push(
      `the recorded notice of case ${requestRef} covers an earlier clock, from ${iso(notice.clockFrom)}: withdraw it as overtaken first`,
    );
  }
  return problems;
}

function noticeRouteProblems(facts: Facts, requestRef: string): string[] {
  const { notice, now } = facts;
  const problems = firstWaitProblem(facts);
  if (notice === null) return [...problems, 'no notice is recorded'];
  if (notice.requestRef !== requestRef) {
    problems.push(`the recorded notice is of another case, ${notice.requestRef}`);
  }
  if (notice.clockFrom !== clockOf(facts)?.from) {
    problems.push(`the recorded notice covers an earlier clock, from ${iso(notice.clockFrom)}`);
  } else if (now < notice.at + WAIT_MS) {
    problems.push(
      `the 90 days after the notice have not passed: the earliest start is ${iso(notice.at + WAIT_MS)}`,
    );
  }
  return problems;
}

function restoreProblems({ newestAudit, now }: Facts, startedOn: number | null): string[] {
  if (startedOn === null) return ['--started-on is missing'];
  if (startedOn > now) return ['--started-on is in the future'];
  if (newestAudit !== null && startedOn <= newestAudit) {
    return [
      `the copy knows of something at ${iso(newestAudit)}, which is not before --started-on: this may not be the copy, the customer or the time of the register`,
    ];
  }
  return [];
}

export interface StartTerms {
  readonly requestRef: string;
  readonly basis: DeletionBasis;
  /** The time of the first start, from the register: basis `restore` alone. */
  readonly startedOn: number | null;
}

/** Why the deletion cannot start now, under this case and basis; empty when it can. */
export function startProblems(facts: Facts, terms: StartTerms): string[] {
  const problems = licenceProblem(facts);
  if (terms.basis === 'notice') problems.push(...noticeRouteProblems(facts, terms.requestRef));
  if (terms.basis === 'restore') problems.push(...restoreProblems(facts, terms.startedOn));
  if (facts.openOffers.length > 0) {
    problems.push(
      `offers are not withdrawn: ${facts.openOffers.join(', ')}. Withdraw each with licence-offer-withdraw, paid ones too`,
    );
  }
  // On a restored copy the API is stopped, so nothing would finish them: the start does.
  if (terms.basis !== 'restore' && facts.processingMedia > 0) {
    problems.push(processingProblem(facts.processingMedia));
  }
  return problems;
}

export const processingProblem = (count: number): string =>
  count === 1
    ? '1 media item is still being checked: wait until it is done'
    : `${String(count)} media items are still being checked: wait until they are done`;

/** Why a line of the server taken at `at` does not count now, or null. */
export function filesTimeProblem(at: number, startedAt: number, now: number): string | null {
  if (at <= startedAt) return "the server's line was not taken after the start of the deletion";
  if (at > now) return "the server's line is from the future";
  if (now - at > LINE_MAX_AGE_MS) return "the server's line is older than an hour: take a new one";
  return null;
}
