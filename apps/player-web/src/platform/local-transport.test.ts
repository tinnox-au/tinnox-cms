// The device build's transport to its supervisor, and the device stores' answers to what can go
// wrong (docs/linux-player-build-plan.md, step 9): a supervisor that is not running, one that
// does not answer or stops in the middle of an answer, a caller that gives up, an answer that is
// not the route's, and each refusal of the asset interface. The happy paths are the contract
// suites of device-stores.contract.test.ts, against a real supervisor.
import { createServer, type Server } from 'node:http';
import { contractRegistration } from '@tinnox/player-state/testing';
import { HeartbeatV1Schema } from '@tinnox/contracts';
import {
  ALIVE_INTERVAL_MS,
  ALIVE_PATH,
  AliveRequestSchema,
  type AliveState,
} from '@tinnox/player-state/alive-route';
import {
  LAST_RESULTS,
  RELEASE_INFO_PATH,
  RELEASE_SEQUENCE_MAX,
  UPDATE_STATUS_PATH,
  type LastResultCode,
  type UpdateStatusResponse,
} from '@tinnox/player-state/update-route';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { PLAYER_PHASES, type PlayerPhase } from '../core/machine.ts';
import { AbortedError, PlayerFault } from '../core/errors.ts';
import { PLAYER_RELEASE } from '../release.ts';
import type { FetchLike } from './api.ts';
import { DeviceAssetStore, DeviceMediaStores } from './device-asset-store.ts';
import {
  aliveReportOf,
  createDevicePlatform,
  DEVICE_OPEN_RETRY_MS,
  DEVICE_PLAYER_VERSION,
  deviceVersion,
  HEARTBEAT_VERSION_MAX,
  pageRelease,
  startAliveReports,
  startStatusReads,
  UPDATE_STATUS_INTERVAL_MS,
  type PageTimers,
} from './device-platform.ts';
import { DeviceStateStore } from './device-state-store.ts';
import { LOCAL_JSON_TIMEOUT_MS, LocalFault, LocalTransport } from './local-transport.ts';
import type { PageContext } from './platform.ts';
import { freePort } from './supervisor-process.test-support.ts';

const ORIGIN = 'http://127.0.0.1:7421';
const ORG = '5c0f6a11-9d57-4a36-8a9e-2d1e4c7b3a03';
const REGISTRATION = '7e0f8d55-0d0b-4d0e-8b53-0f7f2b1c2a02';
const HASH = 'ab'.repeat(32);

interface Sent {
  readonly url: string;
  readonly init: RequestInit;
}

/** A fetch that records each request and answers with `answer`. */
function fakeFetch(answer: (sent: Sent) => Promise<Response> | Response): {
  readonly fetch: FetchLike;
  readonly sent: Sent[];
} {
  const sent: Sent[] = [];
  return {
    sent,
    fetch: async (url, init = {}) => {
      const request = { url, init };
      sent.push(request);
      return answer(request);
    },
  };
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fetch that answers only when its signal aborts, as a supervisor that stopped responding. */
const hangingFetch: FetchLike = (_url, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      reject(new DOMException('aborted', 'AbortError'));
    });
  });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('LocalTransport', () => {
  it('sends to the page’s own origin with the local header, no cookie, cache or redirect', async () => {
    const fake = fakeFetch(() => json(200, {}));
    const transport = new LocalTransport(`${ORIGIN}/some/page`, fake.fetch);
    await transport.json('test', 'PUT', '/local/state/errors', { errors: [] });
    const [request] = fake.sent;
    expect(request?.url).toBe(`${ORIGIN}/local/state/errors`);
    expect(request?.init).toMatchObject({
      method: 'PUT',
      mode: 'same-origin',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      body: '{"errors":[]}',
    });
    const headers = new Headers(request?.init.headers);
    expect(headers.get('x-tinnox-local')).toBe('1');
    expect(headers.get('content-type')).toBe('application/json');
  });

  it('refuses a path outside the supervisor’s interface without sending it', async () => {
    const fake = fakeFetch(() => json(200, {}));
    const transport = new LocalTransport(ORIGIN, fake.fetch);
    for (const path of [
      '/player/manifest',
      '//evil.example/local/state',
      'local/state',
      '/index.html',
      '/release-info.json?x',
    ]) {
      await expect(transport.json('test', 'GET', path, null)).rejects.toBeInstanceOf(LocalFault);
    }
    expect(fake.sent).toEqual([]);
  });

  it('reads the bundle’s release-info.json, the one bundle file it reads', async () => {
    const fake = fakeFetch(() => json(200, { sequence: 13 }));
    const transport = new LocalTransport(ORIGIN, fake.fetch);
    expect(await transport.releaseInfo()).toEqual({ status: 200, json: { sequence: 13 } });
    expect(fake.sent.map((sent) => [sent.init.method, sent.url])).toEqual([
      ['GET', `${ORIGIN}/release-info.json`],
    ]);
  });

  it('fails with "unreachable" when no supervisor listens', async () => {
    const port = await freePort();
    const transport = new LocalTransport(`http://127.0.0.1:${port}`);
    const error: unknown = await transport
      .json('state getRegistration', 'GET', '/local/state/registration', null)
      .catch((err: unknown) => err);
    expect(error).toBeInstanceOf(LocalFault);
    expect(error).toMatchObject({ failure: 'unreachable', code: 'storage_error' });
    expect(String(error)).toMatch(/the supervisor cannot be reached/);
  });

  it('fails with "timeout" and aborts the request when no answer comes in time', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const transport = new LocalTransport(ORIGIN, (url, init) => {
      signal = init?.signal ?? undefined;
      return hangingFetch(url, init);
    });
    const call = transport.json('test', 'GET', '/local/state/active', null);
    const outcome = call.catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(LOCAL_JSON_TIMEOUT_MS);
    expect(await outcome).toMatchObject({ failure: 'timeout', code: 'storage_error' });
    expect(signal?.aborted).toBe(true);
  });

  it('holds the deadline over reading the answer, not only over its headers', async () => {
    vi.useFakeTimers();
    const stalled = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode('{"active":'));
      },
    });
    let signal: AbortSignal | undefined;
    const transport = new LocalTransport(ORIGIN, async (_url, init) => {
      signal = init?.signal ?? undefined;
      return new Response(stalled);
    });
    const outcome = transport
      .json('test', 'GET', '/local/state/active', null, { timeoutMs: 1_000 })
      .catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await outcome).toMatchObject({ failure: 'timeout' });
    // The browser's fetch stops reading the body when its signal aborts.
    expect(signal?.aborted).toBe(true);
  });

  it('gives up when the caller aborts, before or during the call', async () => {
    const transport = new LocalTransport(ORIGIN, hangingFetch);
    const before = new AbortController();
    before.abort();
    await expect(
      transport.json('test', 'POST', '/local/alive', {}, { signal: before.signal }),
    ).rejects.toBeInstanceOf(AbortedError);

    const during = new AbortController();
    const call = transport.json('test', 'POST', '/local/alive', {}, { signal: during.signal });
    during.abort();
    await expect(call).rejects.toBeInstanceOf(AbortedError);
  });

  it('fails with "shape" on an answer that is not JSON', async () => {
    const transport = new LocalTransport(
      ORIGIN,
      async () => new Response('<html>', { status: 200 }),
    );
    await expect(transport.json('test', 'GET', '/local/state/active', null)).rejects.toMatchObject({
      failure: 'shape',
    });
  });
});

describe('DeviceStateStore', () => {
  it('rejects, with the code of the answer and not its body, on a failed write', async () => {
    const fake = fakeFetch(() => json(500, { error: 'internal' }));
    const store = new DeviceStateStore(new LocalTransport(ORIGIN, fake.fetch));
    const error: unknown = await store
      .replaceRegistration(contractRegistration())
      .catch((err: unknown) => err);
    expect(error).toMatchObject({ failure: 'status', status: 500, code: 'storage_error' });
    expect(String(error)).toMatch(/state replaceRegistration: HTTP 500 internal/);
    expect(fake.sent[0]?.url).toBe(`${ORIGIN}/local/state/registration`);
  });

  it('refuses an answer that does not match the route’s schema', async () => {
    // A registration whose token is not a token: never handed to the player.
    const fake = fakeFetch(() =>
      json(200, { registration: { ...contractRegistration(), deviceToken: 42 } }),
    );
    const store = new DeviceStateStore(new LocalTransport(ORIGIN, fake.fetch));
    await expect(store.getRegistration()).rejects.toMatchObject({ failure: 'shape' });
  });

  it('resets the state through the reset route', async () => {
    const fake = fakeFetch(() => json(200, {}));
    const store = new DeviceStateStore(new LocalTransport(ORIGIN, fake.fetch));
    await store.reset();
    expect(fake.sent.map((sent) => [sent.init.method, sent.url])).toEqual([
      ['POST', `${ORIGIN}/local/state/reset`],
    ]);
  });
});

describe('DeviceAssetStore', () => {
  const storeWith = (answer: (sent: Sent) => Response) => {
    const fake = fakeFetch(answer);
    return {
      store: new DeviceAssetStore(new LocalTransport(ORIGIN, fake.fetch), ORG, REGISTRATION),
      sent: fake.sent,
    };
  };

  it('puts the bytes with their media type and the declared count', async () => {
    const { store, sent } = storeWith(() => json(200, {}));
    await store.put(HASH, 'image/png', new Blob([new Uint8Array(5)]));
    expect(sent[0]?.url).toBe(
      `${ORIGIN}/local/assets/stores/${ORG}_${REGISTRATION}/${HASH}?bytes=5`,
    );
    expect(sent[0]?.init.method).toBe('PUT');
    expect(new Headers(sent[0]?.init.headers).get('content-type')).toBe('image/png');
  });

  it('reports a full device as quota_exceeded, which the player handles as in the browser', async () => {
    const { store } = storeWith(() => json(507, { error: 'quota_exceeded' }));
    const error: unknown = await store
      .put(HASH, 'image/png', new Blob([new Uint8Array(5)]))
      .catch((err: unknown) => err);
    expect(error).toBeInstanceOf(PlayerFault);
    expect(error).toMatchObject({ code: 'quota_exceeded' });
  });

  it.each(['hash_mismatch', 'length_mismatch'])('reports %s as a storage error', async (code) => {
    const { store } = storeWith(() => json(422, { error: code }));
    await expect(store.put(HASH, 'image/png', new Blob(['x']))).rejects.toMatchObject({
      code: 'storage_error',
      failure: 'status',
    });
  });

  it('answers null for a hash the store does not hold, and rejects any other failure', async () => {
    expect(await storeWith(() => json(404, { error: 'not_found' })).store.getBlob(HASH)).toBeNull();
    await expect(
      storeWith(() => json(500, { error: 'internal' })).store.getBlob(HASH),
    ).rejects.toMatchObject({ failure: 'status', status: 500 });
  });

  it('rejects a hash that is not well formed before sending anything', async () => {
    const { store, sent } = storeWith(() => json(200, {}));
    await expect(store.has('AB'.repeat(32), 1)).rejects.toBeInstanceOf(PlayerFault);
    await expect(store.getBlob('a')).rejects.toBeInstanceOf(PlayerFault);
    await expect(store.delete('')).rejects.toBeInstanceOf(PlayerFault);
    expect(sent).toEqual([]);
  });
});

describe('DeviceMediaStores', () => {
  it('removes every store but the one to keep, or every store', async () => {
    const own = `${ORG}_${REGISTRATION}`;
    const other = `${ORG}_9d2c4e6f-1a3b-4c5d-8e7f-0a1b2c3d4e5f`;
    const fake = fakeFetch((sent) =>
      sent.init.method === 'GET' ? json(200, { stores: [own, other] }) : json(200, {}),
    );
    const media = new DeviceMediaStores(new LocalTransport(ORIGIN, fake.fetch));
    expect(await media.purge({ orgId: ORG, registrationId: REGISTRATION })).toEqual([other]);
    expect(await media.purge(null)).toEqual([own, other]);
    expect(fake.sent.filter((sent) => sent.init.method === 'DELETE').map((s) => s.url)).toEqual([
      `${ORIGIN}/local/assets/stores/${other}`,
      `${ORIGIN}/local/assets/stores/${own}`,
      `${ORIGIN}/local/assets/stores/${other}`,
    ]);
  });
});

describe('the device platform', () => {
  it('reports states that are exactly the player phases, in both directions (checked by typecheck)', () => {
    // device-platform.ts fails to compile on a phase with no state; this fails on a state with no
    // phase, which the supervisor would accept and the player never sends.
    expectTypeOf<AliveState>().toEqualTypeOf<PlayerPhase>();
  });

  it('names the device build in the heartbeat, within its 40 characters', () => {
    expect(DEVICE_PLAYER_VERSION).toMatch(/^player-device\//);
    expect(DEVICE_PLAYER_VERSION.length).toBeLessThanOrEqual(40);
    const platform = createDevicePlatform(new LocalTransport(ORIGIN, hangingFetch));
    expect(platform.version).toBe(DEVICE_PLAYER_VERSION);
  });

  it('fails its first read when the supervisor is not running, and says to try again', async () => {
    const port = await freePort();
    const platform = createDevicePlatform(new LocalTransport(`http://127.0.0.1:${port}`));
    // Opening asks nothing; the player's first read, in the same retry loop (app.ts), does.
    const storage = await platform.openStorage({ onLost: () => undefined });
    const error: unknown = await storage.state.getRegistration().catch((err: unknown) => err);
    expect(error).toMatchObject({ failure: 'unreachable' });
    const failure = platform.openFailure(error, 'read');
    expect(failure.retryMs).toBe(DEVICE_OPEN_RETRY_MS);
    expect(failure.title).toMatch(/cannot reach its storage/);
    expect(failure.detail).toMatch(/is not answering\. Trying again in 5 seconds/);
  });

  it('says when the supervisor answered but not as this player expects', () => {
    const platform = createDevicePlatform(new LocalTransport(ORIGIN, hangingFetch));
    const shape = platform.openFailure(
      new LocalFault('shape', 'state getRegistration: bad'),
      'read',
    );
    expect(shape.detail).toMatch(/does not understand; the player and the service may be/);
    expect(shape.retryMs).toBe(DEVICE_OPEN_RETRY_MS);
    const status = platform.openFailure(
      new LocalFault('status', 'HTTP 500', { status: 500 }),
      'read',
    );
    expect(status.detail).toMatch(/answered with an error/);
    expect(platform.openFailure(new Error('other'), 'open').detail).toMatch(/service failed/);
  });

  it('reports the storage as persisted, and opens it without a call', async () => {
    const fake = fakeFetch(() => json(200, { registration: null }));
    const platform = createDevicePlatform(new LocalTransport(ORIGIN, fake.fetch));
    const storage = await platform.openStorage({ onLost: () => undefined });
    expect(storage.persisted).toBe(true);
    expect(fake.sent).toEqual([]);
  });

  it('resets the state, with the credential, before it removes the media', async () => {
    const fake = fakeFetch((sent) =>
      sent.init.method === 'GET'
        ? json(200, { stores: [`${ORG}_${REGISTRATION}`] })
        : json(200, {}),
    );
    const platform = createDevicePlatform(new LocalTransport(ORIGIN, fake.fetch));
    const storage = await platform.openStorage({ onLost: () => undefined });
    await storage.wipe();
    expect(fake.sent.map((sent) => [sent.init.method, sent.url])).toEqual([
      ['POST', `${ORIGIN}/local/state/reset`],
      ['GET', `${ORIGIN}/local/assets/stores`],
      ['DELETE', `${ORIGIN}/local/assets/stores/${ORG}_${REGISTRATION}`],
    ]);
  });

  it('still removes the media when the state reset fails', async () => {
    const fake = fakeFetch((sent) =>
      sent.url.endsWith('/local/state/reset')
        ? json(500, { error: 'internal' })
        : sent.init.method === 'GET'
          ? json(200, { stores: [] })
          : json(200, {}),
    );
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const platform = createDevicePlatform(new LocalTransport(ORIGIN, fake.fetch));
    const storage = await platform.openStorage({ onLost: () => undefined });
    await storage.wipe();
    expect(fake.sent.map((sent) => sent.url)).toEqual([
      `${ORIGIN}/local/state/reset`,
      `${ORIGIN}/local/assets/stores`,
    ]);
  });
});

/** The page's side of PlayerPlatform.start, as the test sets it. */
function pageOf(phase: () => PlayerPhase | null, nothingDue = () => false): PageContext {
  return { phase, nothingDue };
}

/** Timers the test runs by hand: each interval's function, by its period. */
function manualTimers(): PageTimers & { tick(ms: number): void } {
  const runs = new Map<number, () => void>();
  return {
    setInterval: (run, ms) => {
      runs.set(ms, run);
    },
    tick: (ms) => {
      runs.get(ms)?.();
    },
  };
}

/** The JSON bodies the page sent to /local/alive. */
const aliveBodies = (sent: readonly Sent[]): unknown[] =>
  sent
    .filter((request) => request.url.endsWith(ALIVE_PATH))
    .map((request): unknown =>
      JSON.parse(typeof request.init.body === 'string' ? request.init.body : ''),
    );

describe('the alive report', () => {
  let server: Server | null = null;

  afterEach(async () => {
    await new Promise<void>((resolve) => {
      if (server === null) resolve();
      else server.close(() => resolve());
    });
    server = null;
  });

  it('reports the phase at once and at every interval, one report at a time', async () => {
    let resolveFirst: (response: Response) => void = () => undefined;
    let reports = 0;
    const fake = fakeFetch((sent) => {
      if (sent.url.endsWith(RELEASE_INFO_PATH)) return json(404, { error: 'not_found' });
      reports += 1;
      // The first report hangs until the test answers it.
      if (reports === 1) return new Promise((resolve) => (resolveFirst = resolve));
      return json(200, {});
    });
    let phase: 'booting' | 'playing' = 'booting';
    const timers = manualTimers();
    startAliveReports(
      new LocalTransport(ORIGIN, fake.fetch),
      pageOf(() => phase),
      timers,
    );
    await vi.waitFor(() => expect(aliveBodies(fake.sent)).toEqual([{ state: 'booting' }]));
    // A report is still on its way: the next interval sends none.
    timers.tick(ALIVE_INTERVAL_MS);
    await Promise.resolve();
    expect(aliveBodies(fake.sent)).toHaveLength(1);
    resolveFirst(json(200, {}));
    await vi.waitFor(() => {
      phase = 'playing';
      timers.tick(ALIVE_INTERVAL_MS);
      expect(aliveBodies(fake.sent)).toEqual([{ state: 'booting' }, { state: 'playing' }]);
    });
  });

  it('sends nothing while the page is stuck, and reports again once it is not', async () => {
    const fake = fakeFetch(() => json(200, {}));
    const timers = manualTimers();
    let phase: 'booting' | null = null;
    startAliveReports(
      new LocalTransport(ORIGIN, fake.fetch),
      pageOf(() => phase),
      timers,
      () => Promise.resolve(null),
    );
    timers.tick(ALIVE_INTERVAL_MS);
    expect(fake.sent).toEqual([]);
    phase = 'booting';
    timers.tick(ALIVE_INTERVAL_MS);
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
  });

  it('drops a report the supervisor refuses or never receives, and keeps reporting', async () => {
    const port = await freePort();
    let reports = 0;
    server = createServer((request, response) => {
      if (request.url === RELEASE_INFO_PATH) {
        response.statusCode = 404;
        response.end('{"error":"not_found"}');
        return;
      }
      reports += 1;
      response.statusCode = reports === 1 ? 500 : 200;
      response.end('{}');
    });
    await new Promise<void>((resolve) => server?.listen(port, '127.0.0.1', resolve));
    const timers = manualTimers();
    startAliveReports(
      new LocalTransport(`http://127.0.0.1:${port}`),
      pageOf(() => 'idle'),
      timers,
    );
    await vi.waitFor(() => expect(reports).toBe(1));
    await vi.waitFor(() => {
      timers.tick(ALIVE_INTERVAL_MS);
      expect(reports).toBeGreaterThanOrEqual(2);
    });
  });

  it('names the bundle’s release in every report, read once', async () => {
    const fake = fakeFetch((sent) =>
      sent.url.endsWith(RELEASE_INFO_PATH) ? json(200, { sequence: 13 }) : json(200, {}),
    );
    const timers = manualTimers();
    startAliveReports(
      new LocalTransport(ORIGIN, fake.fetch),
      pageOf(() => 'playing'),
      timers,
    );
    await vi.waitFor(() => expect(aliveBodies(fake.sent)).toHaveLength(1));
    timers.tick(ALIVE_INTERVAL_MS);
    await vi.waitFor(() => expect(aliveBodies(fake.sent)).toHaveLength(2));
    expect(aliveBodies(fake.sent)).toEqual([
      { state: 'playing', sequence: 13 },
      { state: 'playing', sequence: 13 },
    ]);
    expect(fake.sent.filter((sent) => sent.url.endsWith(RELEASE_INFO_PATH))).toHaveLength(1);
    for (const body of aliveBodies(fake.sent)) expect(AliveRequestSchema.parse(body)).toEqual(body);
  });

  it('sends no sequence from a bundle with no release-info.json, or with a page in its place', async () => {
    for (const answer of [
      () => json(404, { error: 'not_found' }),
      // A development server answers an unknown path with its page.
      () => new Response('<!doctype html>', { status: 200 }),
      () => json(200, { sequence: 'thirteen' }),
    ]) {
      const fake = fakeFetch((sent) =>
        sent.url.endsWith(RELEASE_INFO_PATH) ? answer() : json(200, {}),
      );
      startAliveReports(
        new LocalTransport(ORIGIN, fake.fetch),
        pageOf(() => 'idle'),
        manualTimers(),
      );
      await vi.waitFor(() => expect(aliveBodies(fake.sent)).toEqual([{ state: 'idle' }]));
    }
  });

  it('reads the release again while the supervisor does not answer, and reports nothing until then', async () => {
    let infoReads = 0;
    const fake = fakeFetch((sent) => {
      if (!sent.url.endsWith(RELEASE_INFO_PATH)) return json(200, {});
      infoReads += 1;
      return infoReads === 1 ? json(503, { error: 'starting' }) : json(200, { sequence: 7 });
    });
    const timers = manualTimers();
    startAliveReports(
      new LocalTransport(ORIGIN, fake.fetch),
      pageOf(() => 'idle'),
      timers,
    );
    await vi.waitFor(() => expect(infoReads).toBe(1));
    await Promise.resolve();
    expect(aliveBodies(fake.sent)).toEqual([]);
    await vi.waitFor(() => {
      timers.tick(ALIVE_INTERVAL_MS);
      expect(aliveBodies(fake.sent)).toEqual([{ state: 'idle', sequence: 7 }]);
    });
  });

  it('gives the reason nothing_due for an idle page with nothing due, and only then', async () => {
    expect(aliveReportOf('idle', 13, true)).toEqual({
      state: 'idle',
      sequence: 13,
      reason: 'nothing_due',
    });
    expect(aliveReportOf('idle', 13, false)).toEqual({ state: 'idle', sequence: 13 });
    expect(aliveReportOf('playing', 13, true)).toEqual({ state: 'playing', sequence: 13 });
    expect(aliveReportOf('faulted', null, true)).toEqual({ state: 'faulted' });
    for (const phase of PLAYER_PHASES) {
      for (const nothingDue of [true, false]) {
        const body = aliveReportOf(phase, 13, nothingDue);
        expect(AliveRequestSchema.safeParse(body).success, `${phase} ${nothingDue}`).toBe(true);
      }
    }

    const fake = fakeFetch((sent) =>
      sent.url.endsWith(RELEASE_INFO_PATH) ? json(200, { sequence: 13 }) : json(200, {}),
    );
    let nothingDue = true;
    const timers = manualTimers();
    startAliveReports(
      new LocalTransport(ORIGIN, fake.fetch),
      pageOf(
        () => 'idle',
        () => nothingDue,
      ),
      timers,
    );
    await vi.waitFor(() => expect(aliveBodies(fake.sent)).toHaveLength(1));
    nothingDue = false;
    timers.tick(ALIVE_INTERVAL_MS);
    await vi.waitFor(() => expect(aliveBodies(fake.sent)).toHaveLength(2));
    expect(aliveBodies(fake.sent)).toEqual([
      { state: 'idle', sequence: 13, reason: 'nothing_due' },
      { state: 'idle', sequence: 13 },
    ]);
  });

  it('stops reporting at a 409 of another release, with no retry, and says so once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fake = fakeFetch((sent) =>
      sent.url.endsWith(RELEASE_INFO_PATH)
        ? json(200, { sequence: 12 })
        : json(409, { error: 'other_release' }),
    );
    const timers = manualTimers();
    startAliveReports(
      new LocalTransport(ORIGIN, fake.fetch),
      pageOf(() => 'playing'),
      timers,
    );
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    for (let tick = 0; tick < 10; tick += 1) timers.tick(ALIVE_INTERVAL_MS);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(aliveBodies(fake.sent)).toEqual([{ state: 'playing', sequence: 12 }]);
    expect(fake.sent).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('the version string', () => {
  it('keeps the browser build’s string as it was', async () => {
    // config.ts reads the API origin Vite defines at build time.
    Object.assign(globalThis, { __API_ORIGIN__: 'http://127.0.0.1:9' });
    const { PLAYER_VERSION } = await import('../config.ts');
    const { browserPlatform } = await import('./browser-platform.ts');
    expect(PLAYER_VERSION).toBe(`player-web/${PLAYER_RELEASE}`);
    expect(browserPlatform.version).toBe(PLAYER_VERSION);
  });

  it('names the release, then the last result’s letter and sequence', () => {
    const base = `player-device/${PLAYER_RELEASE}`;
    expect(deviceVersion(null, null)).toBe(base);
    expect(deviceVersion(null, { result: 'failed', sequence: 14 })).toBe(base);
    expect(deviceVersion(13, null)).toBe(`${base} r13`);
    const expected: Record<LastResultCode, string> = {
      confirmed: `${base} r13`,
      failed: `${base} r13 f14`,
      cut_off: `${base} r13 i14`,
      stopped: `${base} r13 i14`,
      inconclusive: `${base} r13 i14`,
      environment: `${base} r13 e14`,
      demoted: `${base} r13 d14`,
      rejected: `${base} r13 x14`,
    };
    for (const result of LAST_RESULTS) {
      expect(deviceVersion(13, { result, sequence: 14 }), result).toBe(expected[result]);
    }
  });

  it('stays within the heartbeat’s 40 characters, dropping the result first', () => {
    expect(HEARTBEAT_VERSION_MAX).toBe(40);
    const version = HeartbeatV1Schema.shape.player.shape.version;
    for (const sequence of [1, 99_999, 999_999_999, RELEASE_SEQUENCE_MAX]) {
      for (const last of [null, ...LAST_RESULTS.map((result) => ({ result, sequence }))]) {
        const built = deviceVersion(sequence, last);
        expect(built.length, built).toBeLessThanOrEqual(HEARTBEAT_VERSION_MAX);
        expect(version.safeParse(built).success).toBe(true);
      }
    }
    // The longest release that fits keeps its sequence and loses the result.
    const room = HEARTBEAT_VERSION_MAX - `player-device/${PLAYER_RELEASE} r`.length;
    const longest = Number('9'.repeat(Math.min(room, 15)));
    expect(deviceVersion(longest, { result: 'failed', sequence: longest })).toBe(
      `player-device/${PLAYER_RELEASE} r${longest}`,
    );
  });
});

/** A status answer of the supervisor. */
function statusAnswer(
  sequence: number | null,
  last: UpdateStatusResponse['last'],
): UpdateStatusResponse {
  return {
    updater: 'on',
    release: { sequence, version: sequence === null ? null : '1.0.0' },
    last,
    download: null,
    waiting: null,
    schedule: null,
  };
}

describe('the status read', () => {
  it('gives the platform’s version from the status, read at start and every minute', async () => {
    let status = statusAnswer(13, { result: 'failed', sequence: 14 });
    const fake = fakeFetch((sent) => {
      if (sent.url.endsWith(RELEASE_INFO_PATH)) return json(200, { sequence: 13 });
      if (sent.url.endsWith(UPDATE_STATUS_PATH)) return json(200, status);
      return json(200, {});
    });
    const timers = manualTimers();
    const platform = createDevicePlatform(new LocalTransport(ORIGIN, fake.fetch), timers);
    expect(platform.version).toBe(DEVICE_PLAYER_VERSION);
    platform.start(pageOf(() => 'playing'));
    await vi.waitFor(() => expect(platform.version).toBe(`${DEVICE_PLAYER_VERSION} r13 f14`));
    // Kept until the next result: a confirmed trial of 15 clears the letter.
    status = statusAnswer(15, { result: 'confirmed', sequence: 15 });
    timers.tick(UPDATE_STATUS_INTERVAL_MS);
    await vi.waitFor(() => expect(platform.version).toBe(`${DEVICE_PLAYER_VERSION} r15`));
    const statusReads = fake.sent.filter((sent) => sent.url.endsWith(UPDATE_STATUS_PATH));
    expect(statusReads).toHaveLength(2);
    expect(new Headers(statusReads[0]?.init.headers).get('x-tinnox-local')).toBe('1');
    // The page's own release is read once, for both the reports and the status.
    expect(fake.sent.filter((sent) => sent.url.endsWith(RELEASE_INFO_PATH))).toHaveLength(1);
  });

  it('keeps the last version when a read fails, and uses the page’s release before any', async () => {
    let answer: () => Response = () => json(503, { error: 'starting' });
    const fake = fakeFetch((sent) => {
      if (sent.url.endsWith(RELEASE_INFO_PATH)) return json(200, { sequence: 13 });
      if (sent.url.endsWith(UPDATE_STATUS_PATH)) return answer();
      return json(200, {});
    });
    const timers = manualTimers();
    const versions: string[] = [];
    const transport = new LocalTransport(ORIGIN, fake.fetch);
    startStatusReads(transport, pageRelease(transport), (v) => versions.push(v), timers);
    await vi.waitFor(() => expect(versions).toEqual([`${DEVICE_PLAYER_VERSION} r13`]));
    answer = () => json(200, statusAnswer(13, { result: 'demoted', sequence: 14 }));
    timers.tick(UPDATE_STATUS_INTERVAL_MS);
    await vi.waitFor(() => expect(versions.at(-1)).toBe(`${DEVICE_PLAYER_VERSION} r13 d14`));
    // A failed read, or an answer that is not the schema's, changes nothing.
    for (const next of [
      () => json(500, { error: 'internal' }),
      () => json(200, { ...statusAnswer(13, null), extra: 1 }),
      () => new Response('<html>', { status: 200 }),
    ]) {
      answer = next;
      const before = versions.length;
      timers.tick(UPDATE_STATUS_INTERVAL_MS);
      await vi.waitFor(() =>
        expect(
          fake.sent.filter((sent) => sent.url.endsWith(UPDATE_STATUS_PATH)).length,
        ).toBeGreaterThan(before),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(versions.at(-1)).toBe(`${DEVICE_PLAYER_VERSION} r13 d14`);
  });

  it('uses the page’s release when the supervisor names none (no launcher)', async () => {
    const fake = fakeFetch((sent) => {
      if (sent.url.endsWith(RELEASE_INFO_PATH)) return json(200, { sequence: 9 });
      return json(200, { ...statusAnswer(null, null), updater: 'no_launcher' });
    });
    const versions: string[] = [];
    const transport = new LocalTransport(ORIGIN, fake.fetch);
    startStatusReads(transport, pageRelease(transport), (v) => versions.push(v), manualTimers());
    await vi.waitFor(() => expect(versions).toEqual([`${DEVICE_PLAYER_VERSION} r9`]));
  });
});
