/**
 * Copied players, step 1: recording each episode of copies and telling TINNOX staff
 * (docs/licence-copied-players-design.md section 6.4; RES-137). The heartbeat route opens an
 * episode on the display's row and, being telemetry, writes no audit row; this job claims it and
 * writes one. main.ts runs it about once a minute, with or without a mail server: the record must
 * not depend on mail.
 *
 * Safe with several runners: a session advisory lock makes a second run skip, and a claim is one
 * conditional statement, so an episode is recorded and mailed once. The claims of one organisation
 * and their audit rows are one change of the job (changeAsJob, jobs.ts), so both commit or neither.
 * A mark on display_delivery is telemetry to the audit-debt guard, so the tests of this file hold
 * that, not the guard.
 *
 * The claim compares the episode's own time with itself, never with a clock, so two servers whose
 * clocks differ cannot claim one episode twice. The e-mails go out once every organisation is
 * recorded and the lock is free, so a slow mail server keeps no other instance from recording (this
 * instance's next run waits for them); each is tried once. Nobody at the customer is told before step 2.
 */
import {
  displayAlertOrgs,
  poolAsTx,
  settle,
  unaudited,
  withSessionLock,
  type AuditInput,
  type Change,
  type Database,
  type OrgTx,
} from '@tinnox/db';
import { mailErrorCode, siteTime } from './alerts.ts';
import { changeAsJob } from './jobs.ts';
import { oneLine, unlinked } from './licence-notice-texts.ts';
import type { MailMessage, Mailer } from './mail.ts';

export interface CopyEpisodesDeps {
  readonly db: Database;
  /** Null without a mail server: every episode is still recorded, and nobody is mailed. */
  readonly mail: Mailer | null;
  /** TINNOX staff (LICENCE_STAFF_EMAILS). */
  readonly staffEmails: readonly string[];
  readonly logger: {
    warn(obj: object, msg: string): void;
    error(obj: object, msg: string): void;
  };
  /** Checked before each organisation and before each e-mail: true stops the run there (shutdown). */
  readonly shouldStop?: () => boolean;
}

export interface CopyEpisodesResult {
  /** Another runner held the lock; nothing was done. */
  readonly skipped: boolean;
  readonly recorded: number;
  /** E-mails the server refused, and organisations whose episodes were not recorded for certain. */
  readonly failed: number;
}

/** Runs the job once over every organisation. */
export async function runCopyEpisodes(deps: CopyEpisodesDeps): Promise<CopyEpisodesResult> {
  let recorded = 0;
  let failed = 0;
  const staff = deps.mail === null ? 0 : deps.staffEmails.length;
  const claimed: { orgId: string; episodes: readonly CopyEpisode[] }[] = [];
  const run = await withSessionLock(deps.db, 'copy_episodes', async (lockLost) => {
    for (const orgId of await displayAlertOrgs(poolAsTx(deps.db))) {
      if (lockLost.aborted) {
        // The lock went with its connection, so another runner may already be running.
        failed += 1;
        const reason: unknown = lockLost.reason;
        deps.logger.error({ err: reason }, 'copy episodes job stopped: lock connection lost');
        break;
      }
      if (deps.shouldStop?.() === true) break;
      const ended = await settle(
        changeAsJob(deps.db, 'copy_episodes', orgId, (tx) => claimCopyEpisodes(tx, staff)),
      );
      if (ended.end !== 'committed') {
        failed += 1;
        if (ended.end === 'rolled_back') {
          deps.logger.error(
            { err: ended.error, orgId },
            'copied players were not recorded for an organisation; the next run tries again',
          );
        } else {
          // They may be recorded, and then no later run claims them: at most one e-mail wins.
          deps.logger.error(
            { err: ended.unconfirmed, orgId },
            'copied players were not confirmed as recorded for an organisation; no e-mail was sent for them',
          );
        }
        continue;
      }
      recorded += ended.value.length;
      for (const { displayId, firstSeenAt } of ended.value) {
        deps.logger.warn(
          { orgId, displayId, firstSeenAt: firstSeenAt.toISOString() },
          'copies of one player were seen',
        );
      }
      claimed.push({ orgId, episodes: ended.value });
    }
  });
  const unmailed: string[] = [];
  for (const { orgId, episodes } of claimed) {
    const mailed = await sendCopyEpisodeMail(deps, orgId, episodes);
    failed += mailed.refused;
    unmailed.push(...mailed.unmailed);
  }
  if (unmailed.length > 0) {
    deps.logger.error(
      { displayIds: unmailed },
      'copy episodes job stopped: copied player e-mails about these screens were not all sent',
    );
  }
  if (recorded > 0 && deps.mail !== null && staff === 0) {
    deps.logger.error(
      { recorded },
      'LICENCE_STAFF_EMAILS is empty: copied players were recorded and nobody was e-mailed',
    );
  }
  return { skipped: !run.held, recorded, failed };
}

/** An episode this claim took: what the log line and the staff e-mail say. */
export interface CopyEpisode {
  readonly displayId: string;
  readonly screenName: string;
  readonly siteName: string;
  readonly orgName: string;
  readonly firstSeenAt: Date;
}

/**
 * Claims every episode of the organisation of `tx` that is not recorded yet, and returns one
 * audit event for each, for changeAsJob to write before COMMIT. `staff` is the number of staff
 * addresses that will be mailed, 0 without a mail server: the claim depends on neither.
 *
 * It locks rows a heartbeat updates, so a heartbeat of one of those screens waits for this short
 * transaction.
 */
export async function claimCopyEpisodes(
  tx: OrgTx,
  staff: number,
): Promise<Change<readonly CopyEpisode[]>> {
  // shortcut: a revocation that commits while this runs can still let one claim through; the cost is one stray row and one staff e-mail.
  const { rows } = await tx.query<{
    display_id: string;
    screen_name: string;
    site_name: string;
    org_name: string;
    copies_first_seen_at: Date;
  }>(
    `UPDATE display_delivery dd SET copies_recorded_for = dd.copies_first_seen_at
     FROM display d
     JOIN site s ON s.id = d.site_id AND s.org_id = d.org_id
     JOIN organization o ON o.id = d.org_id AND o.deletion_started_at IS NULL
     WHERE dd.org_id = app_org_id() AND d.id = dd.display_id AND d.org_id = dd.org_id
       AND dd.copies_first_seen_at IS NOT NULL
       AND dd.copies_recorded_for IS DISTINCT FROM dd.copies_first_seen_at
       AND EXISTS (SELECT 1 FROM player_registration pr
                   WHERE pr.id = dd.reporting_registration_id AND pr.org_id = dd.org_id
                     AND pr.revoked_at IS NULL)
     RETURNING dd.display_id, d.name AS screen_name, s.name AS site_name, o.name AS org_name,
               dd.copies_first_seen_at`,
  );
  const events: AuditInput[] = rows.map((row) => ({
    actorType: 'system',
    actorId: null,
    action: 'org.licence_copies_seen',
    objectType: 'display',
    objectId: row.display_id,
    result: 'success',
    detail: { staff },
  }));
  return {
    value: rows.map((row) => ({
      displayId: row.display_id,
      screenName: row.screen_name,
      siteName: row.site_name,
      orgName: row.org_name,
      firstSeenAt: row.copies_first_seen_at,
    })),
    audit: events.length > 0 ? events : unaudited('nothing_changed'),
  };
}

/**
 * To TINNOX staff, in the words of the design's section 6.4. The subject names the display by id
 * only: the names are the customer's text, each on one line after its label.
 */
export function copyEpisodeEmail(orgId: string, episode: CopyEpisode): Omit<MailMessage, 'to'> {
  return {
    subject: `Copied player: display ${episode.displayId}`,
    text: [
      `Screen: ${unlinked(episode.screenName)}`,
      `Site: ${oneLine(episode.siteName)}`,
      `Organisation: ${oneLine(episode.orgName)} (${orgId})`,
      `First seen: ${siteTime(episode.firstSeenAt, 'UTC')}`,
      '',
      "Two runs of this screen's player have been reporting in turn. Both use one",
      "registration, which uses one licence. The reports are the player's own:",
      'nothing on the server confirms what a panel shows. The customer has not',
      'been told.',
      '',
    ].join('\n'),
  };
}

/**
 * Mails each staff address about each episode, once its claim committed. One at a time and tried
 * once: a refusal is logged with ids and the error code only, never the address, a name or the
 * server's reply, and the rest are still tried. At a shutdown no further e-mail is begun; one still
 * being sent when the process ends (main.ts gives it 10 s) is lost, and this line with it, though
 * the episode's own "were seen" line is already written. Never throws; answers how many were
 * refused, and the screens that not every address was tried for.
 */
export async function sendCopyEpisodeMail(
  deps: {
    readonly mail: Mailer | null;
    readonly staffEmails: readonly string[];
    readonly logger: { error(obj: object, msg: string): void };
    readonly shouldStop?: () => boolean;
  },
  orgId: string,
  episodes: readonly CopyEpisode[],
): Promise<{ readonly refused: number; readonly unmailed: readonly string[] }> {
  const unmailed: string[] = [];
  let refused = 0;
  if (deps.mail === null) return { refused, unmailed };
  for (const episode of episodes) {
    const content = copyEpisodeEmail(orgId, episode);
    for (const to of deps.staffEmails) {
      if (deps.shouldStop?.() === true) {
        unmailed.push(episode.displayId);
        break;
      }
      try {
        await deps.mail.send({ to, ...content });
      } catch (error) {
        refused += 1;
        deps.logger.error(
          { orgId, displayId: episode.displayId, ...mailErrorCode(error) },
          'copied player e-mail was not sent',
        );
      }
    }
  }
  return { refused, unmailed };
}
