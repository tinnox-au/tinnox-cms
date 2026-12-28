import type { FastifyRequest } from 'fastify';
import { operatorOf } from './auth/session.ts';
import type { AppContext } from './context.ts';
import { HttpError } from './errors.ts';

/**
 * What one member may hold of the pool (15 connections), per route and per API process
 *
 * - At most REPORT_IN_FLIGHT requests running at once (createInFlightLimit). A request holds one
 *   pooled connection at a time and none between transactions, so a member holds at most 2
 *   connections per route at any moment, 8 across the playback summary, playback export, map
 *   link opens report and map link opens export. A third request on a route while two run is
 *   answered 429 with a short Retry-After. The slot is freed when the work really ends, even if
 *   the client goes away first. Fastify does not stop a handler whose client left (the portal
 *   aborts the old request when a filter changes), so the playback summary and both map link
 *   routes free their slots in `finally` after the read returned, failed or timed out. The
 *   playback export frees its slot when its body stream closes and the page it was reading
 *   has come back.
 * - A generous rate, REPORT_REQUESTS_PER_MINUTE per member and route, as a backstop against a
 *   loop. Checked after the session is known (`preHandler`), so the key is the member and
 *   members sharing an office address have separate budgets.
 *
 * Both limits are in memory and apply separately in each API process.
 */
export const REPORT_IN_FLIGHT = 2;
const REPORT_REQUESTS_PER_MINUTE = 30;
/** Seconds a member is asked to wait when both slots are busy. */
const REPORT_BUSY_RETRY_SECONDS = 2;

export const reportBusy = (): HttpError =>
  new HttpError('rate_limited', 'A report is still being made. Try again in a moment.', {
    headers: { 'retry-after': String(REPORT_BUSY_RETRY_SECONDS) },
  });

export function memberRate(ctx: AppContext): {
  readonly rateLimit: {
    readonly max: number;
    readonly timeWindow: string;
    readonly hook: 'preHandler';
    readonly keyGenerator: (request: FastifyRequest) => string;
  };
} {
  return {
    rateLimit: {
      max: Math.ceil(REPORT_REQUESTS_PER_MINUTE * (ctx.rateLimitScale ?? 1)),
      timeWindow: '1 minute',
      hook: 'preHandler',
      keyGenerator: (request) => `member:${operatorOf(request).membershipId}`,
    },
  };
}
