/**
 * The device's player supervisor (docs/linux-player-build-plan.md, sections 2.2 and 2.3).
 *
 * A Node service on the device that listens on 127.0.0.1 only and serves, on one origin, the
 * player bundle and its own interface under /local/: the health answer, the state interface over
 * the state file (step 7), the asset interface over the media files (step 8) and the page's alive
 * report (step 9). Beside them runs the watchdog (step 12, watchdog.ts), which restarts the
 * browser, and then the device, when the page's reports stop, and writes each event to the
 * persistent log.
 *
 * The order at start matters: the supervisor listens first and opens the state and media
 * directories second. Only one process can hold the loopback port, so a second supervisor started
 * by mistake stops before it touches either, and each keeps its one writer.
 *
 * The only reader of process.env in this workspace (ENV_READERS in eslint.config.js).
 */
import { mkdir, realpath, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { aliveRoute, AliveTracker } from './alive.ts';
import { assetRoutes } from './asset-routes.ts';
import { loadConfig, type SupervisorConfig } from './config.ts';
import { MEDIA_DIR_NAME, MediaDirectory } from './file-asset-store.ts';
import { FileStateStore, STATE_DIR_NAME } from './file-state-store.ts';
import { EventLog } from './event-log.ts';
import { createLog } from './log.ts';
import { commandAction } from './restart-command.ts';
import { startSupervisorServer } from './server.ts';
import { stateResetRoute, stateRoutes } from './state-routes.ts';
import { WAIT_MS, Watchdog, type WatchdogRecorder } from './watchdog.ts';
import { FileLadderStore, LADDER_DIR_NAME } from './watchdog-store.ts';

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
  if (within(data, bundle) || within(bundle, data)) {
    throw new Error(
      'TINNOX_SUPERVISOR_DATA_DIR and TINNOX_SUPERVISOR_BUNDLE_DIR must not be the same directory or one inside the other',
    );
  }
}

const within = (inner: string, outer: string) =>
  inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);

/**
 * Makes the persistent log's directory and refuses one in the bundle directory, where its files
 * would be served, or around it. A directory that cannot be made does not stop the supervisor:
 * the log reports its trouble in the journal and the watchdog runs without it.
 */
async function prepareLogDir(logDir: string, bundleDir: string): Promise<void> {
  try {
    await mkdir(logDir, { recursive: true, mode: 0o700 });
  } catch (error) {
    const code =
      error instanceof Error && 'code' in error && typeof error.code === 'string'
        ? error.code
        : null;
    log('log_dir_unavailable', { code });
    return;
  }
  const [logs, bundle] = await Promise.all([realpath(logDir), realpath(bundleDir)]);
  if (within(logs, bundle) || within(bundle, logs)) {
    throw new Error(
      'TINNOX_SUPERVISOR_LOG_DIR must not be the bundle directory, inside it or around it',
    );
  }
}

/** Resolves true when `promise` settles within WAIT_MS, false after it; never rejects. */
async function withinWait(promise: Promise<unknown>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), WAIT_MS);
  });
  try {
    return await Promise.race([
      promise.then(
        () => true as const,
        () => true as const,
      ),
      late,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  // The signal handlers come first: until a process has one, a SIGTERM or SIGINT kills it at once,
  // in the middle of opening the stores. A signal before there is anything to stop is remembered
  // and acted on once the stop below exists; a start that fails first exits 1 all the same.
  let stopNow: ((signal: string) => void) | null = null;
  let asked: string | null = null;
  const onSignal = (signal: string) => {
    if (stopNow) stopNow(signal);
    else asked ??= signal;
  };
  process.on('SIGTERM', () => onSignal('SIGTERM'));
  process.on('SIGINT', () => onSignal('SIGINT'));
  process.send?.('signal_handlers_ready');

  let config: SupervisorConfig;
  try {
    config = loadConfig(process.env);
    await assertDirectory(config.dataDir, 'TINNOX_SUPERVISOR_DATA_DIR');
    await assertDirectory(config.bundleDir, 'TINNOX_SUPERVISOR_BUNDLE_DIR');
    await assertSeparate(config.dataDir, config.bundleDir);
    await prepareLogDir(config.logDir, config.bundleDir);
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

  // The page's alive reports, in memory only; the watchdog hears of each from the tracker once it
  // runs (below).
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

  // The watchdog starts last: the browser's grace before its first report counts from here.
  // Each event goes to the journal and to the persistent log; neither can stop the watchdog.
  const eventLog = new EventLog(config.logDir, { log });
  const record: WatchdogRecorder = (event, fields) => {
    log(event, fields);
    return eventLog.append(event, fields);
  };
  // Opened after the stop below is in place, so a stop that comes while it reads its flag is not
  // missed.
  let watchdog: Watchdog | null = null;

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log('stopping', { signal });
    // The watchdog first: a page whose reports fail while the server closes is not restarted.
    // Stopping it takes no time, so the port is released as soon as before (finding R7-5).
    watchdog?.stop();
    // Open requests finish first, and with them the writes they asked for.
    Promise.resolve()
      .then(() => running.close())
      .then(() => state.close())
      .then(() => opening)
      .then(() => watchdog?.settled())
      // Bounded like the watchdog's own steps: a log stuck on a stalled partition does not keep
      // the process from writing `stopped` and exiting.
      .then(() => withinWait(eventLog.close()))
      .then(
        (logClosed) => {
          if (!logClosed) log('watchdog_log_close_timed_out');
          log('stopped');
          // A write still stuck in the system would keep the process alive: leave without it.
          if (!logClosed) process.exit();
        },
        (error: unknown) => {
          log('stop_failed', { error: error instanceof Error ? error.name : 'unknown' });
          process.exitCode = 1;
        },
      );
  };

  const opening = Watchdog.open({
    elapsed: () => performance.now(),
    store: new FileLadderStore(join(config.dataDir, LADDER_DIR_NAME)),
    restartBrowser: config.restartBrowserCommand && commandAction(config.restartBrowserCommand),
    restartDevice: config.restartDeviceCommand && commandAction(config.restartDeviceCommand),
    record,
  }).then((opened) => {
    watchdog = opened;
    if (stopping) {
      opened.stop();
      return;
    }
    alive.onReport(() => opened.report());
    opened.start();
  });
  // Installed once `opening` exists, which the stop waits for. A signal remembered during start
  // stops now: the watchdog, still opening, is stopped as it opens (above).
  stopNow = stop;
  if (asked !== null) stop(asked);
  await opening;
}

main().catch((error: unknown) => {
  // The system error code (EADDRINUSE, EACCES) says what to fix; a message could hold a path.
  const code =
    error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;
  log('start_failed', { error: error instanceof Error ? error.name : 'unknown', code });
  process.exitCode = 1;
});
