// The state file on disk (docs/linux-player-build-plan.md, section 2.4): its format, the write
// that replaces it atomically, and what happens at start when it cannot be read. What the records
// mean is file-state-store.ts; this module only moves bytes.
//
// The directory holds, all with mode 0600 in a directory of mode 0700:
//   state.json                 the current state
//   state.json.previous        the state before the last change (see "The previous generation")
//   state.json.tmp, *.tmp      a write in progress; removed at start
//   state.json.unreadable-...  a file that could not be read, or a copy of one that holds a
//                              record this build cannot use, kept for a person to look at
//
// The format is two lines. The first is a small JSON header with the length and the SHA-256 of
// the second, which is the records as one JSON object. A file that is cut short, has a changed
// byte or was written by a format this build does not know is therefore noticed, and is never
// read as a state with a wrong credential in it.
//
// The write (StateFile.write), in this order:
//   1. write the new bytes to state.json.tmp, a new file;
//   2. sync it, so its bytes are on the storage before any name points at them;
//   3. keep the current file as state.json.previous (a hard link, renamed into place), or, for
//      a change that drops a registration or its credential, remove state.json.previous (and,
//      for a new registration or a local reset, state.json.before-trial, an update's copy of the
//      state before its trial);
//   4. rename state.json.tmp over state.json: one step for the file system, so a reader finds
//      the old file or the new one under that name, never a mix and never nothing;
//   5. sync the directory, so the rename itself is on the storage.
// A process that stops at any point leaves the old state or the new one. Whether that also holds
// when the power is cut depends on the storage keeping its promise about a sync, which no test
// in this repository can show: the hardware test T4 of the plan does that.
//
// The previous generation. If state.json cannot be read at start (storage that lost or damaged
// the last write), the supervisor falls back to state.json.previous instead of starting with no
// registration, which would mean a visit to pair the device again. That state is one change old.
// Two rules keep the fallback from bringing back what was deliberately dropped: a change that
// replaces or revokes the registration removes the previous generation before it is written, and
// the file that could not be read is kept aside, never read again. Each such event is logged.
import { createHash } from 'node:crypto';
import {
  chmod,
  copyFile,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  type FileHandle,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Log } from './log.ts';

export const STATE_FILE = 'state.json';
export const STATE_PREVIOUS_FILE = `${STATE_FILE}.previous`;
/** Every name that ends with this is a write that did not finish, and is removed at start. */
export const STATE_TEMP_SUFFIX = '.tmp';
export const STATE_TEMP_FILE = `${STATE_FILE}${STATE_TEMP_SUFFIX}`;
/**
 * The state file kept by an update before its trial (src/update/schedule.ts, step S1, which holds
 * the same name as BEFORE_TRIAL_FILE). A write with `dropBeforeTrial` removes it.
 */
export const STATE_BEFORE_TRIAL_FILE = `${STATE_FILE}.before-trial`;
const PREVIOUS_TEMP_FILE = `${STATE_PREVIOUS_FILE}${STATE_TEMP_SUFFIX}`;
/** A file that could not be read is kept under this prefix and the time it was found. */
export const STATE_UNREADABLE_PREFIX = `${STATE_FILE}.unreadable-`;
/**
 * How many files that could not be read are kept, and, counted apart, how many copies of a file
 * with a record this build cannot use; the oldest of each are removed.
 */
export const STATE_UNREADABLE_KEPT = 4;
/** The end of the name of a copy (StateFile.keepCopy). */
const COPY_SUFFIX = '-copy';

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;

const FORMAT = 'tinnox-player-state';
const FORMAT_VERSION = 1;
/** The header is about 150 bytes; a first line longer than this is not one. */
const HEADER_MAX_BYTES = 512;
/** Far above any real state (two manifests of at most a few megabytes each). */
export const STATE_FILE_MAX_BYTES = 64 * 1024 * 1024;
const NEWLINE = 0x0a;

/** The records of the state file, by name. This module does not look inside them. */
export type StateRecords = Readonly<Record<string, unknown>>;

/** Why a state file could not be read. A short code for the log; never any of its content. */
export type UnreadableReason =
  | 'not_a_file'
  | 'too_large'
  | 'no_header'
  | 'bad_header'
  | 'unknown_version'
  | 'length_mismatch'
  | 'checksum_mismatch'
  | 'bad_json'
  | 'not_an_object';

export type Decoded =
  | { readonly kind: 'records'; readonly records: StateRecords }
  | { readonly kind: 'unreadable'; readonly reason: UnreadableReason };

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The bytes of a state file that holds `records`. */
export function encodeStateFile(records: StateRecords): Buffer {
  const body = Buffer.from(JSON.stringify(records), 'utf8');
  const header = JSON.stringify({
    format: FORMAT,
    version: FORMAT_VERSION,
    bytes: body.length,
    sha256: sha256Hex(body),
  });
  return Buffer.concat([Buffer.from(`${header}\n`, 'utf8'), body, Buffer.from('\n', 'utf8')]);
}

const unreadable = (reason: UnreadableReason): Decoded => ({ kind: 'unreadable', reason });

/** Reads the bytes of a state file: the records, or why they cannot be trusted. */
export function decodeStateFile(bytes: Uint8Array): Decoded {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerEnd = file.indexOf(NEWLINE);
  if (headerEnd === -1 || headerEnd > HEADER_MAX_BYTES) return unreadable('no_header');
  let header: unknown;
  try {
    header = JSON.parse(file.subarray(0, headerEnd).toString('utf8'));
  } catch {
    return unreadable('bad_header');
  }
  if (!isPlainObject(header) || header['format'] !== FORMAT) return unreadable('bad_header');
  if (header['version'] !== FORMAT_VERSION) {
    return unreadable(Number.isSafeInteger(header['version']) ? 'unknown_version' : 'bad_header');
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
    return unreadable('bad_header');
  }
  const bodyStart = headerEnd + 1;
  // Exactly the body and its closing line end: a file cut short, or with anything after it, is
  // not the file that was written.
  if (file.length !== bodyStart + length + 1 || file[file.length - 1] !== NEWLINE) {
    return unreadable('length_mismatch');
  }
  const body = file.subarray(bodyStart, bodyStart + length);
  if (sha256Hex(body) !== digest) return unreadable('checksum_mismatch');
  let records: unknown;
  try {
    records = JSON.parse(body.toString('utf8'));
  } catch {
    return unreadable('bad_json');
  }
  if (!isPlainObject(records)) return unreadable('not_an_object');
  return { kind: 'records', records };
}

/** The steps of a write, in the order they run. A write runs only the steps that apply to it. */
export const WRITE_STEPS = [
  'write-temp',
  'sync-temp',
  'close-temp',
  'link-previous',
  'rename-previous',
  'remove-previous',
  'rename',
  'sync-directory',
] as const;
export type WriteStep = (typeof WRITE_STEPS)[number];

/**
 * Called before and after each step of a write. For the fault tests only: throwing fails the
 * write at that point, as an I/O error would, and never returning leaves the directory as a
 * process that stopped there would.
 */
export type WriteStepHook = (step: WriteStep, when: 'before' | 'after') => void | Promise<void>;

export interface StateFileOptions {
  readonly log: Log;
  /** The clock for the name of a file kept aside. */
  readonly now?: () => Date;
  readonly onWriteStep?: WriteStepHook;
}

export interface WriteOptions {
  /**
   * True for a change that replaces or revokes the registration: the previous generation is
   * removed instead of kept, so a later fallback cannot bring back what this change drops.
   */
  readonly dropPrevious: boolean;
  /**
   * With `dropPrevious`: the update's copy of the state before its trial goes too, so the release
   * restored after a failed trial does not put back the registration this change drops. True for
   * a new registration the server issued and for a person's local reset; false for a revoke (the
   * page marks one on any 401, also one its own bug caused, and a token the server did revoke is
   * refused anyway) and for the put-back itself, which the copy must outlive (design 7.1).
   */
  readonly dropBeforeTrial?: boolean;
}

export interface LoadedState {
  readonly records: StateRecords;
  /**
   * Where the records came from: the state file; the previous generation, because the state
   * file was missing or unreadable; or nowhere, because neither could be read or it is the
   * first start.
   */
  readonly source: 'file' | 'previous' | 'empty';
}

type Generation = Decoded | { readonly kind: 'absent' };

const errorCode = (error: unknown): string | null =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;

async function ignoreMissing(action: Promise<unknown>): Promise<void> {
  try {
    await action;
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
  }
}

/** Syncs a directory, so the names in it (a new file, a rename) are on the storage. */
async function syncDirectory(path: string): Promise<void> {
  const directory = await open(path, 'r');
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

/**
 * One state directory. It has no queue of its own: FileStateStore calls `load` and `write` one
 * at a time, and nothing else writes to the directory.
 */
export class StateFile {
  readonly #dir: string;
  readonly #log: Log;
  readonly #now: () => Date;
  readonly #hook: WriteStepHook | undefined;
  /** True when state.json exists, so there is a generation to keep as the previous one. */
  #current = false;

  private constructor(dir: string, options: StateFileOptions) {
    this.#dir = dir;
    this.#log = options.log;
    this.#now = options.now ?? (() => new Date());
    this.#hook = options.onWriteStep;
  }

  /**
   * Makes the directory (its parent must exist), holds it to mode 0700 and removes the files of
   * writes that did not finish. Throws when the path is not a directory this user owns.
   */
  static async open(dir: string, options: StateFileOptions): Promise<StateFile> {
    const file = new StateFile(dir, options);
    let made = true;
    try {
      await mkdir(dir, { mode: DIRECTORY_MODE });
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error;
      made = false;
    }
    // lstat: a link in place of the directory is refused, not followed.
    const info = await lstat(dir);
    if (!info.isDirectory()) throw new Error('the state directory is not a directory');
    // The directory's own name is held by its parent: every write syncs this directory, and
    // none would put its name on the storage. Only when it was made here, so a start on a data
    // partition that can no longer be written still reads the state.
    if (made) await syncDirectory(dirname(dir));
    if ((info.mode & 0o777) !== DIRECTORY_MODE) {
      await chmod(dir, DIRECTORY_MODE);
      options.log('state_mode_corrected', { what: 'directory' });
    }
    let removed = 0;
    for (const name of await readdir(dir)) {
      if (!name.endsWith(STATE_TEMP_SUFFIX)) continue;
      await rm(join(dir, name), { force: true, recursive: true });
      removed += 1;
    }
    if (removed > 0) options.log('state_temp_removed', { count: removed });
    return file;
  }

  #path(name: string): string {
    return join(this.#dir, name);
  }

  async #read(name: string): Promise<Generation> {
    const path = this.#path(name);
    let size: number;
    try {
      const info = await lstat(path);
      if (!info.isFile()) return unreadable('not_a_file');
      if ((info.mode & 0o777) !== FILE_MODE) {
        await chmod(path, FILE_MODE);
        this.#log('state_mode_corrected', { what: name === STATE_FILE ? 'file' : 'previous' });
      }
      size = info.size;
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return { kind: 'absent' };
      throw error;
    }
    if (size > STATE_FILE_MAX_BYTES) return unreadable('too_large');
    return decodeStateFile(await readFile(path));
  }

  /** The name a file is kept aside under: the prefix, the time, and what it was. */
  #asideName(what: 'file' | 'previous' | 'copy'): string {
    const stamp = this.#now().toISOString().replace(/[-:.]/g, '');
    return `${STATE_UNREADABLE_PREFIX}${stamp}-${what}`;
  }

  /** The names of the files kept aside, oldest first: the copies, or the files that were moved. */
  async #asideNames(copies: boolean): Promise<string[]> {
    return (await readdir(this.#dir))
      .filter(
        (name) => name.startsWith(STATE_UNREADABLE_PREFIX) && name.endsWith(COPY_SUFFIX) === copies,
      )
      .sort();
  }

  /**
   * Removes the oldest files kept aside, so a device that fails often does not fill its disk.
   * The copies are counted apart from the files that could not be read, so a copy never pushes
   * out the evidence of a damaged file.
   */
  async #pruneAside(): Promise<void> {
    for (const copies of [false, true]) {
      const kept = await this.#asideNames(copies);
      for (const name of kept.slice(0, Math.max(0, kept.length - STATE_UNREADABLE_KEPT))) {
        await rm(this.#path(name), { force: true, recursive: true });
      }
    }
  }

  async #setAside(name: string, what: 'file' | 'previous'): Promise<void> {
    await rename(this.#path(name), this.#path(this.#asideName(what)));
    await this.#pruneAside();
  }

  /** The records of a copy kept before, to compare with only; null when it cannot be read. */
  async #recordsOfCopy(name: string): Promise<StateRecords | null> {
    try {
      const info = await lstat(this.#path(name));
      if (!info.isFile() || info.size > STATE_FILE_MAX_BYTES) return null;
      const decoded = decodeStateFile(await readFile(this.#path(name)));
      return decoded.kind === 'records' ? decoded.records : null;
    } catch {
      return null;
    }
  }

  /**
   * Keeps a copy of the state file aside, for a file that could be read but holds a record this
   * build cannot use. The file itself stays in place, so every start finds the record again:
   * no copy is made when `alreadyKept` says a copy kept before holds the same, or a device that
   * restarts often would write one at each start.
   */
  async keepCopy(alreadyKept: (records: StateRecords) => boolean): Promise<void> {
    for (const name of await this.#asideNames(true)) {
      const kept = await this.#recordsOfCopy(name);
      if (kept !== null && alreadyKept(kept)) return;
    }
    const target = this.#path(this.#asideName('copy'));
    await ignoreMissing(copyFile(this.#path(STATE_FILE), target));
    await ignoreMissing(chmod(target, FILE_MODE));
    await this.#pruneAside();
  }

  /**
   * Reads the state. A state file that cannot be read is never dropped silently: it is logged
   * with its reason and kept aside, and the previous generation is used when it can be read.
   */
  async load(): Promise<LoadedState> {
    const current = await this.#read(STATE_FILE);
    if (current.kind === 'records') {
      this.#current = true;
      return { records: current.records, source: 'file' };
    }
    this.#current = false;
    if (current.kind === 'unreadable') {
      this.#log('state_file_unreadable', { reason: current.reason });
      await this.#setAside(STATE_FILE, 'file');
    }

    const previous = await this.#read(STATE_PREVIOUS_FILE);
    if (previous.kind === 'records') {
      this.#log('state_previous_used', {
        reason: current.kind === 'absent' ? 'missing' : current.reason,
      });
      return { records: previous.records, source: 'previous' };
    }
    if (previous.kind === 'unreadable') {
      this.#log('state_previous_unreadable', { reason: previous.reason });
      await this.#setAside(STATE_PREVIOUS_FILE, 'previous');
    }
    // No file at all is a first start; anything else lost a state, and says so.
    const first = current.kind === 'absent' && previous.kind === 'absent';
    this.#log(first ? 'state_file_absent' : 'state_started_empty');
    return { records: {}, source: 'empty' };
  }

  async #step(step: WriteStep, run: () => Promise<unknown>): Promise<void> {
    await this.#hook?.(step, 'before');
    await run();
    await this.#hook?.(step, 'after');
  }

  /**
   * Replaces the state file with `bytes` (the steps are at the top of this file). When it
   * rejects, the directory holds the old state or the new one and the caller must `load` again
   * to learn which.
   */
  async write(bytes: Uint8Array, options: WriteOptions): Promise<void> {
    const temp = this.#path(STATE_TEMP_FILE);
    const current = this.#path(STATE_FILE);
    const previous = this.#path(STATE_PREVIOUS_FILE);
    const previousTemp = this.#path(PREVIOUS_TEMP_FILE);

    let handle: FileHandle | null = null;
    try {
      await this.#step('write-temp', async () => {
        // A new file each time (`wx`), so a leftover of a failed write, or a link someone put
        // there, is never written through.
        await rm(temp, { force: true });
        handle = await open(temp, 'wx', FILE_MODE);
        // The mode whatever the process's umask is.
        await handle.chmod(FILE_MODE);
        await handle.writeFile(bytes);
      });
      // fsync: on Linux this also asks the device to flush its cache. (On macOS it does not;
      // macOS is a development machine here, never a device.)
      await this.#step('sync-temp', async () => handle?.sync());
      await this.#step('close-temp', async () => {
        const written = handle;
        handle = null;
        await written?.close();
      });

      if (options.dropPrevious) {
        // Before the rename: a process that stops between the two leaves the old state with no
        // previous generation, never the new state beside a generation it meant to drop.
        // The copy an update keeps before its trial goes too when asked (STATE_BEFORE_TRIAL_FILE):
        // a new registration or a local reset during a trial must not be undone by the release
        // restored after it, which puts the copy's registration back.
        await this.#step('remove-previous', async () => {
          await rm(previousTemp, { force: true });
          await rm(previous, { force: true });
          if (options.dropBeforeTrial === true) {
            await rm(this.#path(STATE_BEFORE_TRIAL_FILE), { force: true });
          }
        });
      } else if (this.#current) {
        // A second name for the current file, renamed into place: state.json is never missing
        // and state.json.previous is always a whole generation.
        await this.#step('link-previous', async () => {
          await rm(previousTemp, { force: true });
          await link(current, previousTemp);
        });
        await this.#step('rename-previous', () => rename(previousTemp, previous));
      }

      await this.#step('rename', () => rename(temp, current));
      this.#current = true;
      await this.#step('sync-directory', () => syncDirectory(this.#dir));
    } catch (error) {
      // What is left behind (the temporary file, a half-made link) is removed by the next write
      // or the next start; nothing reads it meanwhile.
      await (handle as FileHandle | null)?.close().catch(() => undefined);
      throw error;
    }
  }
}
