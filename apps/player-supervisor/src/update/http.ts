// The updater's one way out to the network (docs/linux-player-update-design.md, sections 4, 5.2
// and 9): a GET with every redirect refused, no compressed body, and a stall limit. The pointer
// (pointer.ts) and the downloads (download.ts) go through it; it is the only file of the
// supervisor that may call fetch (eslint.config.js, SUPERVISOR_HTTP_FILE).
//
// - Redirects are refused (`redirect: 'manual'`, then any 3xx is an error): every address is built
//   from the device's configuration, and a host that sends the device elsewhere is not followed.
// - `Accept-Encoding: identity`, and a body with any other encoding is refused: a `Range` counts
//   the bytes of the file itself, and the hash is over those bytes.
// - No byte for STALL_MS ends the request, headers included. And every request has a total
//   deadline, which the caller gives (`deadlineMs`, deadlineFor): a host that sends one byte just
//   inside the stall limit does not hold a request, and the job or check behind it, for days. The
//   timers run on the clock given, so a test moves time instead of waiting minutes.
// - Nothing here adds a header of its own beyond those: the caller names the token, and only
//   pointer.ts does, for the API origin.
//
// On an image with a fetcher (docs/linux-player-update-design.md, section 15) the supervisor's unit
// drops every packet that is not loopback, and the same GET goes through the fetcher's Unix socket
// instead (routeThroughFetcher, called once by main.ts with the unit's
// TINNOX_SUPERVISOR_FETCHER_SOCKET). The fetcher asks only the image's API origin and file host,
// follows nothing and hands every status back, so the rules above are still applied here, to its
// answer. The choice is this module's, not a caller's, and only main.ts sets it (lint holds
// that): once set, every request goes through the fetcher. What makes that certain on a device
// is the unit's packet filter, not this module. A request the fetcher did not pass on is the failure `fetcher`, with
// its reason as the cause (FETCHER_DESTINATION: an address the image does not name).
//
// A failure is a code (HttpFailure), never a URL or a message from the network stack, so it can
// be logged as it is. A request that never got an answer also carries the network stack's own
// short code when it gives one (`cause`: ENOTFOUND, ECONNREFUSED, CERT_HAS_EXPIRED, ...), so the
// log tells a name that does not resolve from a certificate the device does not trust from a
// refused connection. Only a code of capital letters, digits and `_` is taken: never a message, a
// host name or an address.
import { request } from 'node:http';
import type { UpdateClock } from './clock.ts';
import { fileBaseOf } from './release-config.ts';

/** No byte for this long ends a request (design 5.2). */
export const STALL_MS = 60_000;
/** A request's deadline: this much, plus the time its bytes take at DEADLINE_MIN_RATE. */
export const DEADLINE_BASE_MS = 60_000;
/** The slowest whole transfer allowed, in bytes a second: far below the download's own cap. */
export const DEADLINE_MIN_RATE = 16 * 1024;

/** The total deadline of a request for at most `bytes` bytes of body. */
export const deadlineFor = (bytes: number): number =>
  DEADLINE_BASE_MS + Math.ceil((Math.max(0, bytes) * 1000) / DEADLINE_MIN_RATE);

export type HttpFailureCode =
  /** The connection failed or broke off. */
  | 'network'
  /** No byte for the stall limit. */
  | 'stall'
  /** The request's total deadline passed. */
  | 'deadline'
  /** The answer was a redirect, which is never followed. */
  | 'redirect'
  /** A compressed body. */
  | 'encoding'
  /** The image's fetcher did not pass the request on; the cause says why (FETCHER_...). */
  | 'fetcher'
  /** The caller stopped the request. */
  | 'aborted';

export class HttpFailure extends Error {
  readonly code: HttpFailureCode;
  /**
   * The network stack's own code for a `network` failure, when it gave one, or the fetcher's
   * reason for a `fetcher` one; else null.
   */
  readonly causeCode: string | null;
  constructor(code: HttpFailureCode, causeCode: string | null = null) {
    super(code);
    this.name = 'HttpFailure';
    this.code = code;
    this.causeCode = causeCode;
  }
}

/** The form of a cause code that may be logged: a short code, never a message. */
export const CAUSE_CODE = /^[A-Z0-9_]{1,48}$/;

const codeIn = (value: unknown): string | null => {
  if (typeof value !== 'object' || value === null || !('code' in value)) return null;
  return typeof value.code === 'string' && CAUSE_CODE.test(value.code) ? value.code : null;
};

/**
 * The cause code of an error `fetch` threw: the `code` of its `cause` (Node's fetch wraps the
 * socket's, the resolver's or TLS's error so), of the first error inside a cause that holds
 * several (one per address tried), or its own. Null when there is none in the allowed form.
 */
export function causeCodeOf(error: unknown): string | null {
  const cause =
    typeof error === 'object' && error !== null && 'cause' in error ? error.cause : null;
  const own = codeIn(cause);
  if (own !== null) return own;
  if (typeof cause === 'object' && cause !== null && 'errors' in cause) {
    const { errors } = cause;
    if (Array.isArray(errors)) {
      for (const inner of errors) {
        const code = codeIn(inner);
        if (code !== null) return code;
      }
    }
  }
  return codeIn(error);
}

/**
 * An origin as the configuration names it (the API's: TINNOX_UPDATE_ENVIRONMENT), or null when it
 * is not exactly an origin: no path, no query, no user, no trailing slash. The scheme rule is the
 * file host's (fileBaseOf): https, or http on loopback only.
 */
export function originOf(value: string): URL | null {
  if (fileBaseOf(value) !== value) return null;
  const url = new URL(value);
  return url.origin === value ? url : null;
}

/** A path segment the updater builds: letters, digits, `.`, `_` and `-`, never `.` or `..`. */
const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/;

/**
 * `<base>/<segments>`, each segment checked, and the result still under the base. Throws on a
 * segment that is not one: the callers build them from verified values only.
 */
export function urlUnder(base: string, segments: readonly string[]): URL {
  if (!segments.every((segment) => SEGMENT.test(segment))) throw new Error('bad path segment');
  const url = new URL(`${base}/${segments.join('/')}`);
  if (!url.href.startsWith(`${base}/`)) throw new Error('outside the base');
  return url;
}

// ---------------------------------------------------------------------------------------------
// The two ways out: this process's own fetch, or the image's fetcher.

/** What either way gives: the host's status and headers, and its body as it arrives. */
interface Opened {
  readonly status: number;
  readonly headers: Headers;
  /** Null when the answer has no body. */
  readonly chunks: AsyncIterable<Uint8Array> | null;
}

async function openDirect(
  url: URL,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
): Promise<Opened> {
  const response = await fetch(url, {
    method: 'GET',
    headers: { ...headers, 'accept-encoding': 'identity' },
    redirect: 'manual',
    signal,
  });
  const stream = response.body;
  if (stream === null) return { status: response.status, headers: response.headers, chunks: null };
  const reader = stream.getReader();
  async function* chunks(): AsyncGenerator<Uint8Array> {
    for (;;) {
      const next = await reader.read();
      if (next.done) return;
      yield next.value;
    }
  }
  return { status: response.status, headers: response.headers, chunks: chunks() };
}

/** The fetcher's protocol, version 1 (src/fetcher/relay.ts): fixed for the life of an image. */
const FETCHER_GET_PATH = '/v1/get';
const FETCHER_URL_HEADER = 'tinnox-fetch-url';
const FETCHER_STATUS_HEADER = 'tinnox-fetcher-status';
const FETCHER_FAILURE_HEADER = 'tinnox-fetcher-failure';
const FETCHER_CAUSE_HEADER = 'tinnox-fetcher-cause';
const FETCHER_STATUS = /^[1-9][0-9]{2}$/;
const FETCHER_REASON = /^[a-z_]{1,32}$/;

/** The failure for an answer of the fetcher's own: the host's trouble as it would read directly. */
function fetcherFailure(reason: string | undefined, cause: string | undefined): HttpFailure {
  const code = cause !== undefined && CAUSE_CODE.test(cause) ? cause : null;
  if (reason === 'network') return new HttpFailure('network', code);
  if (reason === 'stall') return new HttpFailure('stall');
  return new HttpFailure(
    'fetcher',
    reason !== undefined && FETCHER_REASON.test(reason) ? `FETCHER_${reason.toUpperCase()}` : null,
  );
}

function openThroughFetcher(
  socketPath: string,
  url: URL,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
): Promise<Opened> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path: FETCHER_GET_PATH,
        method: 'GET',
        // One connection for one request: nothing is kept open between two.
        agent: false,
        headers: { ...headers, [FETCHER_URL_HEADER]: url.href },
        signal,
      },
      (res) => {
        const one = (name: string): string | undefined => {
          const value = res.headers[name];
          return typeof value === 'string' ? value : undefined;
        };
        const status = one(FETCHER_STATUS_HEADER);
        if (res.statusCode !== 200 || status === undefined || !FETCHER_STATUS.test(status)) {
          res.destroy();
          reject(fetcherFailure(one(FETCHER_FAILURE_HEADER), one(FETCHER_CAUSE_HEADER)));
          return;
        }
        const passed = new Headers();
        for (const [name, value] of Object.entries(res.headers)) {
          if (value === undefined || name.startsWith('tinnox-fetcher') || name === 'connection') {
            continue;
          }
          for (const item of Array.isArray(value) ? value : [value]) {
            try {
              passed.append(name, item);
            } catch {
              // A header that fetch's own Headers would not hold is left out, as fetch leaves it.
            }
          }
        }
        resolve({ status: Number(status), headers: passed, chunks: res });
      },
    );
    // Before any answer, an error here is of the connection to the fetcher's socket, never of a
    // host (whose trouble the fetcher reports in an answer): said as such, with the socket's
    // code, so a missing or shut socket does not read as a host that refused.
    req.on('error', (error: unknown) => {
      const code = causeCodeOf(error);
      reject(new HttpFailure('fetcher', code === null ? 'FETCHER_UNREACHABLE' : `FETCHER_${code}`));
    });
    req.end();
  });
}

let fetcherSocket: string | null = null;

/**
 * From now on every request goes through the fetcher at `socketPath`; null puts fetch back (a
 * test's own clean-up). Called once, by main.ts, before anything asks.
 */
export function routeThroughFetcher(socketPath: string | null): void {
  fetcherSocket = socketPath;
}

/** The fetcher's socket when requests go through it, else null. */
export const fetcherRoute = (): string | null => fetcherSocket;

export interface GetOptions {
  readonly clock: UpdateClock;
  /** Added to the request. Only pointer.ts names a token, for the API origin. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  readonly stallMs?: number;
  /** The whole request, headers and body, ends after this long (deadlineFor). */
  readonly deadlineMs: number;
}

export interface HttpAnswer {
  readonly status: number;
  readonly headers: Headers;
  /**
   * The body, read once. A pause of the stall limit ends it with HttpFailure('stall'), the
   * deadline with HttpFailure('deadline').
   */
  readonly body: AsyncIterable<Uint8Array>;
  /** Ends the request without reading the rest. */
  discard(): void;
}

/** One GET. Throws HttpFailure; any status that is not a redirect is the caller's to judge. */
export async function httpGet(url: URL, options: GetOptions): Promise<HttpAnswer> {
  const { clock, signal } = options;
  const stallMs = options.stallMs ?? STALL_MS;
  if (signal?.aborted === true) throw new HttpFailure('aborted');
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  let stalled = false;
  let overdue = false;
  let cancelTimer: () => void = () => undefined;
  const arm = () => {
    cancelTimer();
    cancelTimer = clock.timer(stallMs, () => {
      stalled = true;
      controller.abort();
    });
  };
  const cancelDeadline = clock.timer(options.deadlineMs, () => {
    overdue = true;
    controller.abort();
  });
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    cancelTimer();
    cancelDeadline();
    signal?.removeEventListener('abort', onAbort);
  };
  const failure = (error: unknown) =>
    overdue
      ? new HttpFailure('deadline')
      : stalled
        ? new HttpFailure('stall')
        : signal?.aborted === true
          ? new HttpFailure('aborted')
          : new HttpFailure('network', causeCodeOf(error));
  const discard = () => {
    finish();
    controller.abort();
  };

  arm();
  let opened: Opened;
  try {
    opened =
      fetcherSocket === null
        ? await openDirect(url, options.headers ?? {}, controller.signal)
        : await openThroughFetcher(fetcherSocket, url, options.headers ?? {}, controller.signal);
  } catch (error) {
    finish();
    // The fetcher's own word stands, unless this request was ended from here first.
    const ended = failure(error);
    throw error instanceof HttpFailure && ended.code === 'network' ? error : ended;
  }
  if (opened.status >= 300 && opened.status < 400) {
    discard();
    throw new HttpFailure('redirect');
  }
  const encoding = opened.headers.get('content-encoding');
  if (encoding !== null && encoding.trim().toLowerCase() !== 'identity') {
    discard();
    throw new HttpFailure('encoding');
  }
  arm();
  const { chunks } = opened;

  async function* body(): AsyncGenerator<Uint8Array> {
    if (chunks === null) {
      finish();
      return;
    }
    const reader = chunks[Symbol.asyncIterator]();
    let ended = false;
    try {
      for (;;) {
        let next: IteratorResult<Uint8Array>;
        try {
          next = await reader.next();
        } catch (error) {
          throw failure(error);
        }
        if (next.done === true) {
          ended = true;
          return;
        }
        arm();
        yield next.value;
      }
    } finally {
      finish();
      // A reader that stopped early (the declared size reached, an error) ends the request.
      if (!ended) controller.abort();
    }
  }

  return { status: opened.status, headers: opened.headers, body: body(), discard };
}

/** The whole body, or null when it is longer than `maxBytes` (the request is then ended). */
export async function readBody(answer: HttpAnswer, maxBytes: number): Promise<Buffer | null> {
  const declared = answer.headers.get('content-length');
  if (declared !== null && /^[0-9]+$/.test(declared) && Number(declared) > maxBytes) {
    answer.discard();
    return null;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of answer.body) {
    total += chunk.byteLength;
    if (total > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}
