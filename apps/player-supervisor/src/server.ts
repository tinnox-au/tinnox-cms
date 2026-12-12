// The loopback server: one origin for the player bundle and the supervisor's own interface
// (docs/linux-player-build-plan.md, section 2.3).
//
// Each request goes through the same steps, in this order:
//   1. checkRequest (guard.ts): Host, request target, method, and for /local/ the same-origin
//      checks. A refusal is answered at once.
//   2. /local/: the route table (routes.ts), then the route's body policy (body.ts), then its
//      handler. Anything else: a file of the bundle (bundle.ts), GET or HEAD, with no body.
//   3. The answer goes out through reply.ts, which adds the security headers.
// A route never sees the raw request or response, so no route can skip a step.
//
// The log. A request gets one line, with its route's name and its status and never its URL, when
// it was refused or failed (a status of 400 or more), when it took SLOW_REQUEST_MS or longer, or
// when it changed something: any method but GET and HEAD, except on a route the page calls on a
// timer (LocalRoute.routine). A read that went well gets none. A read the client takes at its own
// pace (LocalRoute.paced: a video element's, which lasts as long as the video plays) is never
// slow: on the bench Pi each play of a video wrote one line for it (8 December 2026). The journal is on the device's
// card, and journald rewrites several pages of its file for every line it takes: a playing page
// makes a request every few seconds (its reports, its heartbeats, each item's read), and a line
// for each was most of what the journal wrote to the card (board card CMS-59, 7 December 2026).
// A streamed answer whose client closed the connection after the headers went out (a video
// element that drops its stream: the probe after a download, a video replaced) gets one line with
// its route, the status it sent and the code `client_closed`, nothing more being sent; before, it
// was logged as a failed request and a 500 that was never sent (MC-B in
// docs/hardware-test-mctrl300-round-1.md).
//
// Two options of step 15 (docs/linux-player-update-design.md, sections 2 and 6):
//   - `starting`: while it says true, every /local/ request but GET /local/health is answered 503
//     after the refusals of step 1, before any route. A supervisor on trial restarts the browser
//     first (S3), so a report it counts comes from a page loaded after that restart; the launcher
//     still gets its health answer.
//   - `page`: a fixed page served in place of the bundle, at `/` and `/index.html` (repair mode's
//     holding page); every other bundle path is 404.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { performance } from 'node:perf_hooks';
import { Readable } from 'node:stream';
import { DEVICE_LOOPBACK_HOST } from '@tinnox/player-state';
import type { AliveTracker } from './alive.ts';
import { BodyTooLarge, declaredBody, limitBody, readBody } from './body.ts';
import { openBundleFile } from './bundle.ts';
import { checkRequest, HEALTH_PATH, type Accepted, type Self } from './guard.ts';
import { healthRoute } from './health.ts';
import type { Log, LogFields } from './log.ts';
import { sendEmpty, sendError, sendJson, sendStream } from './reply.ts';
import {
  createRouter,
  type LocalRequest,
  type LocalResponse,
  type LocalRoute,
  type Router,
} from './routes.ts';

export interface SupervisorServerOptions {
  readonly host: typeof DEVICE_LOOPBACK_HOST;
  /** The port to listen on; 0 lets the system choose one (tests). */
  readonly port: number;
  readonly bundleDir: string;
  readonly log: Log;
  /**
   * Routes beside the health answer (the state interface, step 7; the asset interface, step 8;
   * the alive report, step 9).
   */
  readonly routes?: readonly LocalRoute[];
  /** The page's last alive report, which the health answer shows; none in most tests. */
  readonly alive?: AliveTracker;
  /** How long close() waits for open requests before it drops them. */
  readonly closeGraceMs?: number;
  /** True while /local/ (but the health answer) is answered 503 (see the top of this file). */
  readonly starting?: () => boolean;
  /** A fixed HTML page served in place of the bundle (see the top of this file). */
  readonly page?: string;
}

export interface RunningSupervisor {
  readonly port: number;
  readonly origin: string;
  /** Stops accepting connections, lets open requests finish within the grace time, then drops them. */
  close(): Promise<void>;
}

/** A request that took this long gets a log line whatever it was (see the top of this file). */
export const SLOW_REQUEST_MS = 1_000;

/** The methods a log line names; any other is logged as `other`, so no request text reaches the log. */
const LOGGED_METHODS = new Set(['GET', 'HEAD', 'PUT', 'POST', 'DELETE', 'OPTIONS']);

interface Outcome {
  /** The route's name, `bundle`, or `refused`. */
  readonly route: string;
  readonly status: number;
  readonly code?: string;
  /** True for a read or a timer call: no log line when it went well and quickly. */
  readonly quiet?: boolean;
  /** True for a read the client takes at its own pace: never logged as slow. */
  readonly paced?: boolean;
}

/** The header lookup a route gets: one value, or undefined when missing or repeated. */
function headerOf(req: IncomingMessage): (name: string) => string | undefined {
  return (name) => {
    const values = req.headersDistinct[name.toLowerCase()];
    return values?.length === 1 ? values[0] : undefined;
  };
}

/** What became of a streamed answer: sent whole, or its client closed the connection first. */
type Streamed = 'sent' | 'client_closed';

/**
 * Runs `send`, which pipes `stream` into `res`, and resolves `client_closed` in place of its
 * rejection when the client closed the connection after the headers went out. That is told by the
 * response closing unfinished while `stream` is still open: when the stream fails or ends early it
 * is destroyed before the response, so its own failure still rejects. The listener is added before
 * `send` adds the pipeline's, so it sees the stream as the client left it.
 */
async function streamed(
  res: ServerResponse,
  stream: Readable,
  send: () => Promise<void>,
): Promise<Streamed> {
  let clientLeft = false;
  const onClose = () => {
    clientLeft = res.headersSent && !res.writableFinished && !stream.destroyed;
  };
  res.once('close', onClose);
  try {
    await send();
    return 'sent';
  } catch (error) {
    if (!clientLeft) throw error;
    res.destroy();
    return 'client_closed';
  } finally {
    res.off('close', onClose);
  }
}

/** The fields of an Outcome for a streamed answer that its client left (see `streamed`). */
function clientClosed(sent: Streamed): { readonly code?: string } {
  return sent === 'client_closed' ? { code: 'client_closed' } : {};
}

async function sendResponse(
  res: ServerResponse,
  response: LocalResponse,
  close: boolean,
): Promise<Streamed> {
  if ('json' in response) sendJson(res, response.status, response.json, { close });
  else if ('stream' in response) {
    const { stream } = response;
    return streamed(res, stream, () =>
      sendStream(res, response.status, response.headers ?? {}, stream),
    );
  } else sendEmpty(res, response.status, { close });
  return 'sent';
}

async function handleLocal(
  req: IncomingMessage,
  res: ServerResponse,
  accepted: Accepted,
  router: Router,
  log: Log,
): Promise<Outcome> {
  const match = router.match(accepted.method, accepted.path);
  if (match.kind === 'not_found') {
    sendError(res, 404, 'not_found', { close: true });
    return { route: 'refused', status: 404, code: 'not_found' };
  }
  if (match.kind === 'wrong_method') {
    sendError(res, 405, 'method_refused', { close: true });
    return { route: 'refused', status: 405, code: 'method_refused' };
  }
  const { route, params } = match;
  const declared = declaredBody(req);
  const policy = route.body;
  const tooLarge = (): Outcome => {
    sendError(res, 413, 'body_too_large', { close: true });
    return { route: route.name, status: 413, code: 'body_too_large' };
  };
  if (policy.kind === 'none' && declared.kind !== 'none') return tooLarge();
  if (policy.kind !== 'none' && declared.kind === 'length' && declared.bytes > policy.maxBytes) {
    return tooLarge();
  }

  let body: Buffer | null = null;
  try {
    if (policy.kind === 'buffered') body = await readBody(req, policy.maxBytes);
  } catch (error) {
    if (error instanceof BodyTooLarge) return tooLarge();
    throw error;
  }
  const request: LocalRequest = {
    // A route is found only for its own method, which is one of ROUTE_METHODS.
    method: route.method,
    params,
    query: accepted.query,
    header: headerOf(req),
    body,
    stream: policy.kind === 'stream' ? limitBody(req, policy.maxBytes) : null,
  };
  let response: LocalResponse;
  try {
    response = await route.handle(request);
  } catch (error) {
    if (error instanceof BodyTooLarge) return tooLarge();
    log('route_failed', {
      route: route.name,
      error: error instanceof Error ? error.name : 'unknown',
    });
    sendError(res, 500, 'internal', { close: true });
    return { route: route.name, status: 500, code: 'internal' };
  }
  const sent = await sendResponse(res, response, !req.complete);
  return {
    route: route.name,
    status: response.status,
    ...clientClosed(sent),
    quiet: route.method === 'GET' || route.routine === true,
    paced: route.paced === true,
  };
}

async function handleBundle(
  req: IncomingMessage,
  res: ServerResponse,
  accepted: Accepted,
  bundleDir: string,
  page: Buffer | null,
): Promise<Outcome> {
  if (accepted.method !== 'GET' && accepted.method !== 'HEAD') {
    sendError(res, 405, 'method_refused', { close: true });
    return { route: 'refused', status: 405, code: 'method_refused' };
  }
  if (declaredBody(req).kind !== 'none') {
    sendError(res, 413, 'body_too_large', { close: true });
    return { route: 'bundle', status: 413, code: 'body_too_large' };
  }
  if (page !== null) {
    if (accepted.path !== '/' && accepted.path !== '/index.html') {
      sendError(res, 404, 'not_found');
      return { route: 'page', status: 404, code: 'not_found' };
    }
    const stream = Readable.from([page]);
    const sent = await streamed(res, stream, () =>
      sendStream(
        res,
        200,
        { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(page.length) },
        stream,
        accepted.method === 'HEAD',
      ),
    );
    return { route: 'page', status: 200, ...clientClosed(sent), quiet: true };
  }
  const file = await openBundleFile(bundleDir, accepted.path);
  if (file === null) {
    sendError(res, 404, 'not_found');
    return { route: 'bundle', status: 404, code: 'not_found' };
  }
  const stream = file.handle.createReadStream();
  const sent = await streamed(res, stream, () =>
    sendStream(
      res,
      200,
      {
        'Content-Type': file.contentType,
        'Content-Length': String(file.size),
        // The bundle changes only when the device is updated; the browser asks again each time.
        'Cache-Control': 'no-cache',
      },
      stream,
      accepted.method === 'HEAD',
    ),
  );
  return { route: 'bundle', status: 200, ...clientClosed(sent), quiet: true };
}

export async function startSupervisorServer(
  options: SupervisorServerOptions,
): Promise<RunningSupervisor> {
  const { log } = options;
  const router = createRouter([healthRoute(options.alive ?? null), ...(options.routes ?? [])]);
  const page = options.page === undefined ? null : Buffer.from(options.page, 'utf8');
  let self: Self | null = null;

  const server = createServer((req, res) => {
    const started = performance.now();
    const method = req.method ?? '';
    const finish = (outcome: Outcome) => {
      const ms = Math.round(performance.now() - started);
      const slow = ms >= SLOW_REQUEST_MS && outcome.paced !== true;
      // A code marks something to note even on a quiet route: a refusal, or `client_closed`.
      if (outcome.quiet === true && outcome.status < 400 && outcome.code === undefined && !slow) {
        return;
      }
      const fields: LogFields = {
        method: LOGGED_METHODS.has(method) ? method : 'other',
        route: outcome.route,
        status: outcome.status,
        ms,
        ...(outcome.code === undefined ? {} : { code: outcome.code }),
      };
      log('request', fields);
    };
    const handle = async (): Promise<Outcome> => {
      // The server answers only once it listens, so self is known here.
      if (self === null) throw new Error('the server is not listening yet');
      const decision = checkRequest(method, req.url ?? '', req.headersDistinct, self);
      if (decision.kind === 'refused') {
        sendError(res, decision.status, decision.code, { close: true });
        return { route: 'refused', status: decision.status, code: decision.code };
      }
      if (
        decision.local &&
        options.starting?.() === true &&
        !(decision.method === 'GET' && decision.path === HEALTH_PATH)
      ) {
        sendError(res, 503, 'starting', { close: true });
        return { route: 'refused', status: 503, code: 'starting' };
      }
      return decision.local
        ? handleLocal(req, res, decision, router, log)
        : handleBundle(req, res, decision, options.bundleDir, page);
    };
    handle().then(finish, (error: unknown) => {
      log('request_failed', { error: error instanceof Error ? error.name : 'unknown' });
      if (!res.headersSent) sendError(res, 500, 'internal', { close: true });
      else res.destroy();
      finish({ route: 'refused', status: 500, code: 'internal' });
    });
  });
  // Bounds on a slow client. The whole request may take up to half an hour: an asset of the
  // largest size (2 GiB, step 8) is written to the device's storage while it arrives, and a
  // microSD card may take those bytes at 20 MB/s or less. The page is the only client. Node's bound
  // is the server's, not a route's, so every request has it, a refused one too; that is accepted:
  // the headers must still arrive within 10 seconds, the server is on the loopback address only,
  // and the guard answers a request it refuses at once.
  server.headersTimeout = 10_000;
  server.requestTimeout = 30 * 60_000;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: options.host, port: options.port, exclusive: true }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (typeof address !== 'object' || address === null || address.address !== DEVICE_LOOPBACK_HOST) {
    server.close();
    throw new Error(`the supervisor must listen on ${DEVICE_LOOPBACK_HOST} only`);
  }
  const host = `${DEVICE_LOOPBACK_HOST}:${address.port}`;
  self = { host, origin: `http://${host}` };
  log('listening', { port: address.port });

  const graceMs = options.closeGraceMs ?? 5_000;
  return {
    port: address.port,
    origin: self.origin,
    close: () =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => server.closeAllConnections(), graceMs);
        timer.unref();
        server.close((error) => {
          clearTimeout(timer);
          if (error === undefined) resolve();
          else reject(error);
        });
        server.closeIdleConnections();
      }),
  };
}
