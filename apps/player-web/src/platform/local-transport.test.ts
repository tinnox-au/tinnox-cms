// The device build's transport to its supervisor, and the device stores' answers to what can go
// wrong (docs/linux-player-build-plan.md, step 9): a supervisor that is not running, one that
// does not answer or stops in the middle of an answer, a caller that gives up, an answer that is
// not the route's, and each refusal of the asset interface. The happy paths are the contract
// suites of device-stores.contract.test.ts, against a real supervisor.
import { createServer, type Server } from 'node:http';
import { contractRegistration } from '@tinnox/player-state/testing';
import type { AliveState } from '@tinnox/player-state/alive-route';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { PlayerPhase } from '../core/machine.ts';
import { AbortedError, PlayerFault } from '../core/errors.ts';
import type { FetchLike } from './api.ts';
import { DeviceAssetStore, DeviceMediaStores } from './device-asset-store.ts';
import {
  createDevicePlatform,
  DEVICE_OPEN_RETRY_MS,
  DEVICE_PLAYER_VERSION,
  startAliveReports,
} from './device-platform.ts';
import { DeviceStateStore } from './device-state-store.ts';
import { LOCAL_JSON_TIMEOUT_MS, LocalFault, LocalTransport } from './local-transport.ts';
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
    for (const path of ['/player/manifest', '//evil.example/local/state', 'local/state']) {
      await expect(transport.json('test', 'GET', path, null)).rejects.toBeInstanceOf(LocalFault);
    }
    expect(fake.sent).toEqual([]);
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
    let tick: () => void = () => undefined;
    let resolveFirst: (response: Response) => void = () => undefined;
    const bodies: unknown[] = [];
    let call = 0;
    const transport = new LocalTransport(ORIGIN, (_url, init) => {
      bodies.push(JSON.parse(typeof init?.body === 'string' ? init.body : ''));
      call += 1;
      // The first report hangs until the test answers it.
      if (call === 1) return new Promise((resolve) => (resolveFirst = resolve));
      return Promise.resolve(json(200, {}));
    });
    let phase: 'booting' | 'playing' = 'booting';
    startAliveReports(transport, () => phase, {
      setInterval: (run, ms) => {
        expect(ms).toBe(10_000);
        tick = run;
      },
    });
    expect(bodies).toEqual([{ state: 'booting' }]);
    // A report is still on its way: the next interval sends none.
    tick();
    expect(bodies).toHaveLength(1);
    resolveFirst(json(200, {}));
    await vi.waitFor(() => {
      phase = 'playing';
      tick();
      expect(bodies).toEqual([{ state: 'booting' }, { state: 'playing' }]);
    });
  });

  it('sends nothing while the page is stuck, and reports again once it is not', () => {
    const fake = fakeFetch(() => json(200, {}));
    let tick: () => void = () => undefined;
    let phase: 'booting' | null = null;
    startAliveReports(new LocalTransport(ORIGIN, fake.fetch), () => phase, {
      setInterval: (run) => {
        tick = run;
      },
    });
    tick();
    expect(fake.sent).toEqual([]);
    phase = 'booting';
    tick();
    expect(fake.sent).toHaveLength(1);
  });

  it('drops a report the supervisor refuses or never receives, and keeps reporting', async () => {
    const port = await freePort();
    let reports = 0;
    server = createServer((request, response) => {
      reports += 1;
      response.statusCode = reports === 1 ? 500 : 200;
      response.end('{}');
    });
    await new Promise<void>((resolve) => server?.listen(port, '127.0.0.1', resolve));
    let tick: () => void = () => undefined;
    startAliveReports(new LocalTransport(`http://127.0.0.1:${port}`), () => 'idle', {
      setInterval: (run) => {
        tick = run;
      },
    });
    await vi.waitFor(() => expect(reports).toBe(1));
    await vi.waitFor(() => {
      tick();
      expect(reports).toBeGreaterThanOrEqual(2);
    });
  });
});
