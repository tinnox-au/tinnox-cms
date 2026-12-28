import type { FastifyRequest } from 'fastify';
import { operatorOf } from './auth/session.ts';
import type { AppContext } from './context.ts';
import { HttpError } from './errors.ts';

/**
 * Playback and map link reports each have their own limits per member, route and API process.
 * Check the rate after authentication so members sharing an address have separate budgets.
 * A request takes at most one connection at a time. Keep its slot until the read finishes,
 * even if the client leaves. Streaming playback files also hold it between pages.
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
