// The watchdog's armed flag on the data partition (watchdog.ts): whether the ladder may still ask
// for a device restart. One small file, `watchdog/ladder.json` in the data directory, beside the
// state directory and written the way the state file is (state-file.ts): a new temporary file,
// synced, renamed over the old one, and the directory synced. A reader finds the old flag or the
// new one.
//
// Only an exact `{"format":1,"armed":true}` reads as armed. A missing file (a first start, or a
// data partition that lost it), a file that does not parse, and anything else read as not armed:
// a lost or damaged flag gives fewer device restarts, never more. The flag holds no time: the
// device has no clock battery, and re-arming is measured on the monotonic clock of one run.
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ArmedReading, LadderStore } from './watchdog.ts';

export const LADDER_DIR_NAME = 'watchdog';
export const LADDER_FILE = 'ladder.json';
const LADDER_TEMP_FILE = `${LADDER_FILE}.tmp`;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;
const FORMAT = 1;

/** The bytes of the flag. */
export function encodeLadderFile(armed: boolean): string {
  return `${JSON.stringify({ format: FORMAT, armed })}\n`;
}

/** What a file's bytes say; anything but the armed file reads as not armed. */
export function decodeLadderFile(text: string): ArmedReading {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { armed: false, reason: 'unreadable' };
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    Object.keys(parsed).length !== 2 ||
    !('format' in parsed) ||
    parsed.format !== FORMAT ||
    !('armed' in parsed) ||
    typeof parsed.armed !== 'boolean'
  ) {
    return { armed: false, reason: 'unreadable' };
  }
  return parsed.armed ? { armed: true } : { armed: false, reason: 'disarmed' };
}

const errorCode = (error: unknown): string | null =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;

async function syncDirectory(path: string): Promise<void> {
  const directory = await open(path, 'r');
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

/** The flag in `dir` (`<data dir>/watchdog`), made with its parent synced when it is new. */
export class FileLadderStore implements LadderStore {
  readonly #dir: string;
  #queue: Promise<unknown> = Promise.resolve();
  #made = false;

  constructor(dir: string) {
    this.#dir = dir;
  }

  async read(): Promise<ArmedReading> {
    let handle;
    try {
      handle = await open(join(this.#dir, LADDER_FILE), 'r');
    } catch (error) {
      return { armed: false, reason: errorCode(error) === 'ENOENT' ? 'absent' : 'unreadable' };
    }
    try {
      // The file is a few bytes; a larger one is not the flag.
      const buffer = Buffer.alloc(256);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead === buffer.length) return { armed: false, reason: 'unreadable' };
      return decodeLadderFile(buffer.subarray(0, bytesRead).toString('utf8'));
    } catch {
      return { armed: false, reason: 'unreadable' };
    } finally {
      await handle.close().catch(() => undefined);
    }
  }

  write(armed: boolean): Promise<void> {
    // In order, each after the one before has settled (LadderStore).
    const written = this.#queue.then(
      () => this.#write(armed),
      () => this.#write(armed),
    );
    this.#queue = written.catch(() => undefined);
    return written;
  }

  async #ensureDir(): Promise<void> {
    if (this.#made) return;
    const made = await mkdir(this.#dir, { recursive: true, mode: DIR_MODE });
    // A new directory's name is on the storage only once its parent is synced.
    if (made !== undefined) await syncDirectory(dirname(this.#dir));
    this.#made = true;
  }

  async #write(armed: boolean): Promise<void> {
    await this.#ensureDir();
    const temp = join(this.#dir, LADDER_TEMP_FILE);
    // A new file each time (`wx`), so a leftover or a link someone put there is never written
    // through.
    await rm(temp, { force: true });
    const handle = await open(temp, 'wx', FILE_MODE);
    try {
      await handle.chmod(FILE_MODE);
      await handle.writeFile(encodeLadderFile(armed));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, join(this.#dir, LADDER_FILE));
    await syncDirectory(this.#dir);
  }
}
