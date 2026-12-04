// The supervisor's persistent log (docs/linux-player-build-plan.md, sections 2.2 and step 12):
// the watchdog's events, one JSON object per line, in `watchdog.log` in the configured log
// directory, so they survive the restart they cause. The journal of the device is in memory (step
// 4), so this file is where a person finds why a device restarted.
//
// Bounded: before a line would take the file past `maxBytes`, the file is renamed to
// `watchdog.log.1` (replacing the one before) and a new one is started, so the log never holds
// more than twice `maxBytes` and a line. Each line is synced: the watchdog writes at most a few a
// minute, and the line before a device restart must be on the storage. After the file is opened
// (it may be new) or renamed, the directory is synced once too, so the name of a new file, and the
// rename of the one before, survive a power cut along with the line.
//
// A line holds the event, its fields (short codes and numbers chosen by watchdog.ts), the wall
// time and the monotonic time; never a token, a registration, a path or content. A log that cannot
// be written changes nothing else: `append` rejects, the caller goes on, and the trouble is written
// once to the journal (`watchdog_log_failed`, with the system's code) until a line succeeds again.
//
// The updater keeps its own log the same way, `update.log` beside this one (docs/
// linux-player-update-design.md, section 7.4): the `name` option names the file (`<name>.log`,
// `<name>.log.1`) and the journal's events (`<name>_log_failed`, `<name>_log_recovered`).
import { open, rename, stat, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { Log, LogFields } from './log.ts';

/** The log's name unless the options give another: the watchdog's. */
export const EVENT_LOG_NAME = 'watchdog';
export const EVENT_LOG_FILE = `${EVENT_LOG_NAME}.log`;
export const EVENT_LOG_PREVIOUS_FILE = `${EVENT_LOG_FILE}.1`;
/** The size at which the log starts a new file. */
export const EVENT_LOG_MAX_BYTES = 256 * 1024;
const FILE_MODE = 0o600;

export interface EventLogOptions {
  /** The journal, for the log's own trouble. */
  readonly log: Log;
  /** `<name>.log` in the directory; EVENT_LOG_NAME unless given. A short code, never a path. */
  readonly name?: string;
  readonly maxBytes?: number;
  /** The wall clock and the monotonic clock written on each line. */
  readonly now?: () => Date;
  readonly elapsed?: () => number;
  /** Syncs the log directory; the tests count the calls. */
  readonly syncDirectory?: (dir: string) => Promise<void>;
}

async function syncDirectory(path: string): Promise<void> {
  const directory = await open(path, 'r');
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

const errorCode = (error: unknown): string | null =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;

export class EventLog {
  readonly #dir: string;
  readonly #name: string;
  readonly #log: Log;
  readonly #maxBytes: number;
  readonly #now: () => Date;
  readonly #elapsed: () => number;
  readonly #syncDirectory: (dir: string) => Promise<void>;
  #handle: FileHandle | null = null;
  #size = 0;
  #queue: Promise<unknown> = Promise.resolve();
  #failing = false;
  /** The file was opened or renamed since the directory was last synced. */
  #directoryChanged = false;
  #closed = false;

  constructor(dir: string, options: EventLogOptions) {
    this.#dir = dir;
    const name = options.name ?? EVENT_LOG_NAME;
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(name)) throw new Error('an event log name is a short code');
    this.#name = name;
    this.#log = options.log;
    this.#maxBytes = options.maxBytes ?? EVENT_LOG_MAX_BYTES;
    this.#now = options.now ?? (() => new Date());
    this.#elapsed = options.elapsed ?? (() => performance.now());
    this.#syncDirectory = options.syncDirectory ?? syncDirectory;
  }

  /** Appends one line; resolves when it is on the storage. Lines are written in order. */
  append(event: string, fields: LogFields = {}): Promise<void> {
    // The times are taken when the event happens, not when its turn to be written comes.
    const { time: _time, elapsedMs: _elapsedMs, event: _event, ...rest } = fields;
    const line = `${JSON.stringify({
      time: this.#now().toISOString(),
      elapsedMs: Math.round(this.#elapsed()),
      event,
      ...rest,
    })}\n`;
    const written = this.#queue.then(() => this.#write(line));
    this.#queue = written.catch(() => undefined);
    return written;
  }

  /** Closes the file after the lines already asked for. */
  async close(): Promise<void> {
    await this.#queue;
    this.#closed = true;
    const handle = this.#handle;
    this.#handle = null;
    await handle?.close().catch(() => undefined);
  }

  async #write(line: string): Promise<void> {
    if (this.#closed) throw new Error('closed');
    const bytes = Buffer.from(line, 'utf8');
    try {
      const path = join(this.#dir, `${this.#name}.log`);
      if (this.#handle === null) {
        this.#handle = await open(path, 'a', FILE_MODE);
        this.#size = (await stat(path)).size;
        this.#directoryChanged = true;
      }
      if (this.#size > 0 && this.#size + bytes.length > this.#maxBytes) {
        const old = this.#handle;
        this.#handle = null;
        await old.close();
        await rename(path, `${path}.1`);
        this.#handle = await open(path, 'a', FILE_MODE);
        this.#size = 0;
        this.#directoryChanged = true;
      }
      await this.#handle.write(bytes);
      this.#size += bytes.length;
      await this.#handle.datasync();
      if (this.#directoryChanged) {
        await this.#syncDirectory(this.#dir);
        this.#directoryChanged = false;
      }
      if (this.#failing) {
        this.#failing = false;
        this.#log(`${this.#name}_log_recovered`);
      }
    } catch (error) {
      // The next line opens the file again.
      const handle = this.#handle;
      this.#handle = null;
      await handle?.close().catch(() => undefined);
      if (!this.#failing) {
        this.#failing = true;
        this.#log(`${this.#name}_log_failed`, { code: errorCode(error) });
      }
      throw error;
    }
  }
}
