import {
  LICENCE_SCREENS_MAX,
  LocalDateSchema,
  type LicenceState,
  type LicenceStatus,
} from '@tinnox/contracts';

// Staff-approved licences, phase 1 (docs/licence-phase-1-build-spec.md sections 4.2 and 4.4).
// Pure: the clock is always a parameter, and instants are epoch milliseconds.

/**
 * One licence, as far as the state needs it. It counts in the half-open period
 * `[startsAt, endsAt)`; a licence whose `endsAt` is not after its `startsAt` is void: it never
 * counted and has never started (spec 4.1). Every function here throws a RangeError when an instant
 * is not a finite number, `screens` is not a whole number from 1 to LICENCE_SCREENS_MAX or `trial`
 * is not a boolean, so a badly mapped row is refused rather than read as a limit.
 */
export interface LicenceGrant {
  readonly screens: number;
  /** Epoch milliseconds. */
  readonly startsAt: number;
  /** Epoch milliseconds. */
  readonly endsAt: number;
  /**
   * The licence's reason is `trial` (docs/licence-trials-design.md section 4.3). The state rules
   * do not read it: a trial counts as any licence does. Only `trialCoverOf` does.
   */
  readonly trial: boolean;
}

export interface LicenceStateResult {
  readonly state: LicenceState;
  /** The sum of `screens` over the licences that count now; 0 unless active. */
  readonly limit: number;
  /** Only when active: the end of unbroken cover from now (epoch milliseconds). */
  readonly activeUntil: number | null;
  /** Only when locked: the latest end among the licences that have started (epoch milliseconds). */
  readonly lockedSince: number | null;
}

function assertInstant(value: number, name: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(
      `${name} must be a finite number of epoch milliseconds, got ${String(value)}`,
    );
  }
}

function assertGrant(grant: LicenceGrant): void {
  const { screens } = grant;
  if (!Number.isInteger(screens) || screens < 1 || screens > LICENCE_SCREENS_MAX) {
    throw new RangeError(
      `screens must be a whole number from 1 to ${String(LICENCE_SCREENS_MAX)}, got ${String(screens)}`,
    );
  }
  assertInstant(grant.startsAt, 'startsAt');
  assertInstant(grant.endsAt, 'endsAt');
  if (typeof grant.trial !== 'boolean') {
    throw new RangeError(`trial must be a boolean, got ${String(grant.trial)}`);
  }
}

function voidAt(grant: LicenceGrant): boolean {
  return grant.endsAt <= grant.startsAt;
}

function countsAt(grant: LicenceGrant, now: number): boolean {
  return grant.startsAt <= now && now < grant.endsAt;
}

function startedAt(grant: LicenceGrant, now: number): boolean {
  return !voidAt(grant) && grant.startsAt <= now;
}

/** True when the licence is void: its end is not after its start. */
export function isVoid(grant: LicenceGrant): boolean {
  assertGrant(grant);
  return voidAt(grant);
}

/** True when the licence counts at `now`: `startsAt <= now < endsAt`. A void licence never does. */
export function counts(grant: LicenceGrant, now: number): boolean {
  assertGrant(grant);
  assertInstant(now, 'now');
  return countsAt(grant, now);
}

/** True when the licence is not void and has started by `now`. */
export function started(grant: LicenceGrant, now: number): boolean {
  assertGrant(grant);
  assertInstant(now, 'now');
  return startedAt(grant, now);
}

/**
 * The organisation's state at `now`, worked out from its licences (spec 4.2): `active` when one
 * counts, else `locked` when one has started, else `tryout`. The order of `grants` does not matter.
 */
export function licenceStateOf(grants: readonly LicenceGrant[], now: number): LicenceStateResult {
  assertInstant(now, 'now');
  for (const grant of grants) assertGrant(grant);
  const counting = grants.filter((grant) => countsAt(grant, now));
  if (counting.length > 0) {
    return {
      state: 'active',
      limit: counting.reduce((sum, grant) => sum + grant.screens, 0),
      activeUntil: endOfCover(grants, now),
      lockedSince: null,
    };
  }
  const begun = grants.filter((grant) => startedAt(grant, now));
  if (begun.length > 0) {
    return {
      state: 'locked',
      limit: 0,
      activeUntil: null,
      lockedSince: Math.max(...begun.map((grant) => grant.endsAt)),
    };
  }
  return { state: 'tryout', limit: 0, activeUntil: null, lockedSince: null };
}

/**
 * Whether the organisation's cover at `now` is a trial's alone (docs/licence-trials-design.md
 * section 4.3): true when it is active and every licence that counts now is a trial, or locked and
 * every licence that has started is a trial; false in a try-out. A trial and a licence that count
 * at once add up, as any two licences do, so then it is false. The order of `grants` does not
 * matter.
 */
export function trialCoverOf(grants: readonly LicenceGrant[], now: number): boolean {
  const { state } = licenceStateOf(grants, now);
  if (state === 'tryout') return false;
  const covering = grants.filter((grant) =>
    state === 'active' ? countsAt(grant, now) : startedAt(grant, now),
  );
  return covering.every((grant) => grant.trial);
}

/**
 * The first instant from `now` at which no licence counts. Each step moves to the latest end
 * among the licences that count at the current instant, which is after it because the periods are
 * half-open; a step that does not advance throws rather than loop for ever. A renewal that starts
 * exactly where the last one ends continues the cover.
 */
function endOfCover(grants: readonly LicenceGrant[], now: number): number {
  let t = now;
  for (;;) {
    const covering = grants.filter((grant) => countsAt(grant, t));
    if (covering.length === 0) return t;
    const next = Math.max(...covering.map((grant) => grant.endsAt));
    if (next <= t) throw new Error('the walk of licence cover did not advance');
    t = next;
  }
}

/**
 * Every coming drop of the screen limit that would park more screens than any moment before it
 * from `now` (docs/licence-parked-screens-design.md section 3.10), if staff write nothing more,
 * no paid invoice adds a licence and `inUse` screens stay in use, in time order: each instant after
 * `now` at which a licence ends and the sum of the licences that count from it leaves more screens
 * over than were over at `now` and at every earlier drop, with the limit from then. A screen is
 * parked from the first drop whose limit it is past. Empty when the organisation is not active at
 * `now`, and the walk stops where cover runs out: a drop to no licence at all is the lock, which
 * `activeUntil` announces, and nothing after a lock is counted. The order of `grants` does not
 * matter, and a void licence never counts.
 */
export function limitDropsOf(
  grants: readonly LicenceGrant[],
  now: number,
  inUse: number,
): readonly { readonly at: number; readonly limit: number }[] {
  assertInstant(now, 'now');
  if (!Number.isInteger(inUse) || inUse < 0) {
    throw new RangeError(`inUse must be a whole number of at least 0, got ${String(inUse)}`);
  }
  for (const grant of grants) assertGrant(grant);
  const limitAt = (t: number): number =>
    grants.filter((grant) => countsAt(grant, t)).reduce((sum, grant) => sum + grant.screens, 0);
  const limitNow = limitAt(now);
  if (limitNow === 0) return [];
  let parked = Math.max(0, inUse - limitNow);
  // Only an end can lower the limit. A void licence's end, or an instant listed twice, adds no drop.
  const ends = grants
    .map((grant) => grant.endsAt)
    .filter((t) => t > now)
    .sort((x, y) => x - y);
  const drops: { readonly at: number; readonly limit: number }[] = [];
  for (const at of ends) {
    const limit = limitAt(at);
    if (limit === 0) break;
    if (inUse - limit > parked) {
      drops.push({ at, limit });
      parked = inUse - limit;
    }
  }
  return drops;
}

/** The first of `limitDropsOf`, or null: when the screen limit next drops so that more screens are parked. */
export function nextLimitDropOf(
  grants: readonly LicenceGrant[],
  now: number,
  inUse: number,
): { readonly at: number; readonly limit: number } | null {
  return limitDropsOf(grants, now, inUse)[0] ?? null;
}

/** One licence's status at `now`, as the session summary lists it (spec 6.4). */
export function licenceStatusOf(grant: LicenceGrant, now: number): LicenceStatus {
  assertGrant(grant);
  assertInstant(now, 'now');
  if (voidAt(grant)) return 'void';
  if (grant.startsAt > now) return 'upcoming';
  if (countsAt(grant, now)) return 'current';
  return 'ended';
}

/**
 * `limitDropsOf` without its stop at a day with no licence, for the staff tool alone: it also
 * finds a smaller licence that starts after such days, or while the organisation is locked or in
 * try-out now. The customer's pages and e-mails do not announce that one (DEC-51): staff do.
 * Nothing is parked while no licence counts, so the instant a gap begins is no drop.
 */
export function limitDropsAcrossGaps(
  grants: readonly LicenceGrant[],
  now: number,
  inUse: number,
): readonly { readonly at: number; readonly limit: number }[] {
  const drops: { readonly at: number; readonly limit: number }[] = [];
  const changes = grants.flatMap((grant) => [grant.startsAt, grant.endsAt]).filter((t) => t > now);
  let parked = 0;
  for (const at of [now, ...changes.sort((x, y) => x - y)]) {
    const { limit } = licenceStateOf(grants, at);
    if (limit === 0 || inUse - limit <= parked) continue;
    parked = inUse - limit;
    if (at > now) drops.push({ at, limit });
  }
  return drops;
}

/** Staff dates mean that day in Sydney time (spec 4.4). */
export const LICENCE_TIME_ZONE = 'Australia/Sydney';

// Built on first use, so importing the package builds no formatter (the player imports it and
// reads no licence). A runtime that does not know the zone throws at the call.
let sydney: Intl.DateTimeFormat | undefined;

function sydneyFormatter(): Intl.DateTimeFormat {
  sydney ??= new Intl.DateTimeFormat('en-US', {
    timeZone: LICENCE_TIME_ZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return sydney;
}

/** Sydney's wall clock at `epochMs`, to the second. */
function sydneyParts(epochMs: number): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const part: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const { type, value } of sydneyFormatter().formatToParts(epochMs)) part[type] = value;
  return {
    year: Number(part.year),
    month: Number(part.month),
    day: Number(part.day),
    hour: Number(part.hour),
    minute: Number(part.minute),
    second: Number(part.second),
  };
}

/** Sydney's offset from UTC at `epochMs`, a whole second, in milliseconds (+10 h or +11 h). */
function sydneyOffset(epochMs: number): number {
  const p = sydneyParts(epochMs);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - epochMs;
}

/**
 * The instant of `hour`:00 in Sydney on the calendar day `year`-`month`-`day` (Date.UTC's
 * overflow rules, so day 32 is the 1st of the next month). Sydney changes its clocks at 02:00 and
 * 03:00, so 00:00, 01:00 and 04:00 to 23:00 always exist once; the second step corrects a first
 * guess made with the offset of the wrong side of a change.
 */
function sydneyWall(year: number, month: number, day: number, hour = 0): number {
  const wall = Date.UTC(year, month - 1, day, hour);
  const guess = wall - sydneyOffset(wall);
  return wall - sydneyOffset(guess);
}

function parseDate(isoDate: string): { year: number; month: number; day: number } {
  if (!LocalDateSchema.safeParse(isoDate).success) {
    throw new RangeError(`expected a calendar date YYYY-MM-DD, got ${JSON.stringify(isoDate)}`);
  }
  const [year, month, day] = isoDate.split('-').map(Number);
  return { year: year ?? 0, month: month ?? 0, day: day ?? 0 };
}

/** The instant of 00:00 on `isoDate` (YYYY-MM-DD) in Sydney. Throws a RangeError on anything but a real date. */
export function startOfSydneyDay(isoDate: string): number {
  const { year, month, day } = parseDate(isoDate);
  return sydneyWall(year, month, day);
}

/**
 * The instant of `hour`:00 on `isoDate` (YYYY-MM-DD) in Sydney, with `isoDate` moved by
 * `addDays` calendar days first: 09:00 on the day a notice is due (docs/licence-email-phase-
 * design.md section 4.1), 05:00 on a hold day (section 6.1). `hour` is 0, 1 or 4 to 23, the hours
 * Sydney's clock changes never skip or repeat. Throws a RangeError on anything else.
 */
export function sydneyHourOn(isoDate: string, hour: number, addDays = 0): number {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || hour === 2 || hour === 3) {
    throw new RangeError(`hour must be 0, 1 or 4 to 23, got ${String(hour)}`);
  }
  if (!Number.isInteger(addDays)) {
    throw new RangeError(`addDays must be a whole number, got ${String(addDays)}`);
  }
  const { year, month, day } = parseDate(isoDate);
  return sydneyWall(year, month, day + addDays, hour);
}

/** The calendar date (YYYY-MM-DD) in Sydney of the instant `epochMs` itself. */
export function sydneyDateOf(epochMs: number): string {
  if (!Number.isFinite(epochMs)) {
    throw new RangeError(`expected an instant, got ${String(epochMs)}`);
  }
  const p = sydneyParts(epochMs);
  const pad = (value: number, width: number) => String(value).padStart(width, '0');
  return `${pad(p.year, 4)}-${pad(p.month, 2)}-${pad(p.day, 2)}`;
}

/**
 * The first instant of the day after `isoDate` in Sydney: the end of a licence that counts
 * through all of `isoDate` (`--until`, spec 4.4). Throws a RangeError on anything but a real date.
 */
export function endOfSydneyDay(isoDate: string): number {
  const { year, month, day } = parseDate(isoDate);
  return sydneyWall(year, month, day + 1);
}

/**
 * The calendar date (YYYY-MM-DD) in Sydney of the last instant before `endsAt`: the last day a
 * licence counts, as the paperwork names it. The inverse of `endOfSydneyDay` for display.
 */
export function lastSydneyDayOf(endsAt: number): string {
  if (!Number.isFinite(endsAt)) throw new RangeError(`expected an instant, got ${String(endsAt)}`);
  return sydneyDateOf(endsAt - 1);
}
