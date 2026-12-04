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
 * Under the launcher of step 15 (docs/linux-player-update-design.md) it also runs the updater
 * (updater.ts): the trial of a new release, the download and the schedule, or repair mode. A
 * supervisor started without the launcher runs as before.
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
import { aliveRoute, AliveTracker, type AliveReport } from './alive.ts';
import { assetRoutes } from './asset-routes.ts';
import { loadConfig, type SupervisorConfig } from './config.ts';
import { MEDIA_DIR_NAME, MediaDirectory } from './file-asset-store.ts';
import { FileStateStore, STATE_DIR_NAME } from './file-state-store.ts';
import { EventLog } from './event-log.ts';
import { createLog } from './log.ts';
import { commandAction } from './restart-command.ts';
import { startSupervisorServer } from './server.ts';
import { stateResetRoute, stateRoutes } from './state-routes.ts';
import { updateStatusRoute, type UpdateStatusSource } from './update-status.ts';
import { UPDATE_LOG_NAME } from './update/download.ts';
import { unreadableRecords } from './update/schedule.ts';
import { removeStateCopy, type TrialJudge } from './update/trial.ts';
import {
  copyLastResultToLog,
  createJudge,
  HOLDING_PAGE,
  ladderSettingsOf,
  readFileBase,
  readLastResult,
  readReleaseVersion,
  readUpdateEnvironment,
  releaseDirOf,
  releaseSequenceOf,
  restartForJudge,
  settleCopyAtStart,
  startRepair,
  startUpdates,
  trialBaseline,
  updaterModeOf,
  type Recorder,
  type RunningRepair,
  type RunningUpdates,
} from './updater.ts';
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

  // The updater (updater.ts): its settings from the launcher, its own log, update.log.
  const update = readUpdateEnvironment(process.env);
  const updateLog = new EventLog(config.logDir, { log, name: UPDATE_LOG_NAME });
  const record: Recorder = (event, fields = {}) => {
    log(event, fields);
    updateLog.append(event, fields).catch(() => undefined);
  };
  const settings = update.kind === 'on' ? update.settings : null;
  if (update.kind === 'off') {
    log('update_off', { reason: update.reason, setting: update.name ?? null });
  }
  const releaseDir = releaseDirOf(config.bundleDir);
  const fileBase = settings === null ? null : await readFileBase(releaseDir);
  if (settings !== null && fileBase === null) record('update_off', { reason: 'no_release_config' });
  // The status route's facts; and, once the port is held, the launcher's last result is copied
  // into update.log, once per result (design 7.4).
  const copyLastResult = async () => {
    if (settings === null) return;
    await copyLastResultToLog({ updateDir: settings.updateDir, logDir: config.logDir, record });
  };
  const statusOf = async (
    progress: UpdateStatusSource['progress'],
  ): Promise<UpdateStatusSource> => ({
    updater: updaterModeOf(update, fileBase),
    release: {
      sequence: settings?.release?.sequence ?? null,
      version: settings === null ? null : await readReleaseVersion(releaseDir, settings.release),
    },
    readLast: async () => (settings === null ? null : readLastResult(settings.updateDir)),
    progress,
  });

  if (settings?.repair === true) {
    // Repair mode: a holding page, no state store, no media, no watchdog. The status route still
    // answers, for a person on the device.
    let repairing: RunningRepair | null = null;
    const holding = await startSupervisorServer({
      host: config.host,
      port: config.port,
      bundleDir: config.bundleDir,
      log,
      page: HOLDING_PAGE,
      routes: [updateStatusRoute(await statusOf(() => repairing?.status() ?? null))],
    });
    await copyLastResult();
    const repair = startRepair({
      settings,
      fileBase,
      mediaReserveBytes: config.mediaReserveBytes,
      record,
    });
    repairing = repair;
    let leaving = false;
    const leave = (signal: string) => {
      if (leaving) return;
      leaving = true;
      log('stopping', { signal });
      void repair
        .stop()
        .then(() => holding.close())
        .then(() => withinWait(updateLog.close()))
        .then(() => log('stopped'));
    };
    stopNow = leave;
    if (asked !== null) leave(asked);
    // The request is written: the launcher starts the repaired release when this one ends.
    if (await repair.done) leave('repair');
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

  // A supervisor on trial, or restored after one, restarts the browser before its watchdog
  // starts, and until that has settled answers /local/ (but the health answer) 503 (S3).
  const judged = settings !== null && settings.judge !== 'none';
  let starting = judged;
  let judge: TrialJudge | null = null;
  // The downloader and the schedule, once they run (below); the status route asks them.
  let updates: RunningUpdates | null = null;

  // The page's alive reports, in memory only; the watchdog hears of each from the tracker once it
  // runs (below), and a judge of each counted one.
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
      aliveRoute(alive, log, {
        sequence: releaseSequenceOf(process.env),
        onReport: (report: AliveReport) => judge?.report(report),
      }),
      updateStatusRoute(await statusOf(() => updates?.status() ?? null)),
    ],
    alive,
    starting: () => starting,
  });

  // The records the store cannot read are logged by name as it opens: collected for the trial's
  // rule 1 and the request of step S1.
  const unreadable = unreadableRecords(log);
  const stateDir = join(config.dataDir, STATE_DIR_NAME);
  // One action for the browser restart, shared with the watchdog: the restart of S3 runs before
  // the watchdog starts, so it is not in the ladder's count and the start grace covers it, and a
  // second ask while one runs is refused as busy.
  const restartBrowser =
    config.restartBrowserCommand && commandAction(config.restartBrowserCommand);
  let stateOpen: FileStateStore | null = null;
  let state: FileStateStore;
  // Everything from here to the watchdog: a failure closes the server and the store and ends the
  // start, so the launcher sees the process end. A supervisor left listening with its gate closed
  // and no watchdog would answer the launcher's health check and show a dead screen.
  try {
    await copyLastResult();
    state = await FileStateStore.open(stateDir, { log: unreadable.log });
    stateOpen = state;

    if (settings !== null) {
      // Before the page can read the state: a registration a failed trial lost is put back first.
      const copied =
        settings.judge === 'trial'
          ? null
          : await settleCopyAtStart({ settings, stateDir, store: state, record });
      if (judged) {
        judge = createJudge({
          settings,
          baseline: settings.judge === 'trial' ? await trialBaseline(settings.updateDir) : copied,
          store: state,
          unreadable: unreadable.names(),
          releaseDir,
          fileBase,
          record,
        });
        if (!(await judge.start()) && settings.judge === 'trial') {
          // Rule 1 failed: the trial exits at once, before it writes anything (design 7.1).
          const refused = new Error('the trial failed its state rule');
          openFailed(refused);
          mediaFailed(refused);
          await running.close().catch(() => undefined);
          await state.close().catch(() => undefined);
          await withinWait(updateLog.close());
          process.exitCode = 1;
          return;
        }
      }
    }
    opened(state);
    log('state_opened');
    const mediaDirectory = await MediaDirectory.open(join(config.dataDir, MEDIA_DIR_NAME), {
      log,
      reserveBytes: config.mediaReserveBytes,
    });
    mediaOpened(mediaDirectory);
    log('media_opened');

    if (judged) {
      // On a device the command only touches a file and returns at once; a path unit restarts the
      // browser after it. So the gate lasts milliseconds, and the guard against the old page's
      // reports is the sequence check of the alive route (409), not the gate.
      if (!(await restartForJudge(restartBrowser, record))) judge?.restartFailed();
      starting = false;
    }
  } catch (error) {
    openFailed(error);
    mediaFailed(error);
    judge?.stop();
    await running.close().catch(() => undefined);
    await stateOpen?.close().catch(() => undefined);
    await withinWait(updateLog.close());
    throw error;
  }

  // The watchdog starts last: the browser's grace before its first report counts from here.
  // Each event goes to the journal and to the persistent log; neither can stop the watchdog.
  const eventLog = new EventLog(config.logDir, { log });
  const watchdogRecord: WatchdogRecorder = (event, fields) => {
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
    judge?.stop();
    const updatesStopped = updates?.stop() ?? Promise.resolve();
    // Open requests finish first, and with them the writes they asked for.
    Promise.resolve()
      .then(() => running.close())
      .then(() => state.close())
      .then(() => opening)
      .then(() => watchdog?.settled())
      .then(() => updatesStopped)
      // Bounded like the watchdog's own steps: a log stuck on a stalled partition does not keep
      // the process from writing `stopped` and exiting.
      .then(() => withinWait(Promise.all([eventLog.close(), updateLog.close()])))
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
    restartBrowser,
    restartDevice: config.restartDeviceCommand && commandAction(config.restartDeviceCommand),
    record: watchdogRecord,
    // A judged run: the start grace covers the trial's whole healthy window (design 7.4).
    settings: ladderSettingsOf(settings),
  }).then((opened) => {
    watchdog = opened;
    if (stopping) {
      opened.stop();
      return;
    }
    alive.onReport(() => opened.report());
    opened.start();
  });

  // The download and the schedule: once this supervisor's own verdict is written when it is
  // judged, so a trial never asks for another, and a key set's longer trial is not cut by the
  // first check. A trial starts them only on a written `confirmed`: any other result, or a
  // verdict no write took, ends with the launcher stopping it. A restored release starts them
  // after its written verdict, whatever the result: it is the release that runs on.
  const startDownloads = async () => {
    const written = judge?.written() ?? null;
    if (judge !== null && written === null) return;
    if (settings?.judge === 'trial' && written?.result !== 'confirmed') return;
    if (settings?.judge === 'trial') {
      // A confirmed trial removes its copy of the state (design 7.1).
      await removeStateCopy(stateDir).then(
        () => record('update_state_copy_removed', { reason: 'confirmed' }),
        (error: unknown) =>
          record('update_state_copy_failed', {
            step: 'remove',
            error: error instanceof Error ? error.name : 'unknown',
          }),
      );
    }
    if (stopping || settings === null || fileBase === null) return;
    updates = startUpdates({
      settings,
      fileBase,
      mediaReserveBytes: config.mediaReserveBytes,
      store: state,
      unreadable: () => unreadable.names(),
      alive,
      stateDir,
      // Step S1 has closed the store: the launcher reads the request once this process ends.
      exit: () => stop('update'),
      record,
    });
  };

  // Installed once `opening` exists, which the stop waits for. A signal remembered during start
  // stops now: the watchdog, still opening, is stopped as it opens (above).
  stopNow = stop;
  if (asked !== null) stop(asked);
  if (judge === null) void startDownloads();
  else void judge.done().then(startDownloads);
  await opening;
}

main().catch((error: unknown) => {
  // The system error code (EADDRINUSE, EACCES) says what to fix; a message could hold a path.
  const code =
    error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;
  log('start_failed', { error: error instanceof Error ? error.name : 'unknown', code });
  process.exitCode = 1;
  // What the start opened is closed. A request still on its way (the judge's first pointer
  // request) would keep the process for up to its deadline: the launcher must see an end now.
  setTimeout(() => process.exit(), WAIT_MS).unref();
});
