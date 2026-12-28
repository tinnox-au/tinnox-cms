/**
 * What the organisation's licence is now (docs/licence-phase-1-build-spec.md sections 4.2 and
 * 6.4): its state, for the session summary and for the read-only gate that decides each write
 * inside its own transaction (S6), and the summary `GET /api/session` carries for every role.
 * Outside routes/ because the session route and the write permit's re-check share it.
 *
 * The date and state rules are packages/domain's (licenceStateOf, licenceStatusOf). Here are the
 * reads they are worked out from, the screen limit of a pairing claim and its refusal (S7), which
 * screens are parked (parkingOf), the limits on an emergency message, and the Licence page's
 * contacts and notices. It reads on the handle it is given, an `OrgReadTx`, which the handle of a
 * change also is, so the gate reads inside the write's own transaction and the session inside its
 * readOrg. The rows are the organisation's by row-level security and `app_org_id()`, never by an id
 * a caller chose. Only columns tinnox_app is granted are read (0026, 0029, 0035 and the payment
 * phase's): the reason only to tell a trial (docs/licence-trials-design.md section 4.4; also
 * holding.ts's one read) or, here and in licence-notices.ts, a payment (docs/licence-stripe-design.md
 * section 7.2), and it is never answered; the request reference and the staff id stay in the row and
 * the audit log. Of an offer, its interval and dates (readPayInvoice): never its price or its terms.
 *
 * The clock is a parameter: the API's clock, `ctx.now()`, as every time decision of a route, so
 * the session and the gate judge by one clock and a test moves both with advanceClock.
 */
import {
  LICENCE_DROP_NOTICE_DAYS,
  LICENCE_CONTACTS_MAX,
  LICENCE_NOTICES_LISTED_MAX,
  LICENCE_RESTRICTED_EMERGENCY,
  LICENCE_SUMMARY_MAX,
  LicencePlanSchema,
  type EmergencySeverity,
  type EmergencyTarget,
  type LicenceInterval,
  type LicenceNoticeSent,
  type LicencePlan,
  type LicenceSummary,
  type LicenceSummaryItem,
} from '@tinnox/contracts';
import {
  holdDayOf,
  holdOfDay,
  isVoid,
  licenceStateOf,
  licenceStatusOf,
  limitDropsOf,
  renewalByInvoice,
  trialCoverOf,
  type LicenceGrant,
  type LicenceStateResult,
  type NoticeRecord,
} from '@tinnox/domain';
import { displaysInUse, screensInUse, type CountedLimit, type OrgReadTx } from '@tinnox/db';
import { HttpError } from './errors.ts';

/** One row of licence_grant, as far as tinnox_app may read it and the summary needs it. */
export interface LicenceRow {
  readonly licence_number: string;
  readonly plan: string;
  readonly screens: number;
  readonly starts_at: Date;
  readonly ends_at: Date;
  readonly created_at: Date;
  /** Read only to tell a trial (`trial`) or a payment (`payment`); never answered (section 4.4). */
  readonly reason: string;
  /** The offer whose payment wrote it, or null; read only for readPayInvoice, never answered. */
  readonly offer_id: string | null;
}

/**
 * Every licence of the transaction's organisation. Unbounded on purpose: the state is worked out
 * over every row (a cap could drop the one that counts now), and a row comes only from one staff
 * command or one paid invoice of an offer staff wrote, so an organisation has a handful, and a
 * dozen more for each year it pays by the month. The order is decided by `newestFirst`, not here.
 */
async function licenceRows(tx: OrgReadTx): Promise<LicenceRow[]> {
  const { rows } = await tx.query<LicenceRow>(
    `SELECT licence_number, plan, screens, starts_at, ends_at, created_at, reason, offer_id
     FROM licence_grant WHERE org_id = app_org_id()`,
  );
  return rows;
}

/** One row of licence_offer, as far as tinnox_app may read it (docs/licence-stripe-design.md section 4.1). */
export interface OfferRow {
  readonly id: string;
  /** licence_offer_interval_known holds it to the contract's list. */
  readonly interval: LicenceInterval;
  readonly not_before: Date | null;
  readonly follows_offer_id: string | null;
  readonly created_at: Date;
  readonly withdrawn_at: Date | null;
}

/**
 * What the next invoice buys, a month or a year, when paying one continues or restarts the licence
 * at `now`, or null: renewalByInvoice (docs/licence-stripe-design.md section 8.2) over `licences`,
 * every licence row of the organisation read on `tx`, and every offer of it, withdrawn or not. A row
 * of either comes only from a staff command or a paid invoice, so there are a handful. It says
 * neither which offer nor that there is more than one.
 */
export async function readPayInvoice(
  tx: OrgReadTx,
  licences: readonly LicenceRow[],
  now: Date,
): Promise<LicenceInterval | null> {
  const { rows } = await tx.query<OfferRow>(
    `SELECT id, interval, not_before, follows_offer_id, created_at, withdrawn_at
     FROM licence_offer WHERE org_id = app_org_id()`,
  );
  return renewalByInvoice(
    {
      licences: licences.map((row) => ({
        ...licenceGrantOf(row),
        createdAt: row.created_at.getTime(),
        offerId: row.offer_id,
      })),
      offers: rows.map((row) => ({
        id: row.id,
        interval: row.interval,
        notBefore: row.not_before?.getTime() ?? null,
        followsOfferId: row.follows_offer_id,
        createdAt: row.created_at.getTime(),
        withdrawnAt: row.withdrawn_at?.getTime() ?? null,
      })),
    },
    nowOf(now),
  );
}

/** The columns of a licence row its state and the parking are worked out from. */
export type GrantRow = Pick<LicenceRow, 'screens' | 'starts_at' | 'ends_at' | 'reason'>;

function epochOf(value: Date, column: string): number {
  const ms = value instanceof Date ? value.getTime() : Number.NaN;
  if (!Number.isFinite(ms)) throw new Error(`licence_grant.${column} is not a timestamp`);
  return ms;
}

/**
 * The row as the domain's LicenceGrant, in epoch milliseconds. The database keeps microseconds;
 * a JavaScript Date keeps milliseconds, so an instant is cut to the millisecond below, as every
 * instant the API answers with is.
 */
export function licenceGrantOf(row: GrantRow): LicenceGrant {
  return {
    screens: row.screens,
    startsAt: epochOf(row.starts_at, 'starts_at'),
    endsAt: epochOf(row.ends_at, 'ends_at'),
    trial: row.reason === 'trial',
  };
}

function planOf(row: LicenceRow): LicencePlan {
  const plan = LicencePlanSchema.safeParse(row.plan);
  // licence_grant_plan_known holds the twin list; a plan this build does not know is a fault.
  if (!plan.success)
    throw new Error(`licence ${row.licence_number} has a plan the API does not know`);
  return plan.data;
}

/**
 * The order of the summary's list, newest first: the licence whose period starts latest, then,
 * for the same start, the one written later, then the licence number, which is unique across the
 * database, so the order is total and the same on every read. "Newest" is by the start because
 * the list is the organisation's periods as the paperwork names them: a renewal written ahead of
 * time is on top, and a licence written late with an earlier --from sits where its period does.
 */
export function newestFirst(a: LicenceRow, b: LicenceRow): number {
  return (
    epochOf(b.starts_at, 'starts_at') - epochOf(a.starts_at, 'starts_at') ||
    epochOf(b.created_at, 'created_at') - epochOf(a.created_at, 'created_at') ||
    (a.licence_number < b.licence_number ? -1 : a.licence_number > b.licence_number ? 1 : 0)
  );
}

function nowOf(now: Date): number {
  const ms = now.getTime();
  if (!Number.isFinite(ms)) throw new RangeError('the clock gave no instant');
  return ms;
}

/**
 * The state at `now` (licenceStateOf) and whether its cover is a trial's alone (trialCoverOf), so
 * a refusal can say the trial has ended (docs/licence-trials-design.md section 4.4).
 */
export interface LicenceStanding extends LicenceStateResult {
  readonly trial: boolean;
}

// A trial that has ended leaves the organisation locked, and its screens keep playing their last content at
// no charge until the hold starts, at least 30 full days after its "ended" e-mail (RES-144).
function standingOf(grants: readonly LicenceGrant[], at: number): LicenceStanding {
  return { ...licenceStateOf(grants, at), trial: trialCoverOf(grants, at) };
}

/** The standing at `now` over every row given, in any order. */
export function licenceStateOfRows(rows: readonly GrantRow[], now: Date): LicenceStanding {
  return standingOf(rows.map(licenceGrantOf), nowOf(now));
}

const isoOf = (epochMs: number): string => new Date(epochMs).toISOString();
const isoOrNullOf = (epochMs: number | null): string | null =>
  epochMs === null ? null : isoOf(epochMs);

/** How far ahead a drop of the limit that would park screens is announced (section 3.10). */
export const DROP_NOTICE_MS = LICENCE_DROP_NOTICE_DAYS * 24 * 60 * 60 * 1000;

/**
 * The drops of the screen limit that would park more screens than are parked at `at`
 * (limitDropsOf) and come within DROP_NOTICE_MS, soonest first
 * (docs/licence-parked-screens-design.md section 3.10; shared decision 8).
 */
function announcedDrops(
  grants: readonly LicenceGrant[],
  at: number,
  inUse: number,
): readonly { readonly at: number; readonly limit: number }[] {
  return limitDropsOf(grants, at, inUse).filter((drop) => drop.at - at <= DROP_NOTICE_MS);
}

/**
 * The session's `licence` at `now` (spec 6.4): the state, limit, `activeUntil` and
 * `lockedSince` over every row, and the LICENCE_SUMMARY_MAX newest rows (newestFirst), each with
 * its status. `inUse` is the count of screens in use, which the caller reads; the next drop that
 * would park screens within the notice window is worked out from it and every row (parked
 * screens, section 3.10). No staff id or request reference, which the row type has not, and no
 * reason: only `kind` and `trial` (docs/licence-trials-design.md section 4.2). The hold day and
 * whether the organisation is held (`holdFrom`, `held`; docs/licence-email-phase-design.md
 * section 6.6) are rule A of the manifest route's decision (holdDayOf, holdOfDay) over `hold`: the
 * organisation's `ended` notices and LICENCE_HOLDS_OFF (section 6.9), with which neither is set.
 * `paidUntil` is the end of the cover when a licence that a payment wrote ends then, whatever else
 * does (docs/licence-stripe-design.md section 7.2), and `payInvoice` is readPayInvoice's answer.
 */
export function licenceSummaryOfRows(
  rows: readonly LicenceRow[],
  now: Date,
  inUse: number,
  hold: { readonly notices: readonly NoticeRecord[]; readonly holdsOff: boolean },
  payInvoice: LicenceInterval | null,
): LicenceSummary {
  const at = nowOf(now);
  const grants = rows.map(licenceGrantOf);
  const result = standingOf(grants, at);
  const holdDay = holdDayOf({ grants, displayId: null, ...hold }, at);
  const drop = announcedDrops(grants, at, inUse)[0];
  const coverEnd = result.activeUntil ?? result.lockedSince;
  const paid = rows
    .filter((row) => row.reason === 'payment')
    .map(licenceGrantOf)
    .some((grant) => !isVoid(grant) && grant.endsAt === coverEnd);
  const licences = [...rows]
    .sort(newestFirst)
    .slice(0, LICENCE_SUMMARY_MAX)
    .map((row): LicenceSummaryItem => {
      const grant = licenceGrantOf(row);
      return {
        number: row.licence_number,
        kind: grant.trial ? 'trial' : 'licence',
        plan: planOf(row),
        screens: row.screens,
        startsAt: isoOf(grant.startsAt),
        endsAt: isoOf(grant.endsAt),
        status: licenceStatusOf(grant, at),
      };
    });
  return {
    state: result.state,
    screens: {
      limit: result.limit,
      inUse,
      drop: drop === undefined ? null : { at: isoOf(drop.at), limit: drop.limit },
    },
    activeUntil: isoOrNullOf(result.activeUntil),
    lockedSince: isoOrNullOf(result.lockedSince),
    paidUntil: paid ? isoOrNullOf(coverEnd) : null,
    payInvoice,
    trial: result.trial,
    holdFrom: holdDay === null ? null : isoOf(holdDay.from),
    held: holdOfDay(holdDay, at) === 'held',
    licences,
  };
}

/**
 * The organisation's licence state at `now`, read on `tx`: what the read-only gate asks inside
 * a write's own transaction (pass its `OrgTx`), and the same state the session's summary gives.
 * One statement, with no lock: tinnox_app holds SELECT only, so a write that reads "active" just
 * before a staff licence-end commits may itself commit just after it.
 */
export async function readLicenceState(tx: OrgReadTx, now: Date): Promise<LicenceStanding> {
  return licenceStateOfRows(await licenceRows(tx), now);
}

/**
 * What the customer reads when a pairing claim would connect more screens than the
 * organisation's licences give (docs/licence-phase-1-build-spec.md section 6.5). `inUse` is the
 * screens in use (the claimed one is not among them: a screen that uses a licence is never
 * refused) and `limit` the state's, a whole number of at least 1 whenever the organisation is
 * active (licenceStateOf). At the limit it says every licence is in use, or, when only a trial
 * counts (`trial`), that the trial's screens are (docs/licence-trials-design.md section 3.7); over
 * it (a licence ended while more screens were connected) it names both numbers. Either way, what
 * to do.
 */
export function screenLimitMessage(inUse: number, limit: number, trial: boolean): string {
  const licences = limit === 1 ? '1 screen licence' : `${String(limit)} screen licences`;
  if (inUse > limit) {
    return `${String(inUse)} screens are connected and this organisation has ${licences}. Ask TINNOX for more, or disconnect screens.`;
  }
  if (trial) {
    const screens = limit === 1 ? '1 screen is' : `${String(limit)} screens are`;
    return `This trial's ${screens} in use. Ask TINNOX for a licence, or disconnect a screen.`;
  }
  const used =
    limit === 1 ? "This organisation's 1 screen licence is in use." : `All ${licences} are in use.`;
  return `${used} Ask TINNOX for more, or disconnect a screen.`;
}

/** The refusal of a pairing claim at the screen limit: 409 licence_limit_reached (STATUS_OF). */
export const licenceLimitReached = (inUse: number, limit: number, trial: boolean): HttpError =>
  new HttpError('licence_limit_reached', screenLimitMessage(inUse, limit, trial));

/**
 * The screen limit of a pairing claim of `displayId` (spec 6.2), for withCountedLimit of
 * @tinnox/db, under the organisation's 'screen_licence' lock. The count is the screens in use
 * with that display left out (screensInUse: live players, and claims no player has collected
 * yet); a claim of a screen that uses no licence yet adds one, which must stay within `limit`,
 * the screens of the licences that count now. A claim of a screen that already uses one (a new
 * player for it, or a newer claim before its player collected the older) adds none, so it is
 * never refused, over the limit too (Michael, 2026-12-17: "Yes, allow it"). Whether it uses one
 * is asked by its id, only when the claim would not fit otherwise, and not by a second count:
 * another screen's claim can end between two reads without this lock (its player polls after the
 * expiry), and the difference of two counts would then hide this screen. What ends a screen's
 * player in the API (a revocation, which a screen's delete also runs, and a player's reset)
 * takes the same lock first (lockScreenLicences), so it is in both reads or waits until the
 * claim has committed: a screen with a player when the claim decides still has it when
 * sec.pairing_claim replaces that player.
 * The count is of registrations, not devices: a copy of a paired player shows content on a
 * second screen and uses no second licence (RES-137; copy-episodes.ts records those that are seen).
 * `whenFull` gets the screens in use, for the refusal, which the claim returns with its audit
 * row.
 */
export function screenLimitOfClaim<T>(
  displayId: string,
  limit: number,
  whenFull: (inUse: number) => T,
): CountedLimit<T> {
  return {
    lock: 'screen_licence',
    count: (tx) => screensInUse(tx, displayId),
    max: limit,
    addsNothing: async (tx) => (await displaysInUse(tx)).includes(displayId),
    whenFull,
  };
}

/**
 * The `licence` field of `GET /api/session` at `now`, read on `tx`: the rows, and the screens in
 * use from sec.screens_in_use (0026) with none left out. That count judges a claim's expiry by
 * the database's clock, which owns the claim; the state is judged by `now`. Only while locked,
 * and holds are not off (`holdsOff`), are the `ended` notices handed over read, which the hold
 * day rests on (docs/licence-email-phase-design.md section 6.6).
 */
export async function readLicenceSummary(
  tx: OrgReadTx,
  now: Date,
  holdsOff: boolean,
): Promise<LicenceSummary> {
  const rows = await licenceRows(tx);
  const locked = licenceStateOfRows(rows, now).state === 'locked';
  const notices = locked && !holdsOff ? await endedNotices(tx) : [];
  const payInvoice = await readPayInvoice(tx, rows, now);
  const inUse = await screensInUse(tx, null);
  return licenceSummaryOfRows(rows, now, inUse, { notices, holdsOff }, payInvoice);
}

/**
 * The Licence page's two lists, for Owners and Admins only (docs/licence-email-phase-design.md
 * section 6.6; decision 22, points 2 and 4): the caller decides from the role before calling, so
 * no other role's session reads either. Read on the session's own readOrg, under row-level
 * security: the contacts' address and whether each has confirmed, never the link's hash, expiry
 * or count; and the notices handed over to them, one line per e-mail (a `parked` e-mail records
 * one row per screen, all with its one sent_at; any other kind is one row per e-mail, so two sent
 * in the same millisecond stay two lines), newest first, at most
 * LICENCE_NOTICES_LISTED_MAX, without staff's daily list (`unreachable`) and without the screen,
 * the instant a notice is about, its recipients or attempts.
 */
export async function readLicenceContacts(
  tx: OrgReadTx,
): Promise<Required<Pick<LicenceSummary, 'contacts' | 'notices'>>> {
  const contacts = await tx.query<{ email: string; confirmed: boolean }>(
    `SELECT email, confirmed_at IS NOT NULL AS confirmed
     FROM licence_contact WHERE org_id = app_org_id()
     ORDER BY email
     LIMIT $1`,
    // The staff tool holds the five, not the database (0035): a sixth row from hand-written SQL
    // must not make the strict session schema refuse the session of every Owner and Admin.
    [LICENCE_CONTACTS_MAX],
  );
  const notices = await tx.query<{
    kind: LicenceNoticeSent['kind'];
    sent_at: Date;
    screens: number;
  }>(
    `SELECT kind, sent_at, count(*)::int AS screens
     FROM licence_notice
     WHERE org_id = app_org_id() AND sent_at IS NOT NULL AND kind <> 'unreachable'
     GROUP BY kind, sent_at, CASE WHEN kind = 'parked' THEN NULL ELSE id END
     ORDER BY sent_at DESC, kind
     LIMIT $1`,
    [LICENCE_NOTICES_LISTED_MAX],
  );
  return {
    contacts: contacts.rows.map((row) => ({ email: row.email, confirmed: row.confirmed })),
    notices: notices.rows.map((row) => ({
      kind: row.kind,
      sentAt: row.sent_at.toISOString(),
      screens: row.screens,
    })),
  };
}

/** The organisation's `ended` notices that were handed over: one per lock at most. */
async function endedNotices(tx: OrgReadTx): Promise<NoticeRecord[]> {
  const { rows } = await tx.query<{ about: Date; sent_at: Date }>(
    `SELECT about, sent_at FROM licence_notice
     WHERE org_id = app_org_id() AND kind = 'ended' AND sent_at IS NOT NULL`,
  );
  return rows.map((row) => ({
    kind: 'ended',
    about: row.about.getTime(),
    displayId: null,
    sentAt: row.sent_at.getTime(),
    closedAt: null,
  }));
}

/**
 * `ids`, displays of the organisation of `tx` that use a licence (displaysInUse), in the Screens
 * list's order (by when each was added, then its id): the order parked screens are chosen in
 * (docs/licence-parked-screens-design.md section 3.1). A plain statement under row-level
 * security, because the API may call sec.displays_in_use only through its wrapper (NO_RAW_SEC in
 * eslint.config.js), so finding and ordering are two statements. A display's created_at never
 * changes once written (tinnox_app holds no UPDATE on it). Under READ COMMITTED the second
 * statement reads a later snapshot: a display deleted in between (the delete ends its player and
 * its claims) drops out of the order, which only moves screens up, as the committed state says.
 */
async function inListOrder(tx: OrgReadTx, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM display
     WHERE org_id = app_org_id() AND deleted_at IS NULL AND id = ANY($1::uuid[])
     ORDER BY created_at, id`,
    [[...ids]],
  );
  return rows.map((row) => row.id);
}

/** Which screens of an organisation are parked, and which coming drops of its limit will park. */
export interface Parking {
  readonly state: LicenceStanding;
  /**
   * The screens in use; empty unless the organisation is active. In the Screens list's order
   * whenever a screen is parked or a drop is announced (the order decides nothing otherwise).
   */
  readonly inUse: readonly string[];
  /** Parked now: the screens in use after the first `state.limit`, while active (section 3.1). */
  readonly parked: ReadonlySet<string>;
  /** The first drop within the notice window that would park more screens (section 3.10). */
  readonly drop: { readonly at: number; readonly limit: number } | null;
  /**
   * Each screen not parked now that a drop within the notice window will park, with the instant
   * of the first drop that parks it (epoch milliseconds): every drop in the window, so a screen is
   * named 14 days before its own drop, not only before the first.
   */
  readonly parkedFrom: ReadonlyMap<string, number>;
}

/**
 * The parking of an organisation at `now`, from its licence rows and its screens in use in the
 * Screens list's order (inListOrder). Pure. Nothing is parked unless the organisation is
 * active: in try-out or locked every publication is refused with licence_required instead (B26.3).
 * A parked screen keeps playing its last publication, as it plays: a web page item shows the page
 * as it is now, and it keeps that content until it is held, 30 full days after its own e-mail was
 * handed over, not counting days without a licence (RES-138, narrowed;
 * docs/licence-parked-screens-design.md section 4).
 */
export function parkingOf(rows: readonly GrantRow[], inUse: readonly string[], now: Date): Parking {
  const at = nowOf(now);
  const grants = rows.map(licenceGrantOf);
  const state = standingOf(grants, at);
  if (state.state !== 'active') {
    return { state, inUse: [], parked: new Set(), drop: null, parkedFrom: new Map() };
  }
  const parked = new Set(inUse.slice(state.limit));
  const drops = announcedDrops(grants, at, inUse.length);
  const parkedFrom = new Map<string, number>();
  for (const drop of drops) {
    for (const id of inUse.slice(drop.limit)) {
      if (!parked.has(id) && !parkedFrom.has(id)) parkedFrom.set(id, drop.at);
    }
  }
  return { state, inUse, parked, drop: drops[0] ?? null, parkedFrom };
}

/**
 * The parking of the organisation of `tx` at `now`, by the API's clock, as the read-only gate
 * judges the state. The screens in use are read only while the organisation is active, and put
 * in order only when one is parked or a drop is announced. No lock (RES-136, accepted for the
 * parked decision by Michael on 2026-12-18, shared decision 10): under a limit that holds still a
 * screen can leave the parked set but never enter it (design section 3.8), so only a licence
 * change racing a write can be missed.
 */
export async function readParking(tx: OrgReadTx, now: Date): Promise<Parking> {
  return (await readLicencesAndParking(tx, now)).parking;
}

/**
 * readParking, with the licences it was worked out from, as rows and as the domain's grants: one
 * read of the rows, so the licence notice job (licence-notices.ts) decides its notices, which of
 * the licences a payment wrote, and its parked rows from the same licences.
 */
export async function readLicencesAndParking(
  tx: OrgReadTx,
  now: Date,
): Promise<{
  readonly rows: readonly LicenceRow[];
  readonly grants: readonly LicenceGrant[];
  readonly parking: Parking;
}> {
  const rows = await licenceRows(tx);
  return {
    rows,
    grants: rows.map(licenceGrantOf),
    parking: await readParkingOfRows(tx, rows, now),
  };
}

/**
 * readParking for a caller that has the organisation's licence rows already (every one of them,
 * read on `tx`): the hold decision of the player routes (holding.ts), which reads them with the
 * notices it rests on.
 */
export async function readParkingOfRows(
  tx: OrgReadTx,
  rows: readonly GrantRow[],
  now: Date,
): Promise<Parking> {
  if (licenceStateOfRows(rows, now).state !== 'active') return parkingOf(rows, [], now);
  const ids = await displaysInUse(tx);
  const parking = parkingOf(rows, ids, now);
  // How many are parked now or soon is the same in any order; which ones is not.
  if (parking.parked.size === 0 && parking.parkedFrom.size === 0) return parking;
  return parkingOf(rows, await inListOrder(tx, ids), now);
}

/**
 * What the person who publishes or pushes to a parked screen reads
 * (docs/licence-parked-screens-design.md section 3.3): the same for every role, because an Editor
 * may push. `inUse` screens are in use and `limit` licences count, with `inUse > limit >= 1`.
 */
export function screenParkedMessage(inUse: number, limit: number): string {
  const licences = limit === 1 ? '1 screen licence' : `${String(limit)} screen licences`;
  const over = inUse - limit;
  const which =
    over === 1 ? 'so the one added last is parked' : `so the ${String(over)} added last are parked`;
  // The hold sentence of the one banner table's parked row, in place of "It keeps playing what it
  // has." (decision 22, point 1).
  return `This screen is parked: ${String(inUse)} screens are connected and this organisation has ${licences}, ${which}. It shows a holding screen 30 days after we e-mail that it is parked. New content reaches it once screens are disconnected or TINNOX adds licences.`;
}

/**
 * Why an emergency message is restricted by the organisation's licence, or null when it is not
 * (shared decision 5; docs/licence-parked-screens-design.md section 3.12): `read_only` in try-out
 * or while locked, for every message; `parked` while active, for a message that reaches a parked
 * screen (to every screen while one is parked, or to named screens one of which is). A message to
 * named screens none of which is parked is not restricted. `parked` carries the parked screens,
 * which the count of messages that reached one is taken over.
 */
export type EmergencyRestriction =
  { readonly kind: 'read_only' } | { readonly kind: 'parked'; readonly parked: readonly string[] };

/** The restriction of a message to `target` under `parking` (pure). */
export function emergencyRestrictionOf(
  parking: Parking,
  target: EmergencyTarget,
): EmergencyRestriction | null {
  if (parking.state.state !== 'active') return { kind: 'read_only' };
  if (parking.parked.size === 0) return null;
  const reaches =
    target.scope === 'all' || target.displayIds.some((id) => parking.parked.has(id.toLowerCase()));
  return reaches ? { kind: 'parked', parked: [...parking.parked] } : null;
}

/** Whether a restricted message has the one severity and a short enough duration it may have. */
export function restrictedMessageAllowed(
  severity: EmergencySeverity,
  durationMinutes: number,
): boolean {
  return (
    severity === LICENCE_RESTRICTED_EMERGENCY.severity &&
    durationMinutes <= LICENCE_RESTRICTED_EMERGENCY.maxDurationMinutes
  );
}

/** "an hour", "5 hours", "12 minutes": how long until a restricted message may be sent again. */
function waitText(seconds: number): string {
  if (seconds >= 3600) {
    const hours = Math.ceil(seconds / 3600);
    return hours === 1 ? 'an hour' : `${String(hours)} hours`;
  }
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes === 1 ? 'a minute' : `${String(minutes)} minutes`;
}

/**
 * What the sender of a restricted message reads when it is refused (section 3.12): for its
 * severity or duration (`shape`), or because `sent` Emergency messages that count (3, the limit,
 * unless more were sent before the restriction began) were sent in the last 24 hours (`count`),
 * with how long until one more may be sent when it is known. The sender is an Admin or an Owner
 * (emergency.trigger), who can choose.
 */
export function emergencyRestrictedMessage(
  restriction: EmergencyRestriction,
  why: 'shape' | 'count',
  retryAfterSeconds?: number,
  sent: number = LICENCE_RESTRICTED_EMERGENCY.perDay,
): string {
  const { perDay, maxDurationMinutes } = LICENCE_RESTRICTED_EMERGENCY;
  const again =
    retryAfterSeconds === undefined
      ? 'try again later.'
      : `try again in about ${waitText(retryAfterSeconds)}.`;
  const over = sent > perDay;
  if (restriction.kind === 'read_only') {
    return why === 'shape'
      ? `This organisation is read-only, so only an Emergency message of up to ${String(maxDurationMinutes)} minutes may be sent, at most ${String(perDay)} in 24 hours.`
      : `This organisation is read-only, and ${String(sent)} Emergency messages were sent in the last 24 hours, ${over ? `more than the ${String(perDay)} it may send` : 'the most it may send'}. Please ${again}`;
  }
  return why === 'shape'
    ? `This message reaches a parked screen, and a parked screen shows only Emergency messages of up to ${String(maxDurationMinutes)} minutes, at most ${String(perDay)} in 24 hours. Choose Emergency and ${String(maxDurationMinutes)} minutes or less, or send it only to screens that are not parked.`
    : `In the last 24 hours, ${String(sent)} Emergency messages were sent to every screen or to screens that are parked now, ${over ? `more than the ${String(perDay)} a parked screen may show` : 'the most a parked screen may show'}. Send this one only to screens that are not parked, or ${again}`;
}

/**
 * The refusal of a restricted message: 409 licence_restricted (STATUS_OF), with a Retry-After of
 * `retryAfterSeconds` when the count refused it and the wait is known.
 */
export const licenceRestricted = (
  restriction: EmergencyRestriction,
  why: 'shape' | 'count',
  retryAfterSeconds?: number,
  sent?: number,
): HttpError =>
  new HttpError(
    'licence_restricted',
    emergencyRestrictedMessage(restriction, why, retryAfterSeconds, sent),
    retryAfterSeconds === undefined
      ? undefined
      : { headers: { 'retry-after': String(retryAfterSeconds) } },
  );
