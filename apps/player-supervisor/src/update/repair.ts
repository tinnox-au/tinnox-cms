// Repair mode (docs/linux-player-update-design.md, section 2 "Repair" and section 13): what the
// factory release does when the launcher starts it with TINNOX_UPDATE_REPAIR=1, because no
// installed release can be started and the state on the disk is one it cannot open. It opens no
// state store, shows a holding page, fetches a release the launcher will start as current, asks
// for it, and the process exits.
//
// The releases it tries, in order (repairCandidates): the repair target of the selection, then
// every confirmed release of the marks, highest first; one the launcher refused when it was last
// asked for goes after the others. Then, only when the repair target is held in a copy that no other
// can take the name of (the next paragraph), the release last demoted. The decide step (download.ts)
// refuses one marked bad or below the floor.
//
// A copy of the repair target that cannot be read or checked is kept while the read may pass. Once
// the target has failed REPAIR_FAILURES_BEFORE_NEXT times and the last time was for that, and no
// confirmed release came either, it is fetched with leave to replace a copy that cannot be read
// (CMS-319; stage.ts, UNREADABLE): the new copy is staged and passes the whole check first, so while
// the host fails the old one stays. A confirmed release comes before that, as one may be whole on the
// disk, where it needs neither the host nor the wait; the device then goes on with that older one.
// Only then may the release last demoted be tried, and only for a cause that no answer of the host
// ends: the copy is one that is never replaced, or the device itself refused the new one each time (a
// write, a rename, the space). That release may be one that never works, which then holds the screen
// for good, and repair mode would not run again to fetch the target. So a host that fails, which
// passes, never leads to it: the device waits. (A card that changes bytes as they are written looks
// like such a host, as the download then fails its hash.)
//
// Moving on costs nothing here: no trial is failed and no release is marked bad, and the whole
// list is read again later. So a candidate gives way to the next (candidateEndOf) when
//   - the decide step refuses it, or its release.json fails its check (rejected);
//   - the host does not serve its release.json: a 404, and any other status too (a 403 from a
//     bucket that does not hold it, a 410, a 5xx). The trial treats a 403 as saying nothing,
//     because failing there marks a release bad; here it only means "try the next one";
//   - it has failed REPAIR_FAILURES_BEFORE_NEXT times for any reason (a file that is not there, a
//     hash that never matches, a disk error).
// A failure before that is retried by the downloader with its own backoff.
//
// A candidate rejected for its key gets one more try after a probe for newer key sets
// (download.ts, probeKeySets): with `update/keyset.json` lost after a rotation, the device holds
// only the image's set, and the release it needs is signed by a key a later set holds.
//
// Every hold is tried again REPAIR_RETRY_MS later, with the list read anew: no candidate (which
// may be one failed read of the selection and the marks), every candidate given way, a request
// that could not be written, an error nothing expected. Only a release with no file host is held
// for good: that is a fact of the factory release itself, on the read-only root.
//
// What a download came to is read from the downloader's typed report (`onOutcome`), never from
// its log lines.
import { join } from 'node:path';
import type { TrialBaseline } from './baseline.ts';
import { systemClock, type UpdateClock } from './clock.ts';
import {
  Downloader,
  isSystemErrorCode,
  probeKeySets,
  RETRY_MAX_MS,
  RUNNING_STATE,
  type AttemptReport,
  type DownloadConfig,
  type DownloadStatus,
  type UpdateRecorder,
  type WaitingRelease,
} from './download.ts';
import type { ImageFeatures } from './image-features.ts';
import { KEYSET_FILE, loadTrust } from './keyset.ts';
import { writeRequest } from './notes.ts';
import { readMarks, readSelection } from './selection-files.ts';
import { repairTarget, sameKey, type ReleaseKey, type TrialRequest } from './selection.ts';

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

/** After a hold, the list is read and tried again this long after (design 13). */
export const REPAIR_RETRY_MS = RETRY_MAX_MS;
/** A candidate that has failed this often, for any reason, gives way to the next. */
export const REPAIR_FAILURES_BEFORE_NEXT = 3;

/** What repair mode takes of the launcher's settings (UpdateSettings of updater.ts). */
export interface RepairSettings {
  /** The release this process is; null for the factory release. */
  readonly release: ReleaseKey | null;
  readonly updateDir: string;
  readonly releasesDir: string;
  readonly trustDir: string;
  readonly product: string;
  readonly environment: string;
}

export interface RepairParts {
  readonly settings: RepairSettings;
  /** The file host's base URL from the release's own config; null when it has none. */
  readonly fileBase: string | null;
  /** The room on the partition that is not the update's (stage.ts, checkSpace). */
  readonly keepFreeBytes: number;
  /**
   * What the image has (image-features.ts; design 17.4). A repair is never skipped for it: the
   * decide step does not look at it in repair mode at all, whatever its own read of the
   * selection and the marks says of a candidate that was read here (repairCandidates).
   */
  readonly imageFeatures: ImageFeatures;
  readonly record: UpdateRecorder;
  /** The downloads' clock and the wait before the list is tried again; a test's own. */
  readonly clock?: UpdateClock;
  /** RATE_BYTES_PER_SECOND of download.ts unless a test lifts it. */
  readonly rateBytesPerSecond?: number;
  /** notes.ts's writeRequest unless a test makes it fail. */
  readonly writeRequest?: (dir: string, request: TrialRequest) => Promise<void>;
}

export interface RunningRepair {
  /**
   * Resolves true once the request is written (the process should exit), false when held for
   * good (no file host) or stopped.
   */
  readonly done: Promise<boolean>;
  /** For the status route: the download of the candidate being fetched, once it has started. */
  status(): { readonly download: DownloadStatus | null; readonly waiting: WaitingRelease | null };
  stop(): Promise<void>;
}

/** One release repair mode tries. */
export interface RepairCandidate {
  readonly key: ReleaseKey;
  /**
   * `target`: the repair target. `confirmed`: a mark confirms it. `demoted`: the release last
   * demoted, which is neither: tried only when the target gave way as `unreadable` or `not_replaced`.
   */
  readonly role: 'target' | 'confirmed' | 'demoted';
}

/**
 * The releases repair mode tries, in order: the repair target (repairTarget of the selection),
 * then every confirmed release of the marks, highest first (design 13: in repair mode a request
 * for any confirmed release starts it as current). A release the launcher refused at the last
 * request (the selection's last result is `rejected` and names its sequence) goes after the others:
 * asked for first again, the same refusal would keep every other candidate from being tried.
 *
 * Last comes a demoted release that no mark confirms, as after lost files (CMS-311). It may be the
 * only good one on the disk, and it may be one that never works, which then holds the screen: so it
 * is tried only when the directory of the repair target is there and no new copy can take its place
 * (the top of this file). That may never pass; a failure of the file host does, and then the device
 * waits for the host. A confirmed release that cannot be read opens nothing, and is not replaced: the
 * target may still come from the host, and once the demoted one is the current release nothing may
 * name the target any more.
 */
export async function repairCandidates(updateDir: string): Promise<readonly RepairCandidate[]> {
  const selection = await readSelection(updateDir).then(
    (read) => read.selection,
    () => null,
  );
  const marks = await readMarks(updateDir).then(
    (read) => read.marks,
    () => null,
  );
  const target = selection === null ? null : repairTarget(selection);
  const confirmed = [...(marks?.confirmed ?? [])]
    .map((mark) => mark.release)
    .sort((a, b) => b.sequence - a.sequence);
  const named: RepairCandidate[] = target === null ? [] : [{ key: target, role: 'target' }];
  for (const key of confirmed) {
    if (!named.some((seen) => sameKey(seen.key, key))) named.push({ key, role: 'confirmed' });
  }
  const last = selection?.last ?? null;
  const refused = last !== null && last.result === 'rejected' ? last.sequence : null;
  const candidates = [
    ...named.filter(({ key }) => key.sequence !== refused),
    ...named.filter(({ key }) => key.sequence === refused),
  ];
  const demoted = selection?.demoted ?? null;
  return demoted === null || named.some((seen) => sameKey(seen.key, demoted))
    ? candidates
    : [...candidates, { key: demoted, role: 'demoted' }];
}

/** Why a candidate gives way to the next. */
export type GaveWay =
  /** The decide step refused it. */
  | 'refused'
  /** Its release.json failed its check for a reason a newer key set could change. */
  | 'rejected_key'
  /** Its release.json failed its check for any other reason. */
  | 'rejected'
  /** The host does not serve its release.json (a 404 or any other status). */
  | 'not_served'
  /** It failed REPAIR_FAILURES_BEFORE_NEXT times, the last time for any reason but the next one. */
  | 'failing'
  /**
   * The same, the last time as its directory is there and cannot be read or checked (stage.ts). Said
   * of the target once more when its copy may be replaced: then it is one that is never replaced.
   */
  | 'unreadable'
  /** The target's copy cannot be read, and each time the device itself refused a new one. */
  | 'not_replaced'
  /** The download had nothing to do for it. */
  | 'nothing';

/** What one candidate's download came to. */
export type CandidateEnd =
  | { readonly kind: 'staged'; readonly target: ReleaseKey }
  | { readonly kind: 'next'; readonly why: GaveWay }
  | { readonly kind: 'stopped' };

/** The rejections a key set the device does not hold yet could turn into a pass. */
const KEY_REJECTIONS: ReadonlySet<string> = new Set([
  'signature',
  'key_revoked',
  'key_retired',
  'key_product',
  'key_environment',
  'out_of_range',
]);

/**
 * Whether the device itself refused a new copy of a release: a write, a rename, the space, a file
 * that the card changed after its download. Not `unreadable` and `target_exists`, which are of the
 * held copy: the next attempt finds it whole, or says what it is.
 */
export function refusedByDevice({ outcome }: AttemptReport): boolean {
  if (outcome.kind !== 'failed') return false;
  const { step, reason } = outcome;
  if (step === 'stage') return reason !== 'unreadable' && reason !== 'target_exists';
  return step === 'space' || (step === 'io' && isSystemErrorCode(reason));
}

/**
 * What a settled attempt means for the candidate it was for; null when the downloader's own retry
 * is still the right thing. `replaces`: the attempt may replace a copy that cannot be read, so one
 * that is `unreadable` all the same never gives way, and no retry changes that.
 */
export function candidateEndOf(report: AttemptReport, replaces = false): CandidateEnd | null {
  const { outcome } = report;
  switch (outcome.kind) {
    case 'staged':
      return { kind: 'staged', target: outcome.target };
    case 'nothing':
      return { kind: 'next', why: 'nothing' };
    case 'refused':
      return { kind: 'next', why: 'refused' };
    case 'rejected':
      return {
        kind: 'next',
        why:
          outcome.step === 'manifest' && KEY_REJECTIONS.has(outcome.reason)
            ? 'rejected_key'
            : 'rejected',
      };
    case 'failed':
      if (
        outcome.step === 'manifest' &&
        (outcome.reason === 'not_found' || outcome.reason === 'status')
      ) {
        return { kind: 'next', why: 'not_served' };
      }
      if (outcome.step === 'stage' && outcome.reason === 'unreadable') {
        const gaveUp = replaces || report.failures >= REPAIR_FAILURES_BEFORE_NEXT;
        return gaveUp ? { kind: 'next', why: 'unreadable' } : null;
      }
      return report.failures < REPAIR_FAILURES_BEFORE_NEXT
        ? null
        : { kind: 'next', why: 'failing' };
  }
}

/**
 * Fetches a release with no token, stages it and asks for it (see the top of this file). Resolves
 * `done` true once the request is written.
 */
export function startRepair(parts: RepairParts): RunningRepair {
  const { settings, record } = parts;
  const clock = parts.clock ?? systemClock;
  const write = parts.writeRequest ?? writeRequest;
  const stopSignal = new AbortController();
  let downloader: Downloader | null = null;

  const config = (fileBase: string): DownloadConfig => ({
    fileBase,
    apiOrigin: settings.environment,
    product: settings.product,
    environment: settings.environment,
    trustDir: settings.trustDir,
    updateDir: settings.updateDir,
    releasesDir: settings.releasesDir,
    running: { key: settings.release, state: RUNNING_STATE },
    keepFreeBytes: parts.keepFreeBytes,
    repairMode: true,
  });

  /** The version of the key set the device holds now; 1 when none reads. */
  const heldKeySetVersion = async (): Promise<number> => {
    const trust = await loadTrust({
      trustDir: settings.trustDir,
      dataKeySetPath: join(settings.updateDir, KEYSET_FILE),
    }).catch(() => null);
    return trust?.ok === true ? trust.keySet.version : 1;
  };

  /**
   * One candidate, with a downloader of its own: until it is staged, gives way, or a stop.
   * `replaceUnreadable`: a copy of it that cannot be read gives way to the new one (stage.ts).
   */
  const fetchCandidate = async (
    target: ReleaseKey,
    fileBase: string,
    replaceUnreadable = false,
  ): Promise<CandidateEnd> => {
    // The version held: no newer key set is asked for through the pointer's path, as nothing
    // names one. A candidate rejected for its key is what the probe below is for.
    const keysetVersion = await heldKeySetVersion();
    let settle: (end: CandidateEnd) => void = () => undefined;
    const ended = new Promise<CandidateEnd>((resolve) => {
      settle = resolve;
    });
    let deviceOnly = true;
    const fetching = new Downloader({
      ...config(fileBase),
      replaceUnreadable,
      imageFeatures: parts.imageFeatures,
      clock,
      ...(parts.rateBytesPerSecond === undefined
        ? {}
        : { rateBytesPerSecond: parts.rateBytesPerSecond }),
      record,
      // No token: the file host needs none (U4), and repair mode opens no state store.
      token: async () => null,
      onOutcome: (report) => {
        deviceOnly &&= refusedByDevice(report);
        const end = candidateEndOf(report, replaceUnreadable);
        if (end === null) return;
        const refused = replaceUnreadable && deviceOnly && end.kind === 'next';
        settle(refused ? { kind: 'next', why: 'not_replaced' } : end);
      },
    });
    downloader = fetching;
    const onStop = () => settle({ kind: 'stopped' });
    stopSignal.signal.addEventListener('abort', onStop, { once: true });
    try {
      if (stopSignal.signal.aborted) return { kind: 'stopped' };
      record('update_repair_started', { sequence: target.sequence, keysetVersion });
      fetching.offer({ product: settings.product, target, keysetVersion });
      return await ended;
    } finally {
      stopSignal.signal.removeEventListener('abort', onStop);
      await fetching.stop();
    }
  };

  /**
   * One candidate to its end: with the probe for a newer key set where its key was the reason, and
   * with its request written once it is staged.
   */
  const tryCandidate = async (
    target: ReleaseKey,
    fileBase: string,
    replaceUnreadable = false,
  ): Promise<CandidateEnd> => {
    let end = await fetchCandidate(target, fileBase, replaceUnreadable);
    if (end.kind === 'next' && end.why === 'rejected_key') {
      // Once per try, and each probe stops at KEYSET_PROBE_MAX sets: bounded.
      const probe = await probeKeySets(
        { ...config(fileBase), clock },
        stopSignal.signal,
        (version) => record('update_keyset_installed', { version }),
      );
      record('update_repair_keyset_probe', {
        sequence: target.sequence,
        version: probe.version,
        accepted: probe.accepted,
        ended: probe.ended,
      });
      if (probe.accepted > 0) end = await fetchCandidate(target, fileBase, replaceUnreadable);
    }
    if (end.kind === 'staged') {
      await write(settings.updateDir, { release: end.target, baseline: REPAIR_BASELINE });
      record('update_repair_requested', { sequence: end.target.sequence });
    } else if (end.kind === 'next') {
      record('update_repair_next', { sequence: target.sequence, outcome: end.why });
    }
    return end;
  };

  /** One pass over the candidates: true once the request is written, false when none is left. */
  const pass = async (
    candidates: readonly RepairCandidate[],
    fileBase: string,
  ): Promise<boolean> => {
    let target: ReleaseKey | null = null;
    let demoted: ReleaseKey | null = null;
    for (const { key, role } of candidates) {
      // The release this process runs is not fetched again (the downloader has nothing to do).
      if (sameKey(key, settings.release)) continue;
      if (role === 'demoted') {
        demoted = key;
        continue;
      }
      const end = await tryCandidate(key, fileBase);
      if (end.kind !== 'next') return end.kind === 'staged';
      if (role === 'target' && end.why === 'unreadable') target = key;
    }
    if (target === null) return false;
    // No confirmed release came either: the target once more, over its copy (CMS-319).
    record('update_repair_replacing', { sequence: target.sequence });
    const end = await tryCandidate(target, fileBase, true);
    if (end.kind !== 'next') return end.kind === 'staged';
    if (demoted === null || (end.why !== 'unreadable' && end.why !== 'not_replaced')) return false;
    return (await tryCandidate(demoted, fileBase)).kind === 'staged';
  };

  const run = async (): Promise<boolean> => {
    const { fileBase } = parts;
    if (fileBase === null) {
      record('update_repair_held', { reason: 'no_file_host' });
      return false;
    }
    while (!stopSignal.signal.aborted) {
      let reason: 'no_target' | 'no_release_left' | 'failed';
      try {
        const candidates = await repairCandidates(settings.updateDir);
        if (candidates.length === 0) reason = 'no_target';
        else if (await pass(candidates, fileBase)) return true;
        else reason = 'no_release_left';
      } catch (error) {
        // A request that could not be written, or an error nothing expected: the release may
        // already be staged, and the next pass finds it so.
        record('update_repair_failed', { error: error instanceof Error ? error.name : 'unknown' });
        reason = 'failed';
      }
      if (stopSignal.signal.aborted) return false;
      record('update_repair_held', { reason, retryInMs: REPAIR_RETRY_MS });
      try {
        await clock.sleep(REPAIR_RETRY_MS, stopSignal.signal);
      } catch {
        return false;
      }
    }
    return false;
  };

  const done = run().catch((error: unknown) => {
    // The loop catches what its passes throw; this is for the log's own trouble.
    try {
      record('update_repair_failed', { error: error instanceof Error ? error.name : 'unknown' });
    } catch {
      // Nothing more to say it with.
    }
    return false;
  });
  return {
    done,
    status: () => ({
      download: downloader?.status() ?? null,
      waiting: downloader?.waiting() ?? null,
    }),
    stop: async () => {
      stopSignal.abort();
      await downloader?.stop();
      await done;
    },
  };
}
