import {
  PLAY_BATCH_MAX_LOST,
  PLAY_BATCH_MAX_RECORDS,
  PLAY_QUEUE_MAX_AGE_MS,
  PLAY_QUEUE_MAX_RECORDS,
  type PlayRecord,
} from '@tinnox/contracts';
import type { Clock } from './types.ts';

/**
 * Where play records wait for the server (CMS-16, stage-c-playback-report.md sections 3.4 and
 * 3.5). Behind this interface so that a durable store (the device's, step 8) is one new
 * implementation and no change to the recorder, the sender or the wire. This build has only
 * `MemoryPlayQueue` (decision E): a restart of the page loses what waits.
 */
export interface PlayStore {
  push(record: PlayRecord): void;
  /** Records waiting to be put in a batch (the batch in flight not counted). */
  readonly waiting: number;
  /** How long the oldest waiting record has waited, in ms; null when none waits. */
  oldestWaitMs(): number | null;
  /**
   * The batch to send: the one in flight, the same id and records at every attempt; or, when
   * none is, a new one of the oldest waiting records, at most 100. Null when there is nothing.
   */
  batch(): PendingPlayBatch | null;
  /** The batch in flight was answered `200` (stored, or a duplicate of one stored): forget it. */
  acknowledge(batchId: string): void;
  /** The batch in flight was refused for good (`400`): drop it. Its `lost` is sent again. */
  discard(batchId: string): void;
  /**
   * The batch in flight was too large (`413`): keep its older half as a new batch under a new id
   * (the refused id was not stored) and put the rest back in front of the waiting records. False
   * when a batch of one record was refused, which is then dropped.
   */
  halve(batchId: string): boolean;
  /** Records dropped (queue full, or older than 7 days) and not yet reported in a stored batch. */
  readonly lost: number;
}

export interface PendingPlayBatch {
  readonly batchId: string;
  readonly records: readonly PlayRecord[];
  /** `lost` as it was when the batch was made; sent at every attempt. */
  readonly lost: number;
}

export interface MemoryPlayQueueOptions {
  /** A clock the wall clock cannot move: ages are measured on it. */
  readonly monotonic: Clock;
  /** A new batch id (a UUID; `crypto.randomUUID` in the page). */
  readonly newId: () => string;
  readonly maxRecords?: number;
  readonly maxAgeMs?: number;
}

interface Waiting {
  readonly record: PlayRecord;
  readonly at: number;
}

interface InFlight extends PendingPlayBatch {
  readonly entries: readonly Waiting[];
  /** When its newest record was queued: the batch is dropped as lost once that is too old. */
  readonly newestAt: number;
}

/**
 * The queue in memory: at most 20 000 records, the batch in flight included, and nothing older
 * than 7 days. When it is full the oldest waiting records go first; every record dropped for
 * either reason is counted in `lost`, which the next batch carries.
 */
export class MemoryPlayQueue implements PlayStore {
  readonly #monotonic: Clock;
  readonly #newId: () => string;
  readonly #maxRecords: number;
  readonly #maxAgeMs: number;
  /** Oldest first. `#head` is the first live entry, so taking from the front stays cheap. */
  #waiting: Waiting[] = [];
  #head = 0;
  #inFlight: InFlight | null = null;
  #lost = 0;

  constructor(options: MemoryPlayQueueOptions) {
    this.#monotonic = options.monotonic;
    this.#newId = options.newId;
    this.#maxRecords = options.maxRecords ?? PLAY_QUEUE_MAX_RECORDS;
    this.#maxAgeMs = options.maxAgeMs ?? PLAY_QUEUE_MAX_AGE_MS;
  }

  get waiting(): number {
    this.#expire();
    return this.#count();
  }

  #count(): number {
    return this.#waiting.length - this.#head;
  }

  get lost(): number {
    return this.#lost;
  }

  push(record: PlayRecord): void {
    this.#expire();
    this.#waiting.push({ record, at: this.#monotonic.now() });
    const over = this.#count() + (this.#inFlight?.records.length ?? 0) - this.#maxRecords;
    if (over > 0) this.#drop(Math.min(over, this.#count()));
  }

  oldestWaitMs(): number | null {
    this.#expire();
    const oldest = this.#waiting[this.#head];
    return oldest === undefined ? null : this.#monotonic.now() - oldest.at;
  }

  batch(): PendingPlayBatch | null {
    this.#expire();
    if (this.#inFlight !== null) return this.#inFlight;
    const count = Math.min(this.#count(), PLAY_BATCH_MAX_RECORDS);
    if (count === 0) return null;
    const taken = this.#take(count);
    return this.#fly(taken);
  }

  acknowledge(batchId: string): void {
    const batch = this.#inFlight;
    if (batch?.batchId !== batchId) return;
    this.#inFlight = null;
    // Reported: what was lost after the batch was made stays to be reported.
    this.#lost = Math.max(0, this.#lost - batch.lost);
  }

  discard(batchId: string): void {
    if (this.#inFlight?.batchId === batchId) this.#inFlight = null;
  }

  halve(batchId: string): boolean {
    const batch = this.#inFlight;
    if (batch?.batchId !== batchId) return false;
    this.#inFlight = null;
    if (batch.records.length < 2) return false;
    const keep = Math.ceil(batch.entries.length / 2);
    this.#waiting = [...batch.entries.slice(keep), ...this.#waiting.slice(this.#head)];
    this.#head = 0;
    this.#fly(batch.entries.slice(0, keep));
    return true;
  }

  #fly(taken: readonly Waiting[]): InFlight {
    const batch: InFlight = {
      batchId: this.#newId(),
      entries: taken,
      records: taken.map((entry) => entry.record),
      lost: this.#lost,
      newestAt: taken.reduce((newest, entry) => Math.max(newest, entry.at), -Infinity),
    };
    this.#inFlight = batch;
    return batch;
  }

  #take(count: number): Waiting[] {
    const taken = this.#waiting.slice(this.#head, this.#head + count);
    this.#head += count;
    // Compact now and then, so the array does not keep what was taken.
    if (this.#head > 1_000 && this.#head * 2 > this.#waiting.length) {
      this.#waiting = this.#waiting.slice(this.#head);
      this.#head = 0;
    }
    return taken;
  }

  #drop(count: number): void {
    if (count <= 0) return;
    this.#take(count);
    this.#lost = Math.min(PLAY_BATCH_MAX_LOST, this.#lost + count);
  }

  /** Drops what is older than the limit: waiting records, and a batch in flight that is all old. */
  #expire(): void {
    const limit = this.#monotonic.now() - this.#maxAgeMs;
    const batch = this.#inFlight;
    if (batch !== null && batch.newestAt < limit) {
      this.#inFlight = null;
      this.#lost = Math.min(PLAY_BATCH_MAX_LOST, this.#lost + batch.records.length);
    }
    let old = 0;
    while ((this.#waiting[this.#head + old]?.at ?? Infinity) < limit) old += 1;
    this.#drop(old);
  }
}
