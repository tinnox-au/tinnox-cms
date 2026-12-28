import {
  HOLD_AFTER_NOTICE_DAYS,
  LICENCE_CONFIRM_LINKS_MAX,
  LICENCE_DROP_NOTICE_DAYS,
  LICENCE_HOLD_REMINDER_DAYS,
  LICENCE_HOLD_START_HOUR,
  LICENCE_NOTICE_DUE_HOUR,
  LICENCE_YEARLY_MIN_DAYS,
  type LicenceNoticeKind,
} from '@tinnox/contracts';
import {
  counts,
  isVoid,
  licenceStateOf,
  nextLimitDropOf,
  started,
  sydneyDateOf,
  sydneyHourOn,
  type LicenceGrant,
} from './licence.ts';

// The e-mail phase's rules (docs/licence-email-phase-design.md sections 4, 6.1 and 6.10). Pure:
// the clock is always a parameter, and instants are epoch milliseconds.

/**
 * The hold day `H` of a notice handed over at `sentAt` (section 6.1): 05:00 Sydney on the 31st
 * day after the Sydney date of `sentAt`, so the customer always has HOLD_AFTER_NOTICE_DAYS full
 * days from the e-mail, and the day has begun everywhere in Australia. The same for an
 * organisation's `ended` and a screen's `parked` notice, before the days without a licence are left
 * out of a parked screen's days (parkedHoldFromOf).
 */
export function holdFromOf(sentAt: number): number {
  return sydneyHourOn(sydneyDateOf(sentAt), LICENCE_HOLD_START_HOUR, HOLD_AFTER_NOTICE_DAYS + 1);
}

/**
 * 00:00 Sydney of the day of the hold `H`, for what goes by whole days and not by the hour the
 * hold starts: the last day before it (lastSydneyDayOf), and the per-day notices.
 */
export function startOfHoldDay(hold: number): number {
  return sydneyHourOn(sydneyDateOf(hold), 0);
}

/** One `licence_notice` row of the organisation, as far as the rules read it (section 5.1). */
export interface NoticeRecord {
  readonly kind: LicenceNoticeKind;
  /** Epoch milliseconds: the instant the notice is about. */
  readonly about: number;
  /** Set only for `parked`. */
  readonly displayId: string | null;
  /** Epoch milliseconds, or null until our mail provider took it. */
  readonly sentAt: number | null;
  /** Set only for `parked`, when the job saw the screen no longer parked. */
  readonly closedAt: number | null;
}

/** What the rules read of one organisation. */
export interface NoticeFacts {
  /** Every licence of the organisation, in any order. */
  readonly grants: readonly LicenceGrant[];
  /** The period of each of them that a payment wrote (its reason is `payment`), in any order. */
  readonly paid: readonly Pick<LicenceGrant, 'startsAt' | 'endsAt'>[];
  /** Every `licence_notice` row of the organisation, in any order. */
  readonly notices: readonly NoticeRecord[];
  /** The screens in use now (for `drop`). */
  readonly inUse: number;
  /** The screens parked now (the parked-screens rule; empty unless active). */
  readonly parked: ReadonlySet<string>;
  /**
   * The licence that ends renews automatically: false for every licence, a paid one too, because
   * each payment buys one period (docs/licence-stripe-design.md sections 2.1 and 7.2).
   */
  readonly renewsAutomatically: boolean;
  /** `LICENCE_HOLDS_OFF` (section 6.9): `held` and `parked_held` wait. */
  readonly holdsOff: boolean;
}

/** A notice due now: the row the job claims, or adds an attempt to (section 5.2). */
export interface DueNotice {
  readonly kind: LicenceNoticeKind;
  readonly about: number;
  /** Set only for `parked`: its screen. */
  readonly displayId: string | null;
  /** Only for `parked_hold_7` and `parked_held`: the screens the e-mail lists. Else empty. */
  readonly screens: readonly string[];
}

/** The rule of the licence whose end is the end of cover (section 4.2; item 48). */
export type CoverKind = 'yearly' | 'monthly' | 'trial';

type Step = { readonly kind: LicenceNoticeKind; readonly daysBefore: number };

/** The ending warnings of each rule, least urgent first, as days before the last day plus one. */
const ENDING_STEPS: { readonly [K in CoverKind]: readonly Step[] } = {
  yearly: [
    { kind: 'ending_60', daysBefore: 60 },
    { kind: 'ending_14', daysBefore: 14 },
    { kind: 'ending_1', daysBefore: 1 },
  ],
  monthly: [{ kind: 'ending_7', daysBefore: 7 }],
  trial: [
    { kind: 'ending_3', daysBefore: 3 },
    { kind: 'ending_1', daysBefore: 1 },
  ],
};

const DAY_MS = 86_400_000;

/** Days from the Sydney date of `from` to that of `to`: calendar days, so no DST hour. */
export function sydneyDaysBetween(from: number, to: number): number {
  const index = (epochMs: number) => Date.parse(`${sydneyDateOf(epochMs)}T00:00:00Z`) / DAY_MS;
  return index(to) - index(from);
}

const sydneyDays = (grant: LicenceGrant): number => sydneyDaysBetween(grant.startsAt, grant.endsAt);

const KIND_RANK: { readonly [K in CoverKind]: number } = { trial: 0, monthly: 1, yearly: 2 };

function kindOfGrant(grant: LicenceGrant): CoverKind {
  if (grant.trial) return 'trial';
  return sydneyDays(grant) < LICENCE_YEARLY_MIN_DAYS ? 'monthly' : 'yearly';
}

/**
 * The rule that decides the ending warnings at `now` (section 4.2): that of the licence whose end
 * is the end of cover; if several end then, the longest in Sydney days, and of two as long, the
 * yearly before the monthly before the trial. A trial is a licence of reason `trial`; any other
 * licence, staff's or a paid one, is monthly when it is shorter than LICENCE_YEARLY_MIN_DAYS and
 * else yearly. Null unless active.
 */
export function coverKindOf(grants: readonly LicenceGrant[], now: number): CoverKind | null {
  const { activeUntil } = licenceStateOf(grants, now);
  return activeUntil === null ? null : coverKindEndingAt(grants, activeUntil);
}

/**
 * coverKindOf's choice among `grants` that end at `activeUntil`, the end of cover: null when none
 * does. The portal asks it of the licences the session lists, which stop at 50.
 */
export function coverKindEndingAt(
  grants: readonly LicenceGrant[],
  activeUntil: number,
): CoverKind | null {
  let best: { days: number; kind: CoverKind } | null = null;
  for (const grant of grants) {
    if (grant.endsAt !== activeUntil || isVoid(grant)) continue;
    const candidate = { days: sydneyDays(grant), kind: kindOfGrant(grant) };
    if (
      best === null ||
      candidate.days > best.days ||
      (candidate.days === best.days && KIND_RANK[candidate.kind] > KIND_RANK[best.kind])
    ) {
      best = candidate;
    }
  }
  return best?.kind ?? null;
}

/**
 * The latest end, at or before `at`, of a licence that is not void, and coverKindEndingAt's kind
 * there: the cover that ended last by `at`, which no licence recorded later changes. Null when no
 * licence had ended by `at` (decision 24: the Licence page's `ended` name; the `renewed` e-mail).
 */
export function coverEndedBy(
  grants: readonly LicenceGrant[],
  at: number,
): { readonly end: number; readonly kind: CoverKind } | null {
  const ends = grants.filter((g) => !isVoid(g) && g.endsAt <= at).map((g) => g.endsAt);
  if (ends.length === 0) return null;
  const end = Math.max(...ends);
  const kind = coverKindEndingAt(grants, end);
  return kind === null ? null : { end, kind };
}

/**
 * When the portal's ending banner starts for cover of `kind` that ends at `activeUntil`
 * (docs/licence-email-phase-design.md section 15; item 48): 00:00 Sydney on the day the first
 * ending warning of ENDING_STEPS is due, so the banner and the e-mails cannot disagree. L - 59
 * for yearly cover, L - 6 for monthly, L - 2 for a trial, where L is the last day.
 */
export function endingBannerFromOf(kind: CoverKind, activeUntil: number): number {
  const first = ENDING_STEPS[kind][0]?.daysBefore ?? 0;
  return sydneyHourOn(sydneyDateOf(activeUntil - 1), 0, 1 - first);
}

/** The kinds of the ending warnings (ENDING_STEPS). */
export type EndingNoticeKind = Extract<LicenceNoticeKind, `ending_${string}`>;

/**
 * Whose ending warning `kind` is, by ENDING_STEPS (decision 24): `trial` when only a trial gets
 * it, `licence` when only yearly or monthly cover does, `shared` when both do. The Licence page
 * names a sent warning by it, so the page and the e-mails cannot drift apart.
 */
export function endingNoticeCoverOf(kind: EndingNoticeKind): 'trial' | 'licence' | 'shared' {
  const has = (cover: CoverKind) => ENDING_STEPS[cover].some((step) => step.kind === kind);
  const trial = has('trial');
  const licence = has('yearly') || has('monthly');
  return trial && licence ? 'shared' : trial ? 'trial' : 'licence';
}

/** 09:00 Sydney on the Sydney date of `epochMs`, moved by `addDays` days. */
function nineOn(epochMs: number, addDays = 0): number {
  return sydneyHourOn(sydneyDateOf(epochMs), LICENCE_NOTICE_DUE_HOUR, addDays);
}

function wasSent(
  notices: readonly NoticeRecord[],
  kind: LicenceNoticeKind,
  about: number,
): boolean {
  return notices.some((n) => n.kind === kind && n.about === about && n.sentAt !== null);
}

/**
 * Catch-up (section 4.2): of `steps` (least urgent first, each with its due instant), the most
 * urgent that is due at `now`, unless it or a more urgent one was sent about `about`.
 */
function mostUrgentDue(
  steps: readonly { readonly kind: LicenceNoticeKind; readonly dueAt: number }[],
  notices: readonly NoticeRecord[],
  about: number,
  now: number,
): LicenceNoticeKind | null {
  const due = steps.filter((step) => step.dueAt <= now).length;
  if (due === 0) return null;
  const urgent = steps.slice(due - 1);
  if (urgent.some((step) => wasSent(notices, step.kind, about))) return null;
  return urgent[0]?.kind ?? null;
}

const orgNotice = (kind: LicenceNoticeKind, about: number): DueNotice => ({
  kind,
  about,
  displayId: null,
  screens: [],
});

/**
 * The notices due for one organisation at `now` (sections 4.2 and 6.10). A notice claimed but not
 * yet handed over is due again until it is, or until a more urgent one replaces it; the job's
 * once-a-day rule decides when it is tried (section 5.2).
 */
export function dueNotices(facts: NoticeFacts, now: number): DueNotice[] {
  const state = licenceStateOf(facts.grants, now);
  const due: DueNotice[] = [];
  if (state.state === 'active' && state.activeUntil !== null) {
    const kind = coverKindOf(facts.grants, now);
    if (kind !== null && !facts.renewsAutomatically) {
      const lastDayEnd = state.activeUntil - 1;
      const steps = ENDING_STEPS[kind].map((step) => ({
        kind: step.kind,
        dueAt: nineOn(lastDayEnd, 1 - step.daysBefore),
      }));
      const ending = mostUrgentDue(steps, facts.notices, state.activeUntil, now);
      if (ending !== null) due.push(orgNotice(ending, state.activeUntil));
    }
    const drop = nextLimitDropOf(facts.grants, now, facts.inUse);
    if (
      drop !== null &&
      now >= nineOn(drop.at, -LICENCE_DROP_NOTICE_DAYS) &&
      !wasSent(facts.notices, 'drop', drop.at)
    ) {
      due.push(orgNotice('drop', drop.at));
    }
    if (renewedDue(facts, state.activeUntil)) {
      due.push(orgNotice('renewed', state.activeUntil));
    }
    due.push(...parkedNotices(facts, now));
  }
  if (state.state === 'locked' && state.lockedSince !== null) {
    due.push(...lockedNotices(facts, state.lockedSince, now));
  }
  return due;
}

/** The kinds whose e-mail tells the contacts of an end, their `about` (section 4.2). */
const RENEWAL_BASIS: readonly LicenceNoticeKind[] = [
  'ending_60',
  'ending_14',
  'ending_7',
  'ending_3',
  'ending_1',
  'ended',
  'hold_7',
  'hold_1',
  'held',
  'renewed',
];

/** What the last end the contacts were told of is worked out from. */
type ToldFacts = Pick<NoticeFacts, 'grants' | 'paid' | 'notices'>;

/**
 * `renewed` (section 4.2, item 7), checked while active: `activeUntil` is later than the last end
 * the contacts were told of (lastEndToldOf). Due at once. So a payment that carries the cover on
 * gets none, because Stripe's receipt tells the customer of it (shared decision 8), and one that
 * starts after a time without a licence gets one on the day it starts
 * (docs/licence-stripe-design.md section 7.2), when it also ends after the last end they were told
 * of (section 4.2, "Accepted for good").
 */
function renewedDue(facts: ToldFacts, activeUntil: number): boolean {
  const last = lastEndToldOf(facts);
  return last !== null && activeUntil > last;
}

/**
 * The last end the contacts were told of (section 4.2), or null when no ending, ended, hold or
 * renewed notice was sent. It is the latest `about` of those notices, moved on to the end of a paid
 * licence that starts at or before it and carries another licence on, and on again from there:
 * Stripe's receipt told the customer of that one. A paid licence that starts after a time without a
 * licence moves nothing: it starts later than that end, or staff had ended the licence before it.
 * Neither does a void one, whose end is not after its start.
 *
 * The one answer for the rule and for the e-mail's text: `renewed` is due once the end passes it,
 * and its e-mail states the screens from the latest licence end on file at or before it, or from
 * now when that end has passed (decision 25). If the text did not count a payment, the e-mail of
 * the next staff licence would state today and the paid licence's screens, not that licence's own.
 */
export function lastEndToldOf({ grants, paid, notices }: ToldFacts): number | null {
  const abouts = notices
    .filter((n) => RENEWAL_BASIS.includes(n.kind) && n.sentAt !== null)
    .map((n) => n.about);
  if (abouts.length === 0) return null;
  const carriesOn = (start: number) => grants.some((g) => g.startsAt < start && start <= g.endsAt);
  return [...paid]
    .sort((a, b) => a.startsAt - b.startsAt)
    .reduce(
      (last, { startsAt, endsAt }) =>
        startsAt <= last && carriesOn(startsAt) ? Math.max(last, endsAt) : last,
      Math.max(...abouts),
    );
}

/** The item of `list` with the greatest `key`, or null when `list` is empty. */
function maxBy(
  list: readonly LicenceGrant[],
  key: (g: LicenceGrant) => number,
): LicenceGrant | null {
  return list.reduce<LicenceGrant | null>(
    (best, g) => (best === null || key(g) > key(best) ? g : best),
    null,
  );
}

/**
 * What a `renewed` notice sent at `at` announces (decision 23, 2b), for its name on the Licence
 * page, which has the licences on file today and not the notice's `about`: `trial` when the cover
 * at `at` is a trial's (staff moved its last day later); `after_trial` when the licence it
 * announces follows a trial; else `licence`. The e-mail reads the last end the contacts were told
 * of instead (apps/api/src/licence-notice-texts.ts), so the two can differ. The licence it
 * announces is the first that starts after `at`, or, when none does, the one that counts at `at`
 * and started last. It follows a trial when, of the licences that started before it, the one that
 * ends last is a trial. Void licences are skipped.
 */
export function renewalKindOf(
  grants: readonly LicenceGrant[],
  at: number,
): 'trial' | 'after_trial' | 'licence' {
  if (coverKindOf(grants, at) === 'trial') return 'trial';
  const real = grants.filter((g) => !isVoid(g));
  const announced =
    maxBy(
      real.filter((g) => g.startsAt > at),
      (g) => -g.startsAt,
    ) ??
    maxBy(
      real.filter((g) => counts(g, at)),
      (g) => g.startsAt,
    );
  if (announced === null) return 'licence';
  const before = maxBy(
    real.filter((g) => g.startsAt < announced.startsAt),
    (g) => g.endsAt,
  );
  return before?.trial === true ? 'after_trial' : 'licence';
}

/**
 * The hold reminders of a held organisation, least urgent first, as days before `H` (section
 * 4.2): 09:00 on H - 7, H - 1 and H itself.
 */
const [HOLD_WEEK_BEFORE, HOLD_DAY_BEFORE] = LICENCE_HOLD_REMINDER_DAYS;
const HOLD_STEPS: readonly Step[] = [
  { kind: 'hold_7', daysBefore: HOLD_WEEK_BEFORE },
  { kind: 'hold_1', daysBefore: HOLD_DAY_BEFORE },
  { kind: 'held', daysBefore: 0 },
];

/**
 * When `ended` about the lock that began at `lockedSince` is due: 09:00 on the Sydney day the lock
 * began, or at once when it began after 09:00 (section 4.1).
 */
const endedDueAt = (lockedSince: number): number => Math.max(lockedSince, nineOn(lockedSince));

/** When the `ended` notice of the lock at `lockedSince` was handed over, or null. */
export function endedSentAtOf(
  notices: readonly NoticeRecord[],
  lockedSince: number,
): number | null {
  return (
    notices.find((n) => n.kind === 'ended' && n.about === lockedSince && n.sentAt !== null)
      ?.sentAt ?? null
  );
}

/**
 * `ended`, and once it was handed over the hold notices, about the lock that began at
 * `lockedSince`. `ended` is due at 09:00 on the Sydney day the lock began, or at once when it
 * began after 09:00 (section 4.1: a licence staff ended during the day). The hold notices catch
 * up as the ending warnings do; `held` waits while holds are off (section 6.9).
 */
function lockedNotices(facts: NoticeFacts, lockedSince: number, now: number): DueNotice[] {
  const endedSentAt = endedSentAtOf(facts.notices, lockedSince);
  if (endedSentAt === null) {
    return now >= endedDueAt(lockedSince) ? [orgNotice('ended', lockedSince)] : [];
  }
  const hold = holdFromOf(endedSentAt);
  const steps = HOLD_STEPS.map((step) => ({
    kind: step.kind,
    dueAt: nineOn(hold, -step.daysBefore),
  }));
  const kind = mostUrgentDue(steps, facts.notices, lockedSince, now);
  if (kind === null || (kind === 'held' && facts.holdsOff)) return [];
  return [orgNotice(kind, lockedSince)];
}

/**
 * The hold day `H` of a parked screen whose `parked` notice was handed over at `sentAt` (section
 * 6.10): holdFromOf, moved later by the days without a licence since (2026-12-24). A period between
 * two licences counts once it has ended by `now`, when it began before `H` as the periods before it
 * moved it: from its start, or from `sentAt` when that is later, to the start of the next licence,
 * in Sydney dates. One that began from `H` on moves nothing: the screen was held before it. An
 * ended period keeps its days, since no licence is ever written into the past.
 */
export function parkedHoldFromOf(
  grants: readonly LicenceGrant[],
  sentAt: number,
  now: number,
): number {
  const begun = grants.filter((g) => started(g, now)).sort((a, b) => a.startsAt - b.startsAt);
  let hold = holdFromOf(sentAt);
  let coveredTo = begun[0]?.startsAt ?? now;
  for (const { startsAt, endsAt } of begun) {
    if (coveredTo < startsAt && coveredTo < hold) {
      const days = Math.max(0, sydneyDaysBetween(Math.max(coveredTo, sentAt), startsAt));
      hold = sydneyHourOn(sydneyDateOf(hold), LICENCE_HOLD_START_HOUR, days);
    }
    coveredTo = Math.max(coveredTo, endsAt);
  }
  return hold;
}

const isOpenParkedRow = (n: NoticeRecord): boolean => n.kind === 'parked' && n.closedAt === null;

/** What the hold decision reads of one screen and its organisation (section 6.1). */
export interface HoldFacts {
  /** Every licence of the organisation, in any order. */
  readonly grants: readonly LicenceGrant[];
  /**
   * The organisation's `licence_notice` rows, in any order. Only two kinds are read: the `ended`
   * notice about the current lock, and the open `parked` row of `displayId`.
   */
  readonly notices: readonly NoticeRecord[];
  /** The screen asked about; null for the organisation alone (rule A only: the session's). */
  readonly displayId: string | null;
  /** `LICENCE_HOLDS_OFF` (section 6.9): nothing is held. */
  readonly holdsOff: boolean;
}

/**
 * `held`: the organisation is held (rule A), and so is every screen of it that has something
 * published (the callers leave out one with nothing published; section 6.1). `held_while_parked`:
 * the screen's own notice period has passed (rule B), so it is held if, and only while, it is
 * parked now, which the caller reads (the parked-screens rule; section 6.10). `not_held`: neither.
 */
export type Hold = 'held' | 'held_while_parked' | 'not_held';

/**
 * The hold day `H` that applies at `now` and the rule it comes from, or null when neither rule
 * has one (sections 6.1, 6.6 and 6.10): (A, `organisation`) the organisation is locked and the
 * `ended` notice about this lock was handed over; (B, `parked`) it is active and the screen's open
 * `parked` row was handed over, whose date counts as long as the row is open, also for a screen
 * parked again before the job closed it, and leaves out the days without a licence since
 * (parkedHoldFromOf). Before `H` it is the day the holding screen starts;
 * from `H` on, the day it started. A notice never handed over gives none, try-out none, and
 * nothing does with holds off.
 */
export function holdDayOf(
  facts: HoldFacts,
  now: number,
): { readonly rule: 'organisation' | 'parked'; readonly from: number } | null {
  if (facts.holdsOff) return null;
  const state = licenceStateOf(facts.grants, now);
  if (state.state === 'locked' && state.lockedSince !== null) {
    const sentAt = endedSentAtOf(facts.notices, state.lockedSince);
    return sentAt === null ? null : { rule: 'organisation', from: holdFromOf(sentAt) };
  }
  if (state.state === 'active' && facts.displayId !== null) {
    const row = facts.notices.find((n) => isOpenParkedRow(n) && n.displayId === facts.displayId);
    const sentAt = row?.sentAt ?? null;
    return sentAt === null
      ? null
      : { rule: 'parked', from: parkedHoldFromOf(facts.grants, sentAt, now) };
  }
  return null;
}

/**
 * Whether a screen shows the holding screen at `now` (sections 6.1 and 6.10), by one rule for the
 * manifest, the heartbeat, the screen's status and the session: `now` is at or after the hold
 * day of holdDayOf, under rule A (`held`) or rule B (`held_while_parked`).
 */
export function holdOf(facts: HoldFacts, now: number): Hold {
  return holdOfDay(holdDayOf(facts, now), now);
}

/** holdOf, from the hold day holdDayOf gave at `now`: for a caller that needs both. */
export function holdOfDay(day: ReturnType<typeof holdDayOf>, now: number): Hold {
  if (day === null || now < day.from) return 'not_held';
  return day.rule === 'organisation' ? 'held' : 'held_while_parked';
}

/** Which `parked` rows the job opens and closes at `now` (section 6.10), by display id. */
export interface ParkedRowDecision {
  /** Screens parked now with no open row: each gets a row, about `now`, and its e-mail. */
  readonly open: readonly string[];
  /** Screens whose open row the job closes: no longer parked, or deleted. None unless active. */
  readonly close: readonly string[];
}

/**
 * The parked-row decision (section 6.10), from the screens parked now (`parked`, empty unless
 * active) and the organisation's rows. A screen still parked keeps its open row and its date,
 * even if it was parked again before the job closed the row. A row is opened at once for a screen
 * parked during the day, from 09:00 Sydney; one parked earlier in the day waits until 09:00
 * (section 4.1). Every open row of a screen not parked now is closed, but only while active: a
 * locked organisation parks nothing, and its rows stay open, so that a screen still parked when a
 * licence counts again keeps its date, moved by parkedHoldFromOf (2026-12-24).
 */
export function parkedRowsOf(
  { grants, notices, parked }: Pick<NoticeFacts, 'grants' | 'notices' | 'parked'>,
  now: number,
): ParkedRowDecision {
  if (licenceStateOf(grants, now).state !== 'active') return { open: [], close: [] };
  const openRows = notices.filter(isOpenParkedRow);
  const withRow = new Set(openRows.map((n) => n.displayId));
  const open = now >= nineOn(now) ? [...parked].filter((id) => !withRow.has(id)) : [];
  const close = openRows
    .map((n) => n.displayId)
    .filter((id): id is string => id !== null && !parked.has(id));
  return { open, close };
}

/** Whether a notice of `kind` was sent about a day from 00:00 `since` on. */
function announcedSince(
  notices: readonly NoticeRecord[],
  kind: LicenceNoticeKind,
  since: number,
): boolean {
  return notices.some((n) => n.kind === kind && n.sentAt !== null && n.about >= since);
}

/**
 * The notices of parked screens (section 6.10), all from 09:00 on: `parked` for each row the job
 * opens, and again for an open row not yet handed over; then one `parked_hold_7` listing the
 * screens whose hold begins within 7 days and one `parked_held` listing those whose hold has begun,
 * each about 00:00 of the day. A screen is listed once: when no such notice was sent about a day
 * from its own 7-day mark (or 00:00 of its hold day) on, so a missed day is caught up and
 * `parked_held` waits while holds are off. Only a screen still parked, with its row sent, is listed.
 */
function parkedNotices(facts: NoticeFacts, now: number): DueNotice[] {
  const due: DueNotice[] = parkedRowsOf(facts, now).open.map((id) => ({
    kind: 'parked',
    about: now,
    displayId: id,
    screens: [],
  }));
  const fromNine = now >= nineOn(now);
  const soon: string[] = [];
  const held: string[] = [];
  for (const row of facts.notices) {
    if (!isOpenParkedRow(row) || row.displayId === null || !facts.parked.has(row.displayId)) {
      continue;
    }
    if (row.sentAt === null) {
      if (fromNine) {
        due.push({ kind: 'parked', about: row.about, displayId: row.displayId, screens: [] });
      }
      continue;
    }
    const hold = parkedHoldFromOf(facts.grants, row.sentAt, now);
    const weekBefore = sydneyHourOn(sydneyDateOf(hold), 0, -HOLD_WEEK_BEFORE);
    if (now >= hold) {
      if (!facts.holdsOff && !announcedSince(facts.notices, 'parked_held', startOfHoldDay(hold))) {
        held.push(row.displayId);
      }
    } else if (now >= weekBefore && !announcedSince(facts.notices, 'parked_hold_7', weekBefore)) {
      soon.push(row.displayId);
    }
  }
  if (!fromNine) return due;
  const today = sydneyHourOn(sydneyDateOf(now), 0);
  if (soon.length > 0) {
    due.push({ kind: 'parked_hold_7', about: today, displayId: null, screens: soon });
  }
  if (held.length > 0) {
    due.push({ kind: 'parked_held', about: today, displayId: null, screens: held });
  }
  return due;
}

/** The kinds sent at most once a day, about 00:00 Sydney of their day (section 6.10). */
const PER_DAY_KINDS: readonly LicenceNoticeKind[] = ['parked_hold_7', 'parked_held'];

/** 00:00 Sydney on the day before the Sydney day of `epochMs`. */
const dayBefore = (epochMs: number): number => sydneyHourOn(sydneyDateOf(epochMs), 0, -1);

/**
 * Whether TINNOX staff get the stuck-notice e-mail (sections 4.3 item 3 and 5.2) for a notice the
 * job tried in this run and did not record as sent; `notices` are the organisation's rows as the
 * run read them, before its own attempt.
 *
 * - Every kind but the two per-day ones: when this was its second attempt, so staff hear once.
 * - `parked_hold_7` and `parked_held`, whose row is about its day and so never has a second
 *   attempt (2026-12-21, E5a review point 2): when the kind was also unsent the Sydney day before,
 *   and was not unsent the day before that, so staff hear once per run of failing days.
 */
export function isStuckNotice(
  notice: { readonly kind: LicenceNoticeKind; readonly about: number; readonly attempt: number },
  notices: readonly NoticeRecord[],
): boolean {
  if (!PER_DAY_KINDS.includes(notice.kind)) return notice.attempt === 2;
  const unsentOn = (day: number) =>
    notices.some((n) => n.kind === notice.kind && n.about === day && n.sentAt === null);
  const yesterday = dayBefore(notice.about);
  return unsentOn(yesterday) && !unsentOn(dayBefore(yesterday));
}

/**
 * Whether `notice` is the first "ends" warning about its end, whichever `ending_` kind it is: after
 * a mail outage the first can be a later one. When it is handed over, TINNOX staff are told to send
 * the next invoice of a customer who pays through Stripe (docs/licence-stripe-design.md section 9).
 * `notices` are the organisation's rows as the run read them, before its own attempt, so a warning
 * claimed but never handed over does not count.
 */
export function isFirstEndingNotice(
  notice: Pick<NoticeRecord, 'kind' | 'about'>,
  notices: readonly NoticeRecord[],
): boolean {
  const isEnding = (kind: LicenceNoticeKind) => kind.startsWith('ending_');
  return (
    isEnding(notice.kind) &&
    !notices.some((n) => isEnding(n.kind) && n.about === notice.about && n.sentAt !== null)
  );
}

/** A licence contact as the daily list reads it (section 3.2). Epoch milliseconds. */
export interface ContactRecord {
  readonly confirmedAt: number | null;
  /** Confirmation links issued, 0 to LICENCE_CONFIRM_LINKS_MAX. */
  readonly links: number;
  /** When the last link expires, or null when none is out. */
  readonly linkExpiresAt: number | null;
}

/** Why the daily list names an organisation (section 4.4). */
export type UnreachableReason =
  'no_contact' | 'none_confirmed' | 'links_unanswered' | 'not_handed_over';

/** How far ahead an end or a drop puts an organisation with no confirmed contact on the list. */
const UNREACHABLE_AHEAD_DAYS = 60;

/**
 * Whether staff's daily list names the organisation at `now`, and why (section 4.4). From the
 * rules, not from what the job claimed, since the job claims nothing for an organisation with no
 * confirmed contact (2026-12-21, E5a point 2). Null in a try-out, which gets nothing.
 *
 * - No confirmed contact, and locked, or with a parked screen, from the first day; or active and
 *   ending (09:00 on the day the 60-day warning would be due) or dropping within 60 days. Why:
 *   no contact, none confirmed, or three links unanswered when every contact has had its last
 *   and it expired.
 * - No contact at all, whenever licensed: the last one removed on request is named every day
 *   until a contact is recorded (sections 3.1 and 4.4), and every path that creates a licence
 *   records one.
 * - A confirmed contact, but locked and `ended` not handed over a day after it was due, or an
 *   open `parked` row of a screen still parked not handed over a day after it opened: not handed
 *   over.
 */
export function unreachableOf(
  facts: NoticeFacts,
  contacts: readonly ContactRecord[],
  now: number,
): UnreachableReason | null {
  const state = licenceStateOf(facts.grants, now);
  if (state.state === 'tryout') return null;
  if (contacts.length === 0) return 'no_contact';
  if (!contacts.some((c) => c.confirmedAt !== null)) {
    const atRisk = state.state === 'locked' || facts.parked.size > 0 || endsOrDropsSoon(facts, now);
    if (!atRisk) return null;
    const spent = contacts.every(
      (c) =>
        c.links >= LICENCE_CONFIRM_LINKS_MAX && c.linkExpiresAt !== null && c.linkExpiresAt <= now,
    );
    return spent ? 'links_unanswered' : 'none_confirmed';
  }
  const late = (dueAt: number) => now >= dueAt + DAY_MS;
  if (state.state === 'locked' && state.lockedSince !== null) {
    const lockedSince = state.lockedSince;
    return endedSentAtOf(facts.notices, lockedSince) === null && late(endedDueAt(lockedSince))
      ? 'not_handed_over'
      : null;
  }
  const parkedLate = facts.notices.some(
    (n) =>
      isOpenParkedRow(n) &&
      n.sentAt === null &&
      n.displayId !== null &&
      facts.parked.has(n.displayId) &&
      late(n.about),
  );
  return parkedLate ? 'not_handed_over' : null;
}

/** Active, and the end or the next drop that parks screens is within 60 days (section 4.4). */
function endsOrDropsSoon(facts: NoticeFacts, now: number): boolean {
  const { activeUntil } = licenceStateOf(facts.grants, now);
  if (activeUntil === null) return false;
  if (now >= nineOn(activeUntil - 1, 1 - UNREACHABLE_AHEAD_DAYS)) return true;
  const drop = nextLimitDropOf(facts.grants, now, facts.inUse);
  return drop !== null && now >= nineOn(drop.at, -UNREACHABLE_AHEAD_DAYS);
}
