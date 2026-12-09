import {
  PLAY_BATCH_CATCH_UP_INTERVAL_MS,
  PLAY_BATCH_MAX_WAIT_MS,
  PLAY_BATCH_SCHEMA_VERSION,
  PLAY_BATCH_SEND_AT_RECORDS,
  PLAY_ROUTE_MISSING_RETRY_MS,
  PlayBatchSchema,
  type PlayBatch,
  type PlayBatchResponse,
} from '@tinnox/contracts';
import { backoffDelay, type BackoffPolicy } from './backoff.ts';
import { AbortedError, PlayerFault, RevokedError } from './errors.ts';
import type { PendingPlayBatch, PlayStore } from './play-queue.ts';
import { retryAfterMsOf, retryDelay } from './retry-after.ts';
import type { Clock, Sleep } from './types.ts';

/**
 * After a failure that may pass (any `4xx` but `400`, `401`, `404` and `413`; a `5xx`; a timeout;
 * offline; a reply that is not a reply), and after a `413`: from 5 s, doubling, to a nominal
 * 5 minutes. The jitter takes 50 to 100 % of the nominal value, so once the backoff is full a
 * screen that cannot reach the API sends one request every 2.5 to 5 minutes: at most 24 an hour,
 * and at most 29 in the first hour.
 */
export const PLAY_SEND_BACKOFF: BackoffPolicy = {
  baseMs: PLAY_BATCH_CATCH_UP_INTERVAL_MS,
  maxMs: 5 * 60_000,
  factor: 2,
  jitter: 0.5,
};

export interface PlaySenderDeps {
  readonly store: PlayStore;
  /**
   * `POST /player/plays`. Resolves with the `200` reply; rejects with RevokedError on `401`,
   * with a PlayerFault that has the status for another status, and without a status when there
   * was no valid answer at all. `keepalive` is for the last batch on `pagehide`.
   */
  send(batch: PlayBatch, signal?: AbortSignal, keepalive?: boolean): Promise<PlayBatchResponse>;
  /** The player's clock, for `sentAt`. */
  readonly clock: Clock;
  readonly sleep: Sleep;
  readonly random: () => number;
  /** The session's lifetime. */
  readonly signal: AbortSignal;
  onRevoked(): void;
  /** A batch was refused for good (`400`, or a `413` of one record). Local only. */
  onDropped?(message: string): void;
}

export interface PlaySenderStatus {
  readonly lastStoredAt: string | null;
  readonly lastProblem: string | null;
  /** The API answered `404` (it has no route yet): the player tries again an hour later. */
  readonly routeMissing: boolean;
}

/** What one attempt came to; the loop's next wait follows from it. */
export type PlaySendOutcome = 'sent' | 'dropped' | 'halved' | 'missing' | 'retry' | 'revoked';
type Outcome = PlaySendOutcome;

/**
 * Sends play records to the server (CMS-16, stage-c-playback-report.md sections 3.2 and 3.3).
 * A batch goes when 50 records wait or the oldest has waited 60 s, at most one every 5 s, so a
 * backlog after an outage drains at 1 200 records a minute. A batch keeps its id and records at
 * every attempt; only `sentAt` is stamped again. Every `200` forgets the batch. Nothing here may
 * stop playback: a failure only delays or drops records.
 */
export class PlaySender {
  readonly #deps: PlaySenderDeps;
  #wake: AbortController | null = null;
  #running = false;
  #failures = 0;
  /** The `Retry-After` of the last failure, if it had one. */
  #retryAfterMs: number | null = null;
  #status: PlaySenderStatus = { lastStoredAt: null, lastProblem: null, routeMissing: false };

  constructor(deps: PlaySenderDeps) {
    this.#deps = deps;
  }

  get status(): PlaySenderStatus {
    return this.#status;
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    void this.#run().finally(() => {
      this.#running = false;
    });
  }

  /** A record was queued: look again whether a batch is due. Never cuts a backoff or a hold. */
  notify(): void {
    this.#wake?.abort();
  }

  /**
   * The page is going: one last request, best effort, with `keepalive` so the browser may finish
   * it after the page has gone. The batch in flight if there is one (the oldest records, same
   * id), otherwise a new one of the oldest waiting. Nothing when the API has no route, or the
   * session has ended.
   */
  sendOnUnload(): void {
    if (this.#deps.signal.aborted || this.#status.routeMissing) return;
    const pending = this.#deps.store.batch();
    if (pending === null) return;
    const body = this.#body(pending);
    if (body === null) return;
    void this.#deps.send(body, undefined, true).catch(() => undefined);
  }

  /** Sends the batch due now, if any. Exposed for tests; the loop calls it. */
  async sendOnce(): Promise<Outcome | null> {
    const { store } = this.#deps;
    const pending = store.batch();
    if (pending === null) return null;
    const body = this.#body(pending);
    if (body === null) {
      store.discard(pending.batchId);
      this.#drop('play records: a batch did not match the contract and was dropped');
      return 'dropped';
    }
    try {
      await this.#deps.send(body, this.#deps.signal);
    } catch (err) {
      if (err instanceof AbortedError || this.#deps.signal.aborted) throw new AbortedError();
      if (err instanceof RevokedError) return 'revoked';
      return this.#failed(pending, err);
    }
    store.acknowledge(pending.batchId);
    this.#failures = 0;
    if (this.#status.routeMissing) console.info('player: the server accepts play records again');
    this.#status = {
      lastStoredAt: new Date(this.#deps.clock.now()).toISOString(),
      lastProblem: null,
      routeMissing: false,
    };
    return 'sent';
  }

  #failed(pending: PendingPlayBatch, err: unknown): Outcome {
    const { store } = this.#deps;
    const status = err instanceof PlayerFault ? err.status : null;
    if (status === 404) {
      // An API without the route (one not yet deployed, or rolled back): keep recording, keep the
      // batch, and ask again in an hour, so such a fleet sends one request an hour per screen.
      if (!this.#status.routeMissing) {
        console.info('player: the server has no play record route (404); trying again in an hour');
      }
      this.#failures = 0;
      this.#status = { ...this.#status, lastProblem: 'HTTP 404', routeMissing: true };
      return 'missing';
    }
    if (status === 413) {
      if (store.halve(pending.batchId)) {
        // On the backoff, so a server that refuses every size is not asked every 5 s.
        this.#failures += 1;
        this.#retryAfterMs = null;
        this.#status = { ...this.#status, lastProblem: 'HTTP 413; the batch was halved' };
        return 'halved';
      }
      this.#drop('play records: a single record was too large (HTTP 413); dropped');
      return 'dropped';
    }
    if (status === 400) {
      // A bug in this player, or a server that refuses this schema version; no other version
      // exists to fall back to. Kept, it would be refused for ever (section 3.2).
      store.discard(pending.batchId);
      this.#drop('play records: a batch was refused (HTTP 400) and dropped');
      return 'dropped';
    }
    // Any other answer may pass (a 403 from a proxy, a 408, a 429, a 5xx, offline): the same
    // batch again on the backoff. If it never passes, the queue's 7-day limit drops the batch
    // and counts its records in `lost`, so the report can say records are missing.
    this.#failures += 1;
    this.#retryAfterMs = retryAfterMsOf(err);
    this.#status = {
      ...this.#status,
      lastProblem: err instanceof Error ? err.message : 'send failed',
    };
    return 'retry';
  }

  #drop(message: string): void {
    this.#failures = 0;
    this.#status = { ...this.#status, lastProblem: message };
    this.#deps.onDropped?.(message);
  }

  #body(pending: PendingPlayBatch): PlayBatch | null {
    const parsed = PlayBatchSchema.safeParse({
      schemaVersion: PLAY_BATCH_SCHEMA_VERSION,
      batchId: pending.batchId,
      sentAt: new Date(this.#deps.clock.now()).toISOString(),
      lost: pending.lost,
      records: [...pending.records],
    } satisfies PlayBatch);
    return parsed.success ? parsed.data : null;
  }

  /** True when a batch should go now (50 records wait, or one has waited 60 s); else how long until one is, or false. */
  #due(): boolean | number {
    const { store } = this.#deps;
    if (store.waiting >= PLAY_BATCH_SEND_AT_RECORDS) return true;
    const oldest = store.oldestWaitMs();
    if (oldest === null) return false;
    return oldest >= PLAY_BATCH_MAX_WAIT_MS ? true : PLAY_BATCH_MAX_WAIT_MS - oldest;
  }

  async #run(): Promise<void> {
    const { signal, sleep, random } = this.#deps;
    /** A batch that failed is sent again after its wait, whatever waits behind it. */
    let retrying = false;
    while (!signal.aborted) {
      if (!retrying) {
        // Wait until a batch is due; a new record looks again.
        const due = this.#due();
        if (due !== true) {
          const wake = new AbortController();
          this.#wake = wake;
          try {
            await sleep(
              due === false ? PLAY_BATCH_MAX_WAIT_MS : due,
              AbortSignal.any([signal, wake.signal]),
            );
          } catch {
            // Woken by a record, or stopped.
          } finally {
            this.#wake = null;
          }
          continue;
        }
      }
      let outcome: Outcome | null;
      try {
        outcome = await this.sendOnce();
      } catch {
        return;
      }
      if (outcome === 'revoked') {
        this.#deps.onRevoked();
        return;
      }
      // The batch in flight goes again after the wait, however few records wait behind it.
      retrying = outcome === 'retry' || outcome === 'missing' || outcome === 'halved';
      let wait = PLAY_BATCH_CATCH_UP_INTERVAL_MS;
      if (outcome === 'missing') wait = PLAY_ROUTE_MISSING_RETRY_MS;
      if (outcome === 'retry' || outcome === 'halved') {
        wait = retryDelay(
          backoffDelay(PLAY_SEND_BACKOFF, this.#failures, random),
          this.#retryAfterMs,
        );
      }
      try {
        await sleep(wait, signal);
      } catch {
        return;
      }
    }
  }
}
