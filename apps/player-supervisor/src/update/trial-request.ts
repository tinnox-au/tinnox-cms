// Step S1 (docs/linux-player-update-design.md, section 6): how the running supervisor asks the
// launcher for a trial of the release that waits. The schedule decides when (schedule.ts) and
// calls `requestTrial`:
//   1. hard-link the state file to `state.json.before-trial`, the copy the trial's registration
//      check is made against (section 7.1);
//   2. read the baseline from that copy (baseline.ts), with the page's last report and the names
//      of the records the store could not read when it opened;
//   3. write `request.json` with it (notes.ts);
//   4. close the state store and exit. The launcher does the rest.
// The baseline comes from the copy's own bytes, not from the store: a store write between two
// reads would otherwise leave the request's baseline and the copy holding different
// registrations.
import { link, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { AliveRecord } from '@tinnox/player-state/alive-route';
import type { Log } from '../log.ts';
import { trialBaseline, type TrialBaseline } from './baseline.ts';
import { writeRequest as writeRequestNote } from './notes.ts';
import { errorCode } from './release.ts';
import { syncDirectory } from './selection-files.ts';
import type { ReleaseKey, TrialRequest } from './selection.ts';

/** A page whose last report is older than this is `silent` in the baseline (section 7.1). */
export const SILENT_AFTER_MS = 30_000;

/**
 * What step S1 needs of the state store (FileStateStore): the names of the records it could not
 * read when it opened, and to close it.
 */
export interface TrialStateStore {
  unreadableAtOpen(): readonly string[];
  close(): Promise<void>;
}

/** What the baseline takes of a kept state file (StateCopy of file-state-store.ts). */
export interface CopyFacts {
  /** The registration it holds, as this build reads it; null for none. */
  readonly registration: { readonly registrationId: string } | null;
  /** It holds an active publication this build reads. */
  readonly active: boolean;
  /** The records it holds that this build cannot read, by name. */
  readonly unreadable: readonly string[];
}

/** The state file's name (state-file.ts; this folder imports no file above it but types). */
export const STATE_FILE_NAME = 'state.json';
export const BEFORE_TRIAL_FILE = `${STATE_FILE_NAME}.before-trial`;
// Ends in `.tmp`, which the state file removes at its start (state-file.ts): a link left by a
// power cut does not stay.
const BEFORE_TRIAL_TEMP = `${BEFORE_TRIAL_FILE}.tmp`;

export interface TrialRequestParts {
  readonly release: ReleaseKey;
  readonly store: TrialStateStore;
  /** The page's last report (AliveTracker). */
  readonly alive: { last(): AliveRecord | null };
  /**
   * Reads a kept state file's bytes with the store's own schemas (readStateCopy of
   * file-state-store.ts); null when they cannot be read.
   */
  readonly readCopy: (bytes: Uint8Array) => CopyFacts | null;
  /** The state file's directory: `<data dir>/state`. */
  readonly stateDir: string;
  readonly updateDir: string;
  /** Ends the process once the store is closed: the launcher reads the request. */
  readonly exit: () => void;
  readonly log: Log;
  /** For the tests: notes.ts's writeRequest. */
  readonly writeRequest?: (dir: string, request: TrialRequest) => Promise<void>;
}

/**
 * What the old supervisor recorded, for the trial's rule 1 and its table (section 7.1): the kept
 * copy's facts (null when there is no state file), the page's last report, and the records the
 * store could not read when it opened.
 */
export function baselineOf(
  copy: CopyFacts | null,
  unreadable: readonly string[],
  last: AliveRecord | null,
): TrialBaseline {
  return trialBaseline({
    registrationId: copy?.registration?.registrationId ?? null,
    publication: copy?.active ?? false,
    alive: last === null || last.ageMs > SILENT_AFTER_MS ? 'silent' : last.state,
    unreadable: [...unreadable, ...(copy?.unreadable ?? [])],
  });
}

/** A kept copy whose bytes the store's schemas cannot read: no baseline can be had from it. */
class CopyUnreadable extends Error {
  constructor() {
    super('the kept state file cannot be read');
    this.name = 'CopyUnreadable';
  }
}

/**
 * `state.json` kept as `state.json.before-trial`: a second name, put in place by a rename. True
 * when there was a state file to keep.
 */
async function keepStateBeforeTrial(stateDir: string): Promise<boolean> {
  const temp = join(stateDir, BEFORE_TRIAL_TEMP);
  const kept = join(stateDir, BEFORE_TRIAL_FILE);
  await rm(temp, { force: true });
  try {
    await link(join(stateDir, STATE_FILE_NAME), temp);
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
    // No state file: nothing to put back after the trial, and no copy of an older one may stay.
    await rm(kept, { force: true });
    await syncDirectory(stateDir);
    return false;
  }
  await rename(temp, kept);
  await syncDirectory(stateDir);
  return true;
}

/**
 * Step S1. True when the request is written and `exit` was called. False when the copy or the
 * request could not be written: the store stays open and the supervisor goes on running; the
 * schedule has written the attempt, so the next one waits from it. Nothing was written to the
 * selection, so that wait is the one this request was made under (schedule.ts, attemptSpacing):
 * 20 hours, or 30 minutes when the release still waits on the one retry after its first deferral,
 * a cut-off or stopped trial (design section 13.4).
 */
export async function requestTrial(parts: TrialRequestParts): Promise<boolean> {
  const { release, store, stateDir, updateDir, log } = parts;
  const write = parts.writeRequest ?? writeRequestNote;
  let step = 'keep_state';
  try {
    const last = parts.alive.last();
    const kept = await keepStateBeforeTrial(stateDir);
    // The copy is one inode that no store write changes (each write renames a new file over
    // state.json), so a baseline read from it is the state the trial is judged against.
    step = 'baseline';
    let copy: CopyFacts | null = null;
    if (kept) {
      copy = parts.readCopy(await readFile(join(stateDir, BEFORE_TRIAL_FILE)));
      if (copy === null) throw new CopyUnreadable();
    }
    const baseline = baselineOf(copy, store.unreadableAtOpen(), last);
    step = 'request';
    await write(updateDir, { release, baseline });
  } catch (error) {
    log('update_request_failed', {
      step,
      error: error instanceof Error ? error.name : 'unknown',
      code: errorCode(error),
    });
    return false;
  }
  log('update_requested', { sequence: release.sequence });
  // The writes asked for before this finish first; any later one is refused, so the file the
  // launcher's trial starts from is the one the copy was made of, give or take those writes.
  await store.close().catch(() => undefined);
  parts.exit();
  return true;
}
