// The player's queue of play records (CMS-16, stage-c-playback-report.md 3.4): in memory, at most
// 20 000 records and nothing older than 7 days, the oldest dropped first and counted in `lost`.
import {
  PLAY_BATCH_MAX_RECORDS,
  PLAY_QUEUE_MAX_AGE_MS,
  PLAY_QUEUE_MAX_RECORDS,
  type PlayRecord,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { MemoryPlayQueue } from './play-queue.ts';

const PUB = '3b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a6b';

/** A record told apart by its duration. */
function record(n: number): PlayRecord {
  return {
    publicationId: PUB,
    itemIndex: 0,
    zone: 0,
    endedAt: '2026-12-09T00:00:00.000Z',
    durationMs: n,
    plays: 1,
    end: 'completed',
    obscured: 'none',
    clock: 'server',
  };
}

function queue(options: { maxRecords?: number } = {}) {
  let now = 0;
  let ids = 0;
  const q = new MemoryPlayQueue({
    monotonic: { now: () => now },
    newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`,
    ...options,
  });
  return {
    q,
    advance(ms: number) {
      now += ms;
    },
    fill(from: number, count: number) {
      for (let n = from; n < from + count; n += 1) q.push(record(n));
    },
  };
}

const durations = (records: readonly PlayRecord[]) => records.map((r) => r.durationMs);

describe('MemoryPlayQueue', () => {
  it('makes batches of the oldest 100 records and sends the same batch until it is answered', () => {
    const { q, fill } = queue();
    fill(1, 250);
    const first = q.batch();
    expect(first?.records).toHaveLength(PLAY_BATCH_MAX_RECORDS);
    expect(durations(first?.records ?? []).slice(0, 3)).toEqual([1, 2, 3]);
    expect(q.waiting).toBe(150);
    fill(251, 5);
    // Not answered yet: the same id and the same records.
    expect(q.batch()).toBe(first);
    q.acknowledge(first?.batchId ?? '');
    const second = q.batch();
    expect(second?.batchId).not.toBe(first?.batchId);
    expect(durations(second?.records ?? [])[0]).toBe(101);
    q.acknowledge(second?.batchId ?? '');
    expect(q.batch()?.records).toHaveLength(55);
  });

  it('says how long the oldest waiting record has waited', () => {
    const { q, advance, fill } = queue();
    expect(q.oldestWaitMs()).toBeNull();
    fill(1, 1);
    advance(20_000);
    fill(2, 1);
    expect(q.oldestWaitMs()).toBe(20_000);
    q.batch();
    expect(q.oldestWaitMs()).toBeNull();
  });

  it('holds at most 20 000 records: the oldest go first, and each is counted as lost', () => {
    const { q, fill } = queue();
    fill(1, PLAY_QUEUE_MAX_RECORDS + 7);
    expect(q.waiting).toBe(PLAY_QUEUE_MAX_RECORDS);
    expect(q.lost).toBe(7);
    const batch = q.batch();
    expect(durations(batch?.records ?? [])[0]).toBe(8);
    expect(batch?.lost).toBe(7);
  });

  it('counts the batch in flight in the limit, and never drops a record from it', () => {
    const { q, fill } = queue({ maxRecords: 150 });
    fill(1, 120);
    const batch = q.batch();
    fill(121, 60);
    // 100 in flight and 50 waiting: the 30 oldest waiting went.
    expect(q.waiting).toBe(50);
    expect(q.lost).toBe(30);
    expect(q.batch()).toBe(batch);
    expect(durations(batch?.records ?? [])).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
  });

  it('reports lost with the next batch and forgets only what a stored batch reported', () => {
    const { q, fill } = queue({ maxRecords: 120 });
    fill(1, 125);
    const batch = q.batch();
    expect(batch?.lost).toBe(5);
    // More are lost while the batch is in flight.
    fill(126, 10);
    expect(q.lost).toBe(15);
    q.acknowledge(batch?.batchId ?? '');
    expect(q.lost).toBe(10);
    expect(q.batch()?.lost).toBe(10);
  });

  it('keeps lost when a batch is discarded (400), so the next batch still reports it', () => {
    const { q, fill } = queue({ maxRecords: 3 });
    fill(1, 5);
    const batch = q.batch();
    q.discard(batch?.batchId ?? '');
    expect(q.lost).toBe(2);
    expect(q.batch()).toBeNull();
    fill(6, 1);
    expect(q.batch()?.lost).toBe(2);
  });

  it('ignores an answer for a batch that is not the one in flight', () => {
    const { q, fill } = queue({ maxRecords: 3 });
    fill(1, 4);
    const batch = q.batch();
    q.acknowledge('00000000-0000-4000-8000-999999999999');
    q.discard('00000000-0000-4000-8000-999999999999');
    expect(q.batch()).toBe(batch);
    expect(q.lost).toBe(1);
  });

  it('drops records older than 7 days, counted as lost', () => {
    const { q, advance, fill } = queue();
    fill(1, 3);
    advance(PLAY_QUEUE_MAX_AGE_MS - 1_000);
    fill(4, 2);
    advance(1_001);
    expect(q.waiting).toBe(2);
    expect(q.lost).toBe(3);
    expect(durations(q.batch()?.records ?? [])).toEqual([4, 5]);
  });

  it('drops a batch in flight once all its records are older than 7 days', () => {
    const { q, advance, fill } = queue();
    fill(1, 4);
    const batch = q.batch();
    advance(PLAY_QUEUE_MAX_AGE_MS + 1);
    fill(5, 1);
    expect(q.lost).toBe(4);
    const next = q.batch();
    expect(next?.batchId).not.toBe(batch?.batchId);
    expect(durations(next?.records ?? [])).toEqual([5]);
    expect(next?.lost).toBe(4);
  });

  it('halves a batch refused as too large: the older half under a new id, the rest back in front', () => {
    const { q, fill } = queue();
    fill(1, 110);
    const batch = q.batch();
    expect(q.halve(batch?.batchId ?? '')).toBe(true);
    const half = q.batch();
    expect(half?.batchId).not.toBe(batch?.batchId);
    expect(durations(half?.records ?? [])).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(q.waiting).toBe(60);
    q.acknowledge(half?.batchId ?? '');
    expect(durations(q.batch()?.records ?? []).slice(0, 2)).toEqual([51, 52]);
  });

  it('cannot halve a batch of one record: it is dropped', () => {
    const { q, fill } = queue();
    fill(1, 1);
    const batch = q.batch();
    expect(q.halve(batch?.batchId ?? '')).toBe(false);
    expect(q.batch()).toBeNull();
  });
});
