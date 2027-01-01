// Explore one successful update with one missing file and a 401 on the heartbeat.
// A separate run returns the 401 from sync's final manifest check.
import { nextTick } from 'node:process';
import {
  contractManifest,
  contractScheduledManifest,
  contractStaging,
} from '@tinnox/player-state/testing';
import { expect, it } from 'vitest';
import { PlayerHttpApi } from '../platform/api.ts';
import { CacheAssetStore, deleteAllMediaCaches, mediaCacheName } from '../platform/cache-assets.ts';
import { AbortedError } from './errors.ts';
import {
  API_ORIGIN,
  DISPLAY_ID,
  MemoryStateStore,
  ORG_ID,
  REGISTRATION_ID,
} from './fakes.test-support.ts';
import { HeartbeatLoop } from './heartbeat.ts';
import { revokeSession } from './revocation.ts';
import { SyncLoop } from './sync.ts';
import { uniqueAssets } from './types.ts';

type Step = (name: string, signal?: AbortSignal | null) => Promise<void>;

// A nextTick queued from a microtask runs after all the promise continuations of this step.
const drain = () => new Promise<void>((resolve) => queueMicrotask(() => nextTick(resolve)));

// Replay a prefix, then take the first available completion at each new fork and save
// all its siblings for later.
async function everyOrder(scenario: (step: Step) => Promise<void>): Promise<number> {
  const unexplored: string[][] = [[]];
  let count = 0;
  while (unexplored.length > 0) {
    if (++count > 10_000) throw new Error('too many orders');
    const prefix = unexplored.pop()!;
    const order: string[] = [];
    const pending = new Map<string, () => void>();
    const step: Step = (name, signal) => {
      if (pending.has(name)) throw new Error(`ambiguous step: ${name}`);
      return new Promise((resolve, reject) => {
        const cancel = () => {
          pending.delete(name);
          reject(new AbortedError());
        };
        if (signal?.aborted) return cancel();
        signal?.addEventListener('abort', cancel);
        pending.set(name, () => {
          signal?.removeEventListener('abort', cancel);
          pending.delete(name);
          resolve();
        });
      });
    };
    let finished = false;
    const done = scenario(step);
    const finishScenario = () => {
      finished = true;
    };
    void done.then(finishScenario, finishScenario);
    for (;;) {
      await drain();
      if (pending.size === 0) break;
      if (order.length >= 80) throw new Error('too many steps');
      const [first, ...others] = pending.keys();
      const name = prefix[order.length] ?? first!;
      if (order.length >= prefix.length) {
        for (const other of others) unexplored.push([...order, other]);
      }
      const finish = pending.get(name);
      if (!finish) throw new Error(`cannot replay ${name}`);
      order.push(name);
      finish();
    }
    if (!finished || order.length < prefix.length)
      throw new Error(`incomplete order: ${order.join(', ')}`);
    await done.catch((cause: unknown) => {
      throw new Error(`failed order: ${order.join(', ')}`, { cause });
    });
  }
  return count;
}

const active = contractManifest(1);
const update = contractScheduledManifest(1);
const assetsInUpdate = uniqueAssets(update);
const oldFile = assetsInUpdate[0]!;
const newFile = assetsInUpdate[1]!;
const at = '2026-11-14T03:00:00.000Z';
const clock = { now: () => Date.parse(at) };

function stateStore(step: Step) {
  const state = new MemoryStateStore();
  state.active = { manifest: active, activatedAt: at };
  // Transactions on the one IndexedDB store run and answer in call order.
  let last = Promise.resolve();
  function ordered<A extends unknown[], T>(name: string, run: (...args: A) => Promise<T>) {
    return (...args: A) => {
      const result = run(...args);
      last = last.then(() => step(name));
      return last.then(() => result);
    };
  }
  state.getActive = ordered('getActive', state.getActive.bind(state));
  state.getStaging = ordered('getStaging', state.getStaging.bind(state));
  state.putStaging = ordered('putStaging', state.putStaging.bind(state));
  state.activate = ordered('activate', state.activate.bind(state));
  state.markRevoked = ordered('markRevoked', state.markRevoked.bind(state));
  return state;
}

async function mediaStore(step: Step, onWrite: () => void) {
  type CachedFile = { headers: Headers; blob: Blob };
  const stores = new Map<string, Map<string, CachedFile>>();
  let body: Blob;
  let wait: Step = async () => undefined;
  const caches = {
    async keys() {
      await wait('caches.keys');
      return [...stores.keys()];
    },
    async delete(name: string) {
      await wait('caches.delete');
      return stores.delete(name);
    },
    async open(name: string) {
      await wait('caches.open');
      // An open cache handle keeps referring to the same map even when its name is deleted.
      const files = stores.get(name) ?? new Map<string, CachedFile>();
      stores.set(name, files);
      return {
        async put(key: string, response: Response) {
          await wait('cache.put');
          files.set(key, { headers: response.headers, blob: body });
        },
        async match(key: string) {
          await wait('cache.match');
          const file = files.get(key);
          if (!file) return undefined;
          return {
            headers: file.headers,
            async blob() {
              await wait('cache body');
              return file.blob;
            },
          };
        },
        async keys() {
          await wait('cache.keys');
          return [...files.keys()].map((url) => ({ url }));
        },
        async delete(key: string) {
          await wait('cache.delete');
          return files.delete(key);
        },
      };
    },
  } as unknown as CacheStorage;
  const assets = new CacheAssetStore(caches, mediaCacheName(ORG_ID, REGISTRATION_ID), API_ORIGIN);
  // The update writes one file at a time. Keep its Blob so only the scheduler drives reads.
  const put = assets.put.bind(assets);
  assets.put = (hash, type, blob) => {
    onWrite();
    body = blob;
    return put(hash, type, blob);
  };
  await assets.put(oldFile.sha256, oldFile.mediaType, new Blob([new Uint8Array(oldFile.bytes)]));
  wait = step;
  assets.estimate = async () => {
    await step('estimate');
    return null;
  };
  return {
    assets,
    stores,
    purgeMedia: async () => {
      await deleteAllMediaCaches(caches);
    },
  };
}

async function run(step: Step, source: 'heartbeat' | 'sync'): Promise<void> {
  const abort = new AbortController();
  const state = stateStore(step);
  const after401: string[] = [];
  let revoked = false;
  const putStaging = state.putStaging.bind(state);
  state.putStaging = (record) => {
    if (revoked) after401.push('state.putStaging');
    return putStaging(record);
  };
  const { assets, stores, purgeMedia } = await mediaStore(step, () => {
    if (revoked) after401.push('assets.put');
  });
  let manifestChecks = 0;
  const api = new PlayerHttpApi(API_ORIGIN, async (url, init) => {
    const path = new URL(url).pathname;
    if (revoked) after401.push(path);
    await step(path, init?.signal);
    const recheck = path === '/player/manifest' && ++manifestChecks === 2;
    if (path === '/player/heartbeat' || (source === 'sync' && recheck)) {
      revoked = true;
      return new Response(null, { status: 401 });
    }
    if (path === '/player/manifest') return Response.json({ manifest: update });
    if (path === '/player/media-urls') {
      return Response.json({
        publicationId: update.publicationId,
        urls: [
          {
            assetId: newFile.assetId,
            url: API_ORIGIN + '/player/media/file',
            expiresAt: '2026-11-14T03:05:00.000Z',
          },
        ],
      });
    }
    return new Response(new Uint8Array(newFile.bytes));
  }).forDevice(state.registration!.deviceToken!);

  const common = {
    clock,
    state,
    signal: abort.signal,
    random: () => 0.5,
    sleep: () =>
      new Promise<void>((resolve) => abort.signal.addEventListener('abort', () => resolve())),
  };
  let cleanup: Promise<void> | undefined;
  const onRevoked = () => {
    cleanup = revokeSession(
      { abort, sync },
      {
        showRevoked: () => undefined,
        markRevoked: () => state.markRevoked(at),
        purgeMedia,
      },
    );
  };
  const sync = new SyncLoop(
    {
      ...common,
      assets,
      api,
      registrationId: REGISTRATION_ID,
      displayId: DISPLAY_ID,
      apiOrigin: API_ORIGIN,
      digest: async () => {
        await step('digest');
        return newFile.sha256;
      },
      probe: () => step('probe'),
      inUse: () => new Set([oldFile.sha256]),
      repaired: new Set(),
      report: () => undefined,
    },
    { onRevoked, onActivated: () => undefined },
  );
  sync.start();
  if (source === 'heartbeat') {
    new HeartbeatLoop({
      ...common,
      run: '6c0e7d4b-1a2f-4c3d-8e9f-0a1b2c3d4e5f',
      snapshot: async () => ({
        displayId: DISPLAY_ID,
        downloadedPublicationId: active.publicationId,
        rendering: { publicationId: active.publicationId, itemIndex: 0 },
        playerState: 'playing',
        staging: null,
        errors: [],
        version: 'player-web/test',
        storagePersisted: true,
        online: true,
        emergencyId: null,
        sound: 'muted',
      }),
      send: api.heartbeat,
      onRevoked,
    }).start();
  }
  await sync.stopped;
  if (!cleanup) throw new Error('expected a 401');
  await cleanup;
  expect({
    staged: state.staging !== null,
    active: state.active !== null,
    credential: state.registration?.deviceToken !== null,
    revokedAt: state.registration?.revokedAt,
    media: [...stores.values()].reduce((total, cache) => total + cache.size, 0),
    after401,
  }).toEqual({
    staged: false,
    active: false,
    credential: false,
    revokedAt: at,
    media: 0,
    after401: [],
  });
}

it(
  'one successful update with one missing file and a 401 on the heartbeat in all 4,405 orders',
  { timeout: 10_000, retry: 0 },
  async () => {
    expect(await everyOrder((step) => run(step, 'heartbeat'))).toBe(4_405);
  },
);

it(
  'one update with one missing file and a 401 on the final sync manifest check in all 6 orders',
  { retry: 0 },
  async () => {
    expect(await everyOrder((step) => run(step, 'sync'))).toBe(6);
  },
);

function hold() {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { pending, release };
}

it.each(['mark', 'purge', 'sync'])(
  'starts both cleanups immediately and waits for %s before repeating them',
  async (held) => {
    const abort = new AbortController();
    const { pending, release } = hold();
    const stopped = held === 'sync' ? pending : Promise.resolve();
    const calls: string[] = [];
    const record = (name: string) => {
      calls.push(name);
      return held === name ? pending : Promise.resolve();
    };
    abort.signal.addEventListener('abort', () => calls.push('abort'));
    const done = revokeSession(
      { abort, sync: { stopped } },
      {
        showRevoked: () => calls.push('show'),
        markRevoked: () => record('mark'),
        purgeMedia: () => record('purge'),
      },
    );
    expect(calls).toEqual(['abort', 'show', 'mark', 'purge']);
    await drain();
    expect(calls).toEqual(['abort', 'show', 'mark', 'purge']);
    release();
    await done;
    expect(calls).toEqual(['abort', 'show', 'mark', 'purge', 'mark', 'purge']);
  },
);

it('runs both cleanups again even if marking throws and purging rejects', async () => {
  const calls: string[] = [];
  await revokeSession(
    { abort: new AbortController(), sync: { stopped: Promise.resolve() } },
    {
      showRevoked: () => undefined,
      markRevoked: () => {
        calls.push('mark');
        throw new Error('mark failed');
      },
      purgeMedia: async () => {
        calls.push('purge');
        throw new Error('purge failed');
      },
    },
  );
  expect(calls).toEqual(['mark', 'purge', 'mark', 'purge']);
});

it('clears state and media twice even if showing the revoked screen throws', async () => {
  const state = new MemoryStateStore();
  const { assets, stores, purgeMedia } = await mediaStore(
    async () => undefined,
    () => undefined,
  );
  const { pending, release } = hold();
  const done = revokeSession(
    { abort: new AbortController(), sync: { stopped: pending } },
    {
      showRevoked: () => {
        throw new Error('screen failed');
      },
      markRevoked: () => state.markRevoked(at),
      purgeMedia,
    },
  );
  const failed = expect(done).rejects.toThrow('screen failed');
  await drain();
  expect(state.registration?.deviceToken).toBeNull();
  expect(stores.size).toBe(0);
  await state.putStaging(contractStaging(update));
  await assets.put(newFile.sha256, newFile.mediaType, new Blob([new Uint8Array(newFile.bytes)]));
  release();
  await failed;
  expect(state.staging).toBeNull();
  expect(stores.size).toBe(0);
});
