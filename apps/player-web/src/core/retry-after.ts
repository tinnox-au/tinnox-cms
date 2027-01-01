import { PlayerFault } from './errors.ts';
import type { Clock, Sleep } from './types.ts';

/**
 * The longest `Retry-After` taken at its word. A larger value is read as this.
 * The API's own windows are at most 10 minutes (docs/player-protocol-v1.md section 10), and the
 * portal client uses the same cap.
 * The loops still pass retryAfterMs by hand, and the portal has no gate: residual RES-94 in
 * docs/security/controls.json.
 */
export const MAX_RETRY_AFTER_MS = 10 * 60 * 1000;

/**
 * Reads a `Retry-After` header: delay-seconds or an HTTP-date (RFC 9110).
 * Null when the header is missing or unreadable. A date in the past reads as 0.
 */
export function parseRetryAfter(header: string | null, now: number = Date.now()): number | null {
  if (header === null) return null;
  const text = header.trim();
  if (/^\d{1,10}$/.test(text)) return Math.min(Number(text) * 1000, MAX_RETRY_AFTER_MS);
  if (!/[a-z]/i.test(text)) return null;
  const at = Date.parse(text);
  if (Number.isNaN(at)) return null;
  return Math.min(Math.max(0, at - now), MAX_RETRY_AFTER_MS);
}

/**
 * How long to wait before trying again. At least the ordinary backoff, and at least
 * the server's `Retry-After` when it sent one.
 */
export function retryDelay(backoffMs: number, retryAfterMs: number | null | undefined): number {
  return Math.max(backoffMs, heldRetryMs(retryAfterMs));
}

/** The part of a wait a wake must not cut short. 0 when the server did not ask. */
export function heldRetryMs(retryAfterMs: number | null | undefined): number {
  if (retryAfterMs === null || retryAfterMs === undefined || !Number.isFinite(retryAfterMs)) {
    return 0;
  }
  return Math.min(Math.max(0, retryAfterMs), MAX_RETRY_AFTER_MS);
}

/** `Retry-After` carried on a fault, or null when `err` has none. */
export function retryAfterMsOf(err: unknown): number | null {
  return err instanceof PlayerFault ? err.retryAfterMs : null;
}

/**
 * The time before which no request to a route may start, kept from the `Retry-After` of each
 * answer (FCX-06, adoption plan step 43). The player's transport, PlayerHttpApi, holds one gate
 * and passes every request through it, so the server's wait holds whichever caller asks: the
 * heartbeat loop, the manifest poll, staging's last manifest check, a download, the pairing
 * screens, or any of them woken early. The callers' own backoff still runs first, so a request
 * starts at the later of the two.
 *
 * Kept per route (method and path pattern), not per origin: the API's pairing limit, heartbeat
 * rate limit and lock waits each answer one route (docs/player-protocol-v1.md sections 3, 8 and
 * 10), so a heartbeat over its own rate limit does not stop the manifest poll or a download. The
 * one limit that answers every credentialed route, failed lookups per address (section 4), then
 * costs one request more per route than a gate per origin would. Every answer counts, whatever
 * its status: the API sends `Retry-After` on a 429 and on the 503 of a lock wait or a deadlock.
 *
 * A wait is never longer than MAX_RETRY_AFTER_MS from the answer that asked for it (SEC-3): a
 * larger or unreadable header reads as parseRetryAfter reads it, and the hold is kept on
 * `elapsed`, a clock that only moves forward (performance.now() in the player), so a wall clock
 * set back or forward while it lasts (NTP correcting a device that started with the wrong time)
 * neither stretches nor cuts it. The wall clock, `clock`, only reads an HTTP-date header.
 */
export class RetryAfterGate {
  readonly #clock: Clock;
  readonly #sleep: Sleep;
  readonly #elapsed: Clock;
  /** Per route, the `elapsed` time before which no request starts. */
  readonly #notBefore = new Map<string, number>();

  constructor(clock: Clock, sleep: Sleep, elapsed: Clock) {
    this.#clock = clock;
    this.#sleep = sleep;
    this.#elapsed = elapsed;
  }

  /** Takes the `Retry-After` header of an answer from `route`. A hold is only ever lengthened. */
  note(route: string, header: string | null): void {
    const waitMs = parseRetryAfter(header, this.#clock.now());
    if (waitMs === null || waitMs <= 0) return;
    const until = this.#elapsed.now() + waitMs;
    if (until > (this.#notBefore.get(route) ?? Number.NEGATIVE_INFINITY)) {
      this.#notBefore.set(route, until);
    }
  }

  /** How long a request to `route` must still wait; 0 when it may start now. */
  heldMs(route: string): number {
    const until = this.#notBefore.get(route);
    if (until === undefined) return 0;
    const left = until - this.#elapsed.now();
    if (left <= 0) {
      this.#notBefore.delete(route);
      return 0;
    }
    return left;
  }

  /**
   * Resolves when a request to `route` may start. An answer that lengthens the hold while this
   * waits is waited out too. Rejects with AbortedError when `signal` aborts.
   */
  async pass(route: string, signal?: AbortSignal): Promise<void> {
    for (let left = this.heldMs(route); left > 0; left = this.heldMs(route)) {
      await this.#sleep(left, signal);
    }
  }
}
