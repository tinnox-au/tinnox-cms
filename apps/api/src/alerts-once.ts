/**
 * Runs the e-mail alert check and then the licence notice job once each, and exits: `npm run
 * alerts:once -w @tinnox/api`, for a cloud scheduler after deployment. Same configuration, read
 * the same way, and same role as the API (config.ts). Each job has its own try and its own log
 * message, so a failure of one neither skips the other nor is logged as the other's. Exits
 * non-zero when the configuration or the database role is refused, either job throws or has an
 * e-mail refused, there is no mailer, the licence job cannot sign in to the mail server (design
 * section 5.2), or in production LICENCE_STAFF_EMAILS is empty (licence-notices.ts, design
 * section 4.3). Safe beside running API instances (alerts.ts, licence-notices.ts).
 *
 * With no mailer (SMTP_HOST unset) it logs that e-mail is off and does not run the display alert
 * check, which never runs without a mailer (the mail provider review's residual relies on that).
 * It still opens the database and runs the licence job close-only, as the API's main loop does
 * with no mailer: the job closes the parked notices of screens no longer parked, each with its
 * audit row, and claims, sends and issues nothing. Then it exits 1, as before; in production it
 * also logs an empty LICENCE_STAFF_EMAILS (2026-12-21, E5b point 9; design section 4.3). With a
 * mailer the order is the alert check, then the licence job, so a licence fault never costs a
 * run of alert e-mails.
 *
 * Do not schedule it in production yet: until REVIEWED_SMTP_HOSTS (config.ts) names a host, it
 * exits 1 there on every run. With SMTP_HOST set, loadConfig refuses the unreviewed host; with
 * it unset, there is no mailer and it exits as above. The provider review (item 4 of the
 * pre-customer-release checklist) is what adds a host. It also exits 1 when PostgreSQL does not
 * answer at start-up.
 */
import {
  assertConnectionRole,
  assertRuntimeRole,
  createDatabase,
  RuntimeRoleError,
} from '@tinnox/db';
import { runDisplayAlerts } from './alerts.ts';
import { ConfigError, loadConfig, runtimeEnv } from './config.ts';
import { licenceNoticesMayStart, runLicenceNotices } from './licence-notices.ts';
import { createLogger } from './logger.ts';
import { createMailer } from './mail.ts';

const STAFF_LIST_EMPTY =
  'LICENCE_STAFF_EMAILS is empty in production: licence notices are not sent';

async function main(): Promise<number> {
  let config;
  try {
    config = loadConfig(runtimeEnv(process.env));
    assertConnectionRole(config.databaseUrl, 'tinnox_app');
  } catch (error) {
    // Problem text names variables only, never values.
    const problems = error instanceof ConfigError ? error.problems : [(error as Error).message];
    console.error('TINNOX alert check configuration is not acceptable:');
    for (const problem of problems) console.error(`  - ${problem}`);
    return 1;
  }
  const logger = createLogger(config.logLevel, false);
  const mail = createMailer(config.mail);
  const production = config.nodeEnv === 'production';
  if (mail === null) logger.error('SMTP_HOST is not set: e-mail alerts are off');
  // At start, as the API logs it, so a run that stops at the database still names it.
  const staffListMissing = !licenceNoticesMayStart({
    production,
    staffEmails: config.licenceStaffEmails,
  });
  if (staffListMissing) logger.error(STAFF_LIST_EMPTY);
  const db = createDatabase({
    connectionString: config.databaseUrl,
    applicationName: 'tinnox-alerts-once',
    max: 2,
  });
  try {
    // Before the run (AG-1.3): the session must be tinnox_app as infra/postgres/init/01-roles.sh
    // makes it, read from the catalogue. The problems never carry the connection string.
    try {
      await assertRuntimeRole(db);
    } catch (error) {
      if (error instanceof RuntimeRoleError) {
        console.error('TINNOX alert check database role is not acceptable:');
        for (const problem of error.problems) console.error(`  - ${problem}`);
      } else {
        console.error(
          'TINNOX alert check could not check its database role:',
          (error as Error).message,
        );
      }
      return 1;
    }
    // No mailer: the run exits 1 whatever the licence job does.
    let failed = mail === null;
    // Never without a mailer: the mail provider review's residual relies on that.
    if (mail !== null) {
      try {
        const result = await runDisplayAlerts({
          db,
          now: new Date(),
          mail,
          portalOrigin: config.portalOrigin,
          playerUpdateAlertEmails: config.playerUpdateAlertEmails,
          logger,
        });
        logger.info(result, 'display alert check finished');
        failed = result.failed > 0;
      } catch (error) {
        logger.error({ err: error }, 'display alert check failed');
        failed = true;
      }
    }
    // The licence notice job (design section 5.2), once per run, by the same clock. With no mailer,
    // no staff list in production, or a mail server it cannot sign in to, it only closes parked
    // notices, and the run exits non-zero (sections 4.3 and 5.2).
    const licenceDeps = {
      db,
      now: new Date(),
      clock: () => new Date(),
      mail,
      verifyMail: async () => mail?.verify(),
      portalOrigin: config.portalOrigin,
      staffEmails: config.licenceStaffEmails,
      production,
      holdsOff: config.licenceHoldsOff,
      stripe: config.stripe !== null,
      logger,
    };
    try {
      const licence = await runLicenceNotices(licenceDeps);
      logger.info(licence, 'licence notice job finished');
      if (licence.failed > 0) failed = true;
    } catch (error) {
      logger.error({ err: error }, 'licence notice job failed');
      failed = true;
    }
    return failed || staffListMissing ? 1 : 0;
  } finally {
    await db.end();
  }
}

void main().then((code) => process.exit(code));
