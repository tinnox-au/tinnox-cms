/**
 * The device's player supervisor (docs/linux-player-build-plan.md, sections 2.2 and 2.3).
 *
 * A Node service on the device that listens on 127.0.0.1 only and serves, on one origin, the
 * player bundle and its own interface under /local/: the health answer, the state interface over
 * the state file (step 7), the asset interface over the media files (step 8), the page's alive
 * report (step 9) and what was closed on its maps at the server's last answer (CMS-168). Beside them runs the watchdog (step 12, watchdog.ts), which restarts the
 * browser, and then the device, when the page's reports stop, and writes each event to the
 * persistent log.
 *
 * Under the launcher of step 15 (docs/linux-player-update-design.md) it also runs the updater
 * (updater.ts): the trial of a new release, the download and the schedule, or repair mode. A
 * supervisor started without the launcher runs as before.
 *
 * Web pages on screens (CMS-18, src/web/): the routes of the web window under /local/web/, and
 * the three things this file ties to it. Every browser restart the supervisor orders (the
 * watchdog's, the updater's) stops the web window first. A change of the registration stops it
 * too, and on an image with frame mode restarts the browser, so that nothing a page of one
 * organisation left in the kiosk profile meets the next one's
 * (docs/portal-v2/stage-c-web-pages.md, section 3.1). And the window is stopped when the
 * supervisor starts and when it stops.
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
import { closuresRoutes } from './closures-routes.ts';
import { loadConfig, type SupervisorConfig } from './config.ts';
import { MEDIA_DIR_NAME, MediaDirectory } from './file-asset-store.ts';
import { FileStateStore, STATE_DIR_NAME } from './file-state-store.ts';
import { EventLog } from './event-log.ts';
import { createLog } from './log.ts';
import { commandAction } from './restart-command.ts';
import { startSupervisorServer } from './server.ts';
import { stateResetRoute, stateRoutes, type RegistrationListener } from './state-routes.ts';
import { updateStatusRoute, type UpdateStatusSource } from './update-status.ts';
import { UPDATE_LOG_NAME } from './update/download.ts';
import { fetcherRoute, routeThroughFetcher } from './update/http.ts';
import {
  loadImageFeatures,
  NO_IMAGE_FEATURES,
  type ImageFeatures,
} from './update/image-features.ts';
import { HOLDING_PAGE, startRepair, type RunningRepair } from './update/repair.ts';
import { removeStateCopy, type TrialJudge } from './update/trial.ts';
import {
  baselineOfTrial,
  copyLastResultToLog,
  createJudge,
  keepFreeBytesOf,
  ladderSettingsOf,
  readFileBase,
  readLastResult,
  readReleaseVersion,
  readUpdateEnvironment,
  releaseDirOf,
  releaseSequenceOf,
  restartForJudge,
  settleCopyAtStart,
  startUpdates,
  updaterModeOf,
  type Recorder,
  type RunningUpdates,
  type UpdateSettings,
} from './updater.ts';
import { WAIT_MS, Watchdog, type RestartAction, type WatchdogRecorder } from './watchdog.ts';
import { FileLadderStore, LADDER_DIR_NAME } from './watchdog-store.ts';
import { assembleWebWindow } from './web/assemble.ts';
import { webRoutes } from './web/web-routes.ts';
import type { WebWindow } from './web/web-window.ts';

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

/**
 * The stop the signals call. The handlers are installed at once: until a process has one, a
 * SIGTERM or SIGINT kills it at once, in the middle of opening the stores. A signal that comes
 * before there is anything to stop is remembered and acted on when `install` gives the stop.
 */
function listenForSignals(): { install(stop: (signal: string) => void): void } {
  let stopNow: ((signal: string) => void) | null = null;
  let asked: string | null = null;
  const onSignal = (signal: string) => {
    if (stopNow) stopNow(signal);
    else asked ??= signal;
  };
  process.on('SIGTERM', () => onSignal('SIGTERM'));
  process.on('SIGINT', () => onSignal('SIGINT'));
  process.send?.('signal_handlers_ready');
  return {
    install: (stop) => {
      stopNow = stop;
      if (asked !== null) stop(asked);
    },
  };
}

type Signals = ReturnType<typeof listenForSignals>;

/** What every mode of the supervisor shares once its configuration is read. */
interface Started {
  readonly config: SupervisorConfig;
  readonly settings: UpdateSettings | null;
  readonly releaseDir: string;
  readonly fileBase: string | null;
  /** What the image has, read once for this run (design 17.4); no feature without the launcher. */
  readonly imageFeatures: ImageFeatures;
  /** The journal and update.log. */
  readonly record: Recorder;
  readonly updateLog: EventLog;
  readonly signals: Signals;
  /** Copies the launcher's last result into update.log, once per result (design 7.4). */
  copyLastResult(): Promise<void>;
  /** The status route's facts, with the progress of whatever runs. */
  statusOf(progress: UpdateStatusSource['progress']): Promise<UpdateStatusSource>;
}

/**
 * Repair mode (src/update/repair.ts): a holding page, no state store, no media, no watchdog. The
 * status route still answers, for a person on the device. Resolves once the request is written
 * and the stop is under way, or when repair is held for good or stopped.
 */
async function runRepair(started: Started, settings: UpdateSettings): Promise<void> {
  const { config, record, updateLog } = started;
  let repairing: RunningRepair | null = null;
  const holding = await startSupervisorServer({
    host: config.host,
    port: config.port,
    bundleDir: config.bundleDir,
    log,
    page: HOLDING_PAGE,
    routes: [
      updateStatusRoute(
        await started.statusOf(() =>
          repairing === null ? null : { ...repairing.status(), schedule: null },
        ),
      ),
    ],
  });
  await started.copyLastResult();
  const repair = startRepair({
    settings,
    fileBase: started.fileBase,
    keepFreeBytes: keepFreeBytesOf(config.mediaReserveBytes),
    imageFeatures: started.imageFeatures,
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
      .then(
        () => log('stopped'),
        (error: unknown) => {
          log('stop_failed', { error: error instanceof Error ? error.name : 'unknown' });
          process.exitCode = 1;
        },
      );
  };
  started.signals.install(leave);
  // The request is written: the launcher starts the repaired release when this one ends.
  if (await repair.done) leave('repair');
}

/** What the routes and the stop read of a start that is still under way. */
interface Live {
  /** The start gate of S3: /local/ (but the health answer) answers 503 while it is true. */
  starting: boolean;
  /** The judge of a trial or of a restored release, once the store is open. */
  judge: TrialJudge | null;
  /** The downloader and the schedule, once they run. */
  updates: RunningUpdates | null;
}

/** The state store and the media directory as promises: the routes wait for them. */
interface Stores {
  readonly store: Promise<FileStateStore>;
  readonly media: Promise<MediaDirectory>;
  opened(store: FileStateStore): void;
  mediaOpened(media: MediaDirectory): void;
  /** Both failed: a request that waits is answered, and no later one waits. */
  failed(error: unknown): void;
}

function pendingStores(): Stores {
  let opened: (store: FileStateStore) => void = () => undefined;
  let openFailed: (error: unknown) => void = () => undefined;
  const store = new Promise<FileStateStore>((resolve, reject) => {
    opened = resolve;
    openFailed = reject;
  });
  // A failure is handled by the caller; this keeps a request that never came from leaving it
  // unhandled.
  store.catch(() => undefined);
  let mediaOpened: (media: MediaDirectory) => void = () => undefined;
  let mediaFailed: (error: unknown) => void = () => undefined;
  const media = new Promise<MediaDirectory>((resolve, reject) => {
    mediaOpened = resolve;
    mediaFailed = reject;
  });
  media.catch(() => undefined);
  return {
    store,
    media,
    opened,
    mediaOpened,
    failed: (error) => {
      openFailed(error);
      mediaFailed(error);
    },
  };
}

/** A trial whose verdict was settled as the store opened: the process ends at once. */
const TRIAL_ENDED = Symbol('the trial ended as the store opened');

/**
 * Opens the state and the media behind the listening server, and judges the start when the
 * launcher asked for it: a registration a failed trial lost is put back, the judge starts (rule
 * 1), and the browser restart of S3 is ordered before the gate opens. Returns the open state
 * store; TRIAL_ENDED when a trial's verdict was settled at once (rule 1 failed, or it has no
 * baseline): everything is closed then, and the caller ends the process. A failure closes the
 * server and the store and is thrown on, so the launcher sees the process end: a supervisor left
 * listening with its gate closed and no watchdog would answer the launcher's health check and
 * show a dead screen.
 */
async function openBehindServer(parts: {
  readonly started: Started;
  readonly live: Live;
  readonly stores: Stores;
  readonly stateDir: string;
  readonly server: { close(): Promise<void> };
  readonly restartBrowser: RestartAction | null;
}): Promise<FileStateStore | typeof TRIAL_ENDED> {
  const { started, live, stores, stateDir, server } = parts;
  const { config, settings, record, updateLog } = started;
  let state: FileStateStore | null = null;
  const closeAll = async () => {
    live.judge?.stop();
    await server.close().catch(() => undefined);
    await state?.close().catch(() => undefined);
    await withinWait(updateLog.close());
  };
  try {
    await started.copyLastResult();
    // The store keeps the names of the records it could not read (unreadableAtOpen): the trial's
    // rule 1 and the request of step S1 ask it for them.
    state = await FileStateStore.open(stateDir, { log });
    const judged = settings !== null && settings.judge !== 'none';
    if (settings !== null) {
      // Before the page can read the state: a registration a failed trial lost is put back first.
      const copied =
        settings.judge === 'trial'
          ? null
          : await settleCopyAtStart({ settings, stateDir, store: state, record });
      if (judged) {
        live.judge = createJudge({
          settings,
          baseline: settings.judge === 'trial' ? await baselineOfTrial(settings.updateDir) : copied,
          store: state,
          releaseDir: started.releaseDir,
          fileBase: started.fileBase,
          record,
        });
        if (!(await live.judge.start()) && settings.judge === 'trial') {
          // The verdict is settled: the trial exits at once, before it writes anything (7.1).
          stores.failed(new Error('the trial ended as the store opened'));
          await closeAll();
          return TRIAL_ENDED;
        }
      }
    }
    stores.opened(state);
    log('state_opened');
    const mediaDirectory = await MediaDirectory.open(join(config.dataDir, MEDIA_DIR_NAME), {
      log,
      reserveBytes: config.mediaReserveBytes,
    });
    stores.mediaOpened(mediaDirectory);
    log('media_opened');

    if (judged) {
      // On a device the command only touches a file and returns at once; a path unit restarts the
      // browser after it. So the gate lasts milliseconds, and the guard against the old page's
      // reports is the sequence check of the alive route (409), not the gate.
      if (!(await restartForJudge(parts.restartBrowser, record))) live.judge?.restartFailed();
      live.starting = false;
    }
    return state;
  } catch (error) {
    stores.failed(error);
    await closeAll();
    throw error;
  }
}

/**
 * Starts the download and the schedule: once this supervisor's own verdict is written when it is
 * judged, so a trial never asks for another, and a key set's longer trial is not cut by the first
 * check. A trial starts them only on a written `confirmed`: any other result, or a verdict no
 * write took, ends with the launcher stopping it. A restored release starts them after its
 * written verdict, whatever the result: it is the release that runs on. Null when they are not
 * started.
 */
async function startDownloads(parts: {
  readonly started: Started;
  readonly judge: TrialJudge | null;
  readonly state: FileStateStore;
  readonly stateDir: string;
  readonly alive: AliveTracker;
  readonly stopping: () => boolean;
  /** Step S1 has closed the store: the launcher reads the request once this process ends. */
  readonly exit: () => void;
}): Promise<RunningUpdates | null> {
  const { started, judge, stateDir } = parts;
  const { settings, fileBase, record } = started;
  const written = judge?.written() ?? null;
  if (judge !== null && written === null) return null;
  if (settings?.judge === 'trial' && written?.result !== 'confirmed') return null;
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
  if (parts.stopping() || settings === null || fileBase === null) return null;
  return startUpdates({
    settings,
    fileBase,
    imageFeatures: started.imageFeatures,
    mediaReserveBytes: started.config.mediaReserveBytes,
    store: parts.state,
    alive: parts.alive,
    stateDir,
    exit: parts.exit,
    record,
  });
}

async function main(): Promise<void> {
  const signals = listenForSignals();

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
  // On an image with a fetcher the unit drops every packet that is not loopback: every request of
  // the updater goes through the fetcher's socket from here on (design section 15).
  routeThroughFetcher(config.fetcherSocket);
  if (settings !== null)
    log('update_network', { through: fetcherRoute() === null ? 'own' : 'fetcher' });
  const releaseDir = releaseDirOf(config.bundleDir);
  const fileBase = settings === null ? null : await readFileBase(releaseDir);
  if (settings !== null && fileBase === null) record('update_off', { reason: 'no_release_config' });
  // What the image has (design 17.4): its file beside the trust directory, or for an image
  // without one exactly the fetcher when its socket is set. Read once, before any download.
  const imageFeatures =
    settings === null
      ? NO_IMAGE_FEATURES
      : await loadImageFeatures({
          trustDir: settings.trustDir,
          fetcherSocket: config.fetcherSocket !== null,
        });
  if (settings !== null) {
    // The journal at every start; update.log too only for a file that is there and cannot be
    // used, so an ordinary start adds no synced line (17.6).
    (imageFeatures.fault === null ? log : record)('update_image_features', {
      source: imageFeatures.source,
      count: imageFeatures.names.length,
      fault: imageFeatures.fault,
    });
  }
  const started: Started = {
    config,
    settings,
    releaseDir,
    fileBase,
    imageFeatures,
    record,
    updateLog,
    signals,
    copyLastResult: async () => {
      if (settings === null) return;
      await copyLastResultToLog({ updateDir: settings.updateDir, logDir: config.logDir, record });
    },
    statusOf: async (progress) => ({
      updater: updaterModeOf(update, fileBase),
      release: {
        sequence: settings?.release?.sequence ?? null,
        version: settings === null ? null : await readReleaseVersion(releaseDir, settings.release),
      },
      readLast: async () => (settings === null ? null : readLastResult(settings.updateDir)),
      progress,
    }),
  };

  if (settings?.repair === true) {
    await runRepair(started, settings);
    return;
  }

  // The routes get the stores as promises: they are opened only once the port is held (see the
  // top of this file), and a request that arrives before then waits for them.
  const stores = pendingStores();
  // A supervisor on trial, or restored after one, restarts the browser before its watchdog
  // starts, and until that has settled answers /local/ (but the health answer) 503 (S3).
  const live: Live = {
    starting: settings !== null && settings.judge !== 'none',
    judge: null,
    updates: null,
  };

  // The page's alive reports, in memory only; the watchdog hears of each from the tracker once it
  // runs (below), and a judge of each counted one.
  const alive = new AliveTracker();
  let web: WebWindow;
  try {
    web = await assembleWebWindow({
      config: config.web,
      imageFeatures: imageFeatures.names,
      trustDir: settings?.trustDir ?? null,
      bundleDir: config.bundleDir,
      dataDir: config.dataDir,
      alive,
      elapsed: () => performance.now(),
      log,
      triggerOf: commandAction,
    });
  } catch (error) {
    // Its own messages name a variable, never a value; a system error gives its code only.
    const code =
      error instanceof Error && 'code' in error && typeof error.code === 'string'
        ? error.code
        : null;
    log('start_refused', {
      reason: code ?? (error instanceof Error ? error.message : 'unknown'),
      part: 'web',
    });
    process.exitCode = 1;
    return;
  }
  // One action for the browser restart, shared by the watchdog, the updater's restart of S3
  // (which runs before the watchdog starts, so it is not in the ladder's count and the start
  // grace covers it) and a change of the registration: a second ask while one runs is refused as
  // busy. Each one stops the web window first, whatever becomes of the command.
  const restartCommand =
    config.restartBrowserCommand && commandAction(config.restartBrowserCommand);
  const restartBrowser: RestartAction | null =
    restartCommand &&
    (() => {
      void web.stopAll('browser_restart');
      return restartCommand();
    });
  // The registration went or was replaced by another: the web window stops, and where the kiosk
  // browser may hold a framed page's cookies and storage (an image with frame mode) it restarts,
  // which empties its profile. A first pairing, with no registration before it, restarts nothing:
  // no page was shown to leave anything.
  const onRegistration: RegistrationListener = (before, after) => {
    if (before?.registrationId === after?.registrationId) return;
    void web.stopAll('registration');
    if (before === null || !web.features.frame) return;
    if (restartBrowser === null) {
      log('web_registration_restart', { action: 'off' });
      return;
    }
    restartBrowser().then(
      () => log('web_registration_restart', { action: 'on' }),
      (error: unknown) => {
        const reason =
          typeof error === 'object' && error !== null && 'reason' in error ? error.reason : null;
        log('web_registration_restart_failed', {
          reason: typeof reason === 'string' ? reason : 'unknown',
        });
      },
    );
  };
  const running = await startSupervisorServer({
    host: config.host,
    port: config.port,
    bundleDir: config.bundleDir,
    log,
    routes: [
      ...stateRoutes(stores.store, onRegistration),
      stateResetRoute(stores.store, onRegistration),
      ...closuresRoutes(stores.store),
      ...webRoutes(web),
      ...assetRoutes(stores.media),
      aliveRoute(alive, log, {
        sequence: releaseSequenceOf(process.env),
        onReport: (report: AliveReport) => live.judge?.report(report),
      }),
      updateStatusRoute(await started.statusOf(() => live.updates?.status() ?? null)),
    ],
    alive,
    starting: () => live.starting,
  });

  const stateDir = join(config.dataDir, STATE_DIR_NAME);
  // Whatever window an earlier run left is stopped now, and the lease's tick starts.
  web.start();
  const opened = await openBehindServer({
    started,
    live,
    stores,
    stateDir,
    server: running,
    restartBrowser,
  });
  if (opened === TRIAL_ENDED) {
    await withinWait(web.stop());
    process.exitCode = 1;
    return;
  }
  const state = opened;
  const { judge } = live;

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
    // No page outlives the supervisor that showed it: bounded, and root's lease ends it anyway.
    const webStopped = withinWait(web.stop());
    const updatesStopped = live.updates?.stop() ?? Promise.resolve();
    // Open requests finish first, and with them the writes they asked for.
    Promise.resolve()
      .then(() => running.close())
      .then(() => state.close())
      .then(() => opening)
      .then(() => watchdog?.settled())
      .then(() => webStopped)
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
    touchImage: web.features.touch,
    // A judged run: the start grace covers the trial's whole healthy window (design 7.4).
    settings: ladderSettingsOf(settings),
  }).then((opened) => {
    watchdog = opened;
    if (stopping) {
      opened.stop();
      return;
    }
    alive.onReport((page) => opened.report(page));
    opened.start();
  });

  // Installed once `opening` exists, which the stop waits for. A signal remembered during start
  // stops now: the watchdog, still opening, is stopped as it opens (above).
  signals.install(stop);
  // The updater starts beside the supervisor, not as part of it: a fault in its start is logged
  // and the supervisor runs on without updates. Left unhandled it would end the process, and
  // the launcher counts that end toward a demotion of a release that plays well.
  void (judge === null ? Promise.resolve() : judge.done())
    .then(() =>
      startDownloads({
        started,
        judge,
        state,
        stateDir,
        alive,
        stopping: () => stopping,
        exit: () => stop('update'),
      }),
    )
    .then(
      (updates) => {
        live.updates = updates;
        // A stop that came while they started: they are stopped as they start.
        if (stopping) void updates?.stop();
      },
      (error: unknown) => {
        record('update_start_failed', { error: error instanceof Error ? error.name : 'unknown' });
      },
    );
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
