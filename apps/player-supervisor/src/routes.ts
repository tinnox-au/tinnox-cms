// The supervisor's own interface: the routes under LOCAL_PATH_PREFIX, and the table that finds
// one for a request.
//
// A route says what it answers and how large its body may be; it never sees the raw request or
// response. server.ts runs every refusal of guard.ts before a route is looked up, enforces the
// route's body policy before its handler runs, and sends the answer through reply.ts. So a later
// step (the state interface of step 7, the asset interface of step 8) adds a route to the list it
// passes to createSupervisorServer and touches none of the refusal code.
import type { Readable } from 'node:stream';
import { LOCAL_PATH_PREFIX } from '@tinnox/player-state';

/** The methods a route may answer. Every other method is refused before any route is looked up. */
export const ROUTE_METHODS = ['GET', 'PUT', 'POST', 'DELETE'] as const;
export type RouteMethod = (typeof ROUTE_METHODS)[number];

/**
 * How a route takes a request body:
 * - none: a request that carries a body is refused (413);
 * - buffered: the body is read into memory, up to maxBytes, and handed over whole;
 * - stream: the handler reads the body as a stream, which fails with BodyTooLarge past maxBytes.
 *   This is for step 8, whose uploads are large and are hashed while they are written.
 */
export type BodyPolicy =
  | { readonly kind: 'none' }
  | { readonly kind: 'buffered'; readonly maxBytes: number }
  | { readonly kind: 'stream'; readonly maxBytes: number };

export interface LocalRequest {
  readonly method: RouteMethod;
  /** The values of the route's `:name` segments, each already checked against PARAM_SEGMENT. */
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  /** One header's value, or undefined when it is missing or sent more than once. */
  header(name: string): string | undefined;
  /** The whole body of a `buffered` route; null for the other policies. */
  readonly body: Buffer | null;
  /** The body of a `stream` route; null for the other policies. */
  readonly stream: Readable | null;
}

/** The response headers a route may set. Any other name is a programming error (reply.ts). */
export type RouteHeaderName =
  'Content-Type' | 'Content-Length' | 'Content-Range' | 'Accept-Ranges' | 'Cache-Control' | 'ETag';
export type RouteHeaders = Readonly<Partial<Record<RouteHeaderName, string>>>;

export type LocalResponse =
  | { readonly status: number; readonly json: unknown }
  | { readonly status: number; readonly headers?: RouteHeaders; readonly stream: Readable }
  | { readonly status: number; readonly empty: true };

export interface LocalRoute {
  readonly method: RouteMethod;
  /**
   * The path, starting with LOCAL_PATH_PREFIX. A segment written `:name` matches one segment of
   * PARAM_SEGMENT characters and is handed to the handler in `params`.
   */
  readonly path: string;
  /** A short name for the log line of a request; never the URL. */
  readonly name: string;
  /**
   * True for a route the page calls on a timer for as long as it runs (the alive report, the
   * heartbeat's sequence number), or hundreds of times for one file (a part of an upload): a
   * request it answers well and quickly writes no log line, as for a GET (server.ts says why).
   * Leave it out for a route that is called when something happens.
   */
  readonly routine?: boolean;
  /**
   * True for a read whose answer the client takes at its own pace: a <video> element reads a
   * stored file for as long as the video plays, so such a request is never "slow", and it writes
   * a log line only when it is refused or fails.
   */
  readonly paced?: boolean;
  readonly body: BodyPolicy;
  handle(request: LocalRequest): Promise<LocalResponse>;
}

/** A parameter segment: letters, digits, `_` and `-`. No dot, no percent sign, no slash. */
export const PARAM_SEGMENT = /^[A-Za-z0-9_-]{1,128}$/;

export type RouteMatch =
  | { readonly kind: 'found'; readonly route: LocalRoute; readonly params: Record<string, string> }
  | { readonly kind: 'wrong_method' }
  | { readonly kind: 'not_found' };

export interface Router {
  match(method: string, path: string): RouteMatch;
}

interface Compiled {
  readonly route: LocalRoute;
  readonly segments: readonly string[];
}

function segmentsOf(path: string): string[] {
  return path.slice(1).split('/');
}

/** Checks the table once, at start: a bad route stops the supervisor instead of a request. */
export function createRouter(routes: readonly LocalRoute[]): Router {
  const compiled: Compiled[] = [];
  const seen = new Set<string>();
  for (const route of routes) {
    if (!route.path.startsWith(LOCAL_PATH_PREFIX)) {
      throw new Error(`route ${route.name}: its path must start with ${LOCAL_PATH_PREFIX}`);
    }
    const segments = segmentsOf(route.path);
    for (const segment of segments) {
      const literal = segment.startsWith(':') ? segment.slice(1) : segment;
      if (!PARAM_SEGMENT.test(literal)) {
        throw new Error(`route ${route.name}: the path segment "${segment}" is not allowed`);
      }
    }
    if (route.body.kind !== 'none') {
      const { maxBytes } = route.body;
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
        throw new Error(`route ${route.name}: maxBytes must be a whole number of bytes`);
      }
    }
    const shape = `${route.method} ${segments.map((s) => (s.startsWith(':') ? ':' : s)).join('/')}`;
    if (seen.has(shape)) throw new Error(`route ${route.name}: another route has the same path`);
    seen.add(shape);
    compiled.push({ route, segments });
  }

  return {
    match(method, path) {
      const actual = segmentsOf(path);
      let pathMatched = false;
      for (const { route, segments } of compiled) {
        if (segments.length !== actual.length) continue;
        const params: Record<string, string> = {};
        const fits = segments.every((segment, index) => {
          const value = actual[index] ?? '';
          if (!segment.startsWith(':')) return value === segment;
          if (!PARAM_SEGMENT.test(value)) return false;
          params[segment.slice(1)] = value;
          return true;
        });
        if (!fits) continue;
        if (route.method === method) return { kind: 'found', route, params };
        pathMatched = true;
      }
      return pathMatched ? { kind: 'wrong_method' } : { kind: 'not_found' };
    },
  };
}
