// What the tests of the state file share: a directory of their own, a log they can read, and the
// files of a state directory as a test sees them.
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StateStore } from '@tinnox/player-state';
import { FileStateStore, STATE_DIR_NAME, type FileStateStoreOptions } from './file-state-store.ts';
import { createLog, type Log } from './log.ts';
import { decodeStateFile, STATE_FILE, type StateRecords } from './state-file.ts';

/** The log events of a start that found something wrong with the state file. */
export const STATE_TROUBLE_EVENTS: readonly string[] = [
  'state_file_unreadable',
  'state_previous_used',
  'state_previous_unreadable',
  'state_started_empty',
  'state_record_unreadable',
];

export interface LoggedEvent {
  readonly event: string;
  readonly [field: string]: unknown;
}

export interface CapturedLog {
  readonly log: Log;
  /** Every line written so far, as text: what a person reading the journal sees. */
  readonly lines: string[];
  /** The lines as objects. */
  events(): LoggedEvent[];
  /** The names of the events, in order. */
  names(): string[];
}

export function captureLog(): CapturedLog {
  const lines: string[] = [];
  const events = (): LoggedEvent[] => lines.map((line) => JSON.parse(line) as LoggedEvent);
  return {
    log: createLog((line) => lines.push(line)),
    lines,
    events,
    names: () => events().map((event) => event.event),
  };
}

export interface StateDirectory {
  /** The data directory: the parent of the state directory. */
  readonly dataDir: string;
  /** The state directory itself; it does not exist until a store is opened. */
  readonly dir: string;
  open(options?: Partial<FileStateStoreOptions>): Promise<FileStateStore>;
  /** The names in the state directory, sorted. */
  names(): Promise<string[]>;
  /** The records of the state file as it is on disk, or null when it is missing or unreadable. */
  recordsOnDisk(name?: string): Promise<StateRecords | null>;
  /** The permission bits of a path inside the state directory, or of the directory itself. */
  mode(name?: string): Promise<number>;
  remove(): Promise<void>;
}

export async function makeStateDirectory(log: Log = () => undefined): Promise<StateDirectory> {
  const dataDir = await mkdtemp(join(tmpdir(), 'supervisor-state-'));
  const dir = join(dataDir, STATE_DIR_NAME);
  return {
    dataDir,
    dir,
    open: (options = {}) => FileStateStore.open(dir, { log, ...options }),
    names: async () => (await readdir(dir)).sort(),
    recordsOnDisk: async (name = STATE_FILE) => {
      let bytes: Buffer;
      try {
        bytes = await readFile(join(dir, name));
      } catch {
        return null;
      }
      const decoded = decodeStateFile(bytes);
      return decoded.kind === 'records' ? decoded.records : null;
    },
    mode: async (name) => (await stat(name === undefined ? dir : join(dir, name))).mode & 0o777,
    remove: () => rm(dataDir, { recursive: true, force: true }),
  };
}

/** Everything a StateStore holds, read through its interface: what "the state" means in a test. */
export async function snapshot(store: StateStore): Promise<Record<string, unknown>> {
  return {
    registration: await store.getRegistration(),
    active: await store.getActive(),
    staging: await store.getStaging(),
    pairing: await store.getPairing(),
    errors: await store.getErrors(),
  };
}
