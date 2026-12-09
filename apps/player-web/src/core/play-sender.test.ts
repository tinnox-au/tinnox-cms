// Sending play records (CMS-16, stage-c-playback-report.md sections 3.2 and 3.3), through the
// real HTTP client against a mocked fetch: when a batch goes, what each answer does to it, and
// that a server without the route, or one that cannot be reached, is never flooded.
import { PlayBatchSchema, type PlayBatch, type PlayRecord } from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlayerHttpApi, type FetchLike } from '../platform/api.ts';
import { MemoryPlayQueue } from './play-queue.ts';
import { PlaySender } from './play-sender.ts';
import { sleep } from './timing.ts';

const ORIGIN = 'http://api.test';
const TOKEN = 'T'.repeat(43);
const PUB = '3b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a6b';
const START = Date.UTC(2026, 11, 9, 3, 0, 0);

function record(n: number): PlayRecord {
  return {
    publicationId: PUB,
    itemIndex: n % 10,
    zone: 0,
    endedAt: new Date(START).toISOString(),
    durationMs: n,
    plays: 1,
    end: 'completed',
    obscured: 'none',
    clock: 'server',
  };
}

interface Call {
  readonly at: number;
  readonly url: string;
  readonly init: RequestInit;
  readonly body: PlayBatch;
}

type Answer = Response | Error;

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers });
const stored = (count: number): Response => reply({ stored: count, dropped: 0, duplicate: false });

let abort: AbortController;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  abort = new AbortController();
});
afterEach(() => {
  abort.abort();
  vi.useRealTimers();
});

/** The sender wired as app.ts wires it; `answer` answers each request in turn. */
function rig(answer: (call: Call, index: number) => Answer) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init = {}) => {
    const call: Call = {
      at: Date.now() - START,
      url,
      init,
      body: JSON.parse(typeof init.body === 'string' ? init.body : 'null') as PlayBatch,
    };
    calls.push(call);
    const result = answer(call, calls.length - 1);
    if (result instanceof Error) throw result;
    return result;
  };
  const device = new PlayerHttpApi(ORIGIN, fetchImpl, {
    elapsed: { now: () => Date.now() },
  }).forDevice(TOKEN);
  const queue = new MemoryPlayQueue({
    monotonic: { now: () => Date.now() },
    newId: () => crypto.randomUUID(),
  });
  const onRevoked = vi.fn();
  const onDropped = vi.fn();
  const sender = new PlaySender({
    store: queue,
    send: (batch, signal, keepalive) => device.plays(batch, signal, keepalive),
    clock: { now: () => Date.now() },
    sleep,
    // No jitter: every backoff is its nominal value.
    random: () => 1,
    signal: abort.signal,
    onRevoked,
    onDropped,
  });
  let next = 1;
  return {
    calls,
    queue,
    sender,
    onRevoked,
    onDropped,
    push(count: number) {
      for (let i = 0; i < count; i += 1) queue.push(record(next++));
      sender.notify();
    },
  };
}

const ids = (calls: readonly Call[]) => calls.map((c) => c.body.batchId);

describe('PlaySender: when a batch goes', () => {
  it('sends as soon as 50 records wait: one valid batch to POST /player/plays, forgotten on 200', async () => {
    const r = rig((call) => stored(call.body.records.length));
    r.sender.start();
    r.push(49);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.calls).toHaveLength(0);
    r.push(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.calls).toHaveLength(1);
    const call = r.calls[0]!;
    expect(call.url).toBe(`${ORIGIN}/player/plays`);
    expect(call.init.method).toBe('POST');
    expect((call.init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(call.init.keepalive).toBeUndefined();
    expect(PlayBatchSchema.safeParse(call.body).success).toBe(true);
    expect(call.body).toMatchObject({
      schemaVersion: 1,
      lost: 0,
      sentAt: new Date(START).toISOString(),
    });
    expect(call.body.records).toHaveLength(50);
    expect(r.queue.waiting).toBe(0);
    expect(r.queue.batch()).toBeNull();
    expect(r.sender.status).toMatchObject({ lastProblem: null, routeMissing: false });
    expect(r.sender.status.lastStoredAt).not.toBeNull();
  });

  it('sends fewer records once the oldest has waited 60 s', async () => {
    const r = rig((call) => stored(call.body.records.length));
    r.sender.start();
    r.push(3);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(r.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.calls.map((c) => [c.at, c.body.records.length])).toEqual([[60_000, 3]]);
  });

  it('catches up after an outage at one batch of at most 100 every 5 s', async () => {
    const r = rig((call) => stored(call.body.records.length));
    r.push(250);
    r.sender.start();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(r.calls.map((c) => [c.at, c.body.records.length])).toEqual([
      [0, 100],
      [5_000, 100],
      [10_000, 50],
    ]);
    expect(new Set(ids(r.calls)).size).toBe(3);
  });
});

describe('PlaySender: what each answer does', () => {
  it('forgets a batch the server already had (duplicate)', async () => {
    const r = rig(() => reply({ stored: 0, dropped: 0, duplicate: true }));
    r.sender.start();
    r.push(50);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.calls).toHaveLength(1);
    expect(r.queue.batch()).toBeNull();
    expect(r.onDropped).not.toHaveBeenCalled();
  });

  it('keeps the batch on a 5xx, a timeout and offline: the same id, a new sentAt, a growing backoff', async () => {
    const r = rig((_call, index) => {
      if (index === 0) return reply({ error: 'x' }, 503);
      if (index === 1) return reply({ error: 'x' }, 500);
      if (index === 2) return new TypeError('Failed to fetch');
      return stored(50);
    });
    r.sender.start();
    r.push(50);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(r.calls.map((c) => c.at)).toEqual([0, 5_000, 15_000, 35_000]);
    expect(new Set(ids(r.calls)).size).toBe(1);
    expect(r.calls[1]!.body.sentAt).toBe(new Date(START + 5_000).toISOString());
    expect(r.calls[1]!.body.records).toEqual(r.calls[0]!.body.records);
    expect(r.queue.batch()).toBeNull();
  });

  it('waits out a 429 Retry-After before trying the same batch again', async () => {
    const r = rig((_call, index) =>
      index === 0 ? reply({ error: 'slow down' }, 429, { 'retry-after': '120' }) : stored(50),
    );
    r.sender.start();
    r.push(50);
    await vi.advanceTimersByTimeAsync(119_999);
    expect(r.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.calls.map((c) => c.at)).toEqual([0, 120_000]);
    expect(new Set(ids(r.calls)).size).toBe(1);
  });

  it('does not flood a server it cannot reach: at most about one try every 5 minutes once backed off', async () => {
    const r = rig(() => new TypeError('Failed to fetch'));
    r.sender.start();
    r.push(50);
    await vi.advanceTimersByTimeAsync(3_600_000);
    // 5, 10, 20, 40, 80, 160 s, then every 300 s.
    expect(r.calls.length).toBeLessThanOrEqual(18);
    const gaps = r.calls.slice(1).map((c, i) => c.at - r.calls[i]!.at);
    expect(Math.max(...gaps)).toBe(300_000);
    expect(new Set(ids(r.calls)).size).toBe(1);
    // Nothing was lost: the batch waits.
    expect(r.queue.batch()?.records).toHaveLength(50);
  });

  it('404 (an API without the route): keeps recording, asks again an hour later with the same batch, then catches up', async () => {
    let routeDeployed = false;
    const r = rig((call) => (routeDeployed ? stored(call.body.records.length) : reply({}, 404)));
    r.sender.start();
    r.push(50);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.calls).toHaveLength(1);
    expect(r.sender.status.routeMissing).toBe(true);
    // An hour of records goes on being queued, with no request.
    for (let minute = 0; minute < 59; minute += 1) {
      r.push(6);
      await vi.advanceTimersByTimeAsync(60_000);
    }
    await vi.advanceTimersByTimeAsync(3_599_999 - 59 * 60_000);
    expect(r.calls).toHaveLength(1);
    expect(r.queue.waiting).toBe(354);
    routeDeployed = true;
    await vi.advanceTimersByTimeAsync(1);
    expect(r.calls.map((c) => c.at)).toEqual([0, 3_600_000]);
    expect(r.calls[1]!.body.batchId).toBe(r.calls[0]!.body.batchId);
    expect(r.sender.status.routeMissing).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(r.calls.slice(2).map((c) => [c.at - 3_600_000, c.body.records.length])).toEqual([
      [5_000, 100],
      [10_000, 100],
      [15_000, 100],
      [20_000, 54],
    ]);
  });

  it('400: drops the batch, says so locally, and never sends it again', async () => {
    const r = rig((_call, index) =>
      index === 0 ? reply({ error: { code: 'validation_failed' } }, 400) : stored(50),
    );
    r.sender.start();
    r.push(50);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(r.calls).toHaveLength(1);
    expect(r.onDropped).toHaveBeenCalledTimes(1);
    expect(r.queue.batch()).toBeNull();
    r.push(50);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.calls).toHaveLength(2);
    expect(r.calls[1]!.body.batchId).not.toBe(r.calls[0]!.body.batchId);
  });

  it('drops a batch refused with another 4xx, as a 400', async () => {
    const r = rig(() => reply({}, 403));
    r.sender.start();
    r.push(50);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(r.calls).toHaveLength(1);
    expect(r.onDropped).toHaveBeenCalledTimes(1);
  });

  it('413: sends the older half under a new id, then the rest', async () => {
    const r = rig((call, index) =>
      index === 0 ? reply({}, 413) : stored(call.body.records.length),
    );
    r.sender.start();
    r.push(60);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(r.calls.map((c) => [c.at, c.body.records.length])).toEqual([
      [0, 60],
      [5_000, 30],
      [60_000, 30],
    ]);
    expect(new Set(ids(r.calls)).size).toBe(3);
    const sent = r.calls.slice(1).flatMap((c) => c.body.records.map((x) => x.durationMs));
    expect(sent).toEqual(r.calls[0]!.body.records.map((x) => x.durationMs));
    expect(r.onDropped).not.toHaveBeenCalled();
  });

  it('401: the player is revoked, and nothing more is sent', async () => {
    const r = rig(() => reply({ error: { code: 'device_revoked' } }, 401));
    r.sender.start();
    r.push(50);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.onRevoked).toHaveBeenCalledTimes(1);
    r.push(50);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(r.calls).toHaveLength(1);
  });

  it('treats a 200 that is not a reply as a failure and sends the same batch again', async () => {
    const r = rig((_call, index) =>
      index === 0 ? reply({ ok: true }) : reply({ stored: 0, dropped: 0, duplicate: true }),
    );
    r.sender.start();
    r.push(50);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.calls.map((c) => c.at)).toEqual([0, 5_000]);
    expect(new Set(ids(r.calls)).size).toBe(1);
    expect(r.queue.batch()).toBeNull();
  });

  it('stops with the session', async () => {
    const r = rig(() => stored(50));
    r.sender.start();
    abort.abort();
    r.push(50);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(r.calls).toHaveLength(0);
  });
});

describe('PlaySender: the last batch on pagehide', () => {
  it('sends one request with keepalive: the batch in flight, else the oldest waiting', async () => {
    const r = rig(() => stored(3));
    r.push(3);
    r.sender.sendOnUnload();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]!.init.keepalive).toBe(true);
    expect(r.calls[0]!.body.records).toHaveLength(3);
  });

  it('sends nothing when the API has no route, or nothing waits', async () => {
    const r = rig(() => reply({}, 404));
    r.sender.sendOnUnload();
    r.sender.start();
    r.push(50);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.calls).toHaveLength(1);
    r.sender.sendOnUnload();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.calls).toHaveLength(1);
  });
});
