/**
 * The e-mail alert check (CMS-15, docs/portal-v2/stage-c-alerts.md sections 1, 4 and 5). Run about
 * every minute by main.ts, once by alerts-once.ts (a cloud scheduler), and directly by tests.
 *
 * Safe with several runners: a session advisory lock makes a second run skip, and each transition
 * is claimed with a conditional statement on display_alert, so it is recorded and mailed once.
 * The claims of one organisation run in one change of the display alerts job (changeAsJob,
 * jobs.ts), which writes the audit rows they return before COMMIT, so claim and audit row commit
 * together; e-mail goes out after the commit, so delivery is at most once per transition. When
 * the COMMIT of the claims did not confirm, nothing is sent for them (settle(), D9). The player
 * update alert's claims run after them in a second change of the same job, so a failure there
 * costs only the update alert, never the screens' own alerts.
 */
import { alertDelayText, type WorkingHours } from '@tinnox/contracts';
import {
  displayAlertOrgs,
  errorField,
  poolAsTx,
  readOrg,
  settle,
  unaudited,
  withSessionLock,
  type AuditInput,
  type Change,
  type Database,
  type OrgId,
  type OrgTx,
} from '@tinnox/db';
import { offlineDue } from '@tinnox/domain';
import { changeAsJob } from './jobs.ts';
import { unlinked } from './licence-notice-texts.ts';
import type { MailMessage, Mailer } from './mail.ts';
import { isAlertCode, parseUpdateResult, type AlertCode } from './update-result.ts';

export interface DisplayAlertDeps {
  readonly db: Database;
  readonly now: Date;
  readonly mail: Mailer;
  readonly portalOrigin: string;
  /** TINNOX staff for the player update alert (PLAYER_UPDATE_ALERT_EMAILS); empty claims and mails nothing, and an error is logged. */
  readonly playerUpdateAlertEmails: readonly string[];
  readonly logger: { error(obj: object, msg: string): void };
  /**
   * Checked before each organisation is claimed: true stops the run there (shutdown), so no new
   * transition is claimed that the process may not live to mail. Claimed ones are still mailed.
   * A lost lock connection stops the run the same way and counts as failed.
   */
  readonly shouldStop?: () => boolean;
}

export interface DisplayAlertResult {
  /** Another runner held the lock; nothing was done. */
  readonly skipped: boolean;
  readonly offline: number;
  readonly online: number;
  /**
   * Episodes closed without an e-mail: unpaired, re-paired and the new player has not reported
   * yet, alerts off, or back-online e-mail off. Once a re-paired screen's new player reports, the
   * screen is reporting again, so that closes with the back-online e-mail.
   */
  readonly closed: number;
  /** E-mails the server refused, and organisations whose check failed. */
  readonly failed: number;
}

interface CandidateRow {
  id: string;
  name: string;
  site_name: string;
  timezone: string;
  working_hours: WorkingHours | null;
  alert_offline_minutes: number | null;
  alert_back_online: boolean;
  /** The latest report of the active registration; null when unpaired or re-paired since. */
  last_report_at: Date | null;
  offline_since: Date | null;
}

/** The e-mails of an organisation's claims, sent once their change committed. */
type Outbox = {
  readonly displayId: string;
  readonly message: MailMessage;
  /** A TINNOX staff address (the player update alert), not one of the organisation's. */
  readonly staff?: true;
}[];

interface OrgOutcome {
  readonly offline: number;
  readonly online: number;
  readonly closed: number;
  readonly outbox: Outbox;
}

/** Runs the check once over every organisation. */
export async function runDisplayAlerts(deps: DisplayAlertDeps): Promise<DisplayAlertResult> {
  const counts = { offline: 0, online: 0, closed: 0, failed: 0 };
  // Another runner holding the lock means this run does nothing. The lock is on a connection of
  // its own (withSessionLock), so the pool's transaction timeouts do not apply while it is held.
  const run = await withSessionLock(deps.db, 'display_alerts', async (lockLost) => {
    for (const orgId of await displayAlertOrgs(poolAsTx(deps.db))) {
      // The lock went with its connection, so another runner may already be running: claim
      // nothing more, but still send what this run claimed (delivery is at most once).
      if (lockLost.aborted) {
        counts.failed += 1;
        const reason: unknown = lockLost.reason;
        deps.logger.error({ err: reason }, 'display alert check stopped: lock connection lost');
        break;
      }
      if (deps.shouldStop?.() === true) break;
      const outbox: Outbox = [];
      const outcome = await committedClaims(deps, orgId, counts, 'display alert', (tx) =>
        claimTransitions(tx, deps),
      );
      if (outcome !== undefined) {
        counts.offline += outcome.offline;
        counts.online += outcome.online;
        counts.closed += outcome.closed;
        outbox.push(...outcome.outbox);
      }
      // In a change of its own, after the screens' claims: a failure here (a statement timeout on
      // the heartbeat read, say) rolls back only the update claims.
      const updates = await committedClaims(deps, orgId, counts, 'player update alert', (tx) =>
        claimUpdateAlerts(tx, deps, orgId),
      );
      if (updates !== undefined) outbox.push(...updates);
      // shortcut: one e-mail at a time and no retry; queue and retry when a provider's limits or outages bite.
      for (const { displayId, message, staff } of outbox) {
        try {
          // Read again here, not in one sendToRecipients (EAX-01): residual RES-82 in
          // docs/security/controls.json.
          // An address removed since the claim gets nothing, nor does any of a customer whose
          // deletion has started since (CMS-195); one already handed to the
          // server cannot be recalled. A staff address is not on alert_recipient: it is the
          // deployment's configuration, read at start-up, so there is nothing to read again.
          if (staff !== true) {
            const live = await readOrg(deps.db, orgId, (tx) =>
              tx.query(
                `SELECT 1 FROM alert_recipient
               WHERE org_id = app_org_id() AND email = $1 AND confirmed_at IS NOT NULL
                 AND EXISTS (SELECT 1 FROM organization
                             WHERE id = app_org_id() AND deletion_started_at IS NULL)`,
                [message.to],
              ),
            );
            if (live.rowCount !== 1) continue;
          }
          await deps.mail.send(message);
        } catch (error) {
          counts.failed += 1;
          // Never the address or the server's reply, which may quote it.
          deps.logger.error(
            { orgId, displayId, ...mailErrorCode(error) },
            'display alert e-mail was not sent',
          );
        }
      }
    }
  });
  return { skipped: !run.held, ...counts };
}

/**
 * One change of the display alerts job for the organisation: its value only when its COMMIT is
 * known to have happened, so e-mail goes out only for claims known to have committed (SCX-03,
 * D9). Otherwise it is counted failed and logged, and nothing is sent for its claims.
 */
async function committedClaims<T>(
  deps: DisplayAlertDeps,
  orgId: OrgId,
  counts: { failed: number },
  what: 'display alert' | 'player update alert',
  fn: (tx: OrgTx) => Promise<Change<T>>,
): Promise<T | undefined> {
  const ended = await settle(changeAsJob(deps.db, 'display_alerts', orgId, fn));
  switch (ended.end) {
    case 'committed':
      return ended.value;
    case 'rolled_back':
      counts.failed += 1;
      deps.logger.error({ err: ended.error, orgId }, `${what} check failed for an organisation`);
      return undefined;
    case 'unknown':
      // Nothing is sent. If the claims did commit, no later run claims them again and
      // their e-mail is lost; sending now could mail a transition that was not recorded,
      // and mail it again when the next run claims it. At most once wins.
      counts.failed += 1;
      deps.logger.error(
        { err: ended.unconfirmed, orgId },
        `${what} claims were not confirmed for an organisation; no e-mail was sent for them`,
      );
      return undefined;
  }
}

/**
 * The SMTP failure code for a log line, never the address or the server's reply, which may quote
 * it. Logged as `errorCode`: `code` is a redacted log field (logger.ts).
 */
export function mailErrorCode(error: unknown): { errorCode: string | null } {
  const code = errorField(error, 'code');
  return { errorCode: typeof code === 'string' ? code.slice(0, 64) : null };
}

/**
 * Decides and claims the transitions of the organisation of `tx`; returns the e-mails to send,
 * and the audit events of the transitions it claimed for changeAsJob to write.
 */
async function claimTransitions(tx: OrgTx, deps: DisplayAlertDeps): Promise<Change<OrgOutcome>> {
  const org = await tx.query<{ name: string }>(
    'SELECT name FROM organization WHERE id = app_org_id() AND deletion_started_at IS NULL',
  );
  const orgName = org.rows[0]?.name;
  if (orgName === undefined) {
    // Being deleted, or deleted (CMS-195): its rows go with it, and nobody is told.
    const nothing = { offline: 0, online: 0, closed: 0, outbox: [] };
    return { value: nothing, audit: unaudited('nothing_changed') };
  }
  // shortcut: at most MAX_ALERT_RECIPIENTS (20) rows, so no LIMIT.
  const recipients = await tx.query<{ email: string }>(
    `SELECT email FROM alert_recipient
     WHERE org_id = app_org_id() AND confirmed_at IS NOT NULL ORDER BY email`,
  );
  const to = recipients.rows.map((r) => r.email);
  // The report counts only when it came from the active registration, as the status view says.
  // Report times are read, compared and stored at millisecond precision, the precision of a
  // JavaScript Date, so the exact comparisons in the claims hold whoever wrote the time.
  // shortcut: every display of the organisation in one query; page it at thousands of screens.
  // A deleted screen is still read, so its open episode closes: its registration was revoked,
  // so it has no report and is no longer eligible.
  const { rows } = await tx.query<CandidateRow>(
    `SELECT d.id, d.name, s.name AS site_name, s.timezone, d.working_hours,
            d.alert_offline_minutes, d.alert_back_online,
            date_trunc('milliseconds', dd.last_heartbeat_at) AS last_report_at, da.offline_since
     FROM display d
     JOIN site s ON s.id = d.site_id AND s.org_id = d.org_id
     LEFT JOIN player_registration pr
       ON pr.display_id = d.id AND pr.org_id = d.org_id AND pr.revoked_at IS NULL
     LEFT JOIN display_delivery dd
       ON dd.display_id = d.id AND dd.org_id = d.org_id AND dd.reporting_registration_id = pr.id
     LEFT JOIN display_alert da ON da.display_id = d.id AND da.org_id = d.org_id
     WHERE d.org_id = app_org_id()
       AND (da.display_id IS NOT NULL
            OR (d.alert_offline_minutes IS NOT NULL AND dd.last_heartbeat_at IS NOT NULL))
     ORDER BY d.id`,
  );

  let offline = 0;
  let online = 0;
  let closed = 0;
  const outbox: Outbox = [];
  const events: AuditInput[] = [];
  const audit = (action: 'display.offline_alert' | 'display.online_alert', displayId: string) => {
    events.push({
      actorType: 'system',
      actorId: null,
      action,
      objectType: 'display',
      objectId: displayId,
      result: 'success',
      detail: { recipients: to.length },
    });
  };
  const mailAll = (displayId: string, message: Omit<MailMessage, 'to'>) => {
    for (const address of to) outbox.push({ displayId, message: { ...message, to: address } });
  };

  for (const row of rows) {
    const screen = { ...row, orgName, portalOrigin: deps.portalOrigin };
    const minutes = row.alert_offline_minutes;
    const last = row.last_report_at;
    if (row.offline_since === null) {
      if (minutes === null || last === null) continue;
      if (!offlineDue(last, deps.now, minutes, row.working_hours, row.timezone)) continue;
      // Claimed only while the stale report is still the latest: a report that arrived since
      // the read above cancels the alert.
      // shortcut: settings and the active registration are read once per organisation per run, so a change (alerts off, a revocation) that commits during this run applies from the next run, which closes the episode silently; re-check them in the claim if one stray e-mail ever matters.
      const opened = await tx.query(
        `INSERT INTO display_alert (display_id, org_id, offline_since)
         SELECT dd.display_id, dd.org_id, date_trunc('milliseconds', dd.last_heartbeat_at)
         FROM display_delivery dd
         WHERE dd.display_id = $1 AND dd.org_id = app_org_id()
           AND date_trunc('milliseconds', dd.last_heartbeat_at) = $2
         ON CONFLICT (display_id) DO NOTHING
         RETURNING display_id`,
        [row.id, last],
      );
      if (opened.rowCount !== 1) continue;
      audit('display.offline_alert', row.id);
      offline += 1;
      mailAll(row.id, offlineEmail(screen, last, minutes));
      continue;
    }
    const eligible = minutes !== null && last !== null;
    const back = eligible && last.getTime() > row.offline_since.getTime();
    if (eligible && !back) continue;
    const deleted = await tx.query(
      `DELETE FROM display_alert
       WHERE display_id = $1 AND org_id = app_org_id() AND offline_since = $2
       RETURNING display_id`,
      [row.id, row.offline_since],
    );
    if (deleted.rowCount !== 1) continue;
    if (back && row.alert_back_online) {
      audit('display.online_alert', row.id);
      online += 1;
      mailAll(row.id, onlineEmail(screen, last));
    } else {
      closed += 1;
    }
  }
  const value = { offline, online, closed, outbox };
  if (events.length > 0) return { value, audit: events };
  // No transition was recorded. An episode closed without an e-mail is still a change, left
  // unaudited, exempt under D3 (alert_closed_silently, CMS-36; granted by the display_alerts row of JOB_AUDIT);
  // otherwise this run changed nothing.
  return {
    value,
    audit: unaudited(closed > 0 ? 'alert_closed_silently' : 'nothing_changed'),
  };
}

/**
 * The update alert (design 14.4 and 17.7): a display staff assigned whose newest heartbeat reports
 * a failed, demoted, rejected or skipped update. The conditional UPDATE is the claim, so a result
 * is raised once, and at most once an hour for a device that alternates two. Returns one audit
 * event and, for each staff address, one e-mail per claim. With no staff address nothing is
 * claimed or audited, so a result waits and is raised once the list is set; the run logs one
 * error per organisation. A failed send is logged and not retried (its claim is spent), as for a
 * customer's alert.
 */
async function claimUpdateAlerts(
  tx: OrgTx,
  deps: DisplayAlertDeps,
  orgId: OrgId,
): Promise<Change<Outbox>> {
  const events: AuditInput[] = [];
  const outbox: Outbox = [];
  // shortcut: every assigned display of the organisation in one query; page it at thousands of screens.
  const { rows } = await tx.query<{
    id: string;
    name: string;
    site_name: string;
    version: string | null;
    alerted_result: string | null;
  }>(
    `SELECT d.id, d.name, s.name AS site_name, h.version, du.alerted_result
     FROM display_update du
     JOIN display d ON d.id = du.display_id AND d.org_id = du.org_id
     JOIN organization o ON o.id = d.org_id AND o.deletion_started_at IS NULL
     JOIN site s ON s.id = d.site_id AND s.org_id = d.org_id
     JOIN player_registration pr
       ON pr.display_id = d.id AND pr.org_id = d.org_id AND pr.revoked_at IS NULL
     CROSS JOIN LATERAL (
       SELECT payload->'player'->>'version' AS version FROM heartbeat_log hl
       WHERE hl.display_id = d.id AND hl.org_id = d.org_id AND hl.registration_id = pr.id
       ORDER BY hl.received_at DESC, hl.id DESC LIMIT 1
     ) h
     WHERE du.org_id = app_org_id()
     ORDER BY d.id`,
  );
  let waiting = 0;
  let orgName: string | undefined;
  for (const row of rows) {
    const result = parseUpdateResult(row.version);
    if (result === null || !isAlertCode(result.code)) continue;
    if (deps.playerUpdateAlertEmails.length === 0) {
      if (row.alerted_result !== `${result.code}${result.sequence}`) waiting += 1;
      continue;
    }
    const claimed = await tx.query(
      `UPDATE display_update SET alerted_result = $2, alerted_at = $3
       WHERE display_id = $1 AND org_id = app_org_id()
         AND alerted_result IS DISTINCT FROM $2
         AND (alerted_at IS NULL OR alerted_at <= $3::timestamptz - interval '1 hour')
       RETURNING display_id`,
      [row.id, `${result.code}${result.sequence}`, deps.now],
    );
    if (claimed.rowCount !== 1) continue;
    events.push({
      actorType: 'system',
      actorId: null,
      action: 'player_update.alert',
      objectType: 'display',
      objectId: row.id,
      result: 'success',
      detail: {
        code: result.code,
        sequence: result.sequence,
        running: result.running,
        recipients: deps.playerUpdateAlertEmails.length,
      },
    });
    orgName ??=
      (await tx.query<{ name: string }>('SELECT name FROM organization WHERE id = app_org_id()'))
        .rows[0]?.name ?? '';
    const message = updateAlertEmail(
      { ...row, orgName, portalOrigin: deps.portalOrigin },
      result.running,
      result.code,
      result.sequence,
    );
    for (const to of deps.playerUpdateAlertEmails) {
      outbox.push({ displayId: row.id, message: { ...message, to }, staff: true });
    }
  }
  if (waiting > 0) {
    deps.logger.error(
      { orgId, waiting },
      'player update alerts are waiting because PLAYER_UPDATE_ALERT_EMAILS is empty',
    );
  }
  return {
    value: outbox,
    audit: events.length > 0 ? events : unaudited('nothing_changed'),
  };
}

// ---------------------------------------------------------------------- e-mail texts

interface ScreenFacts {
  readonly id: string;
  readonly name: string;
  readonly site_name: string;
  readonly timezone: string;
  readonly orgName: string;
  readonly portalOrigin: string;
}

/** A time in the site's zone, for example "21 Nov 2026, 3:04 pm (Australia/Melbourne)". */
export function siteTime(at: Date, timeZone: string): string {
  try {
    const text = new Intl.DateTimeFormat('en-AU', {
      timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(at);
    return `${text} (${timeZone})`;
  } catch {
    // A zone this runtime does not know.
    return at.toISOString();
  }
}

const footer = (orgName: string): string =>
  `You receive this because this address is on the alert list of ${orgName} in TINNOX CMS. ` +
  'To stop, ask an Admin of that organisation to remove it.';

const screenLink = (s: Pick<ScreenFacts, 'id' | 'portalOrigin'>): string =>
  `${s.portalOrigin}/screens/${encodeURIComponent(s.id)}`;

// Wording says "not reporting", never "offline" or "online" (DEC-33).
export function offlineEmail(
  s: ScreenFacts,
  lastReportAt: Date,
  minutes: number,
): Omit<MailMessage, 'to'> {
  return {
    subject: `Screen not reporting: ${unlinked(s.name)}`,
    text: [
      `Screen: ${unlinked(s.name)}`,
      `Site: ${s.site_name}`,
      `Organisation: ${s.orgName}`,
      `Last report: ${siteTime(lastReportAt, s.timezone)}`,
      '',
      `This alert was sent because the screen has not reported for ${alertDelayText(minutes)}.`,
      '',
      `Open the screen: ${screenLink(s)}`,
      '',
      footer(s.orgName),
      '',
    ].join('\n'),
  };
}

export function onlineEmail(s: ScreenFacts, reportedAt: Date): Omit<MailMessage, 'to'> {
  return {
    subject: `Screen reporting again: ${unlinked(s.name)}`,
    text: [
      `Screen: ${unlinked(s.name)}`,
      `Site: ${s.site_name}`,
      `Reported again: ${siteTime(reportedAt, s.timezone)}`,
      '',
      `Open the screen: ${screenLink(s)}`,
      '',
      footer(s.orgName),
      '',
    ].join('\n'),
  };
}

const UPDATE_RESULT_TEXT: Readonly<Record<AlertCode, string>> = {
  f: 'failed and was rolled back',
  d: 'was demoted after it kept ending',
  x: 'was rejected by the player',
  // One letter for both skip reasons of design 17.5; the device's log tells them apart.
  n: "was skipped: the display's image lacks a feature the release needs, or the release's list of needs could not be read",
};

/**
 * After the result line of a skip only (design 17.7): the heartbeat carries neither the reason
 * nor a feature name. True of both reasons: the log names no feature for a list it could not read.
 */
const SKIP_NOTE =
  "No trial was run and the display keeps the release it runs. The device's update.log gives the reason, and names the feature when one is missing.";

/**
 * To TINNOX staff, who own player updates; the organisation's alert addresses get none. The
 * subject names the display by id only: a screen, site or organisation name is the customer's
 * text, and the trigger is a report the device controls.
 */
export function updateAlertEmail(
  s: Pick<ScreenFacts, 'id' | 'name' | 'site_name' | 'orgName' | 'portalOrigin'>,
  running: number,
  code: AlertCode,
  sequence: number,
): Omit<MailMessage, 'to'> {
  return {
    // No customer text in the subject: the names are the organisation's, on labelled lines below.
    subject: `Player update did not take: display ${s.id}`,
    text: [
      `Screen: ${unlinked(s.name)}`,
      `Site: ${s.site_name}`,
      `Organisation: ${s.orgName}`,
      `Running release: ${running}`,
      `Result: release ${sequence} ${UPDATE_RESULT_TEXT[code]}.`,
      ...(code === 'n' ? [SKIP_NOTE] : []),
      '',
      "The result is the device's own report in its heartbeat; nothing on the server confirms it.",
      '',
      `Open the screen: ${screenLink(s)}`,
      '',
      'You receive this because this address is in PLAYER_UPDATE_ALERT_EMAILS of the TINNOX CMS API.',
      '',
    ].join('\n'),
  };
}

/** Who added the address is not named. The token travels in the fragment, never to a server log. */
export function confirmationEmail(
  orgName: string,
  portalOrigin: string,
  token: string,
  days: number,
): Omit<MailMessage, 'to'> {
  return {
    subject: 'Confirm alert e-mails from TINNOX CMS',
    text: [
      `${orgName} asked to send screen alerts to this address. To agree, open this link within ${days} days and press "Confirm this address":`,
      '',
      `${portalOrigin}/alerts/confirm#${token}`,
      '',
      'If you did not expect this, ignore this e-mail and nothing more will be sent.',
      '',
    ].join('\n'),
  };
}
