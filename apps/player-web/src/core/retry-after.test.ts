import type { Heartbeat } from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadAsset } from './download.ts';
import { PlayerFault } from './errors.ts';
import { AbortedError } from './errors.ts';
import { MAX_RETRY_AFTER_MS, parseRetryAfter, RetryAfterGate } from './retry-after.ts';
import {
  DISPLAY_ID,
  makeAsset,
  MemoryAssetStore,
  MemoryStateStore,
  REGISTRATION_ID,
  type TestAsset,
} from './fakes.test-support.ts';
import { HeartbeatLoop, type HeartbeatSnapshot } from './heartbeat.ts';
import { SyncLoop, type SyncDeps } from './sync.ts';
import { sleep } from './timing.ts';
import { PlayerHttpApi } from '../platform/api.ts';

const ORIGIN = 'http://api.test';
const TOKEN = 'T'.repeat(43);
const NOW = '2026-11-14T03:00:00.000Z';

const HEARTBEAT_OK = {
  accepted: true,
  ignoredReason: null,
  desiredPublicationId: null,
  serverTime: NOW,
  nextHeartbeatInMs: 15_000,
};

function httpDateIn(ms: number): string {
  return new Date(Date.now() + ms).toUTCString();
}

/**
 * Runs `start` (one request is in flight or just finished) and checks the next
 * request waits out a 30 s Retry-After. `poke` is a wake that must not shorten it.
 */
async function expectHeldFor30s(
  start: () => { calls: () => number; poke?: () => void },
): Promise<void> {
  const handle = start();
  await vi.advanceTimersByTimeAsync(0);
  expect(handle.calls()).toBe(1);
  for (let second = 0; second < 29; second += 1) {
    handle.poke?.();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(handle.calls(), `retried after ${second + 1} s`).toBe(1);
  }
  handle.poke?.();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(handle.calls()).toBe(2);
}

describe('parseRetryAfter', () => {
  const now = Date.parse(NOW);
  it('reads delay-seconds and an HTTP-date, and caps a huge delay', () => {
    expect(parseRetryAfter('0', now)).toBe(0);
    expect(parseRetryAfter(' 12 ', now)).toBe(12_000);
    expect(parseRetryAfter('30', now)).toBe(30_000);
    expect(parseRetryAfter(new Date(now + 30_000).toUTCString(), now)).toBe(30_000);
    expect(parseRetryAfter(new Date(now - 3_600_000).toUTCString(), now)).toBe(0);
    expect(parseRetryAfter('99999999', now)).toBe(MAX_RETRY_AFTER_MS);
    for (const bad of [null, '', '-3', '1.5', 'soon', '12abc']) {
      expect(parseRetryAfter(bad, now), String(bad)).toBeNull();
    }
  });
});

describe('RetryAfterGate (FCX-06, step 43)', () => {
  /**
   * A wall clock the test can also set on its own, the elapsed time the holds are kept on, and a
   * sleep that moves both, so a wait is instant and exact. `advance` is time passing.
   */
  function manual(start = Date.parse(NOW)): {
    gate: RetryAfterGate;
    clock: { t: number };
    elapsed: { t: number };
    slept: number[];
    advance: (ms: number) => void;
  } {
    const clock = { t: start };
    const elapsed = { t: 1_000 };
    const slept: number[] = [];
    const advance = (ms: number): void => {
      clock.t += ms;
      elapsed.t += ms;
    };
    const gate = new RetryAfterGate(
      { now: () => clock.t },
      async (ms, signal) => {
        if (signal?.aborted === true) throw new AbortedError();
        slept.push(ms);
        advance(ms);
      },
      { now: () => elapsed.t },
    );
    return { gate, clock, elapsed, slept, advance };
  }

  it('holds the route that answered, and no other', () => {
    const { gate } = manual();
    gate.note('POST /player/heartbeat', '30');
    expect(gate.heldMs('POST /player/heartbeat')).toBe(30_000);
    expect(gate.heldMs('GET /player/manifest')).toBe(0);
  });

  it('reads an HTTP-date against the injected clock', () => {
    const { gate, clock, advance } = manual();
    gate.note('GET /player/manifest', new Date(clock.t + 45_000).toUTCString());
    expect(gate.heldMs('GET /player/manifest')).toBe(45_000);
    advance(44_000);
    expect(gate.heldMs('GET /player/manifest')).toBe(1_000);
    advance(1_000);
    expect(gate.heldMs('GET /player/manifest')).toBe(0);
  });

  it('never shortens a hold: a later, shorter Retry-After keeps the longer one', () => {
    const { gate, advance } = manual();
    gate.note('r', '30');
    advance(10_000);
    gate.note('r', '2');
    expect(gate.heldMs('r')).toBe(20_000);
    gate.note('r', '60');
    expect(gate.heldMs('r')).toBe(60_000);
  });

  it('holds nothing for a missing, unreadable, zero or past value', () => {
    const { gate, clock } = manual();
    for (const header of [
      null,
      '',
      'soon',
      '-3',
      '1.5',
      '0',
      new Date(clock.t - 60_000).toUTCString(),
    ]) {
      gate.note('r', header);
      expect(gate.heldMs('r'), String(header)).toBe(0);
    }
  });

  it('bounds a huge value at MAX_RETRY_AFTER_MS', () => {
    const { gate, advance } = manual();
    gate.note('r', '99999999');
    expect(gate.heldMs('r')).toBe(MAX_RETRY_AFTER_MS);
    advance(MAX_RETRY_AFTER_MS);
    expect(gate.heldMs('r')).toBe(0);
  });

  it('a wall clock set back or forward during a hold neither stretches nor cuts it (SEC-3)', () => {
    const { gate, clock, advance } = manual();
    gate.note('s', '600');
    clock.t -= 3_600_000;
    expect(gate.heldMs('s')).toBe(MAX_RETRY_AFTER_MS);
    advance(MAX_RETRY_AFTER_MS);
    expect(gate.heldMs('s')).toBe(0);
    gate.note('f', '600');
    clock.t += 3_600_000;
    expect(gate.heldMs('f')).toBe(MAX_RETRY_AFTER_MS);
  });

  it('pass() returns the cap after the answer when the wall clock is set back 9 minutes during the sleep (SEC-3)', async () => {
    // The review's case: with the hold kept on the wall clock, pass() slept again for the 9
    // minutes the clock went back, 19 minutes in all for a 10-minute Retry-After.
    const { gate, clock, elapsed, slept } = manual();
    const start = elapsed.t;
    gate.note('POST /player/heartbeat', '600');
    const waiting = gate.pass('POST /player/heartbeat');
    // pass() is in its first sleep, which the manual sleep has already moved both clocks through.
    clock.t -= 9 * 60_000;
    await waiting;
    expect(slept).toEqual([MAX_RETRY_AFTER_MS]);
    expect(elapsed.t - start).toBe(MAX_RETRY_AFTER_MS);
  });

  it('an HTTP-date is read against the wall clock as it is when the answer comes', () => {
    const { gate, clock } = manual();
    // A device whose wall clock is an hour behind reads a date 10 minutes after the server's now
    // as 70 minutes away: the cap holds it at 10 minutes.
    clock.t -= 3_600_000;
    gate.note('r', new Date(clock.t + 3_600_000 + 600_000).toUTCString());
    expect(gate.heldMs('r')).toBe(MAX_RETRY_AFTER_MS);
  });

  it('pass() waits out the hold, and an answer that lengthens it meanwhile', async () => {
    const { gate, elapsed, slept } = manual();
    const start = elapsed.t;
    gate.note('r', '5');
    // The manual sleep has already moved the clock 5 s when pass() is called below; the answer
    // that comes then (another caller's request was let through) lengthens the hold by 9 s.
    const waiting = gate.pass('r');
    gate.note('r', '9');
    await waiting;
    expect(slept).toEqual([5_000, 9_000]);
    expect(elapsed.t - start).toBe(14_000);
    expect(gate.heldMs('r')).toBe(0);
  });

  it('pass() resolves at once when nothing holds, and rejects when the caller aborts', async () => {
    const { gate, slept } = manual();
    await gate.pass('r');
    expect(slept).toEqual([]);
    gate.note('r', '5');
    const abort = new AbortController();
    abort.abort();
    await expect(gate.pass('r', abort.signal)).rejects.toBeInstanceOf(AbortedError);
  });
});

describe('Retry-After on 429 (FCX-06)', () => {
  let abort: AbortController;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    abort = new AbortController();
  });
  afterEach(() => {
    abort.abort();
    vi.useRealTimers();
  });

  function throttledFetch(
    header: string,
    ok: () => Response,
    status = 429,
  ): {
    fetch: (url: string, init?: RequestInit) => Promise<Response>;
    calls: () => number;
  } {
    let calls = 0;
    return {
      calls: () => calls,
      fetch: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response('{}', { status, headers: { 'retry-after': header } });
        }
        return ok();
      },
    };
  }

  function heartbeat(header: string, status = 429): { calls: () => number; poke: () => void } {
    const transport = throttledFetch(
      header,
      () => new Response(JSON.stringify(HEARTBEAT_OK), { status: 200 }),
      status,
    );
    const device = new PlayerHttpApi(ORIGIN, transport.fetch).forDevice(TOKEN);
    const snapshot: HeartbeatSnapshot = {
      displayId: DISPLAY_ID,
      downloadedPublicationId: null,
      rendering: null,
      playerState: 'idle',
      staging: null,
      errors: [],
      version: 'player-web/test',
      storagePersisted: false,
      online: true,
      emergencyId: null,
      sound: 'muted',
    };
    const loop = new HeartbeatLoop({
      state: new MemoryStateStore(),
      snapshot: async () => snapshot,
      send: (body: Heartbeat) => device.heartbeat(body),
      // The holds are what is tested here; the version 1 reply above answers version 1.
      startVersion: 1,
      clock: { now: () => Date.now() },
      run: '6c0e7d4b-1a2f-4c3d-8e9f-0a1b2c3d4e5f',
      sleep,
      // Upper edge of the jitter: ordinary backoff is 5 s, still under 30 s.
      random: () => 1,
      signal: abort.signal,
      onRevoked: () => undefined,
    });
    loop.start();
    return { calls: transport.calls, poke: () => loop.notifyChange() };
  }

  function sync(header: string): { calls: () => number; poke: () => void } {
    const transport = throttledFetch(header, () => new Response(null, { status: 204 }));
    const device = new PlayerHttpApi(ORIGIN, transport.fetch).forDevice(TOKEN);
    const deps: SyncDeps = {
      registrationId: REGISTRATION_ID,
      displayId: DISPLAY_ID,
      apiOrigin: ORIGIN,
      state: new MemoryStateStore(),
      assets: new MemoryAssetStore(),
      api: device,
      digest: async () => 'ab',
      probe: async () => undefined,
      inUse: () => new Set(),
      repaired: new Set(),
      clock: { now: () => Date.now() },
      sleep,
      random: () => 1,
      signal: abort.signal,
      report: () => undefined,
    };
    const loop = new SyncLoop(deps, { onRevoked: () => undefined, onActivated: () => undefined });
    loop.start();
    return { calls: transport.calls, poke: () => loop.wake() };
  }

  it('does not retry a heartbeat 429 before Retry-After: 30, even when woken', async () => {
    await expectHeldFor30s(() => heartbeat('30'));
  });

  it('does not retry a heartbeat 429 before an HTTP-date Retry-After', async () => {
    await expectHeldFor30s(() => heartbeat(httpDateIn(30_000)));
  });

  it('does not retry a manifest 429 before Retry-After: 30, even when woken', async () => {
    await expectHeldFor30s(() => sync('30'));
  });

  it('does not retry a manifest 429 before an HTTP-date Retry-After', async () => {
    await expectHeldFor30s(() => sync(httpDateIn(30_000)));
  });

  it("keeps the heartbeat's backoff after a lock wait's 503 Retry-After: 2: the later of the two (step 43)", async () => {
    const handle = heartbeat('2', 503);
    await vi.advanceTimersByTimeAsync(0);
    expect(handle.calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(handle.calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(handle.calls()).toBe(2);
  });

  it('holds a woken heartbeat after a 503 whose Retry-After is longer than the backoff (step 43)', async () => {
    // The loop takes a 5xx's wait as ordinary backoff, which a wake cuts short; the transport's
    // gate still holds the request to the server's time. The wakes that came while the request
    // was held send one more report as soon as it has answered, as after any slow request.
    const handle = heartbeat('30', 503);
    await vi.advanceTimersByTimeAsync(0);
    expect(handle.calls()).toBe(1);
    for (let second = 0; second < 29; second += 1) {
      handle.poke();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(handle.calls(), `retried after ${second + 1} s`).toBe(1);
    }
    handle.poke();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(handle.calls()).toBe(3);
  });

  it('caps a huge Retry-After at 10 minutes', async () => {
    const handle = heartbeat('99999999');
    await vi.advanceTimersByTimeAsync(0);
    expect(handle.calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(MAX_RETRY_AFTER_MS - 1);
    expect(handle.calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(handle.calls()).toBe(2);
  });

  async function asset(): Promise<TestAsset> {
    return makeAsset(1, { length: 4 });
  }

  it('does not ask for media URLs again before Retry-After: 30', async () => {
    const item = await asset();
    const publicationId = crypto.randomUUID();
    let calls = 0;
    const device = new PlayerHttpApi(ORIGIN, async (url) => {
      if (url.endsWith('/player/media-urls')) {
        calls += 1;
        if (calls === 1) {
          return new Response('{}', { status: 429, headers: { 'retry-after': '30' } });
        }
        return new Response(
          JSON.stringify({
            publicationId,
            urls: [
              {
                assetId: item.asset.assetId,
                url: `${ORIGIN}/player/media/${item.asset.assetId}`,
                expiresAt: '2026-11-14T03:05:00.000Z',
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(item.data, { status: 200 });
    }).forDevice(TOKEN);
    const pending = downloadAsset(item.asset, {
      getUrl: async () => {
        const response = await device.requestMediaUrls(publicationId, [item.asset.assetId]);
        const url = response.urls[0]?.url;
        if (url === undefined) throw new PlayerFault('download_failed', 'no url');
        return url;
      },
      fetchMedia: (url, range, signal) => device.fetchMedia(url, range, signal),
      sleep,
      random: () => 1,
      signal: abort.signal,
    });
    let settled = false;
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(calls).toBe(1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(calls).toBe(2);
    expect(settled).toBe(true);
  });

  it('does not repeat a media download before an HTTP-date Retry-After', async () => {
    const item = await asset();
    const publicationId = crypto.randomUUID();
    let downloads = 0;
    const device = new PlayerHttpApi(ORIGIN, async (url) => {
      if (url.endsWith('/player/media-urls')) {
        return new Response(
          JSON.stringify({
            publicationId,
            urls: [
              {
                assetId: item.asset.assetId,
                url: `${ORIGIN}/player/media/${item.asset.assetId}`,
                expiresAt: '2026-11-14T03:05:00.000Z',
              },
            ],
          }),
          { status: 200 },
        );
      }
      downloads += 1;
      if (downloads === 1) {
        return new Response(null, {
          status: 429,
          headers: { 'retry-after': httpDateIn(30_000) },
        });
      }
      return new Response(item.data, { status: 200 });
    }).forDevice(TOKEN);
    const pending = downloadAsset(item.asset, {
      getUrl: async () => {
        const response = await device.requestMediaUrls(publicationId, [item.asset.assetId]);
        const url = response.urls[0]?.url;
        if (url === undefined) throw new PlayerFault('download_failed', 'no url');
        return url;
      },
      fetchMedia: (url, range, signal) => device.fetchMedia(url, range, signal),
      sleep,
      random: () => 1,
      signal: abort.signal,
    });
    let settled = false;
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(downloads).toBe(1);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(downloads).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(downloads).toBe(2);
    expect(settled).toBe(true);
  });
});
