// The device build's transport to its supervisor, and the device stores' answers to what can go
// wrong (docs/linux-player-build-plan.md, step 9): a supervisor that is not running, one that
// does not answer or stops in the middle of an answer, a caller that gives up, an answer that is
// not the route's, and each refusal of the asset interface. The happy paths are the contract
// suites of device-stores.contract.test.ts, against a real supervisor.
import { createServer, type Server } from 'node:http';
import { DEVICE_STORED_MANIFEST_VERSION } from '@tinnox/player-state';
import { contractRegistration } from '@tinnox/player-state/testing';
import { HeartbeatV1Schema } from '@tinnox/contracts';
import {
  ALIVE_INTERVAL_MS,
  ALIVE_PATH,
  AliveRequestSchema,
  type AliveState,
} from '@tinnox/player-state/alive-route';
import { KEPT_CLOSURES_MAX_BYTES, type KeptClosures } from '@tinnox/player-state/closures-route';
import {
  LAST_RESULTS,
  RELEASE_META_NAME,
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
import { deviceClosures } from './device-closures.ts';
import {
  aliveReportOf,
  createDevicePlatform,
  DEVICE_OPEN_RETRY_MS,
  DEVICE_PLAYER_VERSION,
  deviceVersion,
  HEARTBEAT_VERSION_MAX,
  pageRelease,
  reportedResult,
  startAliveReports,
  touchImageFacts,
  type PageDocument,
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
      '/release-info.json',
    ]) {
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
    expect(error).toMatchObject({ failure: 'unreachable', code: 'storage_error', storeAway: true });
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
    expect(await outcome).toMatchObject({
      failure: 'timeout',
      code: 'storage_error',
      storeAway: false,
    });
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

describe('the device’s memory of what is closed', () => {
  const KEPT: KeptClosures = {
    ageMs: 9_000,
    maps: [{ assetId: REGISTRATION, kept: true, paths: ['hall'], connectors: [] }],
  };
  const PATH = `${ORIGIN}/local/closures/${REGISTRATION}`;
  const over = (answer: () => Response | Promise<Response>, transport = fakeFetch(answer)) => ({
    ...transport,
    memory: deviceClosures(new LocalTransport(ORIGIN, transport.fetch), REGISTRATION),
  });
  /** An answer with its length, as the supervisor's have. */
  const sized = (text: string, bytes = text.length): Response =>
    new Response(text, { headers: { 'content-length': String(bytes) } });
  const { signal } = new AbortController();

  const age = () => KEPT.ageMs;
  const held = (version: number, closures: KeptClosures | null = null) =>
    sized(JSON.stringify({ version, closures }));

  it('leaves each answer in place of the one it saw, and reads the last one back', async () => {
    const answers = [held(4, KEPT), json(200, { version: 5 }), json(200, { version: 6 })];
    const { memory, sent } = over(() => answers.shift()!);
    expect(await memory.read()).toEqual(KEPT);
    await memory.keep(KEPT.maps, age, signal);
    await memory.keep([], () => 70, signal);
    expect(sent.map(({ init, url }) => [init.method, url, init.body])).toEqual([
      ['GET', PATH, undefined],
      ['PUT', PATH, JSON.stringify({ version: 4, ...KEPT })],
      ['PUT', PATH, JSON.stringify({ version: 5, ageMs: 70, maps: [] })],
    ]);
    expect(await over(() => held(0)).memory.read()).toBeNull();
  });

  it.each([
    ['is not JSON', () => sized('{"version":1,"closures":{')],
    ['has no version', () => sized(JSON.stringify({ closures: KEPT }))],
    ['has no age', () => sized(JSON.stringify({ version: 1, closures: { maps: KEPT.maps } }))],
    [
      'lacks a list',
      () => sized(JSON.stringify({ version: 1, closures: { ageMs: 0, maps: [{}] } })),
    ],
    ['says it in another way', () => sized(JSON.stringify({ version: 1, ...KEPT }))],
    [
      'is larger than any answer of the server',
      () => sized(JSON.stringify({ version: 1, closures: KEPT }), KEPT_CLOSURES_MAX_BYTES + 1),
    ],
  ])('[B28.8] takes nothing from an answer that %s', async (_name, answer) => {
    await expect(over(answer).memory.read()).rejects.toThrow();
  });

  it('is empty on a supervisor of an older release, which is asked once', async () => {
    const older = over(() => json(404, { error: 'not_found' }));
    expect(await older.memory.read()).toBeNull();
    await older.memory.keep(KEPT.maps, age, signal);
    await older.memory.keep(KEPT.maps, age, signal);
    expect(older.sent.map(({ init }) => init.method)).toEqual(['GET']);
  });

  it.each([
    ['was refused', () => json(409, { error: 'not_current' })],
    ['failed', () => json(500, { error: 'internal' })],
    ['broke off', () => Promise.reject(new TypeError('network'))],
  ])('looks again at what is there before the write after one that %s', async (_name, answer) => {
    const answers = [() => held(1), answer, () => held(7, KEPT), () => json(200, { version: 8 })];
    const { memory, sent } = over(() => answers.shift()!());
    await memory.read();
    await memory.keep(KEPT.maps, age, signal).catch(() => undefined);
    // The age is that of the moment the answer is sent, after the look.
    await memory.keep([], () => sent.length, signal);
    expect(sent.map(({ init }) => init.method)).toEqual(['GET', 'PUT', 'GET', 'PUT']);
    expect(sent.at(-1)?.init.body).toBe(JSON.stringify({ version: 7, ageMs: 3, maps: [] }));
  });

  it.each([
    ['is starting', () => json(503, { error: 'starting' })],
    // So no more than one write waits there while its card hangs.
    ['does not answer', () => Promise.reject(new TypeError('network'))],
  ])(
    'writes nothing to a supervisor that %s, until it has said what is there',
    async (_name, no) => {
      const answers = [no, no, () => held(0), () => json(200, { version: 1 })];
      const { memory, sent } = over(() => answers.shift()!());
      // A failure, not a memory with nothing in it: the page reads it again.
      await expect(memory.read()).rejects.toThrow();
      await expect(memory.keep(KEPT.maps, age, signal)).rejects.toThrow();
      await memory.keep(KEPT.maps, age, signal);
      expect(sent.map(({ init }) => init.method)).toEqual(['GET', 'GET', 'GET', 'PUT']);
    },
  );

  it('gives a write up after 5 seconds, and at once with its registration', async () => {
    const hanging = async () => {
      const read = fakeFetch(() => held(1));
      const memory = deviceClosures(
        new LocalTransport(ORIGIN, (url, init) =>
          (init?.method === 'PUT' ? hangingFetch : read.fetch)(url, init),
        ),
        REGISTRATION,
      );
      await memory.read();
      return memory;
    };
    vi.useFakeTimers();
    const late = expect((await hanging()).keep(KEPT.maps, age, signal)).rejects.toMatchObject({
      failure: 'timeout',
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await late;
    const unpaired = new AbortController();
    const gone = expect(
      (await hanging()).keep(KEPT.maps, age, unpaired.signal),
    ).rejects.toBeInstanceOf(AbortedError);
    unpaired.abort();
    await gone;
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
    ).rejects.toMatchObject({ failure: 'status', status: 500, storeAway: false });
  });

  it('opens an asset for an element as the supervisor\u2019s media address, and reads no bytes for it', async () => {
    const { store, sent } = storeWith(() =>
      json(200, { entry: { bytes: 58_000_000, mediaType: 'video/mp4' } }),
    );
    const opened = await store.openUrl(HASH);
    expect(opened?.url).toBe(`${ORIGIN}/local/media/${ORG}_${REGISTRATION}/${HASH}`);
    expect(opened?.bytes).toBe(58_000_000);
    opened?.release();
    // Only the entry was asked for: the element streams the file itself, and no blob is made.
    expect(sent.map((s) => [s.init.method, s.url])).toEqual([
      ['GET', `${ORIGIN}/local/assets/stores/${ORG}_${REGISTRATION}/${HASH}/entry`],
    ]);
  });

  it('opens nothing for a hash the store does not hold, and rejects any other failure', async () => {
    expect(await storeWith(() => json(200, { entry: null })).store.openUrl(HASH)).toBeNull();
    await expect(
      storeWith(() => json(503, { error: 'starting' })).store.openUrl(HASH),
    ).rejects.toMatchObject({ failure: 'status', status: 503, storeAway: true });
    const { store, sent } = storeWith(() => json(200, {}));
    await expect(store.openUrl('a')).rejects.toBeInstanceOf(PlayerFault);
    expect(sent).toEqual([]);
  });

  it('says the store is away on a 503, as a starting supervisor answers the old page', async () => {
    await expect(
      storeWith(() => json(503, { error: 'starting' })).store.getBlob(HASH),
    ).rejects.toMatchObject({ failure: 'status', status: 503, storeAway: true });
  });

  describe('a map read whole into memory (getBytes)', () => {
    /** An answer whose body fails when it is read: a refusal that reads it shows. */
    const unreadable = (headers: Record<string, string>): Response =>
      new Response(
        new ReadableStream({
          pull: () => {
            throw new Error('the body was read');
          },
        }),
        { status: 200, headers },
      );

    it('reads the bytes when the answer names a size within the limit', async () => {
      const { store, sent } = storeWith(
        () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-length': '3' } }),
      );
      expect(await store.getBytes(HASH, 3)).toEqual(new Uint8Array([1, 2, 3]));
      expect(sent[0]?.url).toBe(`${ORIGIN}/local/assets/stores/${ORG}_${REGISTRATION}/${HASH}`);
    });

    it.each([
      ['a size over the limit', { 'content-length': '58000000' }],
      ['no size', {}],
      ['a size that is not a number', { 'content-length': 'many' }],
    ])(
      '[B28.4] refuses an answer with %s as a storage error, before its body is read',
      async (_n, h) => {
        const { store } = storeWith(() => unreadable(h));
        // `shape`: refused on what the answer says, not `unreachable`, which a body read gives.
        await expect(store.getBytes(HASH, 2048)).rejects.toMatchObject({
          code: 'storage_error',
          failure: 'shape',
        });
      },
    );

    it('answers null for a hash the store does not hold', async () => {
      expect(
        await storeWith(() => json(404, { error: 'not_found' })).store.getBytes(HASH, 10),
      ).toBeNull();
    });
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

  it('takes from the server the manifest version its supervisor stores, version 7', () => {
    const platform = createDevicePlatform(new LocalTransport(ORIGIN, hangingFetch));
    // The rule is the stored version, not the newest the player's code reads
    // (PLAYER_MANIFEST_VERSION): the two differ in the first release of a new format, when the
    // code reads a version the supervisor does not yet write and the release before cannot read.
    expect(platform.manifestVersion).toBe(DEVICE_STORED_MANIFEST_VERSION);
    expect(platform.manifestVersion).toBe(7);
  });

  it('a Chrome tab has no such rule: it takes the newest version its code reads, version 9', async () => {
    // config.ts reads the API origin Vite defines at build time.
    Object.assign(globalThis, { __API_ORIGIN__: 'http://127.0.0.1:9' });
    const { browserPlatform } = await import('./browser-platform.ts');
    expect(browserPlatform.manifestVersion).toBe(9);
  });

  it('a Chrome tab may try to play sound: Chrome itself says no', async () => {
    Object.assign(globalThis, { __API_ORIGIN__: 'http://127.0.0.1:9' });
    const { browserPlatform } = await import('./browser-platform.ts');
    expect(await browserPlatform.web.features()).toMatchObject({ sound: true });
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

/** A loaded page whose head holds the release's meta element with `content`, or none (null). */
function pageWith(content: string | null): PageDocument & { readonly asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    querySelector: (selector: string) => {
      asked.push(selector);
      if (content === null || selector !== `meta[name="${RELEASE_META_NAME}"]`) return null;
      return { getAttribute: (name: string) => (name === 'content' ? content : null) };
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
    const fake = fakeFetch(() => {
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
      null,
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
      null,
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
    server = createServer((_request, response) => {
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
      null,
    );
    await vi.waitFor(() => expect(reports).toBe(1));
    await vi.waitFor(() => {
      timers.tick(ALIVE_INTERVAL_MS);
      expect(reports).toBeGreaterThanOrEqual(2);
    });
  });

  it('names the page’s release in every report, from its own document, with no request for it', async () => {
    const fake = fakeFetch(() => json(200, {}));
    const timers = manualTimers();
    startAliveReports(
      new LocalTransport(ORIGIN, fake.fetch),
      pageOf(() => 'playing'),
      timers,
      pageRelease(pageWith('13')),
    );
    await vi.waitFor(() => expect(aliveBodies(fake.sent)).toHaveLength(1));
    // The next interval, once the first report is answered.
    await vi.waitFor(() => {
      timers.tick(ALIVE_INTERVAL_MS);
      expect(aliveBodies(fake.sent)).toHaveLength(2);
    });
    expect(aliveBodies(fake.sent)).toEqual([
      { state: 'playing', sequence: 13 },
      { state: 'playing', sequence: 13 },
    ]);
    // Only the reports went to the supervisor: no read of the release that another release's
    // supervisor could answer after a switch, and none that could fail.
    expect(fake.sent.every((sent) => sent.url === `${ORIGIN}${ALIVE_PATH}`)).toBe(true);
    for (const body of aliveBodies(fake.sent)) expect(AliveRequestSchema.parse(body)).toEqual(body);
  });

  it('reads the release from the meta element the release builder writes, and none from a page without it', () => {
    const page = pageWith('13');
    expect(pageRelease(page)).toBe(13);
    expect(page.asked).toEqual([`meta[name="${RELEASE_META_NAME}"]`]);
    // A development build has no meta element; a malformed one names no release.
    expect(pageRelease(pageWith(null))).toBeNull();
    for (const content of ['', '0', '013', 'thirteen', ' 13', String(RELEASE_SEQUENCE_MAX + 1)]) {
      expect(pageRelease(pageWith(content)), content).toBeNull();
    }
    // No document at all (not a browser): no release.
    expect(pageRelease(undefined)).toBeNull();
  });

  it('sends no sequence from a page that names no release', async () => {
    const fake = fakeFetch(() => json(200, {}));
    startAliveReports(
      new LocalTransport(ORIGIN, fake.fetch),
      pageOf(() => 'idle'),
      manualTimers(),
      pageRelease(pageWith(null)),
    );
    await vi.waitFor(() => expect(aliveBodies(fake.sent)).toEqual([{ state: 'idle' }]));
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

    const fake = fakeFetch(() => json(200, {}));
    let nothingDue = true;
    const timers = manualTimers();
    startAliveReports(
      new LocalTransport(ORIGIN, fake.fetch),
      pageOf(
        () => 'idle',
        () => nothingDue,
      ),
      timers,
      13,
    );
    await vi.waitFor(() => expect(aliveBodies(fake.sent)).toHaveLength(1));
    nothingDue = false;
    await vi.waitFor(() => {
      timers.tick(ALIVE_INTERVAL_MS);
      expect(aliveBodies(fake.sent)).toHaveLength(2);
    });
    expect(aliveBodies(fake.sent)).toEqual([
      { state: 'idle', sequence: 13, reason: 'nothing_due' },
      { state: 'idle', sequence: 13 },
    ]);
  });

  describe('what the page says of itself', () => {
    const facts = { visible: true, focused: false, touchPoints: 10 };
    const start = (answer: (body: unknown) => Response) => {
      const fake = fakeFetch(({ init }) =>
        answer(JSON.parse(typeof init.body === 'string' ? init.body : '')),
      );
      const timers = manualTimers();
      let now: typeof facts | null = null;
      startAliveReports(
        new LocalTransport(ORIGIN, fake.fetch),
        pageOf(() => 'playing'),
        timers,
        13,
        () => now,
      );
      return {
        bodies: () => aliveBodies(fake.sent),
        say: (next: typeof facts | null) => (now = next),
        /** One interval, and the reports of it. */
        tick: async (reports: number) => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          timers.tick(ALIVE_INTERVAL_MS);
          await vi.waitFor(() => expect(aliveBodies(fake.sent)).toHaveLength(reports));
        },
      };
    };
    const plain = { state: 'playing', sequence: 13 };

    it('is in each report from when it is known', async () => {
      const page = start(() => json(200, {}));
      await page.tick(2);
      page.say(facts);
      await page.tick(3);
      page.say({ ...facts, focused: true });
      await page.tick(4);
      expect(page.bodies()).toEqual([
        plain,
        plain,
        { ...plain, page: facts },
        { ...plain, page: { ...facts, focused: true } },
      ]);
      for (const body of page.bodies()) expect(AliveRequestSchema.parse(body)).toEqual(body);
    });

    it('is left out for good once a supervisor of an older release refuses it, and no report is lost', async () => {
      // As its strict schema does: a field it does not know is a 400, which nobody counts.
      const old = (body: unknown): Response =>
        Object.hasOwn(body as object, 'page')
          ? json(400, { error: 'invalid_request' })
          : json(200, {});
      const page = start(old);
      await page.tick(2);
      page.say(facts);
      await page.tick(4);
      await page.tick(5);
      expect(page.bodies()).toEqual([plain, plain, { ...plain, page: facts }, plain, plain]);
    });
  });

  it.each([
    [true, true],
    [false, false],
    [null, false],
  ])('is asked for on a touch image only: touch %s', async (touch, said) => {
    vi.stubGlobal('document', { visibilityState: 'hidden', hasFocus: () => true });
    vi.stubGlobal('navigator', { maxTouchPoints: 5 });
    let asked = 0;
    const facts = touchImageFacts({
      window: null,
      features: () => {
        asked += 1;
        return Promise.resolve({ window: false, frame: false, touch, sound: false });
      },
    });
    expect(facts()).toBeNull();
    await Promise.resolve();
    await Promise.resolve();
    expect(facts()).toEqual(said ? { visible: false, focused: true, touchPoints: 5 } : null);
    facts();
    // The image does not change under a page: a yes or a no is asked for once.
    expect(asked).toBe(touch === null ? 3 : 1);
    vi.unstubAllGlobals();
  });

  it('stops reporting at a 409 of another release, with no retry, and says so once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fake = fakeFetch(() => json(409, { error: 'other_release' }));
    const timers = manualTimers();
    startAliveReports(
      new LocalTransport(ORIGIN, fake.fetch),
      pageOf(() => 'playing'),
      timers,
      12,
    );
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    for (let tick = 0; tick < 10; tick += 1) timers.tick(ALIVE_INTERVAL_MS);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(aliveBodies(fake.sent)).toEqual([{ state: 'playing', sequence: 12 }]);
    expect(fake.sent).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

/** The launcher's last result as the string carries it, with no download (device-platform.test.ts has the skip). */
const launcher = (last: UpdateStatusResponse['last']) => reportedResult({ last, download: null });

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
    expect(deviceVersion(null, launcher({ result: 'failed', sequence: 14 }))).toBe(base);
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
      expect(deviceVersion(13, launcher({ result, sequence: 14 })), result).toBe(expected[result]);
    }
  });

  it('stays within the heartbeat’s 40 characters, dropping the result first', () => {
    expect(HEARTBEAT_VERSION_MAX).toBe(40);
    const version = HeartbeatV1Schema.shape.player.shape.version;
    for (const sequence of [1, 99_999, 999_999_999, RELEASE_SEQUENCE_MAX]) {
      for (const last of [null, ...LAST_RESULTS.map((result) => ({ result, sequence }))]) {
        const built = deviceVersion(sequence, launcher(last));
        expect(built.length, built).toBeLessThanOrEqual(HEARTBEAT_VERSION_MAX);
        expect(version.safeParse(built).success).toBe(true);
      }
    }
    // The longest release that fits keeps its sequence and loses the result.
    const room = HEARTBEAT_VERSION_MAX - `player-device/${PLAYER_RELEASE} r`.length;
    const longest = Number('9'.repeat(Math.min(room, 15)));
    expect(deviceVersion(longest, launcher({ result: 'failed', sequence: longest }))).toBe(
      `player-device/${PLAYER_RELEASE} r${longest}`,
    );
  });

  it('keeps the result exactly while the whole string fits: with 0.15.0, 8 and 8 digits, not 8 and 9', () => {
    const base = `player-device/${PLAYER_RELEASE}`;
    for (let release = 1; release <= 15; release += 1) {
      for (const result of [release - 1, release, release + 1].filter((d) => d >= 1 && d <= 15)) {
        const [r, f] = [Number('9'.repeat(release)), Number('9'.repeat(result))];
        const whole = `${base} r${r} f${f}`;
        const withoutResult = `${base} r${r}`;
        const expected =
          whole.length <= HEARTBEAT_VERSION_MAX
            ? whole
            : withoutResult.length <= HEARTBEAT_VERSION_MAX
              ? withoutResult
              : base;
        expect(
          deviceVersion(r, launcher({ result: 'failed', sequence: f })),
          `${release} and ${result}`,
        ).toBe(expected);
      }
    }
    // The figures for 0.15.0, a release of six characters: the longest sequences the staff
    // tool records (8 digits each, RES-117) make exactly 40 characters, so a result still fits;
    // one digit more in either and it is left out.
    const failed = (sequence: number) => launcher({ result: 'failed', sequence });
    expect(deviceVersion(99_999_999, failed(99_999_999))).toBe(
      'player-device/0.15.0 r99999999 f99999999',
    );
    expect(deviceVersion(99_999_999, failed(999_999_999))).toBe('player-device/0.15.0 r99999999');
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
      if (sent.url.endsWith(UPDATE_STATUS_PATH)) return json(200, status);
      return json(200, {});
    });
    const timers = manualTimers();
    const platform = createDevicePlatform(
      new LocalTransport(ORIGIN, fake.fetch),
      timers,
      pageWith('13'),
    );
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
    // The reports name the page's own release, from its document.
    expect(aliveBodies(fake.sent)[0]).toEqual({ state: 'playing', sequence: 13 });
  });

  it('keeps the last version when a read fails, and uses the page’s release before any', async () => {
    let answer: () => Response = () => json(503, { error: 'starting' });
    const fake = fakeFetch((sent) => {
      if (sent.url.endsWith(UPDATE_STATUS_PATH)) return answer();
      return json(200, {});
    });
    const timers = manualTimers();
    const versions: string[] = [];
    const transport = new LocalTransport(ORIGIN, fake.fetch);
    startStatusReads(transport, 13, (v) => versions.push(v), timers);
    await vi.waitFor(() => expect(versions).toEqual([`${DEVICE_PLAYER_VERSION} r13`]));
    answer = () => json(200, statusAnswer(13, { result: 'demoted', sequence: 14 }));
    timers.tick(UPDATE_STATUS_INTERVAL_MS);
    await vi.waitFor(() => expect(versions.at(-1)).toBe(`${DEVICE_PLAYER_VERSION} r13 d14`));
    // A failed read, or an answer that is not the schema's, changes nothing: the supervisor's 503
    // for a selection it cannot read among them (update-status.ts).
    for (const next of [
      () => json(503, { error: 'selection_unreadable' }),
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
    const fake = fakeFetch(() =>
      json(200, { ...statusAnswer(null, null), updater: 'no_launcher' }),
    );
    const versions: string[] = [];
    const transport = new LocalTransport(ORIGIN, fake.fetch);
    startStatusReads(transport, 9, (v) => versions.push(v), manualTimers());
    await vi.waitFor(() => expect(versions).toEqual([`${DEVICE_PLAYER_VERSION} r9`]));
  });
});
