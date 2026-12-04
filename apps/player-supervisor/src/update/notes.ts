// The two one-way notes from the supervisor to the launcher (docs/linux-player-update-design.md,
// section 6): `request.json` (step S1, a trial is asked for) and `verdict.json` (step S4, how the
// trial or a restored release judged itself). The supervisor writes them; the launcher reads and
// removes them, and at its start removes any it finds unread (section 2, step 2).
//
// A note is trusted for one thing: naming a release. Every decision on it is checked again
// against the release's own verified facts, the marks and the selection (selection.ts).
//
// The format is the selection's two lines with a checksum (selection-files.ts), so a note cut
// short by a power cut is noticed. The write is new file, sync, rename, sync of the directory,
// with no previous generation. Unlike the launcher's own files, a note comes from a supervisor
// that a later release may change: a field this reader does not know is ignored, unless the
// note names it in `critical` (as a manifest does, design 3.1), which refuses the note.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  encodeRecordFile,
  isCode,
  isPlainObject,
  readBaseline,
  readGeneration,
  readKey,
  syncDirectory,
  writeAtomically,
} from './selection-files.ts';
import { FACTORY, type NoteRead, type TrialRequest, type Verdict } from './selection.ts';

export const REQUEST_FILE = 'request.json';
export const VERDICT_FILE = 'verdict.json';

const REQUEST_FORMAT = 'tinnox-player-request';
const VERDICT_FORMAT = 'tinnox-player-verdict';
/** A request carries a baseline that a later supervisor may grow; a verdict is a few fields. */
export const REQUEST_MAX_BYTES = 8 * 1024;
export const VERDICT_MAX_BYTES = 1024;

const REQUEST_FIELDS = ['critical', 'release', 'baseline'];
const VERDICT_FIELDS = ['critical', 'release', 'result', 'reason'];
const CRITICAL_MAX = 16;

/** False when `critical` is missing, malformed or names a field this reader does not know. */
function criticalUnderstood(value: Record<string, unknown>, known: readonly string[]): boolean {
  const { critical } = value;
  return (
    Array.isArray(critical) &&
    critical.length <= CRITICAL_MAX &&
    critical.every((name) => typeof name === 'string' && known.includes(name))
  );
}

/** The request in a parsed note body, or null. */
export function readRequestBody(value: unknown): TrialRequest | null {
  if (!isPlainObject(value) || !criticalUnderstood(value, REQUEST_FIELDS)) return null;
  const release = readKey(value['release']);
  const baseline = readBaseline(value['baseline']);
  if (release === null || baseline === null) return null;
  return { release, baseline };
}

/** The verdict in a parsed note body, or null. */
export function readVerdictBody(value: unknown): Verdict | null {
  if (!isPlainObject(value) || !criticalUnderstood(value, VERDICT_FIELDS)) return null;
  const { result, reason } = value;
  const release = value['release'] === FACTORY ? FACTORY : readKey(value['release']);
  if (release === null) return null;
  if (result === 'failed') {
    if (!isCode(reason)) return null;
    return { release, result, reason };
  }
  if (result !== 'confirmed' && result !== 'inconclusive') return null;
  if (reason !== null && reason !== undefined) return null;
  return { release, result, reason: null };
}

export function encodeRequest(request: TrialRequest): Buffer {
  const bytes = encodeRecordFile(REQUEST_FORMAT, { critical: [], ...request });
  if (bytes.length > REQUEST_MAX_BYTES) throw new Error('the request is too large');
  return bytes;
}

export function encodeVerdict(verdict: Verdict): Buffer {
  return encodeRecordFile(VERDICT_FORMAT, { critical: [], ...verdict });
}

/** Step S1, by the supervisor: after this it closes its state store and exits. */
export async function writeRequest(dir: string, request: TrialRequest): Promise<void> {
  if (readRequestBody({ critical: [], ...request }) === null) {
    throw new Error('the request does not match its format');
  }
  await writeAtomically({ dir, name: REQUEST_FILE, bytes: encodeRequest(request) });
}

/** Step S4, by the supervisor on trial, or by a restored release judging itself. */
export async function writeVerdict(dir: string, verdict: Verdict): Promise<void> {
  if (readVerdictBody({ critical: [], ...verdict }) === null) {
    throw new Error('the verdict does not match its format');
  }
  await writeAtomically({ dir, name: VERDICT_FILE, bytes: encodeVerdict(verdict) });
}

async function readNote<T>(
  path: string,
  format: string,
  maxBytes: number,
  read: (value: unknown) => T | null,
): Promise<NoteRead<T>> {
  const generation = await readGeneration(path, format, maxBytes);
  if (generation.kind === 'absent') return { kind: 'none' };
  if (generation.kind === 'unreadable') return { kind: 'unreadable', reason: generation.reason };
  const note = read(generation.value);
  return note === null ? { kind: 'unreadable', reason: 'bad_fields' } : { kind: 'note', note };
}

export const readRequest = (dir: string): Promise<NoteRead<TrialRequest>> =>
  readNote(join(dir, REQUEST_FILE), REQUEST_FORMAT, REQUEST_MAX_BYTES, readRequestBody);

export const readVerdict = (dir: string): Promise<NoteRead<Verdict>> =>
  readNote(join(dir, VERDICT_FILE), VERDICT_FORMAT, VERDICT_MAX_BYTES, readVerdictBody);

/**
 * Removes one note, or both, and syncs the directory. A missing note is no error. Never throws:
 * it returns the error codes of what failed (empty when nothing did), for the launcher to log. A
 * note that stays is read again as what it is: a directory in its place is `unreadable`.
 */
export async function removeNotes(
  dir: string,
  names: readonly string[] = [REQUEST_FILE, VERDICT_FILE],
): Promise<string[]> {
  const failed: string[] = [];
  const attempt = async (run: () => Promise<void>): Promise<void> => {
    try {
      await run();
    } catch (error) {
      failed.push(errorCode(error) ?? 'unknown');
    }
  };
  for (const name of names) await attempt(() => rm(join(dir, name), { force: true }));
  await attempt(() => syncDirectory(dir));
  return failed;
}

const errorCode = (error: unknown): string | null =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;
