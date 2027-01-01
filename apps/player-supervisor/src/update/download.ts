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
//      sits under its final name and passes the launcher's check (as inspectTarget judges it,
//      stage.ts), its own `release.json` on the disk is used instead and the host is not asked:
//      a pointer back to a release still installed works while the file host is down or wrong.
//   3. The decide step, on the verified fields: refused when marked bad, below the floor, or with
//      state levels that do not fit both ways against the running release and the recorded level
//      (7.3). The key's limits and `requires` are verifyRelease's. The intact running release is
//      nothing to do. The release the selection names as current (or demoted) while another runs
//      is a repair: its tree was damaged or could not be checked, and it is fetched again.
//      An ordinary install is also refused, as a skip, when the release needs an image feature
//      this device's image lacks, or its list of needs is malformed (section 17,
//      image-features.ts); a repair never is. A skip comes before any file of the release is
//      asked for, and leaves nothing for the schedule: no request, no attempt, no trial.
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
// before, when the job just before it was for another release, counts one more failure and waits
// as a retry would (unless the release is already installed under its final name). An API that
// flips between two releases therefore does not fetch a whole release again every hour. A 404
// from the pointer route, a pointer with no target, or the same release under a newer key set
// version in between is not a flip: the job that follows keeps the wait it had and adds none.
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
// step, a reason code and numbers: never a URL, a token or a path from /data. Every reason is one
// of a closed list for its step (AttemptFailure, AttemptRejection); a request that got no answer
// also carries the network stack's own short code (`cause`, http.ts), and an error no step
// expected carries its name (`error`).
//
// What an attempt came to is told twice from one value (AttemptReport): as a line of the log, and
// to the downloader's owner through `onOutcome`. Whoever acts on an outcome (the schedule's
// replan, repair mode) reads the value, never the log line, so a renamed log field cannot change
// what the device does.
//
// The disk is reached only through FileOps (fs-ops.ts), as in stage.ts: a lint rule refuses an
// import of `node:fs` here (eslint.config.js, FILE_OPS_ONLY). The reads of the frozen files
// (keyset.ts, selection-files.ts) are their own.
import { join } from 'node:path';
import type { LogFields } from '../log.ts';
import { systemClock, type UpdateClock } from './clock.ts';
import { entryOf, realFileOps, unlessMissing, type FileOps } from './fs-ops.ts';
import {
  missingImageFeature,
  NO_IMAGE_FEATURES,
  NO_NEEDS,
  readReleaseNeeds,
  type ImageFeatures,
  type ImageFeaturesSource,
  type ReleaseNeeds,
} from './image-features.ts';
import {
  HttpFailure,
  deadlineFor,
  httpGet,
  readBody,
  urlUnder,
  type HttpFailureCode,
} from './http.ts';
import {
  acceptKeySet,
  KEYSET_FILE,
  KEYSET_VERSION_STEP,
  loadTrust,
  type KeySet,
  type KeySetRefusal,
  type Roots,
} from './keyset.ts';
import {
  errorCode,
  KEYSET_KIND,
  maxSignedFileBytes,
  RELEASE_FILE,
  RELEASE_KIND,
  verifyRelease,
  type ReleaseContext,
  type ReleaseFile,
  type ReleaseManifest,
  type ReleaseRefusal,
  type ReleaseState,
} from './release.ts';
import { fileBaseOf } from './release-config.ts';
import { fetchPointer, type PointerResult, type UpdatePointer } from './pointer.ts';
import { readMarks, readSelection } from './selection-files.ts';
import {
  EMPTY_MARKS,
  EMPTY_SELECTION,
  higherLevel,
  isBad,
  repairTarget,
  sameKey,
  statesCompatible,
  type Marks,
  type ReleaseKey,
  type Selection,
} from './selection.ts';
import {
  downloadDirOf,
  inspectTarget,
  installRelease,
  PART_SUFFIX,
  releaseDirOf,
  removeDownload,
  SYNCED_SUFFIX,
  TEMP_SUFFIX,
  updatePaths,
  type FileSource,
  type InstallResult,
  type StageResult,
  type VerifiedReleaseFile,
} from './stage.ts';
import { STATE_READS, STATE_WRITES } from './state-level.ts';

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
  /**
   * For a copy that repair mode gave up as unreadable: see InstallDeps of stage.ts. Nothing without
   * `repairMode`: an ordinary install keeps such a copy.
   */
  readonly replaceUnreadable?: boolean;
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
  /**
   * What this device's image has, read once a run (image-features.ts, loadImageFeatures; design
   * 17.4). Not given: the image has no feature, and a release that needs one is skipped.
   */
  readonly imageFeatures?: ImageFeatures;
}

// ---------------------------------------------------------------------------------------------
// The decide step.

export type DownloadDecision =
  | { readonly kind: 'install'; readonly repair: boolean }
  | { readonly kind: 'refused'; readonly reason: 'bad' | 'below_floor' | 'state_incompatible' }
  /** A skip (design 17.5): the release needs `feature`, which the image lacks. */
  | { readonly kind: 'refused'; readonly reason: 'image_feature'; readonly feature: string }
  /** A skip: the release's list of needs is malformed, so no name of it is trusted. */
  | { readonly kind: 'refused'; readonly reason: 'image_features_invalid' };

/**
 * The two refusals that are a skip for the image's features. The page reads them from the status
 * route for the heartbeat's letter `n` (IMAGE_FEATURE_SKIP_REASONS of
 * @tinnox/player-state/update-route; src/update-status.test.ts holds the two lists equal).
 */
export const SKIP_REASONS = [
  'image_feature',
  'image_features_invalid',
] as const satisfies readonly Extract<DownloadDecision, { kind: 'refused' }>['reason'][];

export interface DecideFacts {
  /** Null when neither generation could be read: nothing recorded is known. */
  readonly selection: Selection | null;
  readonly marks: Marks | null;
  readonly running: RunningRelease;
  /** The `minSequence` of the key set held. */
  readonly keySetFloor: number;
  /** Repair mode: see DownloadConfig. */
  readonly repairMode?: boolean;
  /**
   * What the release needs of the image, read from its verified bytes (readReleaseNeeds): its
   * names, or `invalid` for a malformed list. Not given: it needs nothing.
   */
  readonly needs?: Exclude<ReleaseNeeds, { kind: 'unverified' }>;
  /** The names the image has. Not given: none. */
  readonly imageFeatures?: readonly string[];
}

/**
 * Section 5.1, step 3, on a verified manifest that is not the running release. The launcher
 * judges the request again with the same rules (selection.ts); this only spares a download it
 * would refuse. The image's features (17.5) are this supervisor's alone: the launcher drops the
 * field, so only an ordinary install is judged on them. A repair never looks at them, nor does
 * any decision made in repair mode, nor one about a release this device confirmed before.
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
  // An ordinary install from here on. The image's features first: a release that is both
  // unreadable for the state and needs a missing feature is skipped for the feature, which is
  // the lasting reason and the one that is reported (17.5). Two are never judged on them:
  // - anything in repair mode. Every release tried there is a repair (repairCandidates), and
  //   what makes it one is read from the disk a second time here: a read that comes back empty
  //   must not turn a repair into a skip.
  // - a release confirmed before, outside repair mode too (a channel moved back to it). It ran
  //   on this device's image and was confirmed there; it is a trial, as it was before 17.
  if (facts.repairMode !== true && !confirmed) {
    const needs = facts.needs ?? NO_NEEDS;
    if (needs.kind === 'invalid') return { kind: 'refused', reason: 'image_features_invalid' };
    const feature = missingImageFeature(needs.names, facts.imageFeatures ?? []);
    if (feature !== null) return { kind: 'refused', reason: 'image_feature', feature };
  }
  if (unreadable || !statesCompatible(facts.running.state, manifest.state)) {
    return { kind: 'refused', reason: 'state_incompatible' };
  }
  return { kind: 'install', repair: false };
}

// ---------------------------------------------------------------------------------------------
// One attempt.

/** What a request for a small file of the host came to when it brought no file. */
export type FetchFailure = 'not_found' | 'status' | HttpFailureCode;

/** What the host's answer for one file of a release came to when it could not be used. */
export type FileAnswerCode =
  | 'not_found'
  | 'status'
  /** A 200 to a `Range` request: the host does not do ranges. */
  | 'range_ignored'
  /** 416: the part is longer than the host's file. */
  | 'range_refused'
  /** A 206 for other bytes than those asked for. */
  | 'range_mismatch';

/** The code of a system error (errno): ENOSPC, EIO, EACCES. */
export type SystemErrorCode = `E${string}`;
const SYSTEM_ERROR_CODE = /^E[A-Z0-9]{1,31}$/;
export const isSystemErrorCode = (code: string | null): code is SystemErrorCode =>
  code !== null && SYSTEM_ERROR_CODE.test(code);

/** Why staging refused (stage.ts, StageResult). */
export type StageRefusal = Extract<StageResult, { ok: false }>['reason'];

/**
 * The step a failed attempt stopped at, and the reasons that step can give. One list per step: a
 * reason is never a free string, so the log, the status route and whoever acts on a failure see
 * the same closed set.
 */
export type AttemptFailure =
  | { readonly step: 'trust'; readonly reason: 'file_base' | 'roots' | 'keyset' }
  | { readonly step: 'keyset' | 'manifest'; readonly reason: FetchFailure }
  | {
      readonly step: 'file';
      readonly reason: FileAnswerCode | HttpFailureCode | 'incomplete' | 'hash_mismatch';
    }
  | { readonly step: 'stage'; readonly reason: 'unreadable' | StageRefusal }
  | { readonly step: 'space'; readonly reason: 'budget' | 'free_space' }
  /** An error no step expected: its system code when it has one, and its name in `error`. */
  | { readonly step: 'io'; readonly reason: HttpFailureCode | SystemErrorCode | 'unknown' };

export type AttemptStep = AttemptFailure['step'];

/** The file of the host that failed its verification, and why. */
export type AttemptRejection =
  | { readonly step: 'keyset'; readonly reason: 'too_large' | KeySetRefusal }
  | { readonly step: 'manifest'; readonly reason: 'too_large' | 'not_named' | ReleaseRefusal };

/** Why the decide step refuses a release. */
export type RefusedReason = Extract<DownloadDecision, { kind: 'refused' }>['reason'];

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
  | ({ readonly kind: 'rejected'; readonly target: ReleaseKey | null } & AttemptRejection)
  /** The decide step: the launcher would refuse it, or the image lacks what it needs. */
  | {
      readonly kind: 'refused';
      readonly target: ReleaseKey;
      readonly reason: RefusedReason;
      /** For `image_feature`: the first name the image lacks. Null for every other reason. */
      readonly feature: string | null;
      /** For `image_feature`: where the image's list came from. Null for every other reason. */
      readonly source: ImageFeaturesSource | null;
    }
  | ({
      readonly kind: 'failed';
      readonly target: ReleaseKey | null;
      /** The file's index in the manifest, for a file that failed. */
      readonly file: number | null;
      /** A hash mismatch on a file fetched from its start: counted against the manifest. */
      readonly hashFailure: boolean;
      /** The network stack's own code for a request that got no answer (http.ts), or null. */
      readonly cause: string | null;
      /** The name of an error no step expected (step `io`), or null. */
      readonly error: string | null;
    } & AttemptFailure);

/** Every reason an outcome can carry: what the status route's last result may say. */
export type UpdateReason =
  AttemptFailure['reason'] | AttemptRejection['reason'] | RefusedReason | 'install' | 'repair';

interface FailureDetail {
  readonly file?: number | null;
  readonly hashFailure?: boolean;
  readonly cause?: string | null;
  readonly error?: string | null;
}

const failed = (
  target: ReleaseKey | null,
  failure: AttemptFailure,
  detail: FailureDetail = {},
): AttemptOutcome => ({
  kind: 'failed',
  target,
  ...failure,
  file: detail.file ?? null,
  hashFailure: detail.hashFailure ?? false,
  cause: detail.cause ?? null,
  error: detail.error ?? null,
});

/** The decide step's refusal as an outcome; `image` is the list the decision was made on. */
const refused = (
  target: ReleaseKey,
  decision: Extract<DownloadDecision, { kind: 'refused' }>,
  image: ImageFeatures,
): AttemptOutcome =>
  decision.reason === 'image_feature'
    ? {
        kind: 'refused',
        target,
        reason: decision.reason,
        feature: decision.feature,
        source: image.source,
      }
    : { kind: 'refused', target, reason: decision.reason, feature: null, source: null };

/** A request that threw: its code, and the network stack's own when it gave one. */
const httpFailed = (
  target: ReleaseKey | null,
  step: 'file' | 'io',
  error: HttpFailure,
  file: number | null = null,
): AttemptOutcome => failed(target, { step, reason: error.code }, { file, cause: error.causeCode });

/** What the source says about an answer for a file that cannot be used. */
class FileAnswerRefused extends Error {
  readonly code: FileAnswerCode;
  constructor(code: FileAnswerCode) {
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
  /** No file came: the request failed, or the host answered another status. */
  | { readonly ok: false; readonly reason: FetchFailure; readonly cause: string | null }
  /** A file came that is longer than any such file may be. */
  | { readonly ok: false; readonly reason: 'too_large' };

const noFile = (reason: FetchFailure, cause: string | null = null): Whole => ({
  ok: false,
  reason,
  cause,
});

/** A small file of the host into memory: release.json or a key set. */
async function fetchWhole(context: Context, segments: string[], maxBytes: number): Promise<Whole> {
  try {
    const answer = await httpGet(urlUnder(context.base, segments), getOptions(context, maxBytes));
    if (answer.status !== 200) {
      answer.discard();
      return noFile(answer.status === 404 ? 'not_found' : 'status');
    }
    const bytes = await readBody(answer, maxBytes);
    return bytes === null ? { ok: false, reason: 'too_large' } : { ok: true, bytes };
  } catch (error) {
    if (error instanceof HttpFailure) return noFile(error.code, error.causeCode);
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
      return whole.reason === 'too_large'
        ? { kind: 'rejected', target: null, step: 'keyset', reason: whole.reason }
        : failed(null, { step: 'keyset', reason: whole.reason }, { cause: whole.cause });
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

/** The most key sets one probe steps through: far more than any rotation leaves behind. */
export const KEYSET_PROBE_MAX = 64;

/** What a probe for newer key sets came to. */
export interface KeySetProbe {
  /** The version held when the probe ended; null when no key set could be loaded at all. */
  readonly version: number | null;
  /** How many newer sets were accepted and written. */
  readonly accepted: number;
  /**
   * Why it ended: the host has no next set (`none_published`), it served one the roots or the
   * held set refuse (`refused`), the request failed (`failed`), KEYSET_PROBE_MAX sets were
   * stepped through (`limit`), the image's roots or sets do not read (`trust`), or the base URL
   * is not one (`file_base`).
   */
  readonly ended: 'none_published' | 'refused' | 'failed' | 'limit' | 'trust' | 'file_base';
}

/**
 * Repair mode's way to a key set that no pointer names (design 13.2). The factory release in
 * repair mode asks the API nothing and holds only the key set it still has; when
 * `update/keyset.json` was lost after a rotation, the release it must fetch is signed by a key
 * only a later set holds. So it asks the file host for `keyset-<held + 1>`, accepts it as any
 * fetched set is accepted (acceptKeySet: signed by the image's roots, newer, keeping what the
 * held one revoked), writes it, and goes on from it until the host has no next one. Every version
 * number is published (the release tool refuses a gap), so one step at a time reaches the newest.
 * No token is sent and no pointer is needed: a key set is trusted for its root signatures, not
 * for who served it. Never throws.
 */
export async function probeKeySets(
  deps: DownloadDeps,
  signal: AbortSignal,
  onKeySet: (version: number) => void = () => undefined,
): Promise<KeySetProbe> {
  const base = fileBaseOf(deps.fileBase);
  if (base === null) return { version: null, accepted: 0, ended: 'file_base' };
  const context: Context = {
    deps,
    base,
    fs: deps.fs ?? realFileOps,
    clock: deps.clock ?? systemClock,
    signal,
  };
  let version: number | null = null;
  let accepted = 0;
  try {
    const trust = await loadTrust({
      trustDir: deps.trustDir,
      dataKeySetPath: join(deps.updateDir, KEYSET_FILE),
    });
    if (!trust.ok) return { version, accepted, ended: 'trust' };
    let held = trust.keySet;
    version = held.version;
    while (accepted < KEYSET_PROBE_MAX) {
      const whole = await fetchWhole(
        context,
        [deps.product, `keyset-${held.version + 1}`],
        maxSignedFileBytes(KEYSET_KIND),
      );
      if (!whole.ok) {
        if (whole.reason === 'too_large') return { version, accepted, ended: 'refused' };
        const none = whole.reason === 'not_found' || whole.reason === 'status';
        return { version, accepted, ended: none ? 'none_published' : 'failed' };
      }
      const next = acceptKeySet(whole.bytes, trust.roots, held);
      if (!next.ok) return { version, accepted, ended: 'refused' };
      await writeKeySet(context.fs, deps.updateDir, next.keySet.fileBytes);
      onKeySet(next.keySet.version);
      held = next.keySet;
      version = held.version;
      accepted += 1;
    }
    return { version, accepted, ended: 'limit' };
  } catch {
    return { version, accepted, ended: 'failed' };
  }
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
    const refuse = (code: FileAnswerCode) => {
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
 * `release.json` of a release under its final name, whole, for its needs (design 17.5); null when
 * it cannot be read now. A bounded read of a regular file, no link followed and no named pipe
 * waited on (fs-ops.ts opens with O_NOFOLLOW and O_NONBLOCK, and a pipe put there after the lstat
 * fails the read). What it returns is trusted by nobody until readReleaseNeeds has compared its
 * hash.
 */
async function readStagedReleaseFile(fs: FileOps, dir: string): Promise<Buffer | null> {
  const path = join(dir, RELEASE_FILE);
  try {
    const entry = await fs.lstat(path);
    if (entry.kind !== 'file' || entry.size > maxSignedFileBytes(RELEASE_KIND)) return null;
    // One byte more than the size seen: a file that grew meanwhile is not the one checked.
    const bytes = await fs.read(path, 0, entry.size + 1);
    return bytes.length === entry.size ? bytes : null;
  } catch {
    return null;
  }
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
  const base = fileBaseOf(deps.fileBase);
  if (base === null) return failed(target, { step: 'trust', reason: 'file_base' });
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
    // A sleep the signal ended (the rate cap's): the job was stopped, nothing failed.
    if (signal.aborted) return failed(target, { step: 'io', reason: 'aborted' });
    if (error instanceof HttpFailure) return httpFailed(target, 'io', error);
    const code = errorCode(error);
    return failed(
      target,
      { step: 'io', reason: isSystemErrorCode(code) ? code : 'unknown' },
      { error: error instanceof Error ? error.name : 'unknown' },
    );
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
  if (!trust.ok) return failed(target, { step: 'trust', reason: trust.reason });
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
  const paths = updatePaths(deps.releasesDir, deps.updateDir);
  const finalDir = releaseDirOf(paths, target);
  const image = deps.imageFeatures ?? NO_IMAGE_FEATURES;
  /**
   * The decide step, to an install or to the attempt's outcome. `needs` is `unverified` when the
   * release's needs could not be read from verified bytes: the decision is then made as if it
   * needed nothing, so every other refusal stands, and an install the needs would have been
   * judged for fails, to be tried again with the ordinary backoff (17.5). That is never a skip.
   * Where the decide step does not look at the needs (a repair, anything in repair mode, a
   * release confirmed before), a list nobody could read stops nothing.
   */
  const decide = async (
    manifest: ReleaseManifest,
    needs: ReleaseNeeds,
  ): Promise<Extract<DownloadDecision, { kind: 'install' }> | AttemptOutcome> => {
    const [selection, marks] = await Promise.all([
      readSelection(deps.updateDir),
      readMarks(deps.updateDir),
    ]);
    const facts: DecideFacts = {
      selection: selection.selection,
      marks: marks.marks,
      running: deps.running,
      keySetFloor: keySet.minSequence,
      ...(deps.repairMode === true ? { repairMode: true } : {}),
      imageFeatures: image.names,
    };
    const decision = decideDownload(manifest, target.manifestHash, {
      ...facts,
      ...(needs.kind === 'unverified' ? {} : { needs }),
    });
    if (decision.kind === 'refused') return refused(target, decision, image);
    // Whether the needs are judged for this release is the decide step's to say, so it is asked
    // again with a list that is a skip wherever one is looked at.
    if (
      needs.kind === 'unverified' &&
      decideDownload(manifest, target.manifestHash, { ...facts, needs: { kind: 'invalid' } })
        .kind === 'refused'
    ) {
      return failed(target, { step: 'stage', reason: 'unreadable' });
    }
    return decision;
  };

  // Already under its final name and whole, as the launcher checks a release it starts: the
  // manifest on the disk, the host not asked. The stager's own judgement of the final name
  // (inspectTarget), asked once: installRelease below is handed what it found.
  const found = await inspectTarget(fs, paths, target, releaseContext);
  if (found.kind === 'whole') {
    // The tree check hands back the frozen manifest only, which has dropped the needs: they are
    // read from the file again, and only from bytes whose line 2 has the hash that check passed.
    const staged = await readStagedReleaseFile(fs, finalDir);
    const decision = await decide(
      found.manifest,
      staged === null ? { kind: 'unverified' } : readReleaseNeeds(staged, target.manifestHash),
    );
    if (decision.kind !== 'install') return decision;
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
    return whole.reason === 'too_large'
      ? { kind: 'rejected', target, step: 'manifest', reason: whole.reason }
      : failed(target, { step: 'manifest', reason: whole.reason }, { cause: whole.cause });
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

  // Step 3: the decide step, with the needs from the bytes verifyRelease just passed.
  const decision = await decide(
    verified.manifest,
    readReleaseNeeds(whole.bytes, verified.manifestHash),
  );
  if (decision.kind !== 'install') return decision;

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
          replaceUnreadable: deps.repairMode === true && deps.replaceUnreadable === true,
        },
        release,
        // Only the first try of this attempt: a second one comes after files were removed.
        restarted.size === 0 ? found : undefined,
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
        return failed(target, { step: 'file', reason: error.code }, { file: indexOf(file) });
      }
      if (error instanceof HttpFailure) return httpFailed(target, 'file', error, indexOf(file));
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
      return failed(target, { step: 'stage', reason: 'unreadable' });
    case 'no_space':
      return failed(target, { step: 'space', reason: result.space.reason ?? 'free_space' });
    case 'file_failed':
      return failed(
        target,
        { step: 'file', reason: result.reason },
        { file: result.file, hashFailure: result.reason === 'hash_mismatch' && !result.resumed },
      );
    case 'stage_failed':
      return failed(
        target,
        { step: 'stage', reason: result.result.reason },
        { file: result.result.file ?? null },
      );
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
    readonly reason: UpdateReason;
  } | null;
}

/** A staged release the schedule may ask the launcher to try. */
export interface WaitingRelease {
  readonly key: ReleaseKey;
  readonly dir: string;
  /** The current release fetched again: the launcher starts it as current, not as a trial. */
  readonly repair: boolean;
}

/**
 * One attempt as the downloader settled it: the outcome, and what follows. The log line of an
 * attempt is made from this value (logLineOf) and the downloader's owner is handed the same value
 * (`onOutcome`), so the two cannot say different things.
 */
export interface AttemptReport {
  readonly outcome: AttemptOutcome;
  /** The failed and rejected attempts counted against this target so far, this one included. */
  readonly failures: number;
  /** The hash failures counted against this manifest in this run, this one included. */
  readonly hashFailures: number;
  /** The wait before the next attempt; null when none follows. */
  readonly retryInMs: number | null;
}

/** The line of update.log for one attempt; null for an attempt that had nothing to do. */
export function logLineOf(
  report: AttemptReport,
): { readonly event: string; readonly fields: LogFields } | null {
  const { outcome } = report;
  if (outcome.kind === 'nothing') return null;
  const sequence = outcome.target?.sequence ?? null;
  switch (outcome.kind) {
    case 'staged':
      return {
        event: 'update_staged',
        fields: { sequence, already: outcome.already, repair: outcome.repair },
      };
    case 'refused':
      return {
        event: 'update_refused',
        fields: {
          sequence,
          reason: outcome.reason,
          // A skip for a missing feature names it, and where the image's list came from (17.6).
          ...(outcome.feature === null ? {} : { feature: outcome.feature }),
          ...(outcome.source === null ? {} : { source: outcome.source }),
        },
      };
    case 'rejected':
      return {
        event: 'update_rejected',
        fields: {
          sequence,
          step: outcome.step,
          reason: outcome.reason,
          retryInMs: report.retryInMs,
        },
      };
    case 'failed':
      return {
        event: 'update_failed',
        fields: {
          sequence,
          step: outcome.step,
          reason: outcome.reason,
          retryInMs: report.retryInMs,
          file: outcome.file,
          ...(outcome.cause === null ? {} : { cause: outcome.cause }),
          ...(outcome.error === null ? {} : { error: outcome.error }),
          ...(outcome.hashFailure ? { hashFailures: report.hashFailures } : {}),
        },
      };
  }
}

export interface DownloaderDeps extends DownloadDeps {
  readonly record: UpdateRecorder;
  /** The stored device token; null when none is stored (unpaired, or revoked). */
  readonly token: () => Promise<string | null>;
  /**
   * Hears of every attempt once it is settled, after `status()` and `waiting()` show it. The way
   * to act on what the downloader did: the log's lines are for people.
   */
  readonly onOutcome?: (report: AttemptReport) => void;
}

interface Job {
  readonly pointer: UpdatePointer;
  readonly controller: AbortController;
  done: Promise<void>;
  /** The job before this one worked on another release. */
  readonly afterAnother: boolean;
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

  /**
   * The clock the pointer's answers are stamped on (`receivedAt`). The schedule takes this one
   * (schedule.ts), so the age of an answer is never counted across two clocks.
   */
  get clock(): UpdateClock {
    return this.#clock;
  }

  /** Asks the API for the pointer, and offers it. The answer (and its time) is the schedule's. */
  async check(): Promise<PointerResult> {
    if (this.#stop.signal.aborted) {
      return { kind: 'failed', reason: 'aborted', status: null, cause: null };
    }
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
    const job: Job = {
      pointer,
      controller: new AbortController(),
      done: Promise.resolve(),
      // Only another release in between: a 404, a pointer with no target, or the same release
      // under a newer key set version is not the API changing its mind.
      afterAnother:
        before !== null &&
        before.pointer.target !== null &&
        !sameKey(before.pointer.target, pointer.target),
    };
    this.#job = job;
    this.#waiting = null;
    this.#status = { ...this.#status, phase: 'working', target: pointer.target, retryAt: null };
    if (pointer.target !== null) {
      this.#record('update_target', {
        sequence: pointer.target.sequence,
        keysetVersion: pointer.keysetVersion,
      });
    }
    // One job at a time on the disk: the one before is waited for. A job never rejects: an error
    // nothing expected is logged here and the job dropped, so the next pointer starts a new one.
    // Left to reject, it would end the supervisor (an unhandled rejection), which the launcher
    // counts toward a demotion, and stop every job queued behind it.
    job.done = (before?.done ?? Promise.resolve())
      .then(() => this.#run(job))
      .catch((error: unknown) => {
        this.#record('update_job_failed', {
          sequence: pointer.target?.sequence ?? null,
          error: error instanceof Error ? error.name : 'unknown',
        });
        if (this.#job === job) {
          this.#job = null;
          this.#status = { ...this.#status, phase: 'idle', retryAt: null };
        }
        this.#notifySettled();
      });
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
    else {
      this.#record('update_pointer_failed', {
        reason: result.reason,
        status: result.status,
        ...(result.cause === null ? {} : { cause: result.cause }),
      });
    }
  }

  /** One settled attempt: its line in the log, then the owner. */
  #tell(report: AttemptReport): void {
    const line = logLineOf(report);
    if (line !== null) this.#record(line.event, line.fields);
    try {
      this.#deps.onOutcome?.(report);
    } catch (error) {
      // The owner's trouble does not stop the job.
      this.#record('update_outcome_handler_failed', {
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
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
    const paths = updatePaths(this.#deps.releasesDir, this.#deps.updateDir);
    try {
      return (await entryOf(this.#deps.fs ?? realFileOps, releaseDirOf(paths, target))) !== null;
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
      job.afterAnother &&
      pointer.target !== null &&
      !(await this.#installed(pointer.target))
    ) {
      // Worked on before in this run, and another release came between: fetching it again counts
      // as a failure, so a pointer that flips between two releases waits longer each time.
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
          this.#tell({ outcome, failures: 0, hashFailures: 0, retryInMs: null });
          return;
        case 'staged':
          this.#waiting = { key: outcome.target, dir: outcome.dir, repair: outcome.repair };
          this.#set(job, {
            phase: 'waiting',
            last: { result: 'staged', sequence, reason: outcome.repair ? 'repair' : 'install' },
          });
          this.#tell({ outcome, failures: 0, hashFailures: 0, retryInMs: null });
          return;
        case 'refused':
          this.#set(job, {
            phase: 'refused',
            last: { result: 'refused', sequence, reason: outcome.reason },
          });
          this.#tell({ outcome, failures: 0, hashFailures: 0, retryInMs: null });
          return;
        case 'rejected':
        case 'failed': {
          backoff.failures += 1;
          if (outcome.kind === 'failed' && outcome.hashFailure) backoff.hashFailures += 1;
          const longWait =
            outcome.kind === 'failed' &&
            outcome.hashFailure &&
            backoff.hashFailures >= HASH_FAILURES_BEFORE_LONG_WAIT;
          const delay = retryDelay(backoff.failures, longWait);
          backoff.retryAt = this.#clock.now() + delay;
          this.#set(job, {
            phase: 'retrying',
            retryAt: backoff.retryAt,
            last: { result: outcome.kind, sequence, reason: outcome.reason },
          });
          this.#tell({
            outcome,
            failures: backoff.failures,
            hashFailures: backoff.hashFailures,
            retryInMs: delay,
          });
          if (!(await this.#waitUntil(job, backoff.retryAt))) return;
        }
      }
    }
  }
}
