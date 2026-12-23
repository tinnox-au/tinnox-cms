/**
 * API entry point. Start with `npm run dev -w @tinnox/api` (or `npm run start`). It reads its
 * configuration from the process environment and, for the names config.ts lists, from the root
 * .env; it is never started with that whole file (D5 of the poteto pyramid plan). Refuses to
 * start on unsafe configuration (config.ts).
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
import { ConfigError, loadConfig, runtimeEnv, type AppConfig } from './config.ts';
import type { AppContext } from './context.ts';
import { purgePlayRecords, purgePlayTotals, runHousekeeping } from './housekeeping.ts';
import { createLogger } from './logger.ts';
import { createMailer, type Mailer } from './mail.ts';
import { MapOpenCounts, writeMapOpenCounts } from './map-counts.ts';
import { MediaPipeline } from './media/pipeline.ts';

const HOUSEKEEPING_INTERVAL_MS = 60 * 60 * 1000;
const ALERT_INTERVAL_MS = 60 * 1000;
const MAP_COUNTS_INTERVAL_MS = 60 * 1000;

async function main(): Promise<void> {
  let config: AppConfig;
  try {
    config = loadConfig(runtimeEnv(process.env));
    assertConnectionRole(config.databaseUrl, 'tinnox_app');
  } catch (error) {
    // Problem text names variables only, never values.
    const problems = error instanceof ConfigError ? error.problems : [(error as Error).message];
    console.error('TINNOX API configuration is not acceptable:');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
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
  const ctx: AppContext = {
    config,
    db,
    storage,
    delivery,
    idp: createIdentityProvider(config),
    media,
    mail: createMailer(config.mail),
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
    clearTimeout(mapCountsTimer);
    // Do not wait for ever on open connections.
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    try {
      // The alert run stops claiming at its next organisation (shouldStop); the e-mails it has
      // already claimed get the shutdown budget alongside closing the server.
      await Promise.all([alertRun, mapCountsRun, app.close(), media.stop()]);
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
  if (ctx.mail === null) logger.warn('SMTP_HOST is not set: e-mail alerts are off');
  else alertLoop(ctx.mail);
  if (config.nodeEnv !== 'production') {
    logger.warn('development configuration: plain http on loopback, development identity realm');
  }
}

void main().catch((error: unknown) => {
  console.error('TINNOX API failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
