// The updater's wiring (docs/linux-player-update-design.md, sections 2, 5 to 8): what main.ts
// starts beside the server, the stores and the watchdog when the launcher started this
// supervisor.
//
// The settings. The launcher hands every fact of the image over in the child's environment
// (src/launcher/child.ts): the release (TINNOX_RELEASE_ID, _SEQUENCE, _MANIFEST_HASH) and
// TINNOX_UPDATE_*. The file host's base URL is the release's own, in supervisor/release-config.json
// beside its main.js (src/update/release-config.ts), found as `<bundle dir>/../supervisor/`. A
// supervisor started without the launcher (today's unit, `npm start`) has no TINNOX_UPDATE_*
// setting, and one run from its source has no release-config.json: the updater is off, says so
// once in the log, and the supervisor runs as before. A setting the launcher would never give
// turns it off the same way, naming the setting.
//
// What runs:
//   - a judge (trial or restored): the start gate and the browser restart of S3, the trial's rules
//     and its verdict (src/update/trial.ts);
//   - the downloader and the schedule (src/update/download.ts, schedule.ts), once this
//     supervisor's own verdict is written when it is judged: a key set may lengthen a trial past
//     the first check, and a supervisor being judged does not ask for another trial;
//   - repair mode (TINNOX_UPDATE_REPAIR=1, design section 2 "Repair"): no state store, a holding
//     page, the repair target fetched with no token, staged, asked for, and the process exits.
//     A target the download refuses or rejects gives way to the next confirmed release of the
//     marks (design 13), highest first.
//
// And in every mode, the status route's facts (src/update-status.ts): the running release, the
// launcher's last result, and what the downloader and the schedule say. At its start the
// supervisor copies the launcher's last result into update.log, once per result (design 7.4).
import { isAbsolute, join, normalize } from 'node:path';
import { readFile, rename, writeFile } from 'node:fs/promises';
import type { UpdaterMode } from '@tinnox/player-state/update-route';
import { performance } from 'node:perf_hooks';
import type { AliveTracker } from './alive.ts';
import { readStateCopy, type FileStateStore } from './file-state-store.ts';
import type { LogFields } from './log.ts';
import { STATE_FILE_MAX_BYTES } from './state-file.ts';
import {
  LADDER_SETTINGS,
  START_GRACE_MS,
  type LadderSettings,
  type RestartAction,
} from './watchdog.ts';
import {
  Downloader,
  HASH_FAILURES_BEFORE_LONG_WAIT,
  RETRY_MAX_MS,
  RUNNING_STATE,
} from './update/download.ts';
import { readTrialBaseline, type TrialBaseline } from './update/baseline.ts';
import { systemClock, type UpdateClock } from './update/clock.ts';
import { writeRequest, writeVerdict } from './update/notes.ts';
import { KEYSET_FILE, loadTrust, TRIAL_LIMITS } from './update/keyset.ts';
import { fetchPointer, type PointerResult } from './update/pointer.ts';
import { readReleaseConfig, RELEASE_CONFIG_FILE } from './update/release-config.ts';
import {
  ENVIRONMENT,
  maxSignedFileBytes,
  PRODUCT,
  readBoundedFile,
  readUnsignedRelease,
  RELEASE_FILE,
  RELEASE_KIND,
  SUPERVISOR_ENTRY,
} from './update/release.ts';
import {
  requestTrial,
  UpdateSchedule,
  type ScheduleTimes,
  type TrialStateStore,
  type TrustedTime,
} from './update/schedule.ts';
import { readMarks, readSelection } from './update/selection-files.ts';
import {
  FACTORY,
  repairTarget,
  sameKey,
  type LastResult,
  type ReleaseKey,
  type Selection,
  type TrialRules,
} from './update/selection.ts';
import { UPDATE_BUDGET_BYTES } from './update/stage.ts';
import { baselineOfCopy, settleStateCopy, TrialJudge, verifyFileHost } from './update/trial.ts';
import type { UpdateProgress } from './update-status.ts';

// ---------------------------------------------------------------------------------------------
// The settings.

export type JudgeSetting = 'none' | 'trial' | 'restored';

export interface UpdateSettings {
  /** TINNOX_RELEASE_ID: the release directory's name, or `factory`. */
  readonly releaseId: string;
  /** Its sequence and manifest hash; null when the launcher could not read them (factory). */
  readonly release: ReleaseKey | null;
  readonly updateDir: string;
  readonly releasesDir: string;
  readonly trustDir: string;
  readonly product: string;
  /** The device's environment: the API origin. */
  readonly environment: string;
  readonly judge: JudgeSetting;
  /** For a trial only. */
  readonly rules: TrialRules | null;
  readonly repair: boolean;
  readonly healthyWithinMs: number;
}

export type UpdateEnvironment =
  | { readonly kind: 'on'; readonly settings: UpdateSettings }
  | { readonly kind: 'off'; readonly reason: 'no_launcher' | 'setting'; readonly name?: string };

/** Every setting the launcher gives; a supervisor with none of them was started without it. */
const LAUNCHER_SETTINGS = [
  'TINNOX_RELEASE_ID',
  'TINNOX_UPDATE_DIR',
  'TINNOX_UPDATE_RELEASES_DIR',
  'TINNOX_UPDATE_TRUST_DIR',
  'TINNOX_UPDATE_PRODUCT',
  'TINNOX_UPDATE_ENVIRONMENT',
  'TINNOX_UPDATE_JUDGE',
  'TINNOX_UPDATE_REPAIR',
  'TINNOX_UPDATE_HEALTHY_WITHIN_MS',
] as const;

const SEQUENCE = /^[1-9][0-9]{0,14}$/;
const MANIFEST_HASH = /^[0-9a-f]{64}$/;
const RELEASE_ID = /^[1-9][0-9]{0,14}-[0-9a-f]{12}$/;
const MILLISECONDS = /^[1-9][0-9]{0,9}$/;

type Env = Readonly<Record<string, string | undefined>>;

/** The release's sequence (TINNOX_RELEASE_SEQUENCE), or null: the alive route's check (alive.ts). */
export function releaseSequenceOf(env: Env): number | null {
  const value = env['TINNOX_RELEASE_SEQUENCE'];
  return value !== undefined && SEQUENCE.test(value) ? Number(value) : null;
}

class SettingRefused extends Error {
  readonly setting: string;
  constructor(setting: string) {
    super(`${setting} is not as the launcher sets it`);
    this.setting = setting;
  }
}

/** Reads the launcher's settings. Names a wrong setting, never its value. */
export function readUpdateEnvironment(env: Env): UpdateEnvironment {
  if (LAUNCHER_SETTINGS.every((name) => env[name] === undefined)) {
    return { kind: 'off', reason: 'no_launcher' };
  }
  const take = (name: string, test: (value: string) => boolean): string => {
    const value = env[name];
    if (value === undefined || !test(value)) throw new SettingRefused(name);
    return value;
  };
  const absolute = (value: string) => isAbsolute(value) && !value.includes('\0');
  try {
    const releaseId = take('TINNOX_RELEASE_ID', (v) => v === FACTORY || RELEASE_ID.test(v));
    const sequence = env['TINNOX_RELEASE_SEQUENCE'];
    const hash = env['TINNOX_RELEASE_MANIFEST_HASH'];
    let release: ReleaseKey | null = null;
    if (sequence !== undefined || hash !== undefined) {
      take('TINNOX_RELEASE_SEQUENCE', (v) => SEQUENCE.test(v));
      take('TINNOX_RELEASE_MANIFEST_HASH', (v) => MANIFEST_HASH.test(v));
      release = { sequence: Number(sequence), manifestHash: hash ?? '' };
    } else if (releaseId !== FACTORY) {
      throw new SettingRefused('TINNOX_RELEASE_SEQUENCE');
    }
    const judge = take('TINNOX_UPDATE_JUDGE', (v) => ['none', 'trial', 'restored'].includes(v));
    const rules =
      judge === 'trial'
        ? take('TINNOX_UPDATE_TRIAL_RULES', (v) => v === 'all' || v === 'state_and_reports')
        : null;
    const settings: UpdateSettings = {
      releaseId,
      release,
      updateDir: normalize(take('TINNOX_UPDATE_DIR', absolute)),
      releasesDir: normalize(take('TINNOX_UPDATE_RELEASES_DIR', absolute)),
      trustDir: normalize(take('TINNOX_UPDATE_TRUST_DIR', absolute)),
      product: take('TINNOX_UPDATE_PRODUCT', (v) => PRODUCT.test(v)),
      environment: take('TINNOX_UPDATE_ENVIRONMENT', (v) => ENVIRONMENT.test(v)),
      judge: judge as JudgeSetting,
      rules: rules as TrialRules | null,
      repair: take('TINNOX_UPDATE_REPAIR', (v) => v === '0' || v === '1') === '1',
      healthyWithinMs: Number(take('TINNOX_UPDATE_HEALTHY_WITHIN_MS', (v) => MILLISECONDS.test(v))),
    };
    if (settings.judge === 'trial' && settings.release === null) {
      throw new SettingRefused('TINNOX_RELEASE_SEQUENCE');
    }
    return { kind: 'on', settings };
  } catch (error) {
    if (error instanceof SettingRefused) {
      return { kind: 'off', reason: 'setting', name: error.setting };
    }
    throw error;
  }
}

/** The release directory: the parent of its bundle (the launcher sets `<release>/bundle`). */
export const releaseDirOf = (bundleDir: string): string => normalize(join(bundleDir, '..'));

/** The file host's base URL from the release's own config file, or null when there is none. */
export async function readFileBase(releaseDir: string): Promise<string | null> {
  const path = join(releaseDir, SUPERVISOR_ENTRY, '..', RELEASE_CONFIG_FILE);
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch {
    return null;
  }
  return readReleaseConfig(bytes);
}

/** The selection the launcher wrote; null when neither generation can be read. */
async function selectionOrNull(updateDir: string): Promise<Selection | null> {
  try {
    return (await readSelection(updateDir)).selection;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// The status route's facts, and the launcher's last result in update.log.

/** What the status route says of the updater (UPDATER_MODES of the shared schema). */
export function updaterModeOf(update: UpdateEnvironment, fileBase: string | null): UpdaterMode {
  if (update.kind === 'off')
    return update.reason === 'no_launcher' ? 'no_launcher' : 'setting_refused';
  if (update.settings.repair) return 'repair';
  return fileBase === null ? 'no_file_host' : 'on';
}

/**
 * The version of the running release, from its own release.json, which the launcher checked
 * before it started this supervisor. Null when it cannot be read or names another sequence.
 */
export async function readReleaseVersion(
  releaseDir: string,
  release: ReleaseKey | null,
): Promise<string | null> {
  if (release === null) return null;
  const read = await readBoundedFile(
    join(releaseDir, RELEASE_FILE),
    maxSignedFileBytes(RELEASE_KIND),
  );
  if (!read.ok) return null;
  const parsed = readUnsignedRelease(read.bytes);
  return parsed.ok && parsed.manifest.sequence === release.sequence
    ? parsed.manifest.version
    : null;
}

/**
 * The launcher's last result (the selection's `last`); null when there is none, or no selection at
 * all (a supervisor started without the launcher). Throws when a selection is there and neither
 * generation reads: the status route then answers 503, and the page keeps its last version string
 * rather than drop the result's letter.
 */
export async function readLastResult(updateDir: string): Promise<LastResult | null> {
  const read = await readSelection(updateDir);
  if (read.selection !== null) return read.selection.last;
  const absent = read.file.kind === 'absent' && (read.previous?.kind ?? 'absent') === 'absent';
  if (absent) return null;
  throw new Error('the selection cannot be read');
}

/**
 * The file beside update.log that names the last result already copied into it, so a supervisor
 * that starts again and again copies each result once. Not stored state (design 7.3): a lost or
 * unreadable file copies the result once more, and nothing else reads it.
 */
export const LAST_COPIED_FILE = 'update-last.json';
const LAST_COPIED_MAX_BYTES = 1024;

/**
 * Copies the launcher's last result into update.log (design 7.4), once per result. A result is
 * told apart from the one before by its code, sequence and reason, and by the release's counts of
 * deferrals, stops and demotions: a second cut-off trial of the same release is a new result.
 * Best effort: a selection or a file that cannot be read or written changes nothing else.
 */
export async function copyLastResultToLog(parts: {
  readonly updateDir: string;
  readonly logDir: string;
  readonly record: Recorder;
}): Promise<void> {
  const selection = await selectionOrNull(parts.updateDir);
  const last = selection?.last ?? null;
  if (selection === null || last === null) return;
  const counts = selection.counts.find((entry) => entry.release.sequence === last.sequence);
  const identity = `${JSON.stringify({
    result: last.result,
    sequence: last.sequence,
    reason: last.reason,
    deferrals: counts?.deferrals ?? 0,
    stops: counts?.stops ?? 0,
    demotions: counts?.demotions ?? 0,
  })}\n`;
  const path = join(parts.logDir, LAST_COPIED_FILE);
  const copied = await readFile(path).then(
    (bytes) => (bytes.length <= LAST_COPIED_MAX_BYTES ? bytes.toString('utf8') : null),
    () => null,
  );
  if (copied === identity) return;
  parts.record('update_last_result', {
    result: last.result,
    sequence: last.sequence,
    reason: last.reason,
  });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, identity, { mode: 0o600 })
    .then(() => rename(temporary, path))
    .catch(() => undefined);
}

/** journald's `SystemKeepFree=256M` (the image's journald.conf.d/50-tinnox-journal.conf). */
export const JOURNAL_KEEP_FREE_BYTES = 256 * 1024 * 1024;
/**
 * The state's room at its largest: the state file, its previous generation, the file a write puts
 * in place and the before-trial copy (a link, which keeps an older inode once the file moves on),
 * each at state-file.ts's limit.
 */
export const STATE_ROOM_BYTES = 4 * STATE_FILE_MAX_BYTES;

/**
 * The room the update must leave free: the media reserve less the update's budget (stage.ts), and
 * never less than journald's keep-free and the state's room, whatever the reserve is set to.
 */
export const keepFreeBytesOf = (mediaReserveBytes: number): number =>
  Math.max(JOURNAL_KEEP_FREE_BYTES + STATE_ROOM_BYTES, mediaReserveBytes - UPDATE_BUDGET_BYTES);

/** One line to the journal and update.log (design 7.4). */
export type Recorder = (event: string, fields?: LogFields) => void;

// ---------------------------------------------------------------------------------------------
// At the start of a judged or normal run.

/**
 * The request's baseline of a trial, from the selection the launcher wrote (it is not in the
 * environment). Null when the trial has none (the lost-marks case) or the selection cannot be read.
 */
export async function trialBaseline(updateDir: string): Promise<TrialBaseline | null> {
  try {
    return readTrialBaseline((await readSelection(updateDir)).selection?.trial?.baseline ?? null);
  } catch {
    return null;
  }
}

/**
 * The copy of the state kept before a trial (S1), for a supervisor that is not itself on trial:
 * removed when it is this release's own confirmed trial's; otherwise its registration is put back
 * when gone or changed. Returns the restored release's baseline: the copy, or null.
 */
export async function settleCopyAtStart(parts: {
  readonly settings: UpdateSettings;
  readonly stateDir: string;
  readonly store: FileStateStore;
  readonly record: Recorder;
}): Promise<TrialBaseline | null> {
  const { settings } = parts;
  const selection = await selectionOrNull(settings.updateDir);
  const last = selection?.last ?? null;
  const confirmed =
    settings.release !== null &&
    last !== null &&
    last.result === 'confirmed' &&
    last.sequence === settings.release.sequence;
  const found = await settleStateCopy({
    stateDir: parts.stateDir,
    store: parts.store,
    readCopy: readStateCopy,
    confirmed,
    log: parts.record,
  });
  return found.kind === 'read' ? baselineOfCopy(found.copy) : null;
}

/** How far the trial's verdict limit lies beyond its healthy window (keyset.ts: 20 s). */
const TRIAL_MARGIN_MS = TRIAL_LIMITS.verdictLimitMs - TRIAL_LIMITS.healthyWithinMs;

/**
 * The watchdog's settings. In a judged run its start grace is at least the trial's healthy window
 * and its margin, so the ladder cannot act inside a trial a key set made longer (design 7.4
 * assumes 100 s, inside the 120 s grace). The same grace follows each browser restart the ladder
 * asks in that run.
 */
export function ladderSettingsOf(settings: UpdateSettings | null): LadderSettings {
  if (settings === null || settings.judge === 'none') return LADDER_SETTINGS;
  return {
    ...LADDER_SETTINGS,
    startGraceMs: Math.max(START_GRACE_MS, settings.healthyWithinMs + TRIAL_MARGIN_MS),
  };
}

/** The browser restart of step S3, with the watchdog's own action: not in its ladder's count. */
export async function restartForJudge(
  restart: RestartAction | null,
  record: Recorder,
): Promise<boolean> {
  if (restart === null) {
    record('update_browser_restart', { action: 'off' });
    return true;
  }
  try {
    await restart();
    record('update_browser_restart', { action: 'on' });
    return true;
  } catch (error) {
    const reason =
      typeof error === 'object' && error !== null && 'reason' in error ? error.reason : null;
    record('update_browser_restart_failed', {
      reason: typeof reason === 'string' ? reason : 'unknown',
    });
    return false;
  }
}

export interface JudgeParts {
  readonly settings: UpdateSettings;
  readonly baseline: TrialBaseline | null;
  readonly store: FileStateStore;
  readonly unreadable: readonly string[];
  readonly releaseDir: string;
  readonly fileBase: string | null;
  readonly record: Recorder;
}

/** The judge of a trial or of a restored release (src/update/trial.ts). */
export function createJudge(parts: JudgeParts): TrialJudge {
  const { settings, store, fileBase } = parts;
  const release = settings.release;
  const kind = settings.judge === 'trial' ? 'trial' : 'restored';
  return new TrialJudge({
    kind,
    rules: settings.rules ?? 'state_and_reports',
    baseline: parts.baseline,
    release: settings.releaseId === FACTORY || release === null ? FACTORY : release,
    store,
    unreadable: parts.unreadable,
    withinMs: settings.healthyWithinMs,
    elapsed: () => performance.now(),
    askPointer: async (): Promise<PointerResult> =>
      fetchPointer({
        apiOrigin: settings.environment,
        token: await store
          .getRegistration()
          .then((registration) => registration?.deviceToken ?? null)
          .catch(() => null),
        product: settings.product,
        clock: systemClock,
      }),
    askFileHost:
      fileBase === null || release === null
        ? null
        : () =>
            verifyFileHost({
              fileBase,
              product: settings.product,
              sequence: release.sequence,
              releaseDir: parts.releaseDir,
            }),
    writeVerdict: (verdict) => writeVerdict(settings.updateDir, verdict),
    log: parts.record,
  });
}

// ---------------------------------------------------------------------------------------------
// The downloader and the schedule.

/**
 * The schedule under the launcher's test limits (the process tests with a browser,
 * src/update/device-update.process.test.ts): the first check 10 s after the start instead of 2
 * minutes, the checks inside the window 5 s apart instead of 15 minutes, and the window read in
 * Australia/Brisbane, whatever zone the host has (a CI runner's is UTC, which never switches).
 * Nothing else changes: the window, the pointer's age, the 20 hours between attempts and the
 * nightly restart hold as on a device.
 *
 * Taken only when the healthy window is shorter than the design's. The launcher gives a shorter
 * one only from TINNOX_LAUNCHER_TEST_LIMITS, which it takes only when the image's roots hold a
 * development root (src/launcher/config.ts), and a key set can only lengthen it (keyset.ts); the
 * image build refuses a development root in a field image. So a field device runs SCHEDULE_TIMES
 * in its own zone.
 */
export const TEST_SCHEDULE = {
  times: { firstCheckMs: 10_000, windowCheckMs: 5_000 },
  zone: 'Australia/Brisbane',
} as const satisfies { readonly times: ScheduleTimes; readonly zone: string };

/** The test schedule when the launcher's test limits are on (TEST_SCHEDULE), otherwise null. */
export const testScheduleOf = (settings: UpdateSettings): typeof TEST_SCHEDULE | null =>
  settings.healthyWithinMs < TRIAL_LIMITS.healthyWithinMs ? TEST_SCHEDULE : null;

export interface UpdatesParts {
  readonly settings: UpdateSettings;
  readonly fileBase: string;
  readonly mediaReserveBytes: number;
  readonly store: FileStateStore & TrialStateStore;
  /** The names of the records the store could not read (unreadableRecords of schedule.ts). */
  readonly unreadable: () => readonly string[];
  readonly alive: AliveTracker;
  readonly stateDir: string;
  /** Ends the process once step S1 has closed the store. */
  readonly exit: () => void;
  readonly record: Recorder;
}

export interface RunningUpdates {
  /** For the status route. */
  status(): UpdateProgress;
  stop(): Promise<void>;
}

/** Starts the downloader and the schedule (piece 6 and 7): the check comes from the schedule. */
export function startUpdates(parts: UpdatesParts): RunningUpdates {
  const { settings, store, record } = parts;
  let schedule: UpdateSchedule | null = null;
  let pointerTime: TrustedTime | null = null;
  const downloader = new Downloader({
    fileBase: parts.fileBase,
    apiOrigin: settings.environment,
    product: settings.product,
    environment: settings.environment,
    trustDir: settings.trustDir,
    updateDir: settings.updateDir,
    releasesDir: settings.releasesDir,
    running: { key: settings.release, state: RUNNING_STATE },
    keepFreeBytes: keepFreeBytesOf(parts.mediaReserveBytes),
    record: (event, fields) => {
      record(event, fields);
      // A release now waits: the schedule places its wake at the window's opening.
      if (event === 'update_staged') void schedule?.replan();
    },
    token: async () => (await store.getRegistration())?.deviceToken ?? null,
  });
  const test = testScheduleOf(settings);
  if (test !== null) record('update_schedule_test');
  schedule = new UpdateSchedule({
    ...(test === null ? {} : { times: test.times, systemZone: () => test.zone }),
    updateDir: settings.updateDir,
    clock: downloader.clock,
    check: async () => {
      const result = await downloader.check();
      if (result.kind !== 'failed' && result.time !== null) pointerTime = result.time;
    },
    facts: () => ({ waiting: downloader.waiting()?.key ?? null, pointer: pointerTime }),
    requestTrial: (release) =>
      requestTrial({
        release,
        store,
        unreadable: parts.unreadable(),
        alive: parts.alive,
        readCopy: readStateCopy,
        stateDir: parts.stateDir,
        updateDir: settings.updateDir,
        exit: parts.exit,
        log: record,
      }),
    log: record,
  });
  schedule.start();
  return {
    status: () => ({
      download: downloader.status(),
      waiting: downloader.waiting(),
      schedule: schedule?.status() ?? null,
    }),
    stop: async () => {
      schedule?.stop();
      await downloader.stop();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Repair mode.

/** The holding page: fixed, small, no script, no request of its own. */
export const HOLDING_PAGE =
  '<!doctype html><html lang="en"><meta charset="utf-8"><title>TINNOX</title><p>This screen is being repaired. It comes back by itself.</p></html>\n';

/**
 * The repair request's baseline. The launcher in repair mode judges a request on the recorded
 * level only and starts the release as current (design 13), never as a trial, so these facts are
 * read by no one: no store was opened.
 */
export const REPAIR_BASELINE: TrialBaseline = {
  registration: { stored: false, id: null },
  publication: { stored: false },
  alive: 'silent',
  unreadable: [],
};

export interface RepairParts {
  readonly settings: UpdateSettings;
  readonly fileBase: string | null;
  readonly mediaReserveBytes: number;
  readonly record: Recorder;
  /** The downloads' clock and the wait before the list is tried again; a test's own. */
  readonly clock?: UpdateClock;
  /** RATE_BYTES_PER_SECOND of download.ts unless a test lifts it. */
  readonly rateBytesPerSecond?: number;
}

/** After every candidate gave way, the list is tried again this long after (design 13). */
export const REPAIR_RETRY_MS = RETRY_MAX_MS;

export interface RunningRepair {
  /**
   * Resolves true once the request is written (the process should exit), false when held for
   * good (nothing to repair, no file host) or stopped.
   */
  readonly done: Promise<boolean>;
  /** For the status route: the download of the repair target, once it has started. */
  status(): UpdateProgress;
  stop(): Promise<void>;
}

/**
 * The releases repair mode tries, in order: the repair target (repairTarget of the selection),
 * then every confirmed release of the marks, highest first (design 13: in repair mode a request
 * for any confirmed release starts it as current). The decide step refuses one marked bad or
 * below the floor.
 */
export async function repairCandidates(updateDir: string): Promise<readonly ReleaseKey[]> {
  const selection = await selectionOrNull(updateDir);
  const marks = await readMarks(updateDir).then(
    (read) => read.marks,
    () => null,
  );
  const target = selection === null ? null : repairTarget(selection);
  const confirmed = [...(marks?.confirmed ?? [])]
    .map((mark) => mark.release)
    .sort((a, b) => b.sequence - a.sequence);
  const candidates: ReleaseKey[] = [];
  for (const key of target === null ? confirmed : [target, ...confirmed]) {
    if (!candidates.some((seen) => sameKey(seen, key))) candidates.push(key);
  }
  return candidates;
}

/**
 * The highest key set version the device holds: the image's or /data/update/keyset.json,
 * whichever loadTrust takes (the downloader's own reading). The launcher keeps no other record of
 * a version, and neither do the selection and the marks. 1 when neither reads.
 */
// shortcut: repair mode offers the key set version the device still holds; with keyset.json lost,
// a release signed by a key only a later set holds is rejected and repair holds, retrying every
// 6 h, until a visit. Keeping the highest version in the marks needs a new launcher.
export async function heldKeySetVersion(settings: UpdateSettings): Promise<number> {
  const trust = await loadTrust({
    trustDir: settings.trustDir,
    dataKeySetPath: join(settings.updateDir, KEYSET_FILE),
  }).catch(() => null);
  return trust?.ok === true ? trust.keySet.version : 1;
}

/**
 * What one candidate's download came to. Besides a refusal and a rejection, two failures give way
 * to the next candidate: `not_found`, the host does not hold its release.json, and
 * `hash_failures`, its files failed their hash as often as the downloader takes before its long
 * wait. Any other failure (the network, a 5xx) is retried by the downloader.
 */
export type RepairOutcome =
  'staged' | 'refused' | 'rejected' | 'not_found' | 'hash_failures' | 'stopped';

/** The outcome a line of the downloader's log settles for its candidate; null for none. */
export function repairOutcomeOf(event: string, fields: LogFields = {}): RepairOutcome | null {
  switch (event) {
    case 'update_staged':
      return 'staged';
    case 'update_refused':
      return 'refused';
    case 'update_rejected':
      return 'rejected';
    case 'update_failed': {
      if (fields['step'] === 'manifest' && fields['reason'] === 'not_found') return 'not_found';
      const hashFailures = fields['hashFailures'];
      return typeof hashFailures === 'number' && hashFailures >= HASH_FAILURES_BEFORE_LONG_WAIT
        ? 'hash_failures'
        : null;
    }
    default:
      return null;
  }
}

/**
 * Fetches the repair target with no token, stages it and asks for it. A target the download
 * refuses (the decide step), rejects (the signature or the key, as when a lost keyset.json held
 * the key that signed it), cannot find, or keeps failing the hash of gives way to the next
 * candidate (repairCandidates, repairOutcomeOf); another failure on the way (the network) is
 * retried by the downloader. When every candidate gave way, the list is read and tried again
 * REPAIR_RETRY_MS later, with a new downloader: the host may hold a release again by then. Held
 * for good, and logged once, when there is no candidate or no file host: the holding page stays,
 * and the launcher's own rules decide what runs next.
 */
export function startRepair(parts: RepairParts): RunningRepair {
  const { settings, record } = parts;
  const clock = parts.clock ?? systemClock;
  let downloader: Downloader | null = null;
  let stopped = false;
  const stopSignal = new AbortController();
  let stop: () => void = () => undefined;
  const stopping = new Promise<RepairOutcome>((resolve) => {
    stop = () => {
      stopSignal.abort();
      resolve('stopped');
    };
  });
  /** The candidate being worked on, and how to settle its outcome. */
  let current: { readonly sequence: number; readonly settle: (o: RepairOutcome) => void } | null =
    null;
  /** One pass over the candidates: true once the request is written, false when none is left. */
  const pass = async (candidates: readonly ReleaseKey[], fileBase: string): Promise<boolean> => {
    // The version the device holds: no newer key set is asked for, as nothing names one.
    const keysetVersion = await heldKeySetVersion(settings);
    const fetching = new Downloader({
      fileBase,
      apiOrigin: settings.environment,
      product: settings.product,
      environment: settings.environment,
      trustDir: settings.trustDir,
      updateDir: settings.updateDir,
      releasesDir: settings.releasesDir,
      running: { key: settings.release, state: RUNNING_STATE },
      keepFreeBytes: keepFreeBytesOf(parts.mediaReserveBytes),
      repairMode: true,
      clock,
      ...(parts.rateBytesPerSecond === undefined
        ? {}
        : { rateBytesPerSecond: parts.rateBytesPerSecond }),
      record: (event, fields) => {
        record(event, fields);
        const outcome = repairOutcomeOf(event, fields);
        if (outcome !== null && current !== null && fields?.['sequence'] === current.sequence) {
          current.settle(outcome);
        }
      },
      // No token: the file host needs none (U4), and repair mode opens no state store.
      token: async () => null,
    });
    downloader = fetching;
    for (const target of candidates) {
      if (stopped) return false;
      // The release this process runs is not fetched again (the downloader has nothing to do).
      if (sameKey(target, settings.release)) continue;
      const outcome = new Promise<RepairOutcome>((resolve) => {
        current = { sequence: target.sequence, settle: resolve };
      });
      record('update_repair_started', { sequence: target.sequence, keysetVersion });
      fetching.offer({ product: settings.product, target, keysetVersion });
      const came = await Promise.race([outcome, stopping]);
      current = null;
      if (came === 'stopped' || stopped) return false;
      if (came === 'staged') {
        const waiting = fetching.waiting();
        if (waiting === null) return false;
        await fetching.stop();
        await writeRequest(settings.updateDir, { release: waiting.key, baseline: REPAIR_BASELINE });
        record('update_repair_requested', { sequence: waiting.key.sequence });
        return true;
      }
      record('update_repair_next', { sequence: target.sequence, outcome: came });
    }
    await fetching.stop();
    return false;
  };
  const run = async (): Promise<boolean> => {
    for (;;) {
      const candidates = await repairCandidates(settings.updateDir);
      if (candidates.length === 0 || parts.fileBase === null) {
        record('update_repair_held', {
          reason: candidates.length === 0 ? 'no_target' : 'no_file_host',
        });
        return false;
      }
      if (await pass(candidates, parts.fileBase)) return true;
      if (stopped) return false;
      record('update_repair_held', { reason: 'no_release_left', retryInMs: REPAIR_RETRY_MS });
      try {
        await clock.sleep(REPAIR_RETRY_MS, stopSignal.signal);
      } catch {
        return false;
      }
      if (stopped) return false;
    }
  };
  const done = run().catch((error: unknown) => {
    record('update_repair_failed', { error: error instanceof Error ? error.name : 'unknown' });
    return false;
  });
  return {
    done,
    status: () => ({
      download: downloader?.status() ?? null,
      waiting: downloader?.waiting() ?? null,
      schedule: null,
    }),
    stop: async () => {
      stopped = true;
      stop();
      await downloader?.stop();
    },
  };
}
