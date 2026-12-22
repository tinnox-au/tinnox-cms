// The fetcher's relay (docs/linux-player-update-design.md, section 15): one GET at a time for the
// supervisor, to an address under one of the two bases the image names, and the answer handed
// back as it came. The supervisor's unit drops every packet that is not loopback, so this is its
// only way to the network; and the two bases are the only places this process sends a request to.
//
// It is frozen into the image like the launcher, so it knows as little as it can: no release
// format, no key, no file on the disk. Every judgement on what comes back (a redirect, an
// encoding, a size, a hash, a signature) is the supervisor's, in a release that can be updated.
// What is fixed here for the life of an image is the request it takes and the answer it gives.
//
// The request, over the Unix socket, HTTP/1.1:
//   GET /v1/get
//   tinnox-fetch-url: <the whole address>      required
//   authorization: Bearer <token>              only for an address at the API origin
//   range: bytes=<from>-[<to>]                 optional
//   accept, if-range, if-none-match, if-modified-since: <printable ASCII>   optional
// Nothing else of the request is read or passed on. One request on one connection: a second one
// on it is never taken (main.ts), and a connection that closes gives its place back whatever
// became of the answer. The client keeps its sending side open until the answer has ended. The address must be in the URL parser's own
// form (so no two readers can take it differently), under `<API origin>/` or `<file base>/`, its
// path made of plain segments (targetOf), with an optional query of unreserved characters.
//
// The answer:
//   - The host answered: 200, `tinnox-fetcher-status: <the host's status>`, the host's own
//     headers but the hop-by-hop ones and Set-Cookie (its `Date` among them: this process adds
//     none), and the body as it arrives. Any status is passed on, a redirect too: nothing is
//     followed here. A body that breaks off breaks the answer off; it never ends cleanly short.
//   - No answer from the host: 502, `tinnox-fetcher-failure: network` or `stall`, with the network
//     stack's short code in `tinnox-fetcher-cause` when it gave one.
//   - A request this process does not take: `tinnox-fetcher-failure: request` (400, 404, 405),
//     `destination` (403: an address under neither base), `authorization` (403: a token for an
//     address that is not at the API origin) or `busy` (503).
//   GET /v1/about answers `{"format":"tinnox-fetcher","version":1,"apiOrigin":…,"fileBase":…}`.
//
// It logs what it refused, by reason, at most once in ten minutes for each: never an address, a
// header or a count of ordinary requests (the card's writes).
import {
  request as httpRequest,
  type ClientRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type RequestOptions,
  type ServerResponse,
} from 'node:http';
import { request as httpsRequest } from 'node:https';
import { pipeline } from 'node:stream';
import { SEGMENT, type FetcherConfig } from './config.ts';

/** The version of the request and the answer above. A change to either is a new path. */
export const FETCHER_PROTOCOL = 1;
export const GET_PATH = '/v1/get';
export const ABOUT_PATH = '/v1/about';
export const URL_HEADER = 'tinnox-fetch-url';
export const STATUS_HEADER = 'tinnox-fetcher-status';
export const FAILURE_HEADER = 'tinnox-fetcher-failure';
export const CAUSE_HEADER = 'tinnox-fetcher-cause';
/** What this process calls itself to the two hosts. */
export const USER_AGENT = `tinnox-fetcher/${FETCHER_PROTOCOL}`;

/** Why a request was not passed on, or got no answer: a closed list, part of the protocol. */
export type FetcherFailure =
  'request' | 'destination' | 'authorization' | 'busy' | 'network' | 'stall';

export interface RelayLimits {
  /** Requests under way at once; one more is answered `busy`. */
  readonly maxActive: number;
  /** The host's headers must arrive within this long. */
  readonly headersMs: number;
  /**
   * No byte from the host for this long ends the request. The host's side is not read while the
   * supervisor does not read, so this is also how long a reader may take no byte.
   */
  readonly idleMs: number;
  /**
   * How long one address of a host is tried before the next one is, when a host has several.
   * Node's own 250 ms gives up on a slow link: a site with no IPv6 and a host that also publishes
   * IPv6 addresses would then never connect, since each IPv4 address gets that long and no more.
   */
  readonly attemptMs: number;
  /** A reason is logged at most once in this long. */
  readonly logEveryMs: number;
}

/**
 * Outer bounds only: the supervisor ends a request of its own after 60 s without a byte and at
 * its total deadline (src/update/http.ts), and this process ends the host's side when the
 * supervisor goes away. These catch a supervisor that never does.
 */
export const RELAY_LIMITS: RelayLimits = {
  maxActive: 8,
  headersMs: 120_000,
  idleMs: 120_000,
  attemptMs: 5_000,
  logEveryMs: 10 * 60_000,
};

export type RelayLog = (event: string, fields?: Readonly<Record<string, string | number>>) => void;

// Room for an address a host signs (a signed query runs to a thousand characters and more); the
// 16 KiB Node allows a request's headers still bounds it.
const ADDRESS = /^[\x21-\x7e]{1,8192}$/;
const QUERY = /^[A-Za-z0-9._~%&=+-]{1,4096}$/;
const MAX_SEGMENTS = 16;
const AUTHORIZATION = /^Bearer [A-Za-z0-9._~+/=-]{1,2048}$/;
const RANGE = /^bytes=[0-9]{1,15}-[0-9]{0,15}$/;
const PRINTABLE = /^[\x20-\x7e]{1,256}$/;
/**
 * The headers passed on to either host, each under its pattern: a range, what the answer may be,
 * and the three that make a request conditional (a resumed download that must be of the same
 * file, a check that costs nothing when nothing changed). Today's supervisor sends the first two.
 */
const PASSED_ON: readonly (readonly [name: string, pattern: RegExp])[] = [
  ['range', RANGE],
  ['accept', PRINTABLE],
  ['if-range', PRINTABLE],
  ['if-none-match', PRINTABLE],
  ['if-modified-since', PRINTABLE],
];
const CAUSE = /^[A-Z0-9_]{1,48}$/;

/** An address this process will ask, and whether it is at the API origin (a token may go there). */
export interface Target {
  readonly url: URL;
  readonly api: boolean;
}

/**
 * The target of a request's address, or why there is none. The address is taken only in the URL
 * parser's own form, so what is checked here is what is asked: an address the parser would
 * rewrite (another case, a default port, a `..`, a backslash, a tab) is refused, not corrected.
 */
export function targetOf(
  config: FetcherConfig,
  value: string | undefined,
): Target | 'request' | 'destination' {
  if (value === undefined || !ADDRESS.test(value)) return 'request';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'request';
  }
  if (url.href !== value || url.username !== '' || url.password !== '') return 'request';
  for (const base of [config.apiOrigin, config.fileBase]) {
    if (!value.startsWith(`${base}/`)) continue;
    const [path = '', query, ...more] = value.slice(base.length + 1).split('?');
    const segments = path.split('/');
    const plain = segments.length <= MAX_SEGMENTS && segments.every((s) => SEGMENT.test(s));
    if (!plain || more.length > 0 || (query !== undefined && !QUERY.test(query))) return 'request';
    return { url, api: url.origin === config.apiOrigin };
  }
  return 'destination';
}

const one = (value: string | string[] | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/** The headers sent to the host, or why the request is refused. */
export function upstreamHeaders(
  headers: IncomingHttpHeaders,
  target: Target,
): Record<string, string> | 'request' | 'authorization' {
  // No compressed body: a `Range` counts the bytes of the file itself.
  const out: Record<string, string> = { 'accept-encoding': 'identity', 'user-agent': USER_AGENT };
  const token = headers.authorization;
  if (token !== undefined) {
    if (!AUTHORIZATION.test(token)) return 'request';
    // The device token goes to the API origin and nowhere else.
    if (!target.api) return 'authorization';
    out['authorization'] = token;
  }
  for (const [name, pattern] of PASSED_ON) {
    if (headers[name] === undefined) continue;
    const value = one(headers[name]);
    if (value === undefined || !pattern.test(value)) return 'request';
    out[name] = value;
  }
  return out;
}

/** Headers that belong to one connection, and cookies, which the device keeps none of. */
const NOT_PASSED: ReadonlySet<string> = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);
/** Statuses that carry no body, whatever length their headers name. */
const NO_BODY: ReadonlySet<number> = new Set([204, 304]);

/**
 * The headers of the answer for a host's answer: its status, then its own headers. The names are
 * the host's, so the object has no prototype: one named __proto__ stays a header.
 */
export function answerHeaders(status: number, headers: IncomingHttpHeaders): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = Object.create(null) as OutgoingHttpHeaders;
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || NOT_PASSED.has(name) || name.startsWith('tinnox-fetcher')) continue;
    if (name === 'content-length' && NO_BODY.has(status)) continue;
    out[name] = value;
  }
  out[STATUS_HEADER] = String(status);
  out['connection'] = 'close';
  return out;
}

const causeOf = (error: unknown): string | undefined => {
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  return typeof code === 'string' && CAUSE.test(code) ? code : undefined;
};

function refuse(
  res: ServerResponse,
  status: number,
  failure: FetcherFailure,
  cause?: string,
): void {
  res.writeHead(status, {
    [FAILURE_HEADER]: failure,
    ...(cause === undefined ? {} : { [CAUSE_HEADER]: cause }),
    'content-length': '0',
    connection: 'close',
  });
  res.end();
}

/**
 * The options of the one request to a host: a GET, on a connection of its own, with the attempt
 * time of the limits. (node:net takes that option from the request's; node:http's types do not
 * name it.)
 */
export function requestOptions(
  headers: Record<string, string>,
  limits: RelayLimits,
): RequestOptions & { readonly autoSelectFamilyAttemptTimeout: number } {
  return {
    method: 'GET',
    headers,
    agent: false,
    autoSelectFamilyAttemptTimeout: limits.attemptMs,
  };
}

/** The request listener of the fetcher's server. */
export function createRelay(
  config: FetcherConfig,
  log: RelayLog,
  limits: RelayLimits = RELAY_LIMITS,
  now: () => number = () => Date.now(),
): (req: IncomingMessage, res: ServerResponse) => void {
  let active = 0;
  const about = `${JSON.stringify({
    format: 'tinnox-fetcher',
    version: FETCHER_PROTOCOL,
    apiOrigin: config.apiOrigin,
    fileBase: config.fileBase,
  })}\n`;
  const logged = new Map<FetcherFailure, { at: number; since: number }>();
  const refused = (res: ServerResponse, status: number, reason: FetcherFailure): void => {
    const entry = logged.get(reason) ?? { at: -Infinity, since: 0 };
    entry.since += 1;
    if (now() - entry.at >= limits.logEveryMs) {
      log('request_refused', { reason, count: entry.since });
      entry.at = now();
      entry.since = 0;
    }
    logged.set(reason, entry);
    refuse(res, status, reason);
  };

  return (req, res) => {
    // The host's `Date` is the updater's trusted time: this process never adds its own.
    res.sendDate = false;
    // A request body is never read.
    req.resume();
    if (req.method !== 'GET') return refused(res, 405, 'request');
    if (req.url === ABOUT_PATH) {
      res.writeHead(200, {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(about)),
        connection: 'close',
      });
      res.end(about);
      return;
    }
    if (req.url !== GET_PATH) return refused(res, 404, 'request');
    const target = targetOf(config, one(req.headers[URL_HEADER]));
    if (typeof target === 'string') return refused(res, target === 'request' ? 400 : 403, target);
    const headers = upstreamHeaders(req.headers, target);
    if (typeof headers === 'string') {
      return refused(res, headers === 'request' ? 400 : 403, headers);
    }
    if (active >= limits.maxActive) return refused(res, 503, 'busy');

    let over = false;
    let stalled = false;
    const send = target.url.protocol === 'https:' ? httpsRequest : httpRequest;
    // One connection for one request, and no redirect is ever followed: node:http follows none.
    let upstream: ClientRequest;
    try {
      upstream = send(target.url, requestOptions(headers, limits));
    } catch {
      return refuse(res, 502, 'network');
    }
    // Counted only once there is a request whose end gives the place back.
    active += 1;
    const stall = (): void => {
      stalled = true;
      upstream.destroy(new Error('stall'));
    };
    const timer = setTimeout(stall, limits.headersMs);
    const done = (): void => {
      if (over) return;
      over = true;
      active -= 1;
      clearTimeout(timer);
    };
    upstream.setTimeout(limits.idleMs, stall);
    // The supervisor went away, or the answer is complete: the host's side ends with it.
    const ended = (): void => {
      upstream.destroy();
      done();
    };
    res.on('close', ended);
    // And when the connection itself closes, whatever became of the answer: an answer that was
    // never given the connection (a second request sent on it before the first was answered)
    // never closes, and its place would otherwise stay taken for as long as this process runs.
    req.socket.once('close', ended);
    upstream.on('error', (error) => {
      if (res.headersSent || res.destroyed) res.destroy();
      else if (stalled) refuse(res, 502, 'stall');
      else refuse(res, 502, 'network', causeOf(error));
      done();
    });
    // A request that ends with no answer and no error (a host that answers 101 to a request that
    // asked for no upgrade ends so) got no answer: without this its place would be held until the
    // supervisor gave up, since a second destroy of an ended request does nothing. Once an answer
    // has begun, its end is the body's to tell (below).
    let answered = false;
    upstream.on('close', () => {
      if (over || answered) return;
      if (!res.destroyed) refuse(res, 502, stalled ? 'stall' : 'network');
      done();
    });
    upstream.on('response', (answer) => {
      answered = true;
      clearTimeout(timer);
      try {
        res.writeHead(200, answerHeaders(answer.statusCode ?? 0, answer.headers));
      } catch {
        // A header of the host's that cannot be written again.
        answer.destroy();
        if (!res.headersSent) refuse(res, 502, 'network', 'BAD_HEADERS');
        else res.destroy();
        done();
        return;
      }
      // A body that breaks off destroys the answer: the supervisor never reads a clean short end.
      pipeline(answer, res, (error) => {
        if (error !== undefined && error !== null) res.destroy();
        done();
      });
    });
    upstream.end();
  };
}
