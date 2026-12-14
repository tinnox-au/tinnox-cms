// The files between the supervisor and root's web-window service (CMS-18;
// docs/portal-v2/stage-c-web-pages.md, section 3.2 and "As built, step 4"). This file is the one
// place that says what build step 5 (the device image) must supply and read:
//
//   the supervisor writes           root's service reads         where
//   ------------------------------  ---------------------------  ---------------------------------
//   WEB_REQUEST_FILE  (`request`)   one request, the newest      TINNOX_SUPERVISOR_WEB_REQUEST_DIR
//   WEB_LEASE_FILE    (`lease`)     the lease, at every tick     the same directory
//
//   root's service writes           the supervisor reads         where
//   ------------------------------  ---------------------------  ---------------------------------
//   the state file                  one line, at every status    TINNOX_SUPERVISOR_WEB_STATE_FILE
//
// and, after every request it writes, the supervisor runs TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND
// (a fixed argv with no shell and an empty environment, as the watchdog's commands are: on the
// device it touches the file root's path unit watches). The supervisor runs no privileged command
// and reads nothing the web browser's user can write.
//
// The request directory is the supervisor's own (mode 0700; the image gives it as the unit's
// runtime directory, in RAM). It must not lie in the bundle or the data directory: the request
// holds a web page's address, which is a secret (section 2.3). Every file is replaced whole (a
// temporary file, then a rename), so a reader finds the old text or the new one.
//
// The request file: six lines of ASCII, each ended by one line feed, always all six, in this order:
//
//   tinnox-web-request 1
//   seq <n>          a counter of this run, from 1: a new number is a new request
//   action <a>       prepare | show | stop
//   ticket <n>       the preparation's number; 0 with stop
//   width <n>        the page width in CSS pixels, 320 to 3840; 0 unless prepare
//   url <address>    the address, canonical (the parsed address's href); `-` unless prepare
//
// The newest request is the only one: `prepare` replaces any window there is, `stop` ends
// whatever there is, and `show` is written only after root's state said `ready` for its ticket,
// so a request that was overwritten before root read it is never missed. The address is the
// `href` of the WHATWG URL parser, so it is ASCII with no space or control character; root's
// launcher still judges it again as text and never runs a line (section 3.2).
//
// The lease file: four lines, written at `prepare`, at `show` and at every renewal, and removed
// when there is no window (a stop, a hide, a lapse, the supervisor's start and its stop):
//
//   tinnox-web-lease 1
//   ticket <n>
//   phase <p>        prepared | shown
//   beat <n>         a counter that goes up at every write
//
// Root's timer stops the web unit when the file is missing, names another ticket than the unit's,
// or has not changed for WEB_PREPARE_LEASE_MS (`prepared`) or WEB_SHOW_LEASE_MS (`shown`). The
// `beat` lets it tell "changed" on its own tick count, without comparing a file time with a clock
// the network may move (the device has no clock battery).
//
// The state file: one line, `<state> <ticket>` and a line feed, where the state is a word of
// WEB_WINDOW_STATES and the ticket the preparation it is of (0 with `none`):
//
//   ready 4398046511105
//
// The design's "one word" has the ticket beside it, because `GET /local/web/status` answers the
// state of one preparation (9.1, choice 7). The supervisor believes the file only when it is a
// regular file (never a link), at most WEB_STATE_FILE_MAX_BYTES, owned by root, writable by its
// owner alone, in a directory that is also root's and that nobody else may write. In a test and
// on a laptop "root" is also the owner of the launcher's trust directory, which on every image is
// root (the image guard), as for the image's feature list (update/image-features.ts).
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { WEB_WINDOW_STATES, type WebWindowState } from '@tinnox/player-state/web-routes';

export const WEB_REQUEST_FILE = 'request';
export const WEB_LEASE_FILE = 'lease';
export const WEB_REQUEST_MAGIC = 'tinnox-web-request 1';
export const WEB_LEASE_MAGIC = 'tinnox-web-lease 1';
/** The state file is one short line; a larger file is not it. */
export const WEB_STATE_FILE_MAX_BYTES = 64;

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
/** The write bits of the group and of everyone else. */
const OTHERS_MAY_WRITE = 0o022;

export type WebRootAction = 'prepare' | 'show' | 'stop';

/** One request to root's service. */
export type WebRootRequest =
  | {
      readonly action: 'prepare';
      readonly ticket: number;
      readonly pageWidthPx: number;
      /** The canonical address: the `href` checkWebAddress returned. */
      readonly url: string;
    }
  | { readonly action: 'show'; readonly ticket: number }
  | { readonly action: 'stop' };

/** The bytes of a request file. Throws on an address that is not one line of printable ASCII. */
export function encodeWebRequest(seq: number, request: WebRootRequest): string {
  const url = request.action === 'prepare' ? request.url : '-';
  // The validator's href never holds these; a request that did would break the file's lines.
  if (!/^[\x21-\x7e]+$/.test(url)) throw new Error('the web request address is not one ASCII line');
  return [
    WEB_REQUEST_MAGIC,
    `seq ${seq}`,
    `action ${request.action}`,
    `ticket ${request.action === 'stop' ? 0 : request.ticket}`,
    `width ${request.action === 'prepare' ? request.pageWidthPx : 0}`,
    `url ${url}`,
    '',
  ].join('\n');
}

export interface WebLease {
  readonly ticket: number;
  readonly phase: 'prepared' | 'shown';
  readonly beat: number;
}

export function encodeWebLease(lease: WebLease): string {
  return [
    WEB_LEASE_MAGIC,
    `ticket ${lease.ticket}`,
    `phase ${lease.phase}`,
    `beat ${lease.beat}`,
    '',
  ].join('\n');
}

/** What root's state file says. */
export interface WebRootState {
  readonly state: WebWindowState;
  /** The preparation the state is of; 0 for none. */
  readonly ticket: number;
}

const STATE_LINE = new RegExp(`^(${WEB_WINDOW_STATES.join('|')}) (0|[1-9][0-9]{0,15})\\n$`);
const isWindowState = (word: string | undefined): word is WebWindowState =>
  WEB_WINDOW_STATES.some((state) => state === word);

/** The state of a state file's bytes; null for anything but the one line. No I/O. */
export function parseWebState(text: string): WebRootState | null {
  const match = STATE_LINE.exec(text);
  if (match === null) return null;
  const [, state, digits] = match;
  const ticket = Number(digits);
  if (!isWindowState(state) || !Number.isSafeInteger(ticket)) return null;
  return { state, ticket };
}

/** Why a state file was not believed; a short code for the log. */
export type WebStateFault =
  'missing' | 'not_regular' | 'owner_or_mode' | 'directory' | 'too_large' | 'malformed' | 'io';

export type WebStateReading =
  | { readonly ok: true; readonly state: WebRootState }
  | { readonly ok: false; readonly fault: WebStateFault };

const errorCode = (error: unknown): string | null =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;

/**
 * Reads root's state file. `owners` are the users whose file is believed: root, and in a test the
 * owner of the trust directory. The checks are made on the opened file (never on a path that
 * could be swapped between the check and the read), which is opened without following a link, and
 * on the directory that holds it. Never rejects.
 */
export async function readWebState(
  path: string,
  owners: readonly number[],
): Promise<WebStateReading> {
  const refuse = (fault: WebStateFault): WebStateReading => ({ ok: false, fault });
  let handle;
  try {
    const directory = await lstat(dirname(path));
    if (
      !directory.isDirectory() ||
      !owners.includes(directory.uid) ||
      (directory.mode & OTHERS_MAY_WRITE) !== 0
    ) {
      return refuse('directory');
    }
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT') return refuse('missing');
    // A link in the file's place.
    if (code === 'ELOOP' || code === 'EMLINK') return refuse('not_regular');
    return refuse('io');
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) return refuse('not_regular');
    if (!owners.includes(info.uid) || (info.mode & OTHERS_MAY_WRITE) !== 0) {
      return refuse('owner_or_mode');
    }
    if (info.size > WEB_STATE_FILE_MAX_BYTES) return refuse('too_large');
    const buffer = Buffer.alloc(WEB_STATE_FILE_MAX_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > WEB_STATE_FILE_MAX_BYTES) return refuse('too_large');
    const state = parseWebState(buffer.subarray(0, bytesRead).toString('latin1'));
    return state === null ? refuse('malformed') : { ok: true, state };
  } catch {
    return refuse('io');
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Runs the configured command (restart-command.ts); rejects when it fails. */
export type WebTrigger = () => Promise<void>;

export interface WebRequestFilesOptions {
  readonly dir: string;
  readonly trigger: WebTrigger;
  /** Hears a trigger that failed: a short reason and a code, never a path. */
  readonly onTriggerFailed: (reason: string, code: string | number | null) => void;
}

/** What the web window needs of the request directory (WebRequestFiles, or a test's). */
export interface WebRequests {
  submit(request: WebRootRequest): Promise<void>;
  lease(lease: WebLease | null): Promise<void>;
}

/**
 * The supervisor's side of the request directory: the request file with its trigger, and the
 * lease file. Calls are applied in the order they were made, each after the one before.
 */
export class WebRequestFiles implements WebRequests {
  readonly #options: WebRequestFilesOptions;
  #queue: Promise<unknown> = Promise.resolve();
  #seq = 0;
  #made = false;
  #triggering = false;
  #triggerAgain = false;

  constructor(options: WebRequestFilesOptions) {
    this.#options = options;
  }

  /** Writes the request and tells root. Resolves once the file is in place. */
  submit(request: WebRootRequest): Promise<void> {
    return this.#enqueue(async () => {
      this.#seq += 1;
      await this.#replace(WEB_REQUEST_FILE, encodeWebRequest(this.#seq, request));
      this.#kick();
    });
  }

  /** Writes the lease, or removes it for null. */
  lease(lease: WebLease | null): Promise<void> {
    return this.#enqueue(async () => {
      if (lease === null) {
        await rm(join(this.#options.dir, WEB_LEASE_FILE), { force: true });
        return;
      }
      await this.#replace(WEB_LEASE_FILE, encodeWebLease(lease));
    });
  }

  /** Resolves when every call made so far has been applied. */
  settled(): Promise<void> {
    return this.#queue.then(
      () => undefined,
      () => undefined,
    );
  }

  #enqueue(run: () => Promise<void>): Promise<void> {
    const done = this.#queue.then(run, run);
    this.#queue = done.catch(() => undefined);
    return done;
  }

  /**
   * One trigger at a time. A request written while one runs asks for another when it ends: the
   * running command may have touched its file before that request was in place.
   */
  #kick(): void {
    if (this.#triggering) {
      this.#triggerAgain = true;
      return;
    }
    this.#triggering = true;
    let running: Promise<void>;
    try {
      running = this.#options.trigger();
    } catch (error) {
      running = Promise.reject(error instanceof Error ? error : new Error('trigger threw'));
    }
    running
      .catch((error: unknown) => {
        const reason =
          typeof error === 'object' && error !== null && 'reason' in error ? error.reason : null;
        const code =
          typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
        this.#options.onTriggerFailed(
          typeof reason === 'string' ? reason : 'unknown',
          typeof code === 'string' || typeof code === 'number' ? code : null,
        );
      })
      .finally(() => {
        this.#triggering = false;
        if (!this.#triggerAgain) return;
        this.#triggerAgain = false;
        this.#kick();
      })
      .catch(() => undefined);
  }

  async #replace(name: string, text: string): Promise<void> {
    const { dir } = this.#options;
    if (!this.#made) {
      await mkdir(dir, { recursive: true, mode: DIR_MODE });
      this.#made = true;
    }
    const temp = join(dir, `${name}.tmp`);
    // A new file each time (`wx`), so a leftover or a link put there is never written through.
    await rm(temp, { force: true });
    const handle = await open(temp, 'wx', FILE_MODE);
    try {
      await handle.writeFile(text, 'latin1');
    } finally {
      await handle.close();
    }
    await rename(temp, join(dir, name));
  }
}
