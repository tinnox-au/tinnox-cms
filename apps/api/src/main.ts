/**
 * API entry point. Start with `npm run dev -w @tinnox/api` (or `npm run start`). It reads its
 * configuration from the process environment and, for the names config.ts lists, from the root
 * .env; it is never started with that whole file (D5 of the poteto pyramid plan). Refuses to
 * start on unsafe configuration (config.ts).
 *
 * With the argument `--check-settings` it judges the configuration as every start does, and one
 * rule more (unheardPaymentsProblem in config.ts), and ends there: exit code 0, or 1 with the
 * problems, before it opens the database or a port, writes a file or starts a timer. A release asks
 * this of the new image before it stops the running server (docs/licence-stripe-design.md section
 * 14, slice P9). Any other argument is ignored.
 */
import {
  assertConnectionRole,
  assertRuntimeRole,
  createDatabase,
  RuntimeRoleError,
} from '@tinnox/db';
import { createDeliveryRegistry } from '@tinnox/delivery';
import { LocalObjectStorage } from '@tinnox/storage';
import { runDisplayAlerts } from './alerts.ts';
import { buildApp } from './app.ts';
import { createIdentityProvider } from './auth/oidc.ts';
import { createStripe } from './billing/stripe.ts';
import {
  ConfigError,
  loadConfig,
  runtimeEnv,
  unheardPaymentsProblem,
  type AppConfig,
} from './config.ts';
import type { AppContext } from './context.ts';
import { runCopyEpisodes } from './copy-episodes.ts';
import { purgePlayRecords, purgePlayTotals, runHousekeeping } from './housekeeping.ts';
import { licenceNoticesMayStart, licenceRunLog, runLicenceNotices } from './licence-notices.ts';
import { createLogger } from './logger.ts';
import { createMailer, type Mailer } from './mail.ts';
import { MapOpenCounts, writeMapOpenCounts } from './map-counts.ts';
import { MediaPipeline } from './media/pipeline.ts';

const HOUSEKEEPING_INTERVAL_MS = 60 * 60 * 1000;
const ALERT_INTERVAL_MS = 60 * 1000;
/** The licence notice job (design section 5.2): every 15 minutes. */
const LICENCE_NOTICE_INTERVAL_MS = 15 * 60 * 1000;
/** The copy episodes job (docs/licence-copied-players-design.md section 6.4). */
const COPY_EPISODES_INTERVAL_MS = 60 * 1000;
const MAP_COUNTS_INTERVAL_MS = 60 * 1000;

async function main(): Promise<void> {
  const checkOnly = process.argv.includes('--check-settings');
  let config: AppConfig;
  let unheardPayments: string | null;
  try {
    config = loadConfig(runtimeEnv(process.env));
    assertConnectionRole(config.databaseUrl, 'tinnox_app');
    // The one rule that is the check's alone: the start logs it, below, and goes on.
    unheardPayments = unheardPaymentsProblem(config);
    if (checkOnly && unheardPayments !== null) throw new ConfigError([unheardPayments]);
  } catch (error) {
    // Problem text names variables only, never values.
    const problems = error instanceof ConfigError ? error.problems : [(error as Error).message];
    console.error('TINNOX API configuration is not acceptable:');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  if (checkOnly) {
    // Nothing is open yet, so the process ends by itself, with exit code 0.
    console.log('TINNOX API configuration is acceptable');
    return;
  }

  const logger = createLogger(
    config.logLevel,
    config.nodeEnv === 'development' && process.stdout.isTTY === true,
  );
  const db = createDatabase({
    connectionString: config.databaseUrl,
    applicationName: 'tinnox-api',
    max: 15,
  });
  // Before anything else uses the database and before the listener starts (AG-1.3): the session
  // must be tinnox_app as infra/postgres/init/01-roles.sh makes it, read from the catalogue.
  try {
    await assertRuntimeRole(db);
  } catch (error) {
    // The problems name roles and objects, never the connection string or a password.
    if (error instanceof RuntimeRoleError) {
      console.error('TINNOX API database role is not acceptable:');
      for (const problem of error.problems) console.error(`  - ${problem}`);
    } else {
      console.error('TINNOX API could not check its database role:', (error as Error).message);
    }
    await db.end();
    process.exit(1);
  }
  const storage = await LocalObjectStorage.create({ root: config.mediaRoot });
  const limits = config.limits;
  const delivery = createDeliveryRegistry({
    browser: {
      maxAssetBytes: limits.maxUploadBytes,
      maxItems: limits.maxPlaylistItems,
      maxVideoWidthPx: limits.maxVideoWidthPx,
      maxVideoHeightPx: limits.maxVideoHeightPx,
    },
  });
  // The one clock of the process: the media pipeline and the routes read the time from it.
  const now = (): Date => new Date();
  const media = new MediaPipeline({
    jobsDir: config.mediaJobsDir,
    db,
    storage,
    limits,
    documents: config.mediaDocumentsEnabled,
    logger: logger.child({ module: 'media-pipeline' }),
    now,
  });
  const mailer = createMailer(config.mail);
  const ctx: AppContext = {
    config,
    db,
    storage,
    delivery,
    idp: createIdentityProvider(config),
    media,
    mail: mailer,
    stripe: createStripe(config.stripe),
    mapOpens: new MapOpenCounts(),
    now,
  };

  const app = await buildApp(ctx, { logger });

  const housekeeping = async (): Promise<void> => {
    try {
      const result = await runHousekeeping({ db, storage, media, limits });
      logger.info(result, 'housekeeping finished');
    } catch (error) {
      logger.error({ err: error }, 'housekeeping failed');
    }
    // Apart from the above: a failure there does not skip this hour's purge of play records,
    // and a failure here loses nothing of that line (CMS-16).
    try {
      const { error, ...purged } = await purgePlayRecords({ db, limits });
      if (purged.stopped === 'failed') {
        logger.error({ err: error, ...purged }, 'play record purge failed');
      } else {
        logger.info(purged, 'play record purge finished');
      }
    } catch (error) {
      logger.error({ err: error }, 'play record purge failed');
    }
    // Apart again, for the same reason (CMS-78).
    try {
      const { error, ...purged } = await purgePlayTotals({ db, limits });
      if (purged.stopped === 'failed') {
        logger.error({ err: error, ...purged }, 'play total purge failed');
      } else {
        logger.info(purged, 'play total purge finished');
      }
    } catch (error) {
      logger.error({ err: error }, 'play total purge failed');
    }
  };
  const housekeepingTimer = setInterval(() => void housekeeping(), HOUSEKEEPING_INTERVAL_MS);
  housekeepingTimer.unref();

  // The e-mail alert check: a self-rescheduling loop, so runs never overlap in this process;
  // other instances and alerts-once skip on the database lock (alerts.ts).
  let closing = false;
  let alertTimer: NodeJS.Timeout | undefined;
  let alertRun: Promise<void> = Promise.resolve();
  let skippedInRow = 0;
  const alertLoop = (mail: Mailer): void => {
    alertRun = runDisplayAlerts({
      db,
      now: ctx.now(),
      mail,
      portalOrigin: config.portalOrigin,
      playerUpdateAlertEmails: config.playerUpdateAlertEmails,
      logger,
      shouldStop: () => closing,
    }).then(
      (result) => {
        // Another runner holding the lock now and then is normal; every fifth skip in a row is
        // logged, so a lock that stays held (a hung run, or a pooler that lost the unlock) does
        // not stop alerts silently.
        skippedInRow = result.skipped ? skippedInRow + 1 : 0;
        if (skippedInRow > 0 && skippedInRow % 5 === 0) {
          logger.warn(
            { skippedInRow },
            'display alert check keeps skipping: another runner holds the lock',
          );
        } else if (result.offline + result.online + result.closed + result.failed > 0) {
          logger.info(result, 'display alert check finished');
        }
      },
      (error: unknown) => logger.error({ err: error }, 'display alert check failed'),
    );
    void alertRun.then(() => {
      if (closing) return;
      alertTimer = setTimeout(() => alertLoop(mail), ALERT_INTERVAL_MS);
      alertTimer.unref();
    });
  };

  // The licence notice job (licence-notices.ts): its own self-rescheduling loop, which runs
  // without a mailer too, because it still closes the notices of screens no longer parked
  // (design 4.3). Other instances and alerts-once skip on its own database lock.
  let licenceTimer: NodeJS.Timeout | undefined;
  let licenceRun: Promise<void> = Promise.resolve();
  let emptyListLoggedOn = '';
  const logLicenceRun = licenceRunLog(logger);
  const licenceDeps = {
    db,
    clock: ctx.now,
    mail: mailer,
    verifyMail: async () => mailer?.verify(),
    portalOrigin: config.portalOrigin,
    staffEmails: config.licenceStaffEmails,
    production: config.nodeEnv === 'production',
    holdsOff: config.licenceHoldsOff,
    stripe: config.stripe !== null,
    logger,
  };
  const licenceLoop = (): void => {
    const start = ctx.now();
    // Not in production, where start-up logged an error: once a day, that no staff list is set.
    const day = start.toISOString().slice(0, 10);
    if (
      licenceDeps.staffEmails.length === 0 &&
      !licenceDeps.production &&
      emptyListLoggedOn !== day
    ) {
      emptyListLoggedOn = day;
      logger.warn(
        'LICENCE_STAFF_EMAILS is empty: licence notices have no staff copies or list, and limited emergency messages are not e-mailed to staff',
      );
    }
    licenceRun = runLicenceNotices({ ...licenceDeps, now: start, shouldStop: () => closing }).then(
      (result) => logLicenceRun(start, result),
      (error: unknown) => {
        logger.error({ err: error }, 'licence notice job failed');
        logLicenceRun(start, null);
      },
    );
    void licenceRun.then(() => {
      if (closing) return;
      licenceTimer = setTimeout(licenceLoop, LICENCE_NOTICE_INTERVAL_MS);
      licenceTimer.unref();
    });
  };

  // The copy episodes job (copy-episodes.ts): a self-rescheduling loop of its own, with or without
  // a mailer, since an episode is recorded either way. Other instances skip on its database lock.
  let copiesTimer: NodeJS.Timeout | undefined;
  let copiesRun: Promise<void> = Promise.resolve();
  let copiesSkippedInRow = 0;
  const copiesLoop = (): void => {
    copiesRun = runCopyEpisodes({
      db,
      mail: mailer,
      staffEmails: config.licenceStaffEmails,
      logger,
      shouldStop: () => closing,
    }).then(
      (result) => {
        // As for the alert check: a lock that stays held does not stop the job silently.
        copiesSkippedInRow = result.skipped ? copiesSkippedInRow + 1 : 0;
        if (copiesSkippedInRow > 0 && copiesSkippedInRow % 5 === 0) {
          logger.warn(
            { skippedInRow: copiesSkippedInRow },
            'copy episodes job keeps skipping: another runner holds the lock',
          );
        } else if (result.recorded + result.failed > 0) {
          logger.info(result, 'copy episodes job finished');
        }
      },
      (error: unknown) => logger.error({ err: error }, 'copy episodes job failed'),
    );
    void copiesRun.then(() => {
      if (closing) return;
      copiesTimer = setTimeout(copiesLoop, COPY_EPISODES_INTERVAL_MS);
      copiesTimer.unref();
    });
  };

  // The count of map link opens (map-counts.ts): once a minute, what the public map route
  // counted in memory is added to each link's row of the day. A self-rescheduling loop, so runs
  // never overlap in this process; other instances add their own counts to the same rows.
  let mapCountsTimer: NodeJS.Timeout | undefined;
  let mapCountsRun: Promise<void> = Promise.resolve();
  const writeMapCounts = (): Promise<void> =>
    writeMapOpenCounts({
      db,
      counts: ctx.mapOpens,
      onError: (error) => logger.error({ err: error }, 'map open counts were not written'),
    }).then(
      (result) => {
        if (result.failed + result.lost > 0) logger.warn(result, 'map open counts written in part');
      },
      (error: unknown) => logger.error({ err: error }, 'map open count failed'),
    );
  const mapCountsLoop = (): void => {
    mapCountsTimer = setTimeout(() => {
      mapCountsRun = writeMapCounts();
      void mapCountsRun.then(() => {
        if (!closing) mapCountsLoop();
      });
    }, MAP_COUNTS_INTERVAL_MS);
    mapCountsTimer.unref();
  };

  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, 'shutting down');
    clearInterval(housekeepingTimer);
    clearTimeout(alertTimer);
    clearTimeout(licenceTimer);
    clearTimeout(copiesTimer);
    clearTimeout(mapCountsTimer);
    // Do not wait for ever on open connections.
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    try {
      // The alert, licence and copy episodes runs stop claiming at their next organisation (shouldStop); the
      // e-mails they have already claimed get the shutdown budget alongside closing the server, but
      // for copied players, whose job begins no further e-mail and logs what it left.
      await Promise.all([alertRun, licenceRun, copiesRun, mapCountsRun, app.close(), media.stop()]);
      // Once the listener is closed no open is being counted: write what the last minute
      // counted, so a restart loses none (map-counts.ts says what a crash loses).
      await writeMapCounts();
      await db.end();
      process.exit(0);
    } catch (error) {
      logger.error({ err: error }, 'shutdown failed');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'unhandled promise rejection');
  });
  process.on('uncaughtException', (error) => {
    // State is unknown after an uncaught exception: log and let the supervisor restart the process.
    logger.fatal({ err: error }, 'uncaught exception');
    process.exit(1);
  });

  // The media pipeline starts before the listener: jobs left by a previous run are picked up first.
  await media.start();
  await app.listen({ host: config.host, port: config.port });
  void housekeeping();
  mapCountsLoop();
  if (ctx.mail === null) {
    logger.warn('SMTP_HOST is not set: e-mail alerts and licence notices are off');
  } else alertLoop(ctx.mail);
  if (!licenceNoticesMayStart(licenceDeps)) {
    logger.error(
      'LICENCE_STAFF_EMAILS is empty in production: licence notices are not sent, parked notices only close, and limited emergency messages are not e-mailed to staff',
    );
  }
  if (unheardPayments !== null) logger.error(unheardPayments);
  if (config.licenceHoldsOff) logger.warn('LICENCE_HOLDS_OFF is on: no screen is held');
  licenceLoop();
  copiesLoop();
  if (config.nodeEnv !== 'production') {
    logger.warn('development configuration: plain http on loopback, development identity realm');
  }
}

void main().catch((error: unknown) => {
  console.error('TINNOX API failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
