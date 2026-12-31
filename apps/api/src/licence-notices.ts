/**
 * The licence notice job (docs/licence-email-phase-design.md sections 3.2, 4, 5.2 and 6.10). Run
 * by its callers with `now`, the API host's clock (section 4.1), under its own session lock,
 * `licence_notices`, so a second runner skips. For each organisation of sec.display_alert_orgs():
 *
 *   1. decide, in one readOrg: the notices due (dueNotices of @tinnox/domain), the parked rows to
 *      close, and the contacts that need a confirmation link;
 *   2. claim, in one change of the job: each due notice is inserted, or an unsent one whose last
 *      attempt is at least 24 hours old gets one more attempt, and the parked rows of screens no
 *      longer parked are closed, each with its org.licence_notice audit row;
 *   3. send, after that commit, to each confirmed contact, read again just before its message;
 *   4. record "sent", in one more change: sent_at and recipients, for the notices our mail
 *      provider took for at least one confirmed contact, each with its audit row. sent_at is the
 *      hand-over time: the clock read once more, right after the first accepted address, or the
 *      run's start if that is later (section 4.1; 2026-12-21, E5a review point 1).
 *
 * So a notice is tried at most once a day, its attempt is committed and audited before anything
 * is sent, and it is marked sent only after a send succeeded: a failure in step 3 or 4 means a
 * later record and a later hold, never an earlier one. An organisation with no confirmed contact
 * has no notice claimed (decided by Michael on 2026-12-21, section 5.2): the rules read only sent
 * notices, so nothing is lost, and a contact who confirms later gets the notice at the next run.
 * Its parked rows still close and its contacts still get their links.
 *
 * Confirmation links (section 3.2) are stored in a change of their own, after the notices, so a
 * fault there costs only the links: one UPDATE per contact writes the new hash, its expiry and
 * confirm_links + 1, audited as org.licence_contact_confirm_issued, and the e-mail goes out
 * after the commit, at most once per link.
 *
 * With no mailer, in production with no staff list (section 4.3), or when the mail server cannot
 * be signed in to, which each run checks first (section 5.2; 2026-12-24), the job may not send: it
 * still runs over every organisation and closes the parked rows of screens no longer parked, in
 * the same one change, and it claims nothing, sends nothing and issues no links (2026-12-21, E5a
 * review point 6). So an outage uses up no notice's attempt of the day and no contact's link.
 *
 * The organisations a run could not finish are in its result (`unfinished`), for staff's daily
 * list (section 4.4; 2026-12-21, E5a review point 7).
 *
 * TINNOX staff (LICENCE_STAFF_EMAILS, section 4.3), after the organisations, when the job may send
 * and the list has an address: one e-mail with a line per organisation for the `ended`, `held`
 * and `parked_held` e-mails handed over in the run and, with payments through Stripe set up, for
 * the first "ends" warning about an end, so that staff send the next invoice
 * (docs/licence-stripe-design.md section 9); one with a line per stuck notice
 * (isStuckNotice of @tinnox/domain); and once a day, from 09:00 Sydney, the daily list (section
 * 4.4, unreachableOf). The list is made by the first run of the day that reaches every
 * organisation and finds no `unreachable` row about the day: it claims one per organisation named,
 * each in that organisation's own change with its audit row, mails the one list after those
 * commits, and records it sent as any notice. So a second run, or a second runner after the
 * session lock, finds the day's rows and makes none. An organisation the run could not finish is
 * named by its id alone. The staff addresses are the deployment's configuration, read at
 * start-up, and are not read again before a send (RES-82's decided exception).
 *
 * Never logged: an address, a message, a token, or the mail server's reply.
 */
import {
  LICENCE_CONFIRM_LINK_DAYS,
  LICENCE_CONFIRM_LINKS_MAX,
  LICENCE_NOTICE_ATTEMPT_SPACING_MS,
  LICENCE_NOTICE_DUE_HOUR,
  type LicenceNoticeKind,
  type LicenceNoticeStep,
} from '@tinnox/contracts';
import {
  displayAlertOrgs,
  poolAsTx,
  readOrg,
  settle,
  sha256,
  unaudited,
  withSessionLock,
  type AuditInput,
  type Change,
  type Database,
  type OrgId,
  type OrgReadTx,
  type OrgTx,
} from '@tinnox/db';
import {
  dueNotices,
  isFirstEndingNotice,
  isStuckNotice,
  parkedRowsOf,
  sydneyDateOf,
  sydneyHourOn,
  unreachableOf,
  type DueNotice,
  type NoticeRecord,
  type UnreachableReason,
} from '@tinnox/domain';
import { mailErrorCode } from './alerts.ts';
import { changeAsJob } from './jobs.ts';
import { licenceGrantOf, readLicencesAndParking, readPayInvoice } from './licence.ts';
import type { MailMessage, Mailer } from './mail.ts';
import {
  droppedScreens,
  isCopied,
  licenceContactConfirmEmail,
  licenceDailyListEmail,
  licenceNoticeEmail,
  licenceStaffCopyEmail,
  licenceStuckNoticeEmail,
  type ClaimedNotice,
  type DailyListReason,
  type NoticeOrgFacts,
  type StaffCopyKind,
  type StaffLine,
} from './licence-notice-texts.ts';
import { randomToken } from './security.ts';

export interface LicenceNoticeDeps {
  readonly db: Database;
  /**
   * The run's start by the API host's clock: every time the job writes or judges by, but sent_at
   * (section 4.1).
   */
  readonly now: Date;
  /**
   * The API host's clock, read once more right after a message's first accepted address: sent_at
   * is the later of that reading and `now` (section 4.1).
   */
  readonly clock: () => Date;
  /** Null when SMTP is not configured: the job only closes parked rows. */
  readonly mail: Mailer | null;
  /**
   * Rejects when the mail server cannot be signed in to; asked once per run that may send. It
   * runs under the job's lock, so it must end by itself (SmtpMailer.verify does).
   */
  readonly verifyMail: () => Promise<void>;
  readonly portalOrigin: string;
  /** LICENCE_STAFF_EMAILS (section 4.3). */
  readonly staffEmails: readonly string[];
  /** NODE_ENV is production: the job only closes parked rows while `staffEmails` is empty. */
  readonly production: boolean;
  /** LICENCE_HOLDS_OFF (section 6.9): `held` and `parked_held` wait. */
  readonly holdsOff: boolean;
  /**
   * The STRIPE_ settings are set: staff are told of the first "ends" warning about an end, to send
   * the next invoice (docs/licence-stripe-design.md section 9).
   */
  readonly stripe: boolean;
  readonly logger: { error(obj: object, msg: string): void };
  /** As the alert check's: true stops the run before the next organisation or the daily list. */
  readonly shouldStop?: () => boolean;
}

/**
 * Whether the job may send (section 4.3): not in production while LICENCE_STAFF_EMAILS is empty.
 * The entry points ask it to log the error at start and to exit non-zero; the run asks it too,
 * and then only closes parked rows.
 */
export function licenceNoticesMayStart(
  deps: Pick<LicenceNoticeDeps, 'production' | 'staffEmails'>,
): boolean {
  return !deps.production || deps.staffEmails.length > 0;
}

export interface LicenceNoticeResult {
  /** Another runner held the lock; nothing was done. */
  readonly skipped: boolean;
  /**
   * Why the run might not send, so that it only closed parked rows: it claimed nothing, sent
   * nothing and issued no links. Null when it ran in full.
   */
  readonly refused: 'no_mailer' | 'no_staff_list' | 'mail_unreachable' | null;
  /** Attempts claimed: new notices, and further attempts at unsent ones. */
  readonly claimed: number;
  /** Notices recorded as sent. */
  readonly sent: number;
  /** Parked rows closed. */
  readonly closed: number;
  /** Confirmation links stored. */
  readonly links: number;
  /**
   * E-mails the server refused, changes that failed or were not confirmed, an organisation whose
   * step threw, a lost lock, and a mail server that could not be signed in to.
   */
  readonly failed: number;
  /**
   * The organisations the run could not finish: its step for one threw (the decide read, mostly),
   * or its claims change rolled back or was not confirmed. Each is logged with its id.
   */
  readonly unfinished: readonly OrgId[];
  /** Organisations on staff's daily list: 0 unless this run made the day's list. */
  readonly listed: number;
}

/**
 * How the API's loop logs its runs: each run that did or failed something, and at least one run of
 * each Sydney day whatever it did, so a day with no line is a day no run ended. A failed run is not
 * the line of its day, so the next quiet one shows that the job works again; nor is one that threw
 * (`null`: the caller logs its error). Nor is a skipped run (its runner logs its own); every fifth
 * in a row is a warning.
 */
export function licenceRunLog(logger: {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}): (start: Date, result: LicenceNoticeResult | null) => void {
  let skippedInRow = 0;
  let loggedOn = '';
  return (start, result) => {
    skippedInRow = result?.skipped === true ? skippedInRow + 1 : 0;
    if (result === null) {
      loggedOn = '';
      return;
    }
    if (result.skipped) {
      if (skippedInRow % 5 === 0) {
        logger.warn(
          { skippedInRow },
          'licence notice job keeps skipping: another runner holds the lock',
        );
      }
      return;
    }
    const { claimed, sent, closed, links, listed, failed } = result;
    const day = sydneyDateOf(start.getTime());
    if (day === loggedOn && claimed + sent + closed + links + listed + failed === 0) return;
    loggedOn = failed === 0 ? day : '';
    logger.info(result, 'licence notice job finished');
  };
}

type Counts = {
  claimed: number;
  sent: number;
  closed: number;
  links: number;
  failed: number;
  unfinished: OrgId[];
};

/** What the run tells TINNOX staff once it has been over the organisations. */
interface StaffNews {
  readonly copies: (StaffLine & { kind: StaffCopyKind })[];
  readonly stuck: (StaffLine & { kind: LicenceNoticeKind })[];
  /** The organisations the rules name for the daily list. */
  readonly unreachable: (StaffLine & { reason: UnreachableReason })[];
  /** An organisation already has an `unreachable` row about the day: the list was made. */
  listedToday: boolean;
}

/** What step 1 decided for one organisation. */
interface Decision {
  readonly facts: NoticeOrgFacts;
  readonly due: readonly DueNotice[];
  /** Screens whose open `parked` row closes. */
  readonly close: readonly string[];
  /** The confirmed contacts, when decided; each is read again before its message. */
  readonly confirmed: readonly Pick<ContactRow, 'id' | 'email'>[];
  /** Unconfirmed contacts with no live link and fewer than three links. */
  readonly needLink: readonly string[];
  /** Why staff's daily list names the organisation (section 4.4), or null. */
  readonly unreachable: UnreachableReason | null;
  /** The organisation has an `unreachable` row about the run's Sydney day. */
  readonly listedToday: boolean;
}

/** Runs the job once over every organisation. */
export async function runLicenceNotices(deps: LicenceNoticeDeps): Promise<LicenceNoticeResult> {
  const counts: Counts = { claimed: 0, sent: 0, closed: 0, links: 0, failed: 0, unfinished: [] };
  const staff: StaffNews = { copies: [], stuck: [], unreachable: [], listedToday: false };
  let listed = 0;
  let refused: LicenceNoticeResult['refused'] =
    deps.mail === null ? 'no_mailer' : licenceNoticesMayStart(deps) ? null : 'no_staff_list';
  const run = await withSessionLock(deps.db, 'licence_notices', async (lockLost) => {
    if (refused === null) {
      try {
        await deps.verifyMail();
      } catch (error) {
        refused = 'mail_unreachable';
        counts.failed += 1;
        // Never the server's reply.
        deps.logger.error(
          mailErrorCode(error),
          'licence notice job could not sign in to the mail server: nothing is sent in this run',
        );
      }
    }
    // A run that may not send still closes parked rows: with no mailer it claims nothing, sends
    // nothing and issues no links.
    const mail = refused === null ? deps.mail : null;
    // Only a run that reaches every organisation makes the daily list.
    let complete = true;
    for (const orgId of await displayAlertOrgs(poolAsTx(deps.db))) {
      // As the alert check: without the lock claim nothing more; what was claimed is still sent.
      if (lockLost.aborted) {
        counts.failed += 1;
        const reason: unknown = lockLost.reason;
        deps.logger.error({ err: reason }, 'licence notice job stopped: lock connection lost');
        complete = false;
        break;
      }
      if (deps.shouldStop?.() === true) {
        complete = false;
        break;
      }
      try {
        await runForOrg(deps, mail, orgId, counts, staff);
      } catch (error) {
        // Its decide read failed, or a step threw outside its own catch: this organisation, its
        // links included, waits for the next run.
        counts.failed += 1;
        counts.unfinished.push(orgId);
        deps.logger.error({ err: error, orgId }, 'licence notice job failed for an organisation');
      }
    }
    if (mail !== null && deps.staffEmails.length > 0) {
      listed = await tellStaff(deps, mail, counts, staff, complete && !lockLost.aborted);
    }
  });
  return { skipped: !run.held, refused, ...counts, listed };
}

async function runForOrg(
  deps: LicenceNoticeDeps,
  mail: Mailer | null,
  orgId: OrgId,
  counts: Counts,
  staff: StaffNews,
): Promise<void> {
  const decision = await readOrg(deps.db, orgId, (tx) => decide(tx, deps));
  if (decision === null) return;
  const orgName = decision.facts.orgName;
  // Whether this run recorded a notice of the organisation as sent.
  let warned = false;
  if (decision.listedToday) staff.listedToday = true;
  // The close and the claim stay one change (section 5.2 step 2), also when nothing is claimed.
  const due = mail === null ? [] : decision.due;
  if (due.length > 0 || decision.close.length > 0) {
    const claimed = await committed(deps, orgId, counts, 'claims', (tx) =>
      claimNotices(tx, deps, { ...decision, due }),
    );
    if (claimed !== undefined) {
      counts.claimed += claimed.notices.length;
      counts.closed += claimed.closed;
    }
    if (claimed !== undefined && mail !== null) {
      const taken = await sendNotices(deps, mail, orgId, decision, claimed.notices, counts);
      const recorded =
        taken.length === 0
          ? []
          : ((await committed(deps, orgId, counts, 'sent records', (tx) =>
              recordSent(tx, taken),
            )) ?? []);
      counts.sent += recorded.length;
      warned = recorded.length > 0;
      // Staff's copy goes for an e-mail handed over, whether or not its record committed.
      const handedOver = new Set(taken.flatMap((t) => t.ids));
      for (const notice of claimed.notices) {
        if (!handedOver.has(notice.id)) continue;
        if (isCopied(notice.kind)) staff.copies.push({ orgId, orgName, kind: notice.kind });
        if (deps.stripe && isFirstEndingNotice(notice, decision.facts.notices)) {
          staff.copies.push({ orgId, orgName, kind: 'first_ending' });
        }
      }
      const done = new Set(recorded);
      const stuckKinds = new Set(
        claimed.notices
          .filter((n) => !done.has(n.id) && isStuckNotice(n, decision.facts.notices))
          .map((n) => n.kind),
      );
      for (const kind of stuckKinds) staff.stuck.push({ orgId, orgName, kind });
    }
  }
  if (mail !== null && decision.needLink.length > 0) {
    const links = await committed(deps, orgId, counts, 'confirmation links', (tx) =>
      issueLinks(tx, deps, decision.needLink),
    );
    if (links !== undefined) {
      counts.links += links.length;
      await sendLinks(deps, mail, orgId, decision.facts.orgName, links, counts);
    }
  }
  if (decision.unreachable === null) return;
  // An `ended` or `parked` notice this run handed over late is no longer missing by the time
  // staff's daily list is made. Read last: if this read throws, all else is done.
  const last = warned ? await readOrg(deps.db, orgId, (tx) => decide(tx, deps)) : decision;
  const unreachable = last?.unreachable ?? null;
  if (unreachable !== null) staff.unreachable.push({ orgId, orgName, reason: unreachable });
}

/**
 * One change of the job for the organisation: its value only when its COMMIT is known to have
 * happened, as the alert check's committedClaims (D9). Otherwise it is counted failed and logged,
 * and nothing is sent or recorded for it: an attempt that did commit is tried again a day later.
 */
async function committed<T>(
  deps: LicenceNoticeDeps,
  orgId: OrgId,
  counts: Counts,
  what: 'claims' | 'sent records' | 'confirmation links' | 'daily list claim' | 'daily list record',
  fn: (tx: OrgTx) => Promise<Change<T>>,
): Promise<T | undefined> {
  const ended = await settle(changeAsJob(deps.db, 'licence_notices', orgId, fn));
  if (ended.end === 'committed') return ended.value;
  counts.failed += 1;
  // Its parked rows may not have closed and its notices were not claimed: staff's daily list
  // names it. A lost "sent" record costs a day, and a lost link waits for the next run, or, when
  // its change did commit, until that link expires: neither is this.
  if (what === 'claims') counts.unfinished.push(orgId);
  deps.logger.error(
    { err: ended.end === 'rolled_back' ? ended.error : ended.unconfirmed, orgId },
    ended.end === 'rolled_back'
      ? `licence notice ${what} failed for an organisation`
      : `licence notice ${what} were not confirmed for an organisation`,
  );
  return undefined;
}

// ------------------------------------------------------------------------- 1. decide

interface NoticeRow {
  kind: LicenceNoticeKind;
  display_id: string | null;
  about: Date;
  sent_at: Date | null;
  closed_at: Date | null;
}

interface ContactRow {
  id: string;
  email: string;
  confirmed_at: Date | null;
  confirm_expires_at: Date | null;
  confirm_links: number;
}

async function decide(tx: OrgReadTx, deps: LicenceNoticeDeps): Promise<Decision | null> {
  const now = deps.now.getTime();
  const org = await tx.query<{ name: string }>(
    'SELECT name FROM organization WHERE id = app_org_id() AND deletion_started_at IS NULL',
  );
  // Being deleted, or deleted (CMS-195): no notice, no link, and no line on staff's list.
  if (org.rows.length === 0) return null;
  const { rows: licences, grants, parking } = await readLicencesAndParking(tx, deps.now);
  // Those a payment wrote: the rule and the e-mail's text both read them (lastEndToldOf).
  const paid = licences.filter((row) => row.reason === 'payment').map(licenceGrantOf);
  // Unbounded on purpose, as the licence rows are: the rules read every notice (a renewal is
  // judged against each end ever e-mailed about), and the rows grow with licence periods and
  // parking episodes, not with days. The one kind written every day, `unreachable`, is staff's
  // daily list's own record, which no rule reads (the list reads only the day's, below).
  // `parked_hold_7` and `parked_held` are about their day, so while their e-mail keeps failing
  // they add one row a day (accepted by Michael on 2026-12-21, E5a review point 2).
  const rows = await tx.query<NoticeRow>(
    `SELECT kind, display_id, about, sent_at, closed_at
     FROM licence_notice WHERE org_id = app_org_id() AND kind <> 'unreachable'`,
  );
  const notices = rows.rows.map((row): NoticeRecord => ({
    kind: row.kind,
    about: row.about.getTime(),
    displayId: row.display_id,
    sentAt: row.sent_at?.getTime() ?? null,
    closedAt: row.closed_at?.getTime() ?? null,
  }));
  // At most LICENCE_CONTACTS_MAX (5) rows.
  const contacts = await tx.query<ContactRow>(
    `SELECT id, email, confirmed_at, confirm_expires_at, confirm_links
     FROM licence_contact WHERE org_id = app_org_id() ORDER BY email`,
  );
  const confirmed = contacts.rows.filter((c) => c.confirmed_at !== null);
  const noticeFacts = {
    grants,
    paid,
    notices,
    inUse: parking.inUse.length,
    parked: parking.parked,
    renewsAutomatically: false,
    holdsOff: deps.holdsOff,
  };
  // No confirmed contact: no contact notice is claimed (section 5.2); staff's daily list names
  // the organisation instead.
  const due = confirmed.length === 0 ? [] : dueNotices(noticeFacts, now);
  // Staff's daily list (section 4.4): whether the rules name the organisation, and whether the
  // day's list has already named it.
  const listed = await tx.query(
    `SELECT 1 FROM licence_notice
     WHERE org_id = app_org_id() AND kind = 'unreachable' AND about = $1`,
    [new Date(sydneyDay(now))],
  );
  // The drop's names are places in `parking.inUse`, so they are right only when that list is
  // in the Screens list's (parking) order. readLicencesAndParking orders it only when a screen is
  // parked or a drop comes within DROP_NOTICE_MS (14 x 24 hours). `drop` is due from 09:00 Sydney
  // 14 days before the drop, which is inside that window because a drop is a licence's end, and
  // every end, a paid licence's too, is a Sydney midnight or the moment staff ended it. An end at
  // another time of day must widen that window or order the list here.
  const named = due.flatMap((d) =>
    d.kind === 'drop'
      ? droppedScreens({ grants, inUse: parking.inUse, now }, d.about).shown
      : d.displayId === null
        ? d.screens
        : [d.displayId],
  );
  const screens =
    named.length === 0
      ? []
      : (
          await tx.query<{ id: string; name: string }>(
            'SELECT id, name FROM display WHERE org_id = app_org_id() AND id = ANY($1::uuid[])',
            [named],
          )
        ).rows;
  return {
    facts: {
      orgName: org.rows[0]?.name ?? '',
      portalOrigin: deps.portalOrigin,
      now,
      grants,
      paid,
      payInvoice: await readPayInvoice(tx, licences, deps.now),
      notices,
      inUse: parking.inUse,
      screenNames: new Map(screens.map((s) => [s.id, s.name])),
    },
    due,
    close: parkedRowsOf(noticeFacts, now).close,
    confirmed,
    needLink: contacts.rows
      .filter(
        (c) =>
          c.confirmed_at === null &&
          c.confirm_links < LICENCE_CONFIRM_LINKS_MAX &&
          (c.confirm_expires_at === null || c.confirm_expires_at.getTime() <= now),
      )
      .map((c) => c.id),
    unreachable: unreachableOf(
      noticeFacts,
      contacts.rows.map((c) => ({
        confirmedAt: c.confirmed_at?.getTime() ?? null,
        links: c.confirm_links,
        linkExpiresAt: c.confirm_expires_at?.getTime() ?? null,
      })),
      now,
    ),
    listedToday: (listed.rowCount ?? 0) > 0,
  };
}

/** 00:00 Sydney of the day of `epochMs`: the `about` of the per-day kinds (section 5.1). */
const sydneyDay = (epochMs: number): number => sydneyHourOn(sydneyDateOf(epochMs), 0);

// -------------------------------------------------------------------------- 2. claim

function noticeAudit(
  orgId: string,
  step: LicenceNoticeStep,
  row: {
    readonly kind: LicenceNoticeKind;
    readonly about: Date;
    readonly display_id: string | null;
    readonly attempts: number;
  },
  recipients?: number,
): AuditInput {
  return {
    actorType: 'system',
    actorId: null,
    action: 'org.licence_notice',
    objectType: 'organization',
    objectId: orgId,
    result: 'success',
    detail: {
      kind: row.kind,
      about: row.about.toISOString(),
      ...(row.display_id === null ? {} : { displayId: row.display_id }),
      step,
      attempt: row.attempts,
      ...(recipients === undefined ? {} : { recipients }),
    },
  };
}

async function orgIdOf(tx: OrgReadTx): Promise<string> {
  const { rows } = await tx.query<{ id: string }>('SELECT app_org_id() AS id');
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('the transaction has no organisation');
  return id;
}

type Claimed = { id: string; attempts: number };

/**
 * Step 2. Each claim is one conditional statement, so the database decides it: a new row, or one
 * more attempt at an unsent, open row whose last attempt is at least a day old. The insert names
 * no conflict target, so both the notice's own key and the one open `parked` row per screen
 * absorb a repeat. A close that the row's own times would refuse (a clock that stepped back) is
 * left for a later run.
 */
async function claimNotices(
  tx: OrgTx,
  deps: LicenceNoticeDeps,
  decision: Pick<Decision, 'due' | 'close'>,
): Promise<Change<{ notices: ClaimedNotice[]; closed: number }>> {
  const orgId = await orgIdOf(tx);
  const events: AuditInput[] = [];
  const notices: ClaimedNotice[] = [];
  const retryBefore = new Date(deps.now.getTime() - LICENCE_NOTICE_ATTEMPT_SPACING_MS);
  for (const due of decision.due) {
    const about = new Date(due.about);
    const key = [due.kind, due.displayId, about, deps.now];
    let claim = await tx.query<Claimed>(
      `INSERT INTO licence_notice
         (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts)
       VALUES (app_org_id(), $1, $2::uuid, $3::timestamptz, $4, $4, 1)
       ON CONFLICT DO NOTHING
       RETURNING id, attempts`,
      key,
    );
    if (claim.rowCount !== 1) {
      claim = await tx.query<Claimed>(
        `UPDATE licence_notice SET attempts = attempts + 1, last_attempt_at = $4
         WHERE org_id = app_org_id() AND kind = $1 AND display_id IS NOT DISTINCT FROM $2::uuid
           AND about = $3::timestamptz AND sent_at IS NULL AND closed_at IS NULL
           AND last_attempt_at <= $5
         RETURNING id, attempts`,
        [...key, retryBefore],
      );
    }
    const row = claim.rows[0];
    if (claim.rowCount !== 1 || row === undefined) continue;
    events.push(
      noticeAudit(orgId, 'attempt', {
        kind: due.kind,
        about,
        display_id: due.displayId,
        attempts: row.attempts,
      }),
    );
    notices.push({ ...due, id: row.id, attempt: row.attempts });
  }
  let closed = 0;
  if (decision.close.length > 0) {
    const { rows } = await tx.query<{ about: Date; display_id: string; attempts: number }>(
      `UPDATE licence_notice SET closed_at = $2
       WHERE org_id = app_org_id() AND kind = 'parked' AND display_id = ANY($1::uuid[])
         AND closed_at IS NULL AND first_attempt_at <= $2 AND (sent_at IS NULL OR sent_at <= $2)
       RETURNING about, display_id, attempts`,
      [decision.close, deps.now],
    );
    closed = rows.length;
    for (const row of rows) events.push(noticeAudit(orgId, 'closed', { ...row, kind: 'parked' }));
  }
  return {
    value: { notices, closed },
    audit: events.length > 0 ? events : unaudited('nothing_changed'),
  };
}

// --------------------------------------------------------------------------- 3. send

/** The notices of one message that our mail provider took, when, and for how many contacts. */
interface Taken {
  readonly ids: readonly string[];
  /** The hand-over time: right after the first accepted address, never before the run's start. */
  readonly at: Date;
  readonly recipients: number;
}

/**
 * Step 3, after the claims committed: one message per organisation notice, and one for every
 * `parked` row claimed. Each confirmed contact is read again just before its message (RES-82's
 * pattern): one removed since gets nothing. A refusal is logged with the contact's id and its
 * error code, never the address.
 */
async function sendNotices(
  deps: LicenceNoticeDeps,
  mail: Mailer,
  orgId: OrgId,
  decision: Decision,
  claimed: readonly ClaimedNotice[],
  counts: Counts,
): Promise<Taken[]> {
  const parked = claimed.filter((n) => n.kind === 'parked');
  // Every message is built before the first send: a text that throws then leaves nothing of
  // this organisation handed over and unrecorded.
  const messages = [
    ...claimed.filter((n) => n.kind !== 'parked').map((n) => [n]),
    ...(parked.length > 0 ? [parked] : []),
  ].map((notices) => ({ notices, message: licenceNoticeEmail(notices, decision.facts) }));
  const taken: Taken[] = [];
  for (const { notices, message } of messages) {
    let at: Date | undefined;
    let recipients = 0;
    // One e-mail at a time, and no second try within the run: the next attempt is a day later.
    for (const { id: contactId, email: to } of decision.confirmed) {
      try {
        const live = await readOrg(deps.db, orgId, (tx) =>
          tx.query(
            `SELECT 1 FROM licence_contact
             WHERE org_id = app_org_id() AND email = $1 AND confirmed_at IS NOT NULL`,
            [to],
          ),
        );
        if (live.rowCount !== 1) continue;
        await mail.send({ ...message, to });
        // The hand-over time (section 4.1): the clock right after the first accepted address,
        // or the run's start if that is later, so sent_at is never before first_attempt_at.
        at ??= new Date(Math.max(deps.clock().getTime(), deps.now.getTime()));
        recipients += 1;
      } catch (error) {
        counts.failed += 1;
        // Never the address or the server's reply, which may quote it.
        deps.logger.error(
          { orgId, contactId, kind: notices[0]?.kind, ...mailErrorCode(error) },
          'licence notice e-mail was not sent',
        );
      }
    }
    // Sent means the provider took it for at least one confirmed contact; never with none.
    if (at !== undefined) taken.push({ ids: notices.map((n) => n.id), at, recipients });
  }
  return taken;
}

// ------------------------------------------------------------------------- 4. record

/**
 * Step 4: sent_at, the hand-over time of the message, and recipients, where still null. A row
 * closed since is skipped: the database refuses a send recorded after a close. Returns the ids
 * recorded.
 */
async function recordSent(tx: OrgTx, taken: readonly Taken[]): Promise<Change<string[]>> {
  const orgId = await orgIdOf(tx);
  const events: AuditInput[] = [];
  const recorded: string[] = [];
  for (const { ids, at, recipients } of taken) {
    const { rows } = await tx.query<{
      id: string;
      kind: LicenceNoticeKind;
      about: Date;
      display_id: string | null;
      attempts: number;
    }>(
      `UPDATE licence_notice SET sent_at = $2, recipients = $3
       WHERE org_id = app_org_id() AND id = ANY($1::uuid[])
         AND sent_at IS NULL AND closed_at IS NULL AND first_attempt_at <= $2
       RETURNING id, kind, about, display_id, attempts`,
      [ids, at, recipients],
    );
    for (const row of rows) {
      recorded.push(row.id);
      // Staff's daily list record leaves the staff-address count out of its audit detail, so the
      // customer's activity log shows no number for it; the row keeps it (2026-12-21, E5b point
      // 8).
      events.push(
        noticeAudit(orgId, 'sent', row, row.kind === 'unreachable' ? undefined : recipients),
      );
    }
  }
  return {
    value: recorded,
    audit: events.length > 0 ? events : unaudited('nothing_changed'),
  };
}

// ----------------------------------------------------------------------- TINNOX staff

/**
 * After the organisations: the copies and the stuck notices of the run, then the daily list.
 * Returns how many organisations the list named.
 */
async function tellStaff(
  deps: LicenceNoticeDeps,
  mail: Mailer,
  counts: Counts,
  staff: StaffNews,
  complete: boolean,
): Promise<number> {
  if (staff.copies.length > 0) {
    await sendToStaff(
      deps,
      mail,
      'copies',
      staff.copies,
      licenceStaffCopyEmail(staff.copies),
      counts,
    );
  }
  if (staff.stuck.length > 0) {
    await sendToStaff(
      deps,
      mail,
      'stuck',
      staff.stuck,
      licenceStuckNoticeEmail(staff.stuck),
      counts,
    );
  }
  const now = deps.now.getTime();
  const listTime = sydneyHourOn(sydneyDateOf(now), LICENCE_NOTICE_DUE_HOUR);
  if (!complete || staff.listedToday || now < listTime) return 0;
  // The day's list is claimed before it is mailed, so one begun at a shutdown could be lost.
  if (deps.shouldStop?.() === true) return 0;
  return dailyList(deps, mail, counts, staff);
}

/**
 * The daily list (section 4.4). Each organisation named gets its `unreachable` row about the day,
 * claimed in its own change with its audit row before the list is sent; only those whose row this
 * run claimed are on it, so a repeat is a no-op. An organisation the run could not finish is
 * named by id, as "not checked", whatever the rules said of it.
 */
async function dailyList(
  deps: LicenceNoticeDeps,
  mail: Mailer,
  counts: Counts,
  staff: StaffNews,
): Promise<number> {
  const unfinished = new Set(counts.unfinished);
  const named: (StaffLine & { reason: DailyListReason })[] = [
    ...staff.unreachable.filter((line) => !unfinished.has(line.orgId)),
    ...[...unfinished].map((orgId) => ({ orgId, orgName: null, reason: 'not_checked' as const })),
  ];
  const day: DueNotice = {
    kind: 'unreachable',
    about: sydneyDay(deps.now.getTime()),
    displayId: null,
    screens: [],
  };
  const claimed: (StaffLine & { reason: DailyListReason; id: string })[] = [];
  for (const line of named) {
    const claim = await committed(deps, line.orgId, counts, 'daily list claim', (tx) =>
      claimNotices(tx, deps, { due: [day], close: [] }),
    );
    const id = claim?.notices[0]?.id;
    if (id === undefined) continue;
    counts.claimed += 1;
    claimed.push({ ...line, id });
  }
  if (claimed.length === 0) return 0;
  const taken = await sendToStaff(
    deps,
    mail,
    'daily_list',
    claimed,
    licenceDailyListEmail(claimed),
    counts,
  );
  if (taken !== null) {
    for (const line of claimed) {
      const recorded = await committed(deps, line.orgId, counts, 'daily list record', (tx) =>
        recordSent(tx, [{ ids: [line.id], ...taken }]),
      );
      counts.sent += recorded?.length ?? 0;
    }
  }
  return claimed.length;
}

/**
 * One message to each staff address, not read again before its send (RES-82's decided exception:
 * the list is the deployment's configuration, read at start-up). Returns when the provider took it
 * first and for how many, or null when it took it for none. A refusal is logged as its error code
 * and the ids of the organisations the message names, never their names, an address or the text
 * (2026-12-21, E5b point 3), and is not tried again (E5b point 1).
 */
async function sendToStaff(
  deps: LicenceNoticeDeps,
  mail: Mailer,
  what: 'copies' | 'stuck' | 'daily_list',
  lines: readonly StaffLine[],
  message: Omit<MailMessage, 'to'>,
  counts: Counts,
): Promise<{ at: Date; recipients: number } | null> {
  const orgIds = [...new Set(lines.map((line) => line.orgId))];
  let at: Date | undefined;
  let recipients = 0;
  for (const to of deps.staffEmails) {
    try {
      await mail.send({ ...message, to });
      at ??= new Date(Math.max(deps.clock().getTime(), deps.now.getTime()));
      recipients += 1;
    } catch (error) {
      counts.failed += 1;
      deps.logger.error(
        { mail: what, orgIds, ...mailErrorCode(error) },
        'licence staff e-mail was not sent',
      );
    }
  }
  return at === undefined ? null : { at, recipients };
}

// ---------------------------------------------------------------- confirmation links

interface IssuedLink {
  readonly contactId: string;
  readonly email: string;
  readonly token: string;
}

/**
 * Stores a new link for each contact that still needs one (section 3.2). One UPDATE writes the
 * hash, the expiry and confirm_links + 1, and only while the contact is unconfirmed, has had
 * fewer than three links and its last has expired by the job's clock: the conditions are in the
 * statement, so a second issue at the same moment writes nothing.
 */
async function issueLinks(
  tx: OrgTx,
  deps: LicenceNoticeDeps,
  contactIds: readonly string[],
): Promise<Change<IssuedLink[]>> {
  const orgId = await orgIdOf(tx);
  const expires = new Date(deps.now.getTime() + LICENCE_CONFIRM_LINK_DAYS * 86_400_000);
  const events: AuditInput[] = [];
  const links: IssuedLink[] = [];
  for (const contactId of contactIds) {
    const token = randomToken();
    const { rows } = await tx.query<{ email: string; confirm_links: number }>(
      `UPDATE licence_contact
       SET confirm_token_hash = $2, confirm_expires_at = $3, confirm_links = confirm_links + 1
       WHERE id = $1 AND org_id = app_org_id() AND confirmed_at IS NULL AND confirm_links < $5
         AND (confirm_expires_at IS NULL OR confirm_expires_at <= $4)
       RETURNING email, confirm_links`,
      [contactId, sha256(token), expires, deps.now, LICENCE_CONFIRM_LINKS_MAX],
    );
    const row = rows[0];
    if (row === undefined) continue;
    events.push({
      actorType: 'system',
      actorId: null,
      action: 'org.licence_contact_confirm_issued',
      objectType: 'organization',
      objectId: orgId,
      result: 'success',
      detail: { contactId, link: row.confirm_links },
    });
    links.push({ contactId, email: row.email, token });
  }
  return { value: links, audit: events.length > 0 ? events : unaudited('nothing_changed') };
}

/**
 * Sends each stored link once, after its commit. The contact is read again first: one removed,
 * or confirmed or given a newer link since, gets nothing. A refused send is not tried again: the
 * contact gets its next link when this one has expired.
 */
async function sendLinks(
  deps: LicenceNoticeDeps,
  mail: Mailer,
  orgId: OrgId,
  orgName: string,
  links: readonly IssuedLink[],
  counts: Counts,
): Promise<void> {
  for (const link of links) {
    try {
      const live = await readOrg(deps.db, orgId, (tx) =>
        tx.query(
          `SELECT 1 FROM licence_contact
           WHERE org_id = app_org_id() AND id = $1 AND confirm_token_hash = $2`,
          [link.contactId, sha256(link.token)],
        ),
      );
      if (live.rowCount !== 1) continue;
      await mail.send({
        ...licenceContactConfirmEmail(orgName, deps.portalOrigin, link.token),
        to: link.email,
      });
    } catch (error) {
      counts.failed += 1;
      deps.logger.error(
        { orgId, contactId: link.contactId, ...mailErrorCode(error) },
        'licence contact confirmation e-mail was not sent',
      );
    }
  }
}
