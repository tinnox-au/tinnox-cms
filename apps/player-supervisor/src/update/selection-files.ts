// The launcher's two files in `<dataRoot>/update/` (docs/linux-player-update-design.md, section
// 2): `selection.json` and `marks.json`, their format, their strict reading, and the write that
// replaces one atomically. What they mean is selection.ts. The launcher is their only writer; the
// supervisor may read them (its status, and whether a release rests).
//
// The format is the state file's (src/state-file.ts): two lines, a small JSON header with the
// format's name, its version, the length and the SHA-256 of the second line, then one JSON
// object. A file cut short or with a changed byte is noticed and never read as a selection. The
// code is a copy, not an import: the launcher is frozen into the image and may import only
// `node:` modules, selection.ts and release.ts (design section 11), while state-file.ts changes
// with the supervisor; and each file names its own format, so a state file is never read as a
// selection or the other way round.
//
// The write, as the state file's: a new temporary file, synced; the current file kept as the
// previous generation (a hard link renamed into place) when it can be read, so a generation
// that cannot be read never replaces a good one; the rename over the file; a sync of the
// directory. A process that stops at any point leaves the old file or the new one. Whether that
// holds through a power cut depends on the storage (design section 12).
//
// The reading. The selection is the file, or the previous generation when the file cannot be
// read, or lost. The marks are the union of both generations that can be read (design section
// 2): the highest floor and every entry of both lists, so a write the storage lost cannot lower
// the floor or forget a bad release.
//
// The fields are checked by hand (no zod in the launcher). A field this launcher does not know
// makes the file unreadable: only this launcher writes it, so such a file is not its own.
//
// A read never throws: a file that cannot be read for any reason (an I/O error, a permission, a
// directory in its place) is `unreadable`, so the launcher still starts something (design section
// 13). A write rejects, and the launcher decides what follows.
import { createHash } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, rename, rm, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MAX_LEVEL, MAX_SEQUENCE } from './release.ts';
import {
  COUNTS_MAX,
  MARKS_LIST_MAX,
  mergeMarks,
  type Baseline,
  type ConfirmedMark,
  type LastResult,
  type Marks,
  type Pending,
  type ReleaseCounts,
  type ReleaseKey,
  type ResultCode,
  type Selection,
  type Trial,
} from './selection.ts';

export const SELECTION_FILE = 'selection.json';
export const MARKS_FILE = 'marks.json';
export const PREVIOUS_SUFFIX = '.previous';
export const TEMP_SUFFIX = '.tmp';

const SELECTION_FORMAT = 'tinnox-player-selection';
const MARKS_FORMAT = 'tinnox-player-marks';
const FORMAT_VERSION = 1;
const HEADER_MAX_BYTES = 512;
/** Far above either file at its bounds (128 entries per list, 16 counts, one baseline). */
export const SELECTION_MAX_BYTES = 64 * 1024;
export const MARKS_MAX_BYTES = 64 * 1024;

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;
const NEWLINE = 0x0a;

/** Why a file could not be read: a short code for the log, never its content. */
export type UnreadableReason =
  | 'not_a_file'
  | 'too_large'
  | 'no_header'
  | 'bad_header'
  | 'unknown_version'
  | 'length_mismatch'
  | 'checksum_mismatch'
  | 'bad_json'
  | 'bad_fields'
  /** The read itself failed: an I/O error, a permission, a name that is not a file. */
  | 'io';

export type Generation<T> =
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable'; readonly reason: UnreadableReason }
  | { readonly kind: 'read'; readonly value: T };

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The bytes of a two-line file of `format` that holds `body`. */
export function encodeRecordFile(format: string, body: unknown): Buffer {
  const bytes = Buffer.from(JSON.stringify(body), 'utf8');
  const header = JSON.stringify({
    format,
    version: FORMAT_VERSION,
    bytes: bytes.length,
    sha256: sha256Hex(bytes),
  });
  return Buffer.concat([Buffer.from(`${header}\n`, 'utf8'), bytes, Buffer.from('\n', 'utf8')]);
}

/** Reads a two-line file of `format`: the parsed second line, or why it cannot be trusted. */
export function decodeRecordFile(
  format: string,
  bytes: Uint8Array,
  maxBytes: number,
): Generation<unknown> {
  const bad = (reason: UnreadableReason): Generation<unknown> => ({ kind: 'unreadable', reason });
  if (bytes.byteLength > maxBytes) return bad('too_large');
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerEnd = file.indexOf(NEWLINE);
  if (headerEnd === -1 || headerEnd > HEADER_MAX_BYTES) return bad('no_header');
  let header: unknown;
  try {
    header = JSON.parse(file.subarray(0, headerEnd).toString('utf8'));
  } catch {
    return bad('bad_header');
  }
  if (!isPlainObject(header) || header['format'] !== format) return bad('bad_header');
  if (header['version'] !== FORMAT_VERSION) {
    return bad(Number.isSafeInteger(header['version']) ? 'unknown_version' : 'bad_header');
  }
  const length = header['bytes'];
  const digest = header['sha256'];
  if (
    typeof length !== 'number' ||
    !Number.isSafeInteger(length) ||
    length < 0 ||
    typeof digest !== 'string' ||
    !/^[0-9a-f]{64}$/.test(digest)
  ) {
    return bad('bad_header');
  }
  const bodyStart = headerEnd + 1;
  if (file.length !== bodyStart + length + 1 || file[file.length - 1] !== NEWLINE) {
    return bad('length_mismatch');
  }
  const body = file.subarray(bodyStart, bodyStart + length);
  if (sha256Hex(body) !== digest) return bad('checksum_mismatch');
  try {
    return { kind: 'read', value: JSON.parse(body.toString('utf8')) };
  } catch {
    return bad('bad_json');
  }
}

// ---------------------------------------------------------------------------------------------
// The fields. Each reader returns the value or null; a null anywhere makes the file unreadable.

/** True when `value` is an object with exactly these fields. */
export const hasExactly = (
  value: unknown,
  fields: readonly string[],
): value is Record<string, unknown> =>
  isPlainObject(value) &&
  Object.keys(value).length === fields.length &&
  fields.every((field) => Object.hasOwn(value, field));

const isCount = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

/** A sequence: 1 to 15 digits, as a directory name can hold it (MAX_SEQUENCE of release.ts). */
export const isSequence = (value: unknown): value is number =>
  isCount(value, MAX_SEQUENCE) && value >= 1;

/** A `minSequence` or a floor: 0 up to the highest sequence. */
const isFloor = (value: unknown): value is number => isCount(value, MAX_SEQUENCE);

/** A stored-state level, or null when none is known (MAX_LEVEL of release.ts). */
const isLevel = (value: unknown): value is number | null =>
  value === null || (isCount(value, MAX_LEVEL) && value >= 1);
const CODE = /^[a-z0-9_]{1,40}$/;
export const isCode = (value: unknown): value is string =>
  typeof value === 'string' && CODE.test(value);

export function readKey(value: unknown): ReleaseKey | null {
  if (!hasExactly(value, ['sequence', 'manifestHash'])) return null;
  const { sequence, manifestHash } = value;
  if (!isSequence(sequence)) return null;
  if (typeof manifestHash !== 'string' || !/^[0-9a-f]{64}$/.test(manifestHash)) return null;
  return { sequence, manifestHash };
}

/** A key or null for the factory release; `undefined` when the value is neither. */
function readKeyOrNull(value: unknown): ReleaseKey | null | undefined {
  if (value === null) return null;
  return readKey(value) ?? undefined;
}

const REGISTRATION_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const ALIVE = /^[a-z_]{1,32}$/;
const RECORD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const UNREADABLE_MAX = 32;

/**
 * A baseline (selection.ts): the four named fields are checked; any other field is kept as it
 * is, for the supervisor that reads it. The size is held by the file that carries it.
 */
export function readBaseline(value: unknown): Baseline | null {
  if (!isPlainObject(value)) return null;
  const { registration, publication, alive, unreadable } = value;
  if (!hasExactly(registration, ['stored', 'id'])) return null;
  if (typeof registration['stored'] !== 'boolean') return null;
  const id = registration['id'];
  if (!(id === null || (typeof id === 'string' && REGISTRATION_ID.test(id)))) return null;
  if (!hasExactly(publication, ['stored']) || typeof publication['stored'] !== 'boolean') {
    return null;
  }
  if (typeof alive !== 'string' || !ALIVE.test(alive)) return null;
  if (
    !Array.isArray(unreadable) ||
    unreadable.length > UNREADABLE_MAX ||
    !unreadable.every((name) => typeof name === 'string' && RECORD_NAME.test(name))
  ) {
    return null;
  }
  return value as Baseline;
}

function readTrial(value: unknown): Trial | null | undefined {
  if (value === null) return null;
  if (!hasExactly(value, ['release', 'from', 'minSequence', 'rules', 'baseline'])) return undefined;
  const release = readKey(value['release']);
  const from = readKeyOrNull(value['from']);
  const { minSequence, rules } = value;
  const baseline = value['baseline'] === null ? null : readBaseline(value['baseline']);
  if (release === null || from === undefined || !isFloor(minSequence)) return undefined;
  if (minSequence > release.sequence) return undefined;
  if (rules !== 'all' && rules !== 'state_and_reports') return undefined;
  if (value['baseline'] !== null && baseline === null) return undefined;
  return { release, from, minSequence, rules, baseline };
}

function readPending(value: unknown): Pending | null | undefined {
  if (value === null) return null;
  if (!hasExactly(value, ['release', 'reason'])) return undefined;
  const release = readKey(value['release']);
  if (release === null || !isCode(value['reason'])) return undefined;
  return { release, reason: value['reason'] };
}

const RESULTS: readonly ResultCode[] = [
  'confirmed',
  'failed',
  'cut_off',
  'stopped',
  'inconclusive',
  'environment',
  'demoted',
  'rejected',
];

function readLast(value: unknown): LastResult | null | undefined {
  if (value === null) return null;
  if (!hasExactly(value, ['result', 'sequence', 'reason'])) return undefined;
  const { result, sequence, reason } = value;
  if (!RESULTS.includes(result as ResultCode) || !isSequence(sequence)) return undefined;
  if (!(reason === null || isCode(reason))) return undefined;
  return { result: result as ResultCode, sequence, reason };
}

function readCounts(value: unknown): ReleaseCounts[] | null {
  if (!Array.isArray(value) || value.length > COUNTS_MAX) return null;
  const counts: ReleaseCounts[] = [];
  for (const entry of value) {
    if (!hasExactly(entry, ['release', 'deferrals', 'stops', 'demotions'])) return null;
    const release = readKey(entry['release']);
    const { deferrals, stops, demotions } = entry;
    if (release === null || !isCount(deferrals) || !isCount(stops) || !isCount(demotions)) {
      return null;
    }
    counts.push({ release, deferrals, stops, demotions });
  }
  return counts;
}

const SELECTION_FIELDS = [
  'current',
  'currentDamaged',
  'previous',
  'demoted',
  'trial',
  'pending',
  'level',
  'ends',
  'counts',
  'last',
] as const;

/** The selection in a parsed file body, or null when any field is wrong or unknown. */
export function readSelectionBody(value: unknown): Selection | null {
  if (!hasExactly(value, SELECTION_FIELDS)) return null;
  const current = readKeyOrNull(value['current']);
  const previous = readKeyOrNull(value['previous']);
  const demoted = readKeyOrNull(value['demoted']);
  const trial = readTrial(value['trial']);
  const pending = readPending(value['pending']);
  const last = readLast(value['last']);
  const counts = readCounts(value['counts']);
  const { currentDamaged, level, ends } = value;
  if (current === undefined || previous === undefined || trial === undefined) return null;
  if (demoted === undefined || pending === undefined || last === undefined) return null;
  if (counts === null || typeof currentDamaged !== 'boolean' || !isLevel(level)) return null;
  let readEnds: Selection['ends'] = null;
  if (ends !== null) {
    if (!hasExactly(ends, ['release', 'count'])) return null;
    const { release, count } = ends;
    if (typeof release !== 'string' || !/^(factory|[1-9][0-9]{0,14}-[0-9a-f]{12})$/.test(release)) {
      return null;
    }
    if (!isCount(count, 1_000)) return null;
    readEnds = { release, count };
  }
  return {
    current,
    currentDamaged,
    previous,
    demoted,
    trial,
    pending,
    level,
    ends: readEnds,
    counts,
    last,
  };
}

function readKeyList(value: unknown): ReleaseKey[] | null {
  if (!Array.isArray(value) || value.length > MARKS_LIST_MAX) return null;
  const keys: ReleaseKey[] = [];
  for (const entry of value) {
    const key = readKey(entry);
    if (key === null) return null;
    keys.push(key);
  }
  return keys;
}

/** The marks in a parsed file body, or null when any field is wrong or unknown. */
export function readMarksBody(value: unknown): Marks | null {
  if (!hasExactly(value, ['floor', 'confirmed', 'bad', 'level'])) return null;
  const { floor, confirmed, level } = value;
  const bad = readKeyList(value['bad']);
  if (!isFloor(floor) || bad === null || !isLevel(level)) return null;
  if (!Array.isArray(confirmed) || confirmed.length > MARKS_LIST_MAX) return null;
  const marks: ConfirmedMark[] = [];
  for (const entry of confirmed) {
    if (!hasExactly(entry, ['release', 'minSequence'])) return null;
    const release = readKey(entry['release']);
    const { minSequence } = entry;
    if (release === null || !isFloor(minSequence) || minSequence > release.sequence) return null;
    marks.push({ release, minSequence });
  }
  return { floor, confirmed: marks, bad, level };
}

// ---------------------------------------------------------------------------------------------
// The disk.

const errorCode = (error: unknown): string | null =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;

/** Syncs a directory, so the names in it (a new file, a rename) are on the storage. */
export async function syncDirectory(path: string): Promise<void> {
  const directory = await open(path, 'r');
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

/**
 * Makes the update directory with mode 0700 if it is missing (its parent must exist) and syncs
 * the parent then. Throws when the path is not a directory: a link in its place is refused.
 */
export async function openUpdateDirectory(dir: string): Promise<void> {
  let made = true;
  try {
    await mkdir(dir, { mode: DIRECTORY_MODE });
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error;
    made = false;
  }
  const info = await lstat(dir);
  if (!info.isDirectory()) throw new Error('the update directory is not a directory');
  if (made) await syncDirectory(dirname(dir));
}

/** Every temporary name the files of this module and notes.ts use. */
export const TEMP_NAMES: readonly string[] = [
  'selection.json',
  'selection.json.previous',
  'marks.json',
  'marks.json.previous',
  'request.json',
  'verdict.json',
].map((name) => `${name}${TEMP_SUFFIX}`);

/**
 * Removes what writes that did not finish left behind: how many there were, and the error codes
 * of those it could not remove. Never throws: a name that stays is written over with `wx` refused
 * (writeAtomically removes it first), so it costs at most a write.
 */
export async function removeTempFiles(
  dir: string,
): Promise<{ readonly removed: number; readonly failed: readonly string[] }> {
  let removed = 0;
  const failed: string[] = [];
  for (const name of TEMP_NAMES) {
    try {
      await rm(join(dir, name));
      removed += 1;
    } catch (error) {
      const code = errorCode(error);
      if (code !== 'ENOENT') failed.push(code ?? 'unknown');
    }
  }
  return { removed, failed };
}

/**
 * One file, read with lstat first: a link or a directory in its place cannot be read. Never
 * throws: any failure but a missing file is `unreadable`.
 */
export async function readGeneration(
  path: string,
  format: string,
  maxBytes: number,
): Promise<Generation<unknown>> {
  try {
    const info = await lstat(path);
    if (!info.isFile()) return { kind: 'unreadable', reason: 'not_a_file' };
    if (info.size > maxBytes) return { kind: 'unreadable', reason: 'too_large' };
    return decodeRecordFile(format, await readFile(path), maxBytes);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { kind: 'absent' };
    return { kind: 'unreadable', reason: 'io' };
  }
}

/** A generation whose body must also pass `read`. */
async function readTyped<T>(
  path: string,
  format: string,
  maxBytes: number,
  read: (value: unknown) => T | null,
): Promise<Generation<T>> {
  const generation = await readGeneration(path, format, maxBytes);
  if (generation.kind !== 'read') return generation;
  const value = read(generation.value);
  return value === null ? { kind: 'unreadable', reason: 'bad_fields' } : { kind: 'read', value };
}

/** The steps of a write, in order. A write runs only the steps that apply. */
export const WRITE_STEPS = [
  'write-temp',
  'sync-temp',
  'close-temp',
  'link-previous',
  'rename-previous',
  'rename',
  'sync-directory',
] as const;
export type WriteStep = (typeof WRITE_STEPS)[number];

/** For the fault tests: throwing fails the write there; never returning stops it there. */
export type WriteStepHook = (step: WriteStep, when: 'before' | 'after') => void | Promise<void>;

export interface AtomicWrite {
  readonly dir: string;
  readonly name: string;
  readonly bytes: Uint8Array;
  /**
   * Keep the current file as `<name>.previous` when this says it can be read. Without it there
   * is no previous generation (the notes).
   */
  readonly keepPrevious?: (current: Uint8Array) => boolean;
  readonly maxBytes?: number;
  readonly onWriteStep?: WriteStepHook;
}

/** Replaces one file (the steps are at the top of this file). Rejects on any I/O error. */
export async function writeAtomically(write: AtomicWrite): Promise<void> {
  const { dir, name, bytes, keepPrevious, onWriteStep } = write;
  const step = async (which: WriteStep, run: () => Promise<unknown>): Promise<void> => {
    await onWriteStep?.(which, 'before');
    await run();
    await onWriteStep?.(which, 'after');
  };
  const path = join(dir, name);
  const temp = `${path}${TEMP_SUFFIX}`;
  const previous = `${path}${PREVIOUS_SUFFIX}`;
  const previousTemp = `${previous}${TEMP_SUFFIX}`;

  let handle: FileHandle | null = null;
  try {
    await step('write-temp', async () => {
      // A new file each time (`wx`): a leftover, or a link someone put there, is never written
      // through.
      await rm(temp, { force: true });
      handle = await open(temp, 'wx', FILE_MODE);
      await handle.chmod(FILE_MODE);
      await handle.writeFile(bytes);
    });
    await step('sync-temp', async () => handle?.sync());
    await step('close-temp', async () => {
      const written = handle;
      handle = null;
      await written?.close();
    });
    if (keepPrevious !== undefined && (await currentIsWhole(path, write.maxBytes, keepPrevious))) {
      await step('link-previous', async () => {
        await rm(previousTemp, { force: true });
        await link(path, previousTemp);
      });
      await step('rename-previous', () => rename(previousTemp, previous));
    }
    await step('rename', () => rename(temp, path));
    await step('sync-directory', () => syncDirectory(dir));
  } catch (error) {
    await (handle as FileHandle | null)?.close().catch(() => undefined);
    throw error;
  }
}

async function currentIsWhole(
  path: string,
  maxBytes: number | undefined,
  whole: (current: Uint8Array) => boolean,
): Promise<boolean> {
  try {
    const info = await lstat(path);
    if (!info.isFile() || (maxBytes !== undefined && info.size > maxBytes)) return false;
    return whole(await readFile(path));
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false;
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// The selection and the marks.

export interface SelectionRead {
  /** Null: neither generation could be read (design section 2, "both generations lost"). */
  readonly selection: Selection | null;
  readonly source: 'file' | 'previous' | 'lost';
  readonly file: Generation<Selection>;
  readonly previous: Generation<Selection> | null;
}

export async function readSelection(dir: string): Promise<SelectionRead> {
  const path = join(dir, SELECTION_FILE);
  const file = await readTyped(path, SELECTION_FORMAT, SELECTION_MAX_BYTES, readSelectionBody);
  if (file.kind === 'read') return { selection: file.value, source: 'file', file, previous: null };
  const previous = await readTyped(
    `${path}${PREVIOUS_SUFFIX}`,
    SELECTION_FORMAT,
    SELECTION_MAX_BYTES,
    readSelectionBody,
  );
  if (previous.kind === 'read') {
    return { selection: previous.value, source: 'previous', file, previous };
  }
  return { selection: null, source: 'lost', file, previous };
}

export interface MarksRead {
  /** Null: neither generation could be read. */
  readonly marks: Marks | null;
  readonly file: Generation<Marks>;
  readonly previous: Generation<Marks>;
}

export async function readMarks(dir: string): Promise<MarksRead> {
  const path = join(dir, MARKS_FILE);
  const file = await readTyped(path, MARKS_FORMAT, MARKS_MAX_BYTES, readMarksBody);
  const previous = await readTyped(
    `${path}${PREVIOUS_SUFFIX}`,
    MARKS_FORMAT,
    MARKS_MAX_BYTES,
    readMarksBody,
  );
  const read = [file, previous].flatMap((g) => (g.kind === 'read' ? [g.value] : []));
  const [first, second] = read;
  const marks = first === undefined ? null : mergeMarks(first, second ?? first);
  return { marks, file, previous };
}

const wholeAs =
  <T>(format: string, maxBytes: number, read: (value: unknown) => T | null) =>
  (bytes: Uint8Array): boolean => {
    const generation = decodeRecordFile(format, bytes, maxBytes);
    return generation.kind === 'read' && read(generation.value) !== null;
  };

export function encodeSelection(selection: Selection): Buffer {
  const bytes = encodeRecordFile(SELECTION_FORMAT, selection);
  if (bytes.length > SELECTION_MAX_BYTES) throw new Error('the selection is too large');
  return bytes;
}

export function encodeMarks(marks: Marks): Buffer {
  const bytes = encodeRecordFile(MARKS_FORMAT, marks);
  if (bytes.length > MARKS_MAX_BYTES) throw new Error('the marks are too large');
  return bytes;
}

export async function writeSelection(
  dir: string,
  selection: Selection,
  onWriteStep?: WriteStepHook,
): Promise<void> {
  await writeAtomically({
    dir,
    name: SELECTION_FILE,
    bytes: encodeSelection(selection),
    keepPrevious: wholeAs(SELECTION_FORMAT, SELECTION_MAX_BYTES, readSelectionBody),
    maxBytes: SELECTION_MAX_BYTES,
    ...(onWriteStep === undefined ? {} : { onWriteStep }),
  });
}

/**
 * Writes the marks. Give it the marks as `readMarks` returned them, merged with the change, so
 * the new file holds everything both generations held.
 */
export async function writeMarks(
  dir: string,
  marks: Marks,
  onWriteStep?: WriteStepHook,
): Promise<void> {
  await writeAtomically({
    dir,
    name: MARKS_FILE,
    bytes: encodeMarks(marks),
    keepPrevious: wholeAs(MARKS_FORMAT, MARKS_MAX_BYTES, readMarksBody),
    maxBytes: MARKS_MAX_BYTES,
    ...(onWriteStep === undefined ? {} : { onWriteStep }),
  });
}
