import type { Database } from '@tinnox/db';
import type { DeliveryRegistry } from '@tinnox/delivery';
import type { ObjectStorage } from '@tinnox/storage';
import type { IdentityProvider } from './auth/oidc.ts';
import type { StripeClient } from './billing/stripe.ts';
import type { AppConfig } from './config.ts';
import type { Mailer } from './mail.ts';
import type { MapOpenCounts } from './map-counts.ts';
import type { MediaPipeline } from './media/pipeline.ts';

/** Everything a route needs. Built once in main.ts (or by a test) and passed to buildApp. */
export interface AppContext {
  readonly config: AppConfig;
  /**
   * The database, as createDatabase (@tinnox/db) made it: handed to readOrg, the change wrappers
   * and the sec.* entry points, never queried itself (adoption plan step 21).
   */
  readonly db: Database;
  readonly storage: ObjectStorage;
  readonly delivery: DeliveryRegistry;
  readonly idp: IdentityProvider;
  readonly media: MediaPipeline;
  /** Outgoing e-mail, or null when SMTP is not configured (no alerts). Tests inject a stub. */
  readonly mail: Mailer | null;
  /** The client of the configured Stripe account, or null when the STRIPE_ settings are unset. */
  readonly stripe: StripeClient | null;
  /**
   * The opens of public map links answered and not yet written: the public map route counts
   * into it and the counting job empties it (map-counts.ts).
   */
  readonly mapOpens: MapOpenCounts;
  /** Server clock. Injected so staleness and expiry can be tested with real time arithmetic. */
  readonly now: () => Date;
  /**
   * Multiplies every request rate limit. 1 in the running service. Integration tests
   * that fire many requests from one address raise it; one test keeps 1 to prove limits work.
   */
  readonly rateLimitScale?: number;
}

/** Route-level rate limit configuration: `max` requests per minute, scaled by the context. */
export function perMinute(ctx: AppContext, max: number): { max: number; timeWindow: string } {
  return { max: Math.ceil(max * (ctx.rateLimitScale ?? 1)), timeWindow: '1 minute' };
}
