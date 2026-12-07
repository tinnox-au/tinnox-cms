// The refusals of the loopback interface (docs/linux-player-build-plan.md, section 2.3). Other
// content may one day share the device's browser (web pages on screens, CMS-18), so the
// supervisor assumes a hostile page is open beside the player:
//
// - A page of another site can make the browser send a request to 127.0.0.1 itself, or to a name
//   of its own that it points at 127.0.0.1 (DNS rebinding). The second carries that name in its
//   Host header, so every request whose Host is not exactly the supervisor's own is refused.
// - A page of another origin can send a simple request (a form post, an image, a no-cors fetch)
//   with no preflight. Every request to the supervisor's own interface must therefore be
//   same-origin: an Origin header, when there is one, names the supervisor's origin; a
//   Sec-Fetch-Site header, when there is one, says same-origin; and every such request but the
//   health answer carries LOCAL_REQUEST_HEADER, which no cross-origin request can carry without a
//   preflight.
// - A <video> or <img> element cannot carry that header, so the media paths (MEDIA_PATH_PREFIX,
//   GET only) are taken without it, on the browser's own word instead: Sec-Fetch-Site must be
//   there and say same-origin, and Sec-Fetch-Dest must name a media element. A page cannot set
//   or remove either (they are forbidden request headers, and Chromium sends them to 127.0.0.1),
//   so a request of another origin's page, a navigation and a request with neither header are all
//   refused. Nothing but stored media is served there (asset-routes.ts).
// - Every preflight (OPTIONS) is refused and no answer carries an Access-Control-* header
//   (reply.ts), so a browser never lets another origin read an answer or send that header.
//
// server.ts runs checkRequest on every request before anything else, and before any route is
// looked up, so a route added later cannot skip it.
import {
  LOCAL_PATH_PREFIX,
  LOCAL_REQUEST_HEADER,
  LOCAL_REQUEST_HEADER_VALUE,
} from '@tinnox/player-state';
import { HEALTH_PATH } from '@tinnox/player-state/alive-route';
import { MEDIA_ELEMENT_DESTS, MEDIA_PATH_PREFIX } from '@tinnox/player-state/asset-routes';
import { ROUTE_METHODS, type RouteMethod } from './routes.ts';

/**
 * The one route a request may reach with neither LOCAL_REQUEST_HEADER nor the browser's word that
 * it is same-origin: a GET of the health answer.
 */
export { HEALTH_PATH };

/** The methods the bundle and the routes answer. HEAD is for the bundle only. */
export type AcceptedMethod = RouteMethod | 'HEAD';
const ACCEPTED_METHODS: readonly AcceptedMethod[] = [...ROUTE_METHODS, 'HEAD'];
const isAcceptedMethod = (method: string): method is AcceptedMethod =>
  ACCEPTED_METHODS.some((accepted) => accepted === method);

export type RefusalCode =
  | 'host_refused'
  | 'bad_target'
  | 'options_refused'
  | 'method_refused'
  | 'origin_refused'
  | 'fetch_site_refused'
  | 'fetch_dest_refused'
  | 'local_header_refused';

export interface Refusal {
  readonly kind: 'refused';
  readonly status: number;
  readonly code: RefusalCode;
}

export interface Accepted {
  readonly kind: 'accepted';
  readonly method: AcceptedMethod;
  /** The path as the request sent it, without its query; not decoded. */
  readonly path: string;
  readonly query: URLSearchParams;
  /** True for the supervisor's own interface, false for a file of the bundle. */
  readonly local: boolean;
}

/** Each header's values, one entry per time it was sent (IncomingMessage.headersDistinct). */
export type DistinctHeaders = Readonly<Record<string, readonly string[] | undefined>>;

export interface Self {
  /** The Host header the supervisor answers to: `127.0.0.1:<port>`. */
  readonly host: string;
  /** Its origin: `http://127.0.0.1:<port>`. */
  readonly origin: string;
}

const refuse = (status: number, code: RefusalCode): Refusal => ({ kind: 'refused', status, code });

/** Stands for a header sent more than once: equal to no expected value, and not "absent" either. */
const REPEATED: unique symbol = Symbol('repeated header');

/** The value of a header sent exactly once; null when it was not sent; REPEATED otherwise. */
function single(headers: DistinctHeaders, name: string): string | null | typeof REPEATED {
  const values = headers[name.toLowerCase()];
  if (values === undefined || values.length === 0) return null;
  if (values.length > 1) return REPEATED;
  return values[0] ?? null;
}

/** True for the supervisor's own interface: `/local` itself and everything under LOCAL_PATH_PREFIX. */
export function isLocalPath(path: string): boolean {
  return path === LOCAL_PATH_PREFIX.slice(0, -1) || path.startsWith(LOCAL_PATH_PREFIX);
}

export function checkRequest(
  method: string,
  target: string,
  headers: DistinctHeaders,
  self: Self,
): Refusal | Accepted {
  // Before anything else, so a request for another name learns nothing about this server. A
  // missing or repeated Host is refused too.
  if (single(headers, 'host') !== self.host) return refuse(421, 'host_refused');

  // Only the origin form of a request target ("/path?query"). The absolute form
  // ("http://other/path") and the asterisk form ("OPTIONS *") are refused, and so is a path that
  // starts with two slashes, which a URL parser would read as a host.
  if (!target.startsWith('/') || target.startsWith('//')) return refuse(400, 'bad_target');
  const queryAt = target.indexOf('?');
  const path = queryAt === -1 ? target : target.slice(0, queryAt);
  const query = new URLSearchParams(queryAt === -1 ? '' : target.slice(queryAt + 1));

  if (method === 'OPTIONS') return refuse(405, 'options_refused');
  if (!isAcceptedMethod(method)) return refuse(405, 'method_refused');

  const local = isLocalPath(path);
  if (local) {
    const origin = single(headers, 'origin');
    if (origin !== null && origin !== self.origin) return refuse(403, 'origin_refused');
    const site = single(headers, 'sec-fetch-site');
    if (site !== null && site !== 'same-origin') return refuse(403, 'fetch_site_refused');
    const isHealth = method === 'GET' && path === HEALTH_PATH;
    if (method === 'GET' && path.startsWith(MEDIA_PATH_PREFIX)) {
      // A media element's read: no LOCAL_REQUEST_HEADER, so the browser itself must say that the
      // request is same-origin and for an element (see the top of this file).
      if (site !== 'same-origin') return refuse(403, 'fetch_site_refused');
      const dest = single(headers, 'sec-fetch-dest');
      if (dest === null || dest === REPEATED || !MEDIA_ELEMENT_DESTS.includes(dest)) {
        return refuse(403, 'fetch_dest_refused');
      }
    } else if (!isHealth && single(headers, LOCAL_REQUEST_HEADER) !== LOCAL_REQUEST_HEADER_VALUE) {
      return refuse(403, 'local_header_refused');
    }
  }
  return { kind: 'accepted', method, path, query, local };
}
