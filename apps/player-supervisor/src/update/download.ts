// The download of a release in the background (docs/linux-player-update-design.md, sections 3.3,
// 4, 5.1 and 5.2): from the pointer (pointer.ts) to a release staged under its final name
// (stage.ts), while the page plays. The switch is the schedule's (schedule.ts); nothing here asks
// the launcher for anything.
//
// One attempt, in order:
//   1. The key set. When the pointer names a higher version than the one held, fetch
//      `<base>/<product>/keyset-<version>`, at most KEYSET_VERSION_STEP above the held one (a
//      device further behind steps through the published sets), accept it under the image's
//      roots (keyset.ts, acceptKeySet) and write `update/keyset.json` atomically. Nothing is
//      installed until the device holds the version the pointer names: the file host alone
//      cannot hold a rotation back.
//   2. `release.json`, into memory (at most 4 KiB + 256 KiB), verified for install (release.ts).
//      A file that fails is `rejected`: nothing is installed (UPD-03, the first case). It must
//      be the release the pointer named, by sequence and manifest hash. When the release already
//      sits under its final name and passes the launcher's check (as prepareTarget judges it,
//      stage.ts), its own `release.json` on the disk is used instead and the host is not asked:
//      a pointer back to a release still installed works while the file host is down or wrong.
//   3. The decide step, on the verified fields: refused when marked bad, below the floor, or with
//      state levels that do not fit both ways against the running release and the recorded level
//      (7.3). The key's limits and `requires` are verifyRelease's. The intact running release is
//      nothing to do. The release the selection names as current (or demoted) while another runs
//      is a repair: its tree was damaged or could not be checked, and it is fetched again.
//   4. The files, one at a time, through stage.ts (D1): continued from the synced checkpoint with
//      `Range`, the body cut off at the declared size, hashed at full length. Then D2 to D7.
//      Free space is checked there too (checkSpace).
//
// The bounds (5.2): at most RATE_BYTES_PER_SECOND per request, so media downloads keep the line;
// no byte for 60 s ends a request, and so does its total deadline, 60 s plus the time its bytes
// take at 16 KiB/s (http.ts); after any failure, try again in 5 minutes, doubling to 6 hours, with
// finished files kept. After the third hash failure of one manifest, every further one waits the
// full 6 hours. A mismatch on a file continued from an earlier part is not counted: that is the
// card, not the host.
//
// The wait belongs to the manifest, not to the job: the downloader remembers the last
// BACKOFF_ENTRIES manifests of this run, with their failures. A job for a manifest it worked on
// before, while another target came between, counts one more failure and waits as a retry would
// (unless the release is already installed under its final name). An API that flips between two
// targets therefore does not fetch a whole release again every hour.
//
// A 404 from the pointer route (no updates offered) clears the waiting release, as a pointer
// with no target would: the device does not switch to what an earlier answer named. A 401 does
// not (the trial's revoked rule needs the device to keep what it has, design 7.1).
//
// The host is not trusted (design section 4). Every address is built from the configured base
// and verified values only; every redirect is refused; no token is ever sent to it. A host that
// ignores `Range` gets the file asked for again from its start, once per attempt; a `Range` it
// cannot satisfy, or answers for other bytes, deletes the part.
//
// Results are codes for update.log (design 7.4): `update_staged`, `update_rejected`,
// `update_refused`, `update_failed` and the pointer's own. A line holds a sequence, a version, a
// step, a reason code and numbers: never a URL, a token or a path from /data.
import { join } from 'node:path';
import type { LogFields } from '../log.ts';
import { entryOf, errorCode, realFileOps, unlessMissing, type FileOps } from './fs-ops.ts';
import {
  HttpFailure,
  baseOf,
  deadlineFor,
  httpGet,
  readBody,
  systemClock,
  urlUnder,
  type UpdateClock,
} from './http.ts';
import {
  acceptKeySet,
  KEYSET_FILE,
  KEYSET_VERSION_STEP,
  loadTrust,
  type KeySet,
  type Roots,
} from './keyset.ts';
import {
  KEYSET_KIND,
  maxSignedFileBytes,
  RELEASE_FILE,
  RELEASE_KIND,
  releaseDirectoryName,
  statesCompatible,
  verifyRelease,
  type ReleaseContext,
  type ReleaseFile,
  type ReleaseManifest,
  type ReleaseState,
} from './release.ts';
import { fetchPointer, type PointerResult, type UpdatePointer } from './pointer.ts';
import { readMarks, readSelection } from './selection-files.ts';
import {
  EMPTY_MARKS,
  EMPTY_SELECTION,
  higherLevel,
  isBad,
  repairTarget,
  sameKey,
  type Marks,
  type ReleaseKey,
  type Selection,
} from './selection.ts';
import {
  downloadDirOf,
  installRelease,
  PART_SUFFIX,
  removeDownload,
  SYNCED_SUFFIX,
  type FileSource,
  type InstallResult,
  type UpdatePaths,
  type VerifiedReleaseFile,
} from './stage.ts';
import { STATE_READS, STATE_WRITES } from './state-level.ts';
import { checkReleaseTree } from './tree-check.ts';

/** At most this many bytes a second on any request (design 5.2). */
export const RATE_BYTES_PER_SECOND = 512 * 1024;
/** The first wait after a failure; it doubles up to RETRY_MAX_MS. */
export const RETRY_FIRST_MS = 5 * 60_000;
export const RETRY_MAX_MS = 6 * 60 * 60_000;
/** From this many hash failures of one manifest on, each waits RETRY_MAX_MS. */
export const HASH_FAILURES_BEFORE_LONG_WAIT = 3;
/** The manifests whose failures the downloader remembers across jobs: the latest worked on. */
export const BACKOFF_ENTRIES = 8;
/** The persistent log's name: `update.log` beside `watchdog.log` (design 7.4, event-log.ts). */
export const UPDATE_LOG_NAME = 'update';

const KEYSET_MODE = 0o600;
const TEMP_SUFFIX = '.tmp';

/** One line of update.log and the journal: a code and short fields (log.ts). */
export type UpdateRecorder = (event: string, fields?: LogFields) => void;

/** The release this supervisor is. */
export interface RunningRelease {
  /** TINNOX_RELEASE_SEQUENCE and TINNOX_RELEASE_MANIFEST_HASH; null when unknown (factory). */
  readonly key: ReleaseKey | null;
  /** Its state levels: this supervisor's own, which its manifest carries (state-level.ts). */
  readonly state: ReleaseState;
}

/** The state levels of the code that runs (state-level.ts). */
export const RUNNING_STATE: ReleaseState = { reads: STATE_READS, writes: STATE_WRITES };

export interface DownloadConfig {
  /**
   * The file host's base URL. A constant of the release, written at build time: a release is
   * built for one environment (design 12), and the launcher passes no new variable on.
   */
  readonly fileBase: string;
  /** The API origin, for the pointer: on a device, the environment itself. */
  readonly apiOrigin: string;
  /** The image's product (TINNOX_UPDATE_PRODUCT). */
  readonly product: string;
  /** The device's environment (TINNOX_UPDATE_ENVIRONMENT), as release manifests name it. */
  readonly environment: string;
  /** The image's roots and first key set (TINNOX_UPDATE_TRUST_DIR). */
  readonly trustDir: string;
  /** `<dataRoot>/update` (TINNOX_UPDATE_DIR): keyset.json, the selection, download/. */
  readonly updateDir: string;
  /** `<dataRoot>/releases` (TINNOX_UPDATE_RELEASES_DIR). */
  readonly releasesDir: string;
  readonly running: RunningRelease;
  /** The room on the partition that is not the update's (stage.ts, checkSpace). */
  readonly keepFreeBytes: number;
  /**
   * The factory release in repair mode (updater.ts, startRepair): it opened no state, so a release
   * confirmed before is judged on the recorded level only, as the launcher judges the request.
   */
  readonly repairMode?: boolean;
}

export interface DownloadDeps extends DownloadConfig {
  readonly clock?: UpdateClock;
  readonly fs?: FileOps;
  readonly rateBytesPerSecond?: number;
  readonly stallMs?: number;
  /** Bytes between a part's syncs; stage.ts's PART_SYNC_BYTES unless a test sets less. */
  readonly syncEveryBytes?: number;
  /** Defaults to this process's Node. */
  readonly nodeVersion?: string;
}

// ---------------------------------------------------------------------------------------------
// The decide step.

export type DownloadDecision =
  | { readonly kind: 'install'; readonly repair: boolean }
  | { readonly kind: 'refused'; readonly reason: 'bad' | 'below_floor' | 'state_incompatible' };

export interface DecideFacts {
  /** Null when neither generation could be read: nothing recorded is known. */
  readonly selection: Selection | null;
  readonly marks: Marks | null;
  readonly running: RunningRelease;
  /** The `minSequence` of the key set held. */
  readonly keySetFloor: number;
  /** Repair mode: see DownloadConfig. */
  readonly repairMode?: boolean;
}

/**
 * Section 5.1, step 3, on a verified manifest that is not the running release. The launcher
 * judges the request again with the same rules (selection.ts); this only spares a download it
 * would refuse.
 */
export function decideDownload(
  manifest: ReleaseManifest,
  manifestHash: string,
  facts: DecideFacts,
): DownloadDecision {
  const key: ReleaseKey = { sequence: manifest.sequence, manifestHash };
  const selection = facts.selection ?? EMPTY_SELECTION;
  const marks = facts.marks ?? EMPTY_MARKS;
  // The launcher judges by the higher of the two (selection.ts): a selection it could not rewrite
  // may be older than the marks, and in repair mode the release that asks wrote neither.
  const level = higherLevel(selection.level, marks.level);
  const unreadable = level !== null && !manifest.state.reads.includes(level);
  const floor = Math.max(marks.floor, facts.keySetFloor);
  if (isBad(marks, key)) return { kind: 'refused', reason: 'bad' };
  // A repair: the release the launcher would start as current, judged as its restore is, on the
  // recorded level only (the release that runs may be the factory release in repair mode).
  if (sameKey(key, repairTarget(selection))) {
    if (!sameKey(key, selection.current) && key.sequence < floor) {
      return { kind: 'refused', reason: 'below_floor' };
    }
    return unreadable
      ? { kind: 'refused', reason: 'state_incompatible' }
      : { kind: 'install', repair: true };
  }
  if (key.sequence < floor) return { kind: 'refused', reason: 'below_floor' };
  // Repair mode: a release confirmed before starts as current, not as a trial, and the release
  // that asks for it wrote nothing (the launcher's restore, selection.ts). The recorded level only.
  const confirmed =
    sameKey(key, selection.demoted) || marks.confirmed.some((mark) => sameKey(mark.release, key));
  if (facts.repairMode === true && confirmed) {
    return unreadable
      ? { kind: 'refused', reason: 'state_incompatible' }
      : { kind: 'install', repair: true };
  }
  if (unreadable || !statesCompatible(facts.running.state, manifest.state)) {
    return { kind: 'refused', reason: 'state_incompatible' };
  }
  return { kind: 'install', repair: false };
}

// ---------------------------------------------------------------------------------------------
// One attempt.

export type AttemptStep = 'trust' | 'keyset' | 'manifest' | 'file' | 'stage' | 'space' | 'io';

export type AttemptOutcome =
  | { readonly kind: 'nothing'; readonly reason: 'no_target' | 'already_current' }
  | {
      readonly kind: 'staged';
      readonly target: ReleaseKey;
      readonly dir: string;
      /** It was under its final name before this attempt. */
      readonly already: boolean;
      readonly repair: boolean;
    }
  /** The host's file failed its verification. Nothing was installed. */
  | {
      readonly kind: 'rejected';
      readonly target: ReleaseKey | null;
      readonly step: 'keyset' | 'manifest';
      readonly reason: string;
    }
  /** The decide step: the launcher would refuse it. */
  | { readonly kind: 'refused'; readonly target: ReleaseKey; readonly reason: string }
  | {
      readonly kind: 'failed';
      readonly target: ReleaseKey | null;
      readonly step: AttemptStep;
      readonly reason: string;
      /** The file's index in the manifest, for a file that failed. */
      readonly file: number | null;
      /** A hash mismatch on a file fetched from its start: counted against the manifest. */
      readonly hashFailure: boolean;
    };

const failed = (
  target: ReleaseKey | null,
  step: AttemptStep,
  reason: string,
  file: number | null = null,
  hashFailure = false,
): AttemptOutcome => ({ kind: 'failed', target, step, reason, file, hashFailure });

/** What the source says about an answer for a file that cannot be used. */
class FileAnswerRefused extends Error {
  readonly code:
    | 'not_found'
    | 'status'
    /** A 200 to a `Range` request: the host does not do ranges. */
    | 'range_ignored'
    /** 416: the part is longer than the host's file. */
    | 'range_refused'
    /** A 206 for other bytes than those asked for. */
    | 'range_mismatch';
  constructor(code: FileAnswerRefused['code']) {
    super(code);
    this.name = 'FileAnswerRefused';
    this.code = code;
  }
}

const CONTENT_RANGE = /^bytes ([0-9]{1,15})-([0-9]{1,15})\/([0-9]{1,15})$/;

/** True when a 206's Content-Range is the rest of the file from `offset`. */
function rangeIs(value: string | null, offset: number, size: number): boolean {
  const match = CONTENT_RANGE.exec(value ?? '');
  return (
    match !== null &&
    Number(match[1]) === offset &&
    Number(match[2]) === size - 1 &&
    Number(match[3]) === size
  );
}

interface Context {
  readonly deps: DownloadDeps;
  readonly base: string;
  readonly fs: FileOps;
  readonly clock: UpdateClock;
  readonly signal: AbortSignal;
}

const getOptions = (context: Context, bytes: number, headers?: Record<string, string>) => ({
  clock: context.clock,
  signal: context.signal,
  deadlineMs: deadlineFor(bytes),
  ...(context.deps.stallMs === undefined ? {} : { stallMs: context.deps.stallMs }),
  ...(headers === undefined ? {} : { headers }),
});

type Whole =
  | { readonly ok: true; readonly bytes: Buffer }
  | { readonly ok: false; readonly reason: string; readonly rejected: boolean };

/** A small file of the host into memory: release.json or a key set. */
async function fetchWhole(context: Context, segments: string[], maxBytes: number): Promise<Whole> {
  try {
    const answer = await httpGet(urlUnder(context.base, segments), getOptions(context, maxBytes));
    if (answer.status !== 200) {
      answer.discard();
      return { ok: false, reason: answer.status === 404 ? 'not_found' : 'status', rejected: false };
    }
    const bytes = await readBody(answer, maxBytes);
    return bytes === null
      ? { ok: false, reason: 'too_large', rejected: true }
      : { ok: true, bytes };
  } catch (error) {
    if (error instanceof HttpFailure) return { ok: false, reason: error.code, rejected: false };
    throw error;
  }
}

/** Writes the accepted key set as `update/keyset.json`: a new file, synced, renamed, synced. */
async function writeKeySet(fs: FileOps, updateDir: string, bytes: Uint8Array): Promise<void> {
  const path = join(updateDir, KEYSET_FILE);
  const temp = `${path}${TEMP_SUFFIX}`;
  await unlessMissing(() => fs.unlink(temp));
  await fs.createFile(temp, bytes, KEYSET_MODE);
  await fs.syncFile(temp);
  await fs.rename(temp, path);
  await fs.syncDirectory(updateDir);
}

/** Step 1: the key sets from the one held up to `wanted`; the set to install with. */
async function syncKeySet(
  context: Context,
  roots: Roots,
  held: KeySet,
  wanted: number,
  onKeySet: (version: number) => void,
): Promise<{ readonly keySet: KeySet } | AttemptOutcome> {
  let current = held;
  while (current.version < wanted) {
    const version = Math.min(wanted, current.version + KEYSET_VERSION_STEP);
    const whole = await fetchWhole(
      context,
      [context.deps.product, `keyset-${version}`],
      maxSignedFileBytes(KEYSET_KIND),
    );
    if (!whole.ok) {
      return whole.rejected
        ? { kind: 'rejected', target: null, step: 'keyset', reason: whole.reason }
        : failed(null, 'keyset', whole.reason);
    }
    const accepted = acceptKeySet(whole.bytes, roots, current);
    if (!accepted.ok) {
      return { kind: 'rejected', target: null, step: 'keyset', reason: accepted.reason };
    }
    await writeKeySet(context.fs, context.deps.updateDir, accepted.keySet.fileBytes);
    onKeySet(accepted.keySet.version);
    current = accepted.keySet;
  }
  return { keySet: current };
}

/** Removes a file's part and its record: the next fetch starts it from nothing. */
async function removePart(fs: FileOps, dir: string, sha256: string): Promise<void> {
  const finished = join(dir, sha256);
  // The record first: a record without its part is a fresh start anyway (stage.ts).
  await unlessMissing(() => fs.unlink(`${finished}${SYNCED_SUFFIX}`));
  await unlessMissing(() => fs.unlink(`${finished}${PART_SUFFIX}`));
}

/**
 * The bytes of one file from `offset`, as stage.ts asks for them: a `Range` request when it
 * continues a part, at most the rate cap, no token.
 */
function fileSource(
  context: Context,
  sequence: number,
  onFile: (file: ReleaseFile) => void,
): FileSource {
  const rate = context.deps.rateBytesPerSecond ?? RATE_BYTES_PER_SECOND;
  return async function* fetchBytes(file, offset) {
    onFile(file);
    const url = urlUnder(context.base, [context.deps.product, String(sequence), file.sha256]);
    const answer = await httpGet(
      url,
      getOptions(
        context,
        file.bytes - offset,
        offset > 0 ? { range: `bytes=${offset}-` } : undefined,
      ),
    );
    const refuse = (code: FileAnswerRefused['code']) => {
      answer.discard();
      return new FileAnswerRefused(code);
    };
    if (answer.status === 404) throw refuse('not_found');
    if (offset > 0) {
      if (answer.status === 200) throw refuse('range_ignored');
      if (answer.status === 416) throw refuse('range_refused');
      if (answer.status !== 206) throw refuse('status');
      if (!rangeIs(answer.headers.get('content-range'), offset, file.bytes)) {
        throw refuse('range_mismatch');
      }
    } else if (answer.status !== 200) {
      throw refuse('status');
    }
    const started = context.clock.now();
    let received = 0;
    for await (const chunk of answer.body) {
      // Held back until the cap allows it, the last chunk too.
      received += chunk.byteLength;
      const ahead = (received / rate) * 1000 - (context.clock.now() - started);
      if (ahead > 0) await context.clock.sleep(ahead, context.signal);
      yield chunk;
    }
  };
}

/**
 * One whole attempt at the release the pointer names (section 5.1, steps 2 to 5), after the key
 * set (step 1). Never throws. `onKeySet` hears of each key set written.
 */
export async function attemptUpdate(
  deps: DownloadDeps,
  pointer: UpdatePointer,
  signal: AbortSignal,
  onKeySet: (version: number) => void = () => undefined,
): Promise<AttemptOutcome> {
  const target = pointer.target;
  const base = baseOf(deps.fileBase);
  if (base === null) return failed(target, 'trust', 'file_base');
  const context: Context = {
    deps,
    base,
    fs: deps.fs ?? realFileOps,
    clock: deps.clock ?? systemClock,
    signal,
  };
  try {
    return await attempt(context, pointer, onKeySet);
  } catch (error) {
    if (error instanceof HttpFailure) return failed(target, 'io', error.code);
    return failed(target, 'io', errorCode(error) ?? 'unknown');
  }
}

async function attempt(
  context: Context,
  pointer: UpdatePointer,
  onKeySet: (version: number) => void,
): Promise<AttemptOutcome> {
  const { deps, fs } = context;
  const target = pointer.target;
  const trust = await loadTrust({
    trustDir: deps.trustDir,
    dataKeySetPath: join(deps.updateDir, KEYSET_FILE),
  });
  if (!trust.ok) return failed(target, 'trust', trust.reason);
  let keySet = trust.keySet;
  if (pointer.keysetVersion > keySet.version) {
    const synced = await syncKeySet(context, trust.roots, keySet, pointer.keysetVersion, onKeySet);
    if ('kind' in synced) return synced;
    keySet = synced.keySet;
  }

  if (target === null) return { kind: 'nothing', reason: 'no_target' };
  if (sameKey(target, deps.running.key)) return { kind: 'nothing', reason: 'already_current' };

  const releaseContext: ReleaseContext = {
    keySet,
    purpose: 'install',
    product: deps.product,
    environment: deps.environment,
    ...(deps.nodeVersion === undefined ? {} : { nodeVersion: deps.nodeVersion }),
  };
  const paths: UpdatePaths = {
    releasesDir: deps.releasesDir,
    downloadRoot: join(deps.updateDir, 'download'),
  };
  const finalDir = join(
    deps.releasesDir,
    releaseDirectoryName(target.sequence, target.manifestHash),
  );
  const decide = async (manifest: ReleaseManifest): Promise<DownloadDecision> => {
    const [selection, marks] = await Promise.all([
      readSelection(deps.updateDir),
      readMarks(deps.updateDir),
    ]);
    return decideDownload(manifest, target.manifestHash, {
      selection: selection.selection,
      marks: marks.marks,
      running: deps.running,
      keySetFloor: keySet.minSequence,
      ...(deps.repairMode === true ? { repairMode: true } : {}),
    });
  };

  // Already under its final name and whole, as the launcher checks a release it starts (and as
  // installRelease's prepareTarget would find it): the manifest on the disk, the host not asked.
  const onDisk = await checkReleaseTree(finalDir, { ...releaseContext, purpose: 'start' });
  if (
    onDisk.ok &&
    onDisk.manifestHash === target.manifestHash &&
    onDisk.manifest.sequence === target.sequence
  ) {
    const decision = await decide(onDisk.manifest);
    if (decision.kind === 'refused') return { kind: 'refused', target, reason: decision.reason };
    // A cut after D7 can leave the download behind (installRelease does the same).
    await removeDownload(fs, paths, target.manifestHash);
    return { kind: 'staged', target, dir: finalDir, already: true, repair: decision.repair };
  }

  // Step 2: release.json, verified.
  const whole = await fetchWhole(
    context,
    [deps.product, String(target.sequence), RELEASE_FILE],
    maxSignedFileBytes(RELEASE_KIND),
  );
  if (!whole.ok) {
    return whole.rejected
      ? { kind: 'rejected', target, step: 'manifest', reason: whole.reason }
      : failed(target, 'manifest', whole.reason);
  }
  const verified = verifyRelease(whole.bytes, releaseContext);
  if (!verified.ok) return { kind: 'rejected', target, step: 'manifest', reason: verified.reason };
  if (
    verified.manifest.sequence !== target.sequence ||
    verified.manifestHash !== target.manifestHash
  ) {
    // A signed release, but not the one the API named.
    return { kind: 'rejected', target, step: 'manifest', reason: 'not_named' };
  }

  // Step 3: the decide step.
  const decision = await decide(verified.manifest);
  if (decision.kind === 'refused') return { kind: 'refused', target, reason: decision.reason };

  // Steps 4 and 5: the files and the stage.
  const release: VerifiedReleaseFile = {
    bytes: whole.bytes,
    manifest: verified.manifest,
    manifestHash: verified.manifestHash,
  };
  const downloadDir = downloadDirOf(paths, release.manifestHash);
  // The file the source was last asked for: the one a thrown failure belongs to.
  const active: { file: ReleaseFile | null } = { file: null };
  const indexOf = (file: ReleaseFile | null) =>
    file === null ? null : release.manifest.files.findIndex((f) => f.sha256 === file.sha256);
  const restarted = new Set<string>();
  for (;;) {
    let result: InstallResult;
    try {
      result = await installRelease(
        {
          fs,
          paths,
          context: releaseContext,
          source: fileSource(context, target.sequence, (file) => {
            active.file = file;
          }),
          running: deps.running.key,
          keepFreeBytes: deps.keepFreeBytes,
          ...(deps.syncEveryBytes === undefined ? {} : { syncEveryBytes: deps.syncEveryBytes }),
        },
        release,
      );
    } catch (error) {
      const { file } = active;
      if (error instanceof FileAnswerRefused && file !== null) {
        if (error.code === 'range_ignored' && !restarted.has(file.sha256)) {
          // The host does not do ranges: the file again from its start.
          restarted.add(file.sha256);
          await removePart(fs, downloadDir, file.sha256);
          continue;
        }
        if (error.code !== 'not_found' && error.code !== 'status') {
          await removePart(fs, downloadDir, file.sha256);
        }
        return failed(target, 'file', error.code, indexOf(file));
      }
      if (error instanceof HttpFailure) return failed(target, 'file', error.code, indexOf(file));
      throw error;
    }
    return outcomeOf(result, target, decision.repair, finalDir);
  }
}

function outcomeOf(
  result: InstallResult,
  target: ReleaseKey,
  repair: boolean,
  dir: string,
): AttemptOutcome {
  switch (result.kind) {
    case 'staged':
      return { kind: 'staged', target, dir, already: result.already, repair };
    case 'unreadable':
      return failed(target, 'stage', 'unreadable');
    case 'no_space':
      return failed(target, 'space', result.space.reason ?? 'free_space');
    case 'file_failed':
      return failed(
        target,
        'file',
        result.reason,
        result.file,
        result.reason === 'hash_mismatch' && !result.resumed,
      );
    case 'stage_failed':
      return failed(target, 'stage', result.result.reason, result.result.file ?? null);
  }
}

// ---------------------------------------------------------------------------------------------
// The downloader: the attempts for one pointer, the retries, the status.

export type DownloadPhase =
  /** Nothing offered, or nothing to do. */
  | 'idle'
  | 'working'
  /** The target is staged and waits for the window (the schedule's). */
  | 'waiting'
  /** An attempt failed; the next comes at `retryAt`. */
  | 'retrying'
  /** The decide step refused the target; nothing more for it in this run. */
  | 'refused';

export type UpdateResultCode = 'staged' | 'rejected' | 'refused' | 'failed';

export interface DownloadStatus {
  readonly phase: DownloadPhase;
  readonly target: ReleaseKey | null;
  /** On the updater clock; null unless retrying. */
  readonly retryAt: number | null;
  /** The last result, for the status route and the version string (design 7.4). */
  readonly last: {
    readonly result: UpdateResultCode;
    readonly sequence: number | null;
    readonly reason: string;
  } | null;
}

/** A staged release the schedule may ask the launcher to try. */
export interface WaitingRelease {
  readonly key: ReleaseKey;
  readonly dir: string;
  /** The current release fetched again: the launcher starts it as current, not as a trial. */
  readonly repair: boolean;
}

export interface DownloaderDeps extends DownloadDeps {
  readonly record: UpdateRecorder;
  /** The stored device token; null when none is stored (unpaired, or revoked). */
  readonly token: () => Promise<string | null>;
}

interface Job {
  readonly pointer: UpdatePointer;
  readonly controller: AbortController;
  done: Promise<void>;
}

/** What the downloader remembers of one manifest across its jobs, in this run. */
interface Backoff {
  /** Failed attempts, and jobs started again after another target came between. */
  failures: number;
  /** Hash mismatches on a file fetched from its start. */
  hashFailures: number;
  /** On the updater clock: no attempt before this. */
  retryAt: number;
}

const samePointer = (a: UpdatePointer, b: UpdatePointer): boolean =>
  a.keysetVersion === b.keysetVersion && sameKey(a.target, b.target);

/** The wait after the `failures`-th failure in a row. */
export const retryDelay = (failures: number, longWait: boolean): number =>
  longWait ? RETRY_MAX_MS : Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** Math.max(0, failures - 1));

/**
 * Checks the pointer when the schedule asks (check), and works on the release it names in the
 * background: one job per pointer, a new pointer replacing the job before it once that has
 * stopped. The schedule reads `waiting()` for the release it may switch to.
 */
export class Downloader {
  readonly #deps: DownloaderDeps;
  readonly #clock: UpdateClock;
  readonly #stop = new AbortController();
  #job: Job | null = null;
  #status: DownloadStatus = { phase: 'idle', target: null, retryAt: null, last: null };
  #waiting: WaitingRelease | null = null;
  /** By manifest hash, the latest BACKOFF_ENTRIES worked on, oldest first. */
  readonly #backoff = new Map<string, Backoff>();
  /** The last pointer outcome logged, so a repeated one is not logged every hour. */
  #pointerLogged: string | null = null;
  #notOfferedLogged = false;
  #settledWaiters: (() => void)[] = [];

  constructor(deps: DownloaderDeps) {
    this.#deps = deps;
    this.#clock = deps.clock ?? systemClock;
  }

  /** Asks the API for the pointer, and offers it. The answer (and its time) is the schedule's. */
  async check(): Promise<PointerResult> {
    if (this.#stop.signal.aborted) return { kind: 'failed', reason: 'aborted', status: null };
    let token: string | null;
    try {
      token = await this.#deps.token();
    } catch {
      token = null;
    }
    const result = await fetchPointer({
      apiOrigin: this.#deps.apiOrigin,
      token,
      product: this.#deps.product,
      clock: this.#clock,
      signal: this.#stop.signal,
      ...(this.#deps.stallMs === undefined ? {} : { stallMs: this.#deps.stallMs }),
    });
    this.#notePointer(result);
    if (result.kind === 'pointer') this.offer(result.pointer);
    // No updates offered: nothing waits any more. The key set version asks for no key set.
    if (result.kind === 'not_offered') {
      this.offer({ product: this.#deps.product, target: null, keysetVersion: 1 });
    }
    return result;
  }

  /** Works on `pointer` unless the job already does. */
  offer(pointer: UpdatePointer): void {
    if (this.#stop.signal.aborted) return;
    const before = this.#job;
    if (before !== null && samePointer(before.pointer, pointer)) return;
    before?.controller.abort();
    const job: Job = { pointer, controller: new AbortController(), done: Promise.resolve() };
    this.#job = job;
    this.#waiting = null;
    this.#status = { ...this.#status, phase: 'working', target: pointer.target, retryAt: null };
    if (pointer.target !== null) {
      this.#record('update_target', {
        sequence: pointer.target.sequence,
        keysetVersion: pointer.keysetVersion,
      });
    }
    // One job at a time on the disk: the one before is waited for.
    job.done = (before?.done ?? Promise.resolve()).then(() => this.#run(job));
  }

  status(): DownloadStatus {
    return this.#status;
  }

  waiting(): WaitingRelease | null {
    return this.#waiting;
  }

  /** Resolves once no attempt runs: the job is done, refused, waiting or between retries. */
  settled(): Promise<void> {
    if (this.#status.phase !== 'working') return Promise.resolve();
    return new Promise((resolve) => this.#settledWaiters.push(resolve));
  }

  /** Stops the job and any request; resolves when the disk is left alone. */
  async stop(): Promise<void> {
    this.#stop.abort();
    const job = this.#job;
    job?.controller.abort();
    await job?.done;
    this.#notifySettled();
  }

  #record(event: string, fields: LogFields = {}): void {
    try {
      this.#deps.record(event, fields);
    } catch {
      // The log's trouble changes nothing here.
    }
  }

  #notifySettled(): void {
    const waiters = this.#settledWaiters;
    this.#settledWaiters = [];
    for (const resolve of waiters) resolve();
  }

  #set(job: Job, status: Partial<DownloadStatus>): void {
    if (this.#job !== job) return;
    this.#status = { ...this.#status, ...status };
    if (this.#status.phase !== 'working') this.#notifySettled();
  }

  #notePointer(result: PointerResult): void {
    if (result.kind === 'pointer') {
      this.#pointerLogged = 'pointer';
      return;
    }
    if (result.kind === 'not_offered') {
      // The route is not built yet (U10): once a run, not an error every hour.
      if (!this.#notOfferedLogged) this.#record('update_not_offered');
      this.#notOfferedLogged = true;
      this.#pointerLogged = 'not_offered';
      return;
    }
    const code = result.kind === 'refused' ? 'refused' : `failed:${result.reason}`;
    if (code === this.#pointerLogged) return;
    this.#pointerLogged = code;
    if (result.kind === 'refused') this.#record('update_token_refused');
    else this.#record('update_pointer_failed', { reason: result.reason, status: result.status });
  }

  /**
   * The record of `hash`, made the newest; a new one when there is none (the oldest is then
   * forgotten past BACKOFF_ENTRIES). `known`: it was there before.
   */
  #backoffOf(hash: string): { readonly backoff: Backoff; readonly known: boolean } {
    const before = this.#backoff.get(hash);
    this.#backoff.delete(hash);
    const backoff = before ?? { failures: 0, hashFailures: 0, retryAt: 0 };
    this.#backoff.set(hash, backoff);
    for (const oldest of this.#backoff.keys()) {
      if (this.#backoff.size <= BACKOFF_ENTRIES) break;
      this.#backoff.delete(oldest);
    }
    return { backoff, known: before !== undefined };
  }

  /** True when `target` is under its final name in releases/: it needs nothing of the host. */
  async #installed(target: ReleaseKey): Promise<boolean> {
    const name = releaseDirectoryName(target.sequence, target.manifestHash);
    try {
      return (
        (await entryOf(this.#deps.fs ?? realFileOps, join(this.#deps.releasesDir, name))) !== null
      );
    } catch {
      return false;
    }
  }

  /** Waits until `at` on the updater clock, as `retrying`; false when the job was stopped. */
  async #waitUntil(job: Job, at: number): Promise<boolean> {
    const delay = at - this.#clock.now();
    if (delay <= 0) return true;
    this.#set(job, { phase: 'retrying', retryAt: at });
    try {
      await this.#clock.sleep(delay, job.controller.signal);
    } catch {
      return false;
    }
    return !job.controller.signal.aborted;
  }

  async #run(job: Job): Promise<void> {
    const { pointer } = job;
    const { signal } = job.controller;
    const sequence = pointer.target?.sequence ?? null;
    const record = pointer.target === null ? null : this.#backoffOf(pointer.target.manifestHash);
    const backoff = record?.backoff ?? { failures: 0, hashFailures: 0, retryAt: 0 };
    if (
      record?.known === true &&
      pointer.target !== null &&
      !(await this.#installed(pointer.target))
    ) {
      // Worked on before in this run, and another target came between: fetching it again counts
      // as a failure, so a pointer that flips waits longer each time.
      backoff.failures += 1;
      backoff.retryAt = Math.max(
        backoff.retryAt,
        this.#clock.now() + retryDelay(backoff.failures, false),
      );
      this.#record('update_backoff', {
        sequence,
        failures: backoff.failures,
        retryInMs: Math.max(0, backoff.retryAt - this.#clock.now()),
      });
    }
    if (signal.aborted || !(await this.#waitUntil(job, backoff.retryAt))) return;
    for (;;) {
      if (signal.aborted) return;
      this.#set(job, { phase: 'working', retryAt: null });
      const outcome = await attemptUpdate(this.#deps, pointer, signal, (version) =>
        this.#record('update_keyset_installed', { version }),
      );
      if (signal.aborted) return;
      switch (outcome.kind) {
        case 'nothing':
          this.#set(job, { phase: 'idle' });
          return;
        case 'staged':
          this.#waiting = { key: outcome.target, dir: outcome.dir, repair: outcome.repair };
          this.#record('update_staged', {
            sequence,
            already: outcome.already,
            repair: outcome.repair,
          });
          this.#set(job, {
            phase: 'waiting',
            last: { result: 'staged', sequence, reason: outcome.repair ? 'repair' : 'install' },
          });
          return;
        case 'refused':
          this.#record('update_refused', { sequence, reason: outcome.reason });
          this.#set(job, {
            phase: 'refused',
            last: { result: 'refused', sequence, reason: outcome.reason },
          });
          return;
        case 'rejected':
        case 'failed': {
          backoff.failures += 1;
          let longWait = false;
          if (outcome.kind === 'failed' && outcome.hashFailure) {
            backoff.hashFailures += 1;
            longWait = backoff.hashFailures >= HASH_FAILURES_BEFORE_LONG_WAIT;
          }
          const delay = retryDelay(backoff.failures, longWait);
          backoff.retryAt = this.#clock.now() + delay;
          const fields: Record<string, string | number | boolean | null> = {
            sequence,
            step: outcome.step,
            reason: outcome.reason,
            retryInMs: delay,
          };
          if (outcome.kind === 'failed') {
            fields['file'] = outcome.file;
            if (outcome.hashFailure) fields['hashFailures'] = backoff.hashFailures;
          }
          this.#record(outcome.kind === 'rejected' ? 'update_rejected' : 'update_failed', fields);
          this.#set(job, { last: { result: outcome.kind, sequence, reason: outcome.reason } });
          if (!(await this.#waitUntil(job, backoff.retryAt))) return;
        }
      }
    }
  }
}
