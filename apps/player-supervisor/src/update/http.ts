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
// be logged as it is. A request that never got an answer also carries the network stack's own
// short code when it gives one (`cause`: ENOTFOUND, ECONNREFUSED, CERT_HAS_EXPIRED, ...), so the
// log tells a name that does not resolve from a certificate the device does not trust from a
// refused connection. Only a code of capital letters, digits and `_` is taken: never a message, a
// host name or an address.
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
  /** The caller stopped the request. */
  | 'aborted';

export class HttpFailure extends Error {
  readonly code: HttpFailureCode;
  /** The network stack's own code for a `network` failure, when it gave one; else null. */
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
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { ...options.headers, 'accept-encoding': 'identity' },
      redirect: 'manual',
      signal: controller.signal,
    });
  } catch (error) {
    finish();
    throw failure(error);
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
        } catch (error) {
          throw failure(error);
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
