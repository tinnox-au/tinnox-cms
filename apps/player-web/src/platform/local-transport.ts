// The device player's one transport to its supervisor (docs/linux-player-build-plan.md, sections
// 2.3 and 2.4; step 9): requests to the supervisor's own interface under /local/ on the page's
// own origin, the loopback origin the supervisor serves the bundle from. Only the device build
// loads this file (src/platform/selected-device.ts; the build checks of build/shell-plugin.mjs
// hold that the browser build does not).
//
// It is a transport file of TRANSPORT_FILES (eslint.config.js), as PlayerHttpApi is for the API:
// the only player code beside it that calls fetch. Every call here:
// - goes to the page's own origin and nowhere else (mode 'same-origin', and the path must start
//   with LOCAL_PATH_PREFIX), with no cookie, no cache and no redirect followed;
// - carries LOCAL_REQUEST_HEADER, which the supervisor requires and which a page of another
//   origin cannot send;
// - has a deadline that covers reading the answer, as the API client's calls do (FCX-01).
// The supervisor answers no Retry-After and the player never retries here: a failed call is a
// PlayerFault for the caller, which retries as it does after a failed IndexedDB or Cache Storage
// call. Nothing here exports a raw fetch (SEC-2; scripts/lib/transport-lint.test.ts).
import {
  LOCAL_PATH_PREFIX,
  LOCAL_REQUEST_HEADER,
  LOCAL_REQUEST_HEADER_VALUE,
} from '@tinnox/player-state';
import { AbortedError, PlayerFault } from '../core/errors.ts';
import type { FetchLike } from './api.ts';

/** Deadline of one JSON call: a state record, a list, an entry, the alive report. */
export const LOCAL_JSON_TIMEOUT_MS = 10_000;
/**
 * Deadline of a call that moves media bytes. The supervisor allows an upload half an hour (the
 * largest asset written to a slow card, apps/player-supervisor/src/server.ts); a read of the same
 * file is faster, and gets the same bound.
 */
export const LOCAL_BYTES_TIMEOUT_MS = 30 * 60_000;
/**
 * Deadline of a call that sends one part of a file (at most ASSET_PART_MAX_BYTES). The last part
 * waits while the supervisor syncs the whole file to the card, which for the largest asset on a
 * slow card is minutes.
 */
export const LOCAL_PART_TIMEOUT_MS = 10 * 60_000;
/** Largest JSON answer read: a state answer holds at most one manifest (STATE_REQUEST_MAX_BYTES). */
const MAX_JSON_BYTES = 8 * 1024 * 1024;

/** Why a call to the supervisor failed. */
export type LocalFailure =
  /** No answer at all: the supervisor is not running, or the connection broke. */
  | 'unreachable'
  /** No whole answer within the deadline. */
  | 'timeout'
  /** An answer whose status the caller did not expect. */
  | 'status'
  /** An answer that is not the JSON the route promises. */
  | 'shape';

/**
 * A call to the supervisor that failed. Its code is `storage_error` unless the caller names
 * another: to the player the supervisor is its storage. No answer at all, or a 503 (a supervisor
 * that is starting answers the old page so until the browser restart), is a supervisor away for
 * a moment: `storeAway`.
 */
export class LocalFault extends PlayerFault {
  readonly failure: LocalFailure;

  constructor(
    failure: LocalFailure,
    message: string,
    options: { status?: number | null; cause?: unknown } = {},
  ) {
    super('storage_error', message, {
      ...options,
      storeAway: failure === 'unreachable' || (failure === 'status' && options.status === 503),
    });
    this.name = 'LocalFault';
    this.failure = failure;
  }
}

/** A JSON answer: its status and its body, not yet checked against the route's schema. */
export interface LocalJsonAnswer {
  readonly status: number;
  readonly json: unknown;
}

/** A read of bytes: the bytes on 200, or the JSON error body of any other status. */
export type LocalBytesAnswer =
  | { readonly status: 200; readonly blob: Blob }
  | { readonly status: number; readonly json: unknown };

/** What `readInMemory` answers. */
export type LocalMemoryAnswer =
  | { readonly status: 200; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly status: number; readonly json: unknown };

export interface LocalRequestOptions {
  readonly timeoutMs?: number;
  /** Cancels the call, a body read that has started included. */
  readonly signal?: AbortSignal;
}

const BASE_INIT: RequestInit = {
  // The page's own origin only: a path that resolved elsewhere would fail here, not leave.
  mode: 'same-origin',
  credentials: 'omit',
  // State answers hold the device token: no cache may keep one.
  cache: 'no-store',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
};

/** Read again after an await: the type checker keeps the answer of the first read. */
function callerAborted(signal: AbortSignal | null): boolean {
  return signal?.aborted === true;
}

async function readJson(response: Response, what: string): Promise<unknown> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_JSON_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new LocalFault('shape', `${what}: answer too large`, { status: response.status });
  }
  const text = await response.text();
  if (text.length > MAX_JSON_BYTES) {
    throw new LocalFault('shape', `${what}: answer too large`, { status: response.status });
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new LocalFault('shape', `${what}: answer is not JSON`, { status: response.status });
  }
}

/** Calls the supervisor's interface on `origin`, the page's own origin (location.origin). */
export class LocalTransport {
  readonly #origin: string;
  readonly #fetch: FetchLike;

  constructor(origin: string, fetchImpl: FetchLike = (input, init) => fetch(input, init)) {
    this.#origin = new URL(origin).origin;
    this.#fetch = fetchImpl;
  }

  get origin(): string {
    return this.#origin;
  }

  /** A JSON call: `body` is sent as JSON unless it is null. Any status is answered. */
  async json(
    what: string,
    method: string,
    path: string,
    body: unknown,
    options: LocalRequestOptions = {},
  ): Promise<LocalJsonAnswer> {
    const init: RequestInit =
      body === null
        ? { method }
        : {
            method,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          };
    return this.#call(what, path, init, options, async (response) => ({
      status: response.status,
      json: await readJson(response, what),
    }));
  }

  /**
   * Sends `bytes` as the body, with `contentType`. Any status is answered with its JSON. The
   * deadline is that of a whole file unless `options` names one (a part of a file does).
   */
  async sendBytes(
    what: string,
    method: string,
    path: string,
    contentType: string,
    bytes: Blob | Uint8Array<ArrayBuffer>,
    options: LocalRequestOptions = {},
  ): Promise<LocalJsonAnswer> {
    const init: RequestInit = { method, headers: { 'content-type': contentType }, body: bytes };
    return this.#call(
      what,
      path,
      init,
      { timeoutMs: LOCAL_BYTES_TIMEOUT_MS, ...options },
      async (response) => ({ status: response.status, json: await readJson(response, what) }),
    );
  }

  /**
   * Reads a small file into the page's memory: the whole body as bytes on 200, never a blob, the
   * JSON error body on any other status. Chromium keeps a blob read from a response in its
   * profile, and with the profile in RAM one of 16 MiB failed to read (infra/player-image/README.md
   * 17.5); bytes read so do not go there. For a map's document (at most 8 MiB), which the page
   * must parse whole. A 200 whose `Content-Length` is missing or over `maxBytes` is refused
   * (`shape`) before its body is read.
   */
  async readInMemory(what: string, path: string, maxBytes: number): Promise<LocalMemoryAnswer> {
    return this.#call(
      what,
      path,
      { method: 'GET' },
      { timeoutMs: LOCAL_JSON_TIMEOUT_MS },
      async (response): Promise<LocalMemoryAnswer> => {
        if (response.status === 200) {
          const length = Number(response.headers.get('content-length') ?? Number.NaN);
          if (!Number.isSafeInteger(length) || length > maxBytes) {
            await response.body?.cancel().catch(() => undefined);
            throw new LocalFault('shape', `${what}: larger than expected`);
          }
          return { status: 200, bytes: new Uint8Array(await response.arrayBuffer()) };
        }
        return { status: response.status, json: await readJson(response, what) };
      },
    );
  }

  /** Reads bytes: the whole body on 200, the JSON error body on any other status. */
  async readBytes(
    what: string,
    path: string,
    options: LocalRequestOptions = {},
  ): Promise<LocalBytesAnswer> {
    return this.#call(
      what,
      path,
      { method: 'GET' },
      { timeoutMs: LOCAL_BYTES_TIMEOUT_MS, ...options },
      async (response): Promise<LocalBytesAnswer> => {
        if (response.status === 200) return { status: 200, blob: await response.blob() };
        return { status: response.status, json: await readJson(response, what) };
      },
    );
  }

  /**
   * One call. The deadline starts with the request and covers `consume`, which reads the body;
   * the timer is cleared on every path out. A caller's signal aborts the same call.
   */
  async #call<T>(
    what: string,
    path: string,
    init: RequestInit,
    options: LocalRequestOptions,
    consume: (response: Response) => Promise<T>,
  ): Promise<T> {
    if (!path.startsWith(LOCAL_PATH_PREFIX)) {
      throw new LocalFault('status', `${what}: not a path of the supervisor`);
    }
    const timeoutMs = options.timeoutMs ?? LOCAL_JSON_TIMEOUT_MS;
    const outer = options.signal ?? null;
    if (callerAborted(outer)) throw new AbortedError();

    const timed = new AbortController();
    const signal = outer === null ? timed.signal : AbortSignal.any([outer, timed.signal]);
    const headers = new Headers(init.headers);
    headers.set(LOCAL_REQUEST_HEADER, LOCAL_REQUEST_HEADER_VALUE);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let response: Response | undefined;

    const work = (async (): Promise<T> => {
      response = await this.#fetch(`${this.#origin}${path}`, {
        ...BASE_INIT,
        ...init,
        headers,
        signal,
      });
      return await consume(response);
    })();
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timed.abort();
        const body = response?.body;
        if (body !== undefined && body !== null) void body.cancel().catch(() => undefined);
        reject(new LocalFault('timeout', `${what}: no answer within ${timeoutMs} ms`));
      }, timeoutMs);
    });
    let onOuterAbort: (() => void) | undefined;
    const cancelled =
      outer === null
        ? null
        : new Promise<never>((_, reject) => {
            onOuterAbort = (): void => {
              reject(new AbortedError());
            };
            outer.addEventListener('abort', onOuterAbort);
          });
    // A loser of the race can reject after the winner has settled. Observe it.
    void work.catch(() => undefined);
    void deadline.catch(() => undefined);
    if (cancelled !== null) void cancelled.catch(() => undefined);

    try {
      const contenders: Promise<T>[] = [work, deadline];
      if (cancelled !== null) contenders.push(cancelled);
      return await Promise.race(contenders);
    } catch (err) {
      if (callerAborted(outer) || err instanceof AbortedError) throw new AbortedError();
      if (err instanceof LocalFault) throw err;
      if (timed.signal.aborted) {
        throw new LocalFault('timeout', `${what}: no answer within ${timeoutMs} ms`, {
          cause: err,
        });
      }
      throw new LocalFault('unreachable', `${what}: the supervisor cannot be reached`, {
        cause: err,
      });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (outer !== null && onOuterAbort !== undefined) {
        outer.removeEventListener('abort', onOuterAbort);
      }
    }
  }
}
