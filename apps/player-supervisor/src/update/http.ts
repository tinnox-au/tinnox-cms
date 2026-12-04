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
// A failure is a code (HttpFailure), never a URL or a message from the network stack, so it can
// be logged as it is.
import { performance } from 'node:perf_hooks';

/** No byte for this long ends a request (design 5.2). */
export const STALL_MS = 60_000;
/** A request's deadline: this much, plus the time its bytes take at DEADLINE_MIN_RATE. */
export const DEADLINE_BASE_MS = 60_000;
/** The slowest whole transfer allowed, in bytes a second: far below the download's own cap. */
export const DEADLINE_MIN_RATE = 16 * 1024;

/** The total deadline of a request for at most `bytes` bytes of body. */
export const deadlineFor = (bytes: number): number =>
  DEADLINE_BASE_MS + Math.ceil((Math.max(0, bytes) * 1000) / DEADLINE_MIN_RATE);

/** The monotonic clock and timers the updater runs on; tests give a virtual one. */
export interface UpdateClock {
  /** Monotonic milliseconds. */
  now(): number;
  /** Resolves after `ms`; rejects when `signal` aborts first. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  /** Calls `fire` once after `ms`; the function returned cancels it. */
  timer(ms: number, fire: () => void): () => void;
}

/** The process's clock. Its timers do not keep the process alive. */
export const systemClock: UpdateClock = {
  now: () => performance.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted === true) {
        reject(new HttpFailure('aborted'));
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(new HttpFailure('aborted'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      timer.unref();
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
  timer: (ms, fire) => {
    const timer = setTimeout(fire, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
};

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
  /** The caller stopped the request. */
  | 'aborted';

export class HttpFailure extends Error {
  readonly code: HttpFailureCode;
  constructor(code: HttpFailureCode) {
    super(code);
    this.name = 'HttpFailure';
    this.code = code;
  }
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** https, or http on loopback only (a test, or an API on the same machine in development). */
const schemeAllowed = (url: URL): boolean =>
  url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));

/**
 * An origin as the configuration names it (the API's: TINNOX_UPDATE_ENVIRONMENT), or null when it
 * is not exactly an origin: no path, no query, no user, no trailing slash.
 */
export function originOf(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  return url.origin === value && schemeAllowed(url) ? url : null;
}

/**
 * A base URL (the file host's): an origin and an optional path, with no query, fragment or user.
 * Returned without a trailing slash; null when it is none of that.
 */
export function baseOf(value: string): string | null {
  if (value.includes('?') || value.includes('#')) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '' || !schemeAllowed(url)) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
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
  const failure = () =>
    new HttpFailure(
      overdue ? 'deadline' : stalled ? 'stall' : signal?.aborted === true ? 'aborted' : 'network',
    );
  const discard = () => {
    finish();
    controller.abort();
  };

  arm();
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { ...options.headers, 'accept-encoding': 'identity' },
      redirect: 'manual',
      signal: controller.signal,
    });
  } catch {
    finish();
    throw failure();
  }
  if (response.status >= 300 && response.status < 400) {
    discard();
    throw new HttpFailure('redirect');
  }
  const encoding = response.headers.get('content-encoding');
  if (encoding !== null && encoding.trim().toLowerCase() !== 'identity') {
    discard();
    throw new HttpFailure('encoding');
  }
  arm();
  const stream = response.body;

  async function* body(): AsyncGenerator<Uint8Array> {
    if (stream === null) {
      finish();
      return;
    }
    const reader = stream.getReader();
    let ended = false;
    try {
      for (;;) {
        let next: Awaited<ReturnType<typeof reader.read>>;
        try {
          next = await reader.read();
        } catch {
          throw failure();
        }
        if (next.done) {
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

  return { status: response.status, headers: response.headers, body: body(), discard };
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
