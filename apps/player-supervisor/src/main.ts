/**
 * The device's player supervisor (docs/linux-player-build-plan.md, sections 2.2 and 2.3).
 *
 * A Node service on the device that listens on 127.0.0.1 only and serves, on one origin, the
 * player bundle and its own interface under /local/: the health answer, the state interface over
 * the state file (step 7), the asset interface over the media files (step 8) and the page's alive
 * report (step 9).
 *
 * The order at start matters: the supervisor listens first and opens the state and media
 * directories second. Only one process can hold the loopback port, so a second supervisor started
 * by mistake stops before it touches either, and each keeps its one writer.
 *
 * The only reader of process.env in this workspace (ENV_READERS in eslint.config.js).
 */
import { realpath, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';
import process from 'node:process';
import { aliveRoute, AliveTracker } from './alive.ts';
import { assetRoutes } from './asset-routes.ts';
import { loadConfig, type SupervisorConfig } from './config.ts';
import { MEDIA_DIR_NAME, MediaDirectory } from './file-asset-store.ts';
import { FileStateStore, STATE_DIR_NAME } from './file-state-store.ts';
import { createLog } from './log.ts';
import { startSupervisorServer } from './server.ts';
import { stateResetRoute, stateRoutes } from './state-routes.ts';

const log = createLog((line) => process.stdout.write(line));

async function assertDirectory(path: string, variable: string): Promise<void> {
  let isDirectory: boolean;
  try {
    isDirectory = (await stat(path)).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) throw new Error(`${variable} does not name a directory`);
}

/**
 * Refuses a data directory and a bundle directory that are the same or one inside the other, as
 * their real paths. Every bundle file is served to any request with none of the /local/ refusals,
 * so a data directory inside the bundle would hand out the state file (with the device token) and
 * the media files; a bundle inside the data directory would serve whatever the data holds.
 */
async function assertSeparate(dataDir: string, bundleDir: string): Promise<void> {
  const [data, bundle] = await Promise.all([realpath(dataDir), realpath(bundleDir)]);
  const within = (inner: string, outer: string) =>
    inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);
  if (within(data, bundle) || within(bundle, data)) {
    throw new Error(
      'TINNOX_SUPERVISOR_DATA_DIR and TINNOX_SUPERVISOR_BUNDLE_DIR must not be the same directory or one inside the other',
    );
  }
}

async function main(): Promise<void> {
  let config: SupervisorConfig;
  try {
    config = loadConfig(process.env);
    await assertDirectory(config.dataDir, 'TINNOX_SUPERVISOR_DATA_DIR');
    await assertDirectory(config.bundleDir, 'TINNOX_SUPERVISOR_BUNDLE_DIR');
    await assertSeparate(config.dataDir, config.bundleDir);
  } catch (error) {
    // The messages name the variables and what they must be, never their values.
    log('start_refused', { reason: error instanceof Error ? error.message : 'unknown' });
    process.exitCode = 1;
    return;
  }

  // The routes get the store as a promise: it is opened only once the port is held (see the top
  // of this file), and a request that arrives before then waits for it.
  let opened: (store: FileStateStore) => void = () => undefined;
  let openFailed: (error: unknown) => void = () => undefined;
  const store = new Promise<FileStateStore>((resolve, reject) => {
    opened = resolve;
    openFailed = reject;
  });
  // A failure is handled below; this keeps a request that never came from leaving it unhandled.
  store.catch(() => undefined);
  // The media directory the same way.
  let mediaOpened: (media: MediaDirectory) => void = () => undefined;
  let mediaFailed: (error: unknown) => void = () => undefined;
  const media = new Promise<MediaDirectory>((resolve, reject) => {
    mediaOpened = resolve;
    mediaFailed = reject;
  });
  media.catch(() => undefined);

  // The page's alive reports, in memory only: the watchdog of step 12 will read them here.
  const alive = new AliveTracker();
  const running = await startSupervisorServer({
    host: config.host,
    port: config.port,
    bundleDir: config.bundleDir,
    log,
    routes: [
      ...stateRoutes(store),
      stateResetRoute(store),
      ...assetRoutes(media),
      aliveRoute(alive, log),
    ],
    alive,
  });

  const state = await FileStateStore.open(join(config.dataDir, STATE_DIR_NAME), { log }).catch(
    async (error: unknown) => {
      openFailed(error);
      mediaFailed(error);
      await running.close().catch(() => undefined);
      throw error;
    },
  );
  opened(state);
  log('state_opened');
  const mediaDirectory = await MediaDirectory.open(join(config.dataDir, MEDIA_DIR_NAME), {
    log,
    reserveBytes: config.mediaReserveBytes,
  }).catch(async (error: unknown) => {
    mediaFailed(error);
    await running.close().catch(() => undefined);
    await state.close().catch(() => undefined);
    throw error;
  });
  mediaOpened(mediaDirectory);
  log('media_opened');

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log('stopping', { signal });
    // Open requests finish first, and with them the writes they asked for.
    Promise.resolve()
      .then(() => running.close())
      .then(() => state.close())
      .then(
        () => {
          log('stopped');
        },
        (error: unknown) => {
          log('stop_failed', { error: error instanceof Error ? error.name : 'unknown' });
          process.exitCode = 1;
        },
      );
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

main().catch((error: unknown) => {
  // The system error code (EADDRINUSE, EACCES) says what to fix; a message could hold a path.
  const code =
    error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;
  log('start_failed', { error: error instanceof Error ? error.name : 'unknown', code });
  process.exitCode = 1;
});
