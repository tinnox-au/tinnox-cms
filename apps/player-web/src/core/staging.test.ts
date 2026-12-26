import { beforeEach, describe, expect, it } from 'vitest';
import { AbortedError, PlayerFault, RevokedError } from './errors.ts';
import {
  API_ORIGIN,
  bytesOf,
  digestBlob,
  EVERY_DAY,
  FakeDeviceApi,
  instantSleep,
  makeAppItem,
  makeAsset,
  makeManifest,
  makeManifestV3,
  makeManifestV4,
  MemoryAssetStore,
  MemoryStateStore,
  REGISTRATION_ID,
  type TestAsset,
} from './fakes.test-support.ts';
import {
  makeMap,
  makeMapOfBytes,
  makeManifestV7,
  makeWayfindingItem,
  type TestMap,
} from './maps.test-support.ts';
import { collectGarbage, stagePublication, type StagingDeps } from './staging.ts';
import type { Manifest } from '@tinnox/contracts';
import { holdingManifest } from '@tinnox/domain';

interface World {
  state: MemoryStateStore;
  assets: MemoryAssetStore;
  api: FakeDeviceApi;
  abort: AbortController;
  inUse: Set<string>;
  probed: string[];
  probeFailure: PlayerFault | null;
  deps: StagingDeps;
  /** The publication that was playing before the update: assets `shared` and `oldOnly`. */
  old: Manifest;
  shared: TestAsset;
  oldOnly: TestAsset;
  /** The update: assets `shared`, `fresh1`, `fresh2`. */
  next: Manifest;
  fresh1: TestAsset;
  fresh2: TestAsset;
}

async function world(): Promise<World> {
  const state = new MemoryStateStore();
  const assets = new MemoryAssetStore();
  const api = new FakeDeviceApi();
  const abort = new AbortController();
  const inUse = new Set<string>();
  const shared = await makeAsset(1);
  const oldOnly = await makeAsset(2);
  const fresh1 = await makeAsset(3, { length: 100 });
  const fresh2 = await makeAsset(4, { length: 80, kind: 'video' });
  const old = makeManifest([shared.asset, oldOnly.asset]);
  const next = makeManifest([shared.asset, fresh1.asset, fresh2.asset, fresh1.asset]);
  assets.seed(shared);
  assets.seed(oldOnly);
  state.active = { manifest: old, activatedAt: '2026-11-14T00:30:00.000Z' };
  for (const asset of [shared, oldOnly, fresh1, fresh2]) api.serve(asset);
  const w: World = {
    state,
    assets,
    api,
    abort,
    inUse,
    probed: [],
    probeFailure: null,
    old,
    shared,
    oldOnly,
    next,
    fresh1,
    fresh2,
    deps: {
      registrationId: REGISTRATION_ID,
      apiOrigin: API_ORIGIN,
      state,
      assets,
      api,
      digest: digestBlob,
      probe: async (asset, url) => {
        // The URL the store opened for this asset, still open while it is probed.
        expect(assets.openUrls.has(url)).toBe(true);
        w.probed.push(asset.assetId);
        if (w.probeFailure !== null && asset.assetId === w.probeFailure.assetId)
          throw w.probeFailure;
      },
      inUse: () => inUse,
      repaired: new Set(),
      clock: { now: () => Date.parse('2026-11-14T02:00:00.000Z') },
      sleep: instantSleep(),
      random: () => 0.5,
      signal: abort.signal,
    },
  };
  api.now = w.deps.clock.now;
  return w;
}

/** The single property every failure case must keep: the old version is exactly as it was. */
function expectOldVersionIntact(w: World): void {
  expect(w.state.active?.manifest.publicationId).toBe(w.old.publicationId);
  expect(w.state.active?.manifest).toEqual(w.old);
  expect(w.assets.blobs.has(w.shared.asset.sha256)).toBe(true);
  expect(w.assets.blobs.has(w.oldOnly.asset.sha256)).toBe(true);
}

describe('stagePublication: success', () => {
  let w: World;
  beforeEach(async () => {
    w = await world();
  });

  it('[B18] downloads only what is missing, verifies, probes, activates, then collects garbage', async () => {
    const progress: (string | null)[] = [];
    const outcome = await stagePublication(w.next, {
      ...w.deps,
      onProgress: (r) =>
        progress.push(r === null ? null : `${r.phase}:${r.assetsDone}/${r.assetsTotal}`),
    });

    expect(outcome).toEqual({ kind: 'activated', publicationId: w.next.publicationId });
    expect(w.state.active?.manifest).toEqual(w.next);
    expect(w.state.staging).toBeNull();
    // The shared asset was already cached: it is not requested or downloaded again.
    expect(w.api.calls.requestMediaUrls).toEqual([
      [w.fresh1.asset.assetId, w.fresh2.asset.assetId],
    ]);
    expect(w.api.calls.fetchMedia.map((c) => c.assetId)).toEqual([
      w.fresh1.asset.assetId,
      w.fresh2.asset.assetId,
    ]);
    // Every distinct asset of the new version is probed, including the one that was already cached.
    expect(w.probed).toEqual([
      w.shared.asset.assetId,
      w.fresh1.asset.assetId,
      w.fresh2.asset.assetId,
    ]);
    // Each was probed from the store's own URL, and every URL was given back.
    expect(w.assets.openUrls.size).toBe(0);
    // Stored bytes are exactly the served bytes.
    expect(await digestBlob(w.assets.blobs.get(w.fresh1.asset.sha256)!)).toBe(
      w.fresh1.asset.sha256,
    );
    // Garbage collection: the asset only the old version used is gone; the shared one stays.
    expect(w.assets.deleted).toEqual([w.oldOnly.asset.sha256]);
    expect([...w.assets.blobs.keys()].sort()).toEqual(
      [w.shared.asset.sha256, w.fresh1.asset.sha256, w.fresh2.asset.sha256].sort(),
    );
    expect(progress).toEqual([
      'downloading:0/3',
      'downloading:1/3',
      'downloading:2/3',
      'downloading:3/3',
      'verifying:3/3',
      'ready:3/3',
      null,
    ]);
  });

  it('does not collect an asset that is still on screen from the old version', async () => {
    w.inUse.add(w.oldOnly.asset.sha256);
    await stagePublication(w.next, w.deps);
    expect(w.assets.blobs.has(w.oldOnly.asset.sha256)).toBe(true);
    // Once the renderer lets go, the next collection removes it.
    w.inUse.clear();
    const result = await collectGarbage(w.deps);
    expect(result.removed).toEqual([w.oldOnly.asset.sha256]);
  });

  it('activates without any download when every asset is already cached', async () => {
    w.assets.seed(w.fresh1);
    w.assets.seed(w.fresh2);
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome.kind).toBe('activated');
    expect(w.api.calls.requestMediaUrls).toEqual([]);
    expect(w.api.calls.fetchMedia).toEqual([]);
  });

  it('activates an app-only publication with zero media requests', async () => {
    const appsOnly = makeManifestV3([makeAppItem(), makeAppItem()]);
    const outcome = await stagePublication(appsOnly, w.deps);
    expect(outcome).toEqual({ kind: 'activated', publicationId: appsOnly.publicationId });
    expect(w.state.active?.manifest).toEqual(appsOnly);
    expect(w.api.calls.requestMediaUrls).toEqual([]);
    expect(w.api.calls.fetchMedia).toEqual([]);
    expect(w.probed).toEqual([]);
  });

  it('stages the media of every playlist of a v4 manifest before activation, and keeps the files of a playlist that is not on air', async () => {
    // The default playlist (shared) and two event playlists, one with an app.
    const scheduled = makeManifestV4(
      [
        { items: [w.shared.asset] },
        { items: [w.fresh1.asset, makeAppItem()] },
        { items: [w.fresh2.asset] },
      ],
      [
        { playlist: 1, days: EVERY_DAY, start: '09:00', end: '17:00' },
        { playlist: 2, days: EVERY_DAY, start: '22:00', end: '02:00' },
      ],
    );
    const everyHash = [w.shared, w.fresh1, w.fresh2].map((asset) => asset.asset.sha256).sort();
    // What is in the cache at the moment the version is activated.
    let cachedAtActivation: string[] = [];
    const activate = w.state.activate.bind(w.state);
    w.state.activate = async (registrationId, manifest, at) => {
      cachedAtActivation = [...w.assets.blobs.keys()];
      return activate(registrationId, manifest, at);
    };

    const outcome = await stagePublication(scheduled, w.deps);
    expect(outcome).toEqual({ kind: 'activated', publicationId: scheduled.publicationId });
    expect(w.state.active?.manifest).toEqual(scheduled);
    expect(w.api.calls.requestMediaUrls).toEqual([
      [w.fresh1.asset.assetId, w.fresh2.asset.assetId],
    ]);
    expect(w.probed).toEqual([
      w.shared.asset.assetId,
      w.fresh1.asset.assetId,
      w.fresh2.asset.assetId,
    ]);
    for (const sha256 of everyHash) expect(cachedAtActivation).toContain(sha256);

    // Only the default playlist is on screen. The event playlists' files stay all the same.
    w.inUse.add(w.shared.asset.sha256);
    expect((await collectGarbage(w.deps)).removed).toEqual([]);
    expect(w.assets.deleted).toEqual([w.oldOnly.asset.sha256]);
    expect([...w.assets.blobs.keys()].sort()).toEqual(everyHash);
  });

  it('replaces a cached entry whose size is wrong instead of trusting it', async () => {
    w.assets.blobs.set(w.fresh1.asset.sha256, new Blob([bytesOf(10, 9)]));
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome.kind).toBe('activated');
    expect(w.assets.blobs.get(w.fresh1.asset.sha256)?.size).toBe(w.fresh1.asset.bytes);
  });

  it('keeps activation even when garbage collection fails afterwards', async () => {
    w.assets.delete = async () => {
      throw new Error('injected: delete failed');
    };
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome.kind).toBe('activated');
    expect(w.state.active?.manifest.publicationId).toBe(w.next.publicationId);
  });

  it('asks for new URLs when the first ones are rejected mid-update (expired)', async () => {
    w.api.script.set(w.fresh2.asset.assetId, [{ kind: 'status', status: 403 }]);
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome.kind).toBe('activated');
    expect(w.api.calls.requestMediaUrls).toHaveLength(2);
  });

  it('asks for new URLs before using ones that are about to expire', async () => {
    let now = Date.parse('2026-11-14T02:00:00.000Z');
    w.api.urlLifetimeMs = 60_000;
    w.api.now = () => now;
    const sleep = instantSleep();
    const deps: StagingDeps = {
      ...w.deps,
      clock: { now: () => now },
      // Time passes during the first download: 55 s later the URLs have 5 s left.
      digest: async (blob) => {
        now += 55_000;
        return digestBlob(blob);
      },
      sleep,
    };
    const outcome = await stagePublication(w.next, deps);
    expect(outcome.kind).toBe('activated');
    expect(w.api.calls.requestMediaUrls).toHaveLength(2);
  });

  it('resumes an interrupted transfer with a Range request and still verifies the whole file', async () => {
    w.api.script.set(w.fresh1.asset.assetId, [{ kind: 'break', after: 32 }]);
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome.kind).toBe('activated');
    const calls = w.api.calls.fetchMedia.filter((c) => c.assetId === w.fresh1.asset.assetId);
    expect(calls).toEqual([
      { assetId: w.fresh1.asset.assetId, rangeStart: null },
      { assetId: w.fresh1.asset.assetId, rangeStart: 32 },
    ]);
    expect(await digestBlob(w.assets.blobs.get(w.fresh1.asset.sha256)!)).toBe(
      w.fresh1.asset.sha256,
    );
  });

  it('starts over when the server ignores the Range header', async () => {
    w.api.script.set(w.fresh1.asset.assetId, [
      { kind: 'break', after: 48 },
      { kind: 'ignore_range' },
    ]);
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome.kind).toBe('activated');
    expect(await digestBlob(w.assets.blobs.get(w.fresh1.asset.sha256)!)).toBe(
      w.fresh1.asset.sha256,
    );
  });
});

describe('[B18] stagePublication: a failure at any step keeps the previous version', () => {
  let w: World;
  beforeEach(async () => {
    w = await world();
  });

  async function expectFailure(code: string): Promise<void> {
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome.kind).toBe('failed');
    if (outcome.kind === 'failed') {
      expect(outcome.error.code).toBe(code);
      expect(outcome.error.publicationId).toBe(w.next.publicationId);
    }
    expectOldVersionIntact(w);
  }

  it('step 1, recording the staging version fails (storage)', async () => {
    w.state.failing.add('putStaging');
    await expectFailure('internal_error');
    expect(w.api.calls.fetchMedia).toEqual([]);
  });

  it('step 2, the storage estimate says there is not enough room', async () => {
    w.assets.quota = 150; // 128 used by the old version; the update needs 180 more
    await expectFailure('quota_exceeded');
    expect(w.api.calls.fetchMedia).toEqual([]);
    expect(w.state.staging).toBeNull();
  });

  it('step 3, media URLs cannot be obtained', async () => {
    w.api.mediaUrlsFailure = new PlayerFault('network_error', 'injected: unreachable');
    await expectFailure('download_failed');
    expect(w.state.staging?.phase).toBe('failed');
  });

  it('step 3, media URLs point at another origin (credential must not follow)', async () => {
    w.api.urlOrigin = 'http://elsewhere.test';
    await expectFailure('download_failed');
    expect(w.api.calls.fetchMedia).toEqual([]);
  });

  it('step 4, an asset is not on the server', async () => {
    w.api.media.delete(w.fresh2.asset.assetId);
    await expectFailure('download_failed');
    // What was already verified is kept for the retry, and is protected by the staging record.
    expect(w.assets.blobs.has(w.fresh1.asset.sha256)).toBe(true);
    expect(w.state.staging?.phase).toBe('failed');
    expect((await collectGarbage(w.deps)).removed).toEqual([]);
  });

  it('step 4, the connection keeps failing', async () => {
    w.api.script.set(
      w.fresh1.asset.assetId,
      Array.from({ length: 10 }, () => ({ kind: 'unreachable' }) as const),
    );
    await expectFailure('network_error');
  });

  it('step 4, the download is truncated every time', async () => {
    const short = w.fresh1.data.slice(0, 40);
    w.api.script.set(
      w.fresh1.asset.assetId,
      Array.from({ length: 10 }, () => ({ kind: 'bytes', data: short }) as const),
    );
    await expectFailure('size_mismatch');
    expect(w.assets.blobs.has(w.fresh1.asset.sha256)).toBe(false);
  });

  it('step 4, the server sends more bytes than the manifest states', async () => {
    w.api.script.set(w.fresh1.asset.assetId, [{ kind: 'bytes', data: bytesOf(4_000, 5) }]);
    await expectFailure('size_mismatch');
    // Stopped at once: no retry storm, nothing stored.
    expect(w.api.calls.fetchMedia.filter((c) => c.assetId === w.fresh1.asset.assetId)).toHaveLength(
      1,
    );
    expect(w.assets.blobs.has(w.fresh1.asset.sha256)).toBe(false);
  });

  it('step 5, the bytes have the right length but the wrong SHA-256 (corruption)', async () => {
    const corrupt = w.fresh1.data.slice();
    corrupt[10] = (corrupt[10]! + 1) % 256;
    w.api.script.set(w.fresh1.asset.assetId, [{ kind: 'bytes', data: corrupt }]);
    await expectFailure('integrity_mismatch');
    expect(w.assets.blobs.has(w.fresh1.asset.sha256)).toBe(false);
  });

  it('step 6, the browser runs out of space while storing (QuotaExceededError)', async () => {
    w.assets.putFailure = 'quota';
    await expectFailure('quota_exceeded');
    expect(w.state.staging).toBeNull();
  });

  it('step 6, a partly stored update is removed again when space runs out', async () => {
    // First new asset fits; the second does not.
    const realPut = w.assets.put.bind(w.assets);
    let puts = 0;
    w.assets.put = async (sha, type, blob) => {
      puts += 1;
      if (puts > 1) throw new PlayerFault('quota_exceeded', 'injected: quota reached');
      await realPut(sha, type, blob);
    };
    await expectFailure('quota_exceeded');
    expect(w.assets.blobs.has(w.fresh1.asset.sha256)).toBe(false);
    expect(w.assets.blobs.size).toBe(2);
  });

  it('step 6, writing to the cache fails for another reason', async () => {
    w.assets.putFailure = 'error';
    await expectFailure('storage_error');
  });

  it('step 7, a stored asset has vanished before verification (eviction)', async () => {
    const realOpen = w.assets.openUrl.bind(w.assets);
    w.assets.openUrl = async (sha) => (sha === w.fresh2.asset.sha256 ? null : realOpen(sha));
    await expectFailure('storage_error');
    expect(w.assets.openUrls.size).toBe(0);
  });

  it('step 7, a stored asset has another length than the manifest says', async () => {
    const realOpen = w.assets.openUrl.bind(w.assets);
    w.assets.openUrl = async (sha) => {
      const opened = await realOpen(sha);
      return opened === null || sha !== w.fresh2.asset.sha256
        ? opened
        : { ...opened, bytes: opened.bytes - 1 };
    };
    await expectFailure('storage_error');
    expect(w.assets.deleted).toContain(w.fresh2.asset.sha256);
    expect(w.assets.openUrls.size).toBe(0);
  });

  it('step 7, an asset does not decode in this browser', async () => {
    w.probeFailure = new PlayerFault('decode_failed', 'injected: cannot decode', {
      assetId: w.fresh2.asset.assetId,
    });
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome).toMatchObject({
      kind: 'failed',
      error: { code: 'decode_failed', assetId: w.fresh2.asset.assetId },
    });
    expectOldVersionIntact(w);
    expect(w.assets.openUrls.size).toBe(0);
  });

  it('step 7, a video uses an unsupported codec', async () => {
    w.probeFailure = new PlayerFault('unsupported_media', 'injected: codec', {
      assetId: w.fresh2.asset.assetId,
    });
    await expectFailure('unsupported_media');
  });

  it('step 8, the activation transaction fails', async () => {
    w.state.failing.add('activate');
    await expectFailure('internal_error');
    expect(w.state.staging?.phase).toBe('failed');
  });

  it('step 8, the registration changed while the update was running', async () => {
    w.state.registration = { ...w.state.registration!, registrationId: crypto.randomUUID() };
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'storage_error' } });
    expect(w.state.active?.manifest.publicationId).toBe(w.old.publicationId);
  });

  it('storage failing completely still returns a failure and leaves the active version', async () => {
    w.state.failPutStagingAfter = 1;
    w.assets.putFailure = 'error';
    await expectFailure('internal_error');
  });

  it('revocation during the update is passed up and nothing is activated', async () => {
    w.api.mediaUrlsFailure = new RevokedError();
    await expect(stagePublication(w.next, w.deps)).rejects.toBeInstanceOf(RevokedError);
    expectOldVersionIntact(w);
  });

  it('a URL rejection followed by a revoked device is treated as revocation', async () => {
    w.api.script.set(w.fresh1.asset.assetId, [{ kind: 'status', status: 401 }]);
    const realRequest = w.api.requestMediaUrls.bind(w.api);
    let calls = 0;
    w.api.requestMediaUrls = async (publicationId, assetIds) => {
      calls += 1;
      if (calls > 1) throw new RevokedError();
      return realRequest(publicationId, assetIds);
    };
    await expect(stagePublication(w.next, w.deps)).rejects.toBeInstanceOf(RevokedError);
    expectOldVersionIntact(w);
  });

  it('an abort (reset, shutdown) stops the update without activating', async () => {
    const realFetch = w.api.fetchMedia.bind(w.api);
    w.api.fetchMedia = async (url, range, signal) => {
      w.abort.abort();
      return realFetch(url, range, signal);
    };
    await expect(stagePublication(w.next, w.deps)).rejects.toBeInstanceOf(AbortedError);
    expectOldVersionIntact(w);
  });

  it('a download that gives up on a 429 hands its Retry-After to the sync loop (FCX-06)', async () => {
    w.api.mediaUrlsFailure = new PlayerFault('download_failed', 'injected: throttled', {
      status: 429,
      retryAfterMs: 600_000,
    });
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome).toMatchObject({ kind: 'failed', retryAfterMs: 600_000 });
    expectOldVersionIntact(w);
  });

  it('a download that gives up without a Retry-After hands none on', async () => {
    w.api.mediaUrlsFailure = new PlayerFault('network_error', 'injected: unreachable');
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome).toMatchObject({ kind: 'failed', retryAfterMs: null });
  });

  it('with no previous version, a failed first update leaves the player with nothing active', async () => {
    w.state.active = null;
    w.api.media.delete(w.fresh1.asset.assetId);
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome.kind).toBe('failed');
    expect(w.state.active).toBeNull();
  });
});

// The device's store takes a download as it arrives and checks it itself (PlayerAssetStore.receive):
// the player makes no blob of the file and hands none to put (board cards CMS-62 and CMS-59).
describe('stagePublication: a store that takes a download as it arrives (the device)', () => {
  let w: World;
  beforeEach(async () => {
    w = await world();
    w.assets.inParts = true;
    // A digest of the page's own would need the whole file: the store's check is the check.
    w.deps = {
      ...w.deps,
      digest: async () => {
        throw new Error('the player hashed a download the store checks itself');
      },
    };
  });

  it('writes each new asset to the store as it arrives, and hands put no blob', async () => {
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome).toEqual({ kind: 'activated', publicationId: w.next.publicationId });
    expect(w.assets.puts).toBe(0);
    // Two new assets: each written in order and finished; none abandoned.
    expect(w.assets.intakeCalls.filter((call) => call === 'finish')).toHaveLength(2);
    expect(w.assets.intakeCalls).not.toContain('abandon');
    expect(w.assets.intakeCalls).not.toContain('restart');
    const written = w.assets.intakeCalls
      .filter((call) => call.startsWith('write:'))
      .reduce((sum, call) => sum + Number(call.slice('write:'.length)), 0);
    expect(written).toBe(w.fresh1.asset.bytes + w.fresh2.asset.bytes);
    expect(await digestBlob(w.assets.blobs.get(w.fresh1.asset.sha256)!)).toBe(
      w.fresh1.asset.sha256,
    );
    expect(await digestBlob(w.assets.blobs.get(w.fresh2.asset.sha256)!)).toBe(
      w.fresh2.asset.sha256,
    );
    expect(w.assets.deleted).toEqual([w.oldOnly.asset.sha256]);
  });

  it('resumes an interrupted transfer into the same intake: what arrived stays written', async () => {
    w.api.script.set(w.fresh1.asset.assetId, [{ kind: 'break', after: 32 }]);
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome.kind).toBe('activated');
    expect(w.api.calls.fetchMedia.filter((c) => c.assetId === w.fresh1.asset.assetId)).toEqual([
      { assetId: w.fresh1.asset.assetId, rangeStart: null },
      { assetId: w.fresh1.asset.assetId, rangeStart: 32 },
    ]);
    expect(w.assets.intakeCalls).not.toContain('restart');
    expect(await digestBlob(w.assets.blobs.get(w.fresh1.asset.sha256)!)).toBe(
      w.fresh1.asset.sha256,
    );
  });

  it('starts the intake over when the server ignores the Range header', async () => {
    w.api.script.set(w.fresh1.asset.assetId, [
      { kind: 'break', after: 48 },
      { kind: 'ignore_range' },
    ]);
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome.kind).toBe('activated');
    expect(w.assets.intakeCalls.filter((call) => call === 'restart')).toHaveLength(1);
    expect(await digestBlob(w.assets.blobs.get(w.fresh1.asset.sha256)!)).toBe(
      w.fresh1.asset.sha256,
    );
  });

  async function expectFailure(code: string): Promise<void> {
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome.kind).toBe('failed');
    if (outcome.kind === 'failed') expect(outcome.error.code).toBe(code);
    expectOldVersionIntact(w);
    // The store was told to keep nothing of the download that failed.
    expect(w.assets.intakeCalls.at(-1)).toBe('abandon');
    expect(w.assets.blobs.has(w.fresh1.asset.sha256)).toBe(false);
  }

  it('the store refuses bytes of the wrong SHA-256: nothing is kept or activated', async () => {
    const corrupt = w.fresh1.data.slice();
    corrupt[10] = (corrupt[10]! + 1) % 256;
    w.api.script.set(w.fresh1.asset.assetId, [{ kind: 'bytes', data: corrupt }]);
    await expectFailure('integrity_mismatch');
  });

  it('a download truncated every time is abandoned', async () => {
    const short = w.fresh1.data.slice(0, 40);
    w.api.script.set(
      w.fresh1.asset.assetId,
      Array.from({ length: 10 }, () => ({ kind: 'bytes', data: short }) as const),
    );
    await expectFailure('size_mismatch');
    expect(w.assets.intakeCalls).not.toContain('finish');
  });

  it('the store runs out of space while it takes the bytes', async () => {
    w.assets.putFailure = 'quota';
    await expectFailure('quota_exceeded');
    expect(w.state.staging).toBeNull();
    // A failure of the store ends the download at once: no further attempt at the server.
    expect(w.api.calls.fetchMedia.filter((c) => c.assetId === w.fresh1.asset.assetId)).toHaveLength(
      1,
    );
  });

  it('the store fails for another reason while it takes the bytes', async () => {
    w.assets.putFailure = 'error';
    await expectFailure('storage_error');
  });

  it('an abort stops the update, and the store is told to keep nothing', async () => {
    const realFetch = w.api.fetchMedia.bind(w.api);
    w.api.fetchMedia = async (url, range, signal) => {
      w.abort.abort();
      return realFetch(url, range, signal);
    };
    await expect(stagePublication(w.next, w.deps)).rejects.toBeInstanceOf(AbortedError);
    expectOldVersionIntact(w);
    expect(w.assets.intakeCalls).toEqual(['abandon']);
  });
});

describe('stagePublication: a newer publication appears during the update', () => {
  it('does not activate the superseded one and hands back the newer manifest', async () => {
    const w = await world();
    const newer = makeManifest([w.shared.asset]);
    w.api.manifestResults = [{ kind: 'manifest', raw: newer }];
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome).toEqual({ kind: 'superseded', next: newer });
    expect(w.api.calls.fetchManifest).toEqual([w.next.publicationId]);
    expectOldVersionIntact(w);
    expect(w.state.staging).toBeNull();
  });

  it('moves on at once when the server stops issuing media URLs for it (HTTP 404)', async () => {
    const w = await world();
    const newer = makeManifest([w.shared.asset]);
    w.api.mediaUrlsFailure = new PlayerFault('network_error', 'injected: HTTP 404', {
      status: 404,
    });
    w.api.manifestResults = [{ kind: 'manifest', raw: newer }];
    const sleep = instantSleep();
    const outcome = await stagePublication(w.next, { ...w.deps, sleep });
    expect(outcome).toEqual({ kind: 'superseded', next: newer });
    // No retry and no backoff: one URL request, no download, no waiting.
    expect(w.api.calls.requestMediaUrls).toHaveLength(1);
    expect(w.api.calls.fetchMedia).toEqual([]);
    expect(sleep.delays).toEqual([]);
    expectOldVersionIntact(w);
    expect(w.state.staging).toBeNull();
  });

  it('reports a failure when media URLs are refused (404) and nothing newer exists', async () => {
    const w = await world();
    w.api.mediaUrlsFailure = new PlayerFault('network_error', 'injected: HTTP 404', {
      status: 404,
    });
    w.api.manifestResults = [{ kind: 'not_modified' }];
    const outcome = await stagePublication(w.next, w.deps);
    expect(outcome.kind).toBe('failed');
    if (outcome.kind === 'failed') expect(outcome.error.code).toBe('download_failed');
    expect(w.api.calls.requestMediaUrls).toHaveLength(1);
    expectOldVersionIntact(w);
  });

  it('activates when the server confirms it is still current, or cannot be asked', async () => {
    const confirmed = await world();
    confirmed.api.manifestResults = [{ kind: 'not_modified' }];
    expect((await stagePublication(confirmed.next, confirmed.deps)).kind).toBe('activated');

    const offline = await world();
    offline.api.manifestResults = [new PlayerFault('network_error', 'injected: offline')];
    expect((await stagePublication(offline.next, offline.deps)).kind).toBe('activated');

    const garbage = await world();
    garbage.api.manifestResults = [{ kind: 'manifest', raw: { schemaVersion: 1, nonsense: true } }];
    expect((await stagePublication(garbage.next, garbage.deps)).kind).toBe('activated');
  });
});

describe('collectGarbage', () => {
  it('[B18] never removes an asset of the active version, the staging version, or one on screen', async () => {
    const w = await world();
    const stray = await makeAsset(50);
    const onScreen = await makeAsset(51);
    w.assets.seed(stray);
    w.assets.seed(onScreen);
    w.assets.seed(w.fresh1);
    w.inUse.add(onScreen.asset.sha256);
    w.state.staging = {
      manifest: w.next,
      phase: 'downloading',
      assetsDone: 1,
      assetsTotal: 3,
      startedAt: '2026-11-14T02:00:00.000Z',
    };
    const result = await collectGarbage(w.deps);
    expect(result.removed).toEqual([stray.asset.sha256]);
    for (const kept of [w.shared, w.oldOnly, w.fresh1, onScreen]) {
      expect(w.assets.blobs.has(kept.asset.sha256)).toBe(true);
    }
  });

  it('removes nothing when the state cannot be read', async () => {
    const w = await world();
    w.assets.seed(await makeAsset(60));
    w.state.failing.add('getActive');
    await expect(collectGarbage(w.deps)).rejects.toThrow();
    expect(w.assets.deleted).toEqual([]);
  });

  it('removes everything unreferenced when nothing is active or staging', async () => {
    const w = await world();
    w.state.active = null;
    const result = await collectGarbage(w.deps);
    expect(result.removed.sort()).toEqual([w.shared.asset.sha256, w.oldOnly.asset.sha256].sort());
  });
});

// docs/licence-email-phase-design.md section 6.7: the player keeps the customer's files while it
// shows "Screen paused", so that its content is back with no download when the hold ends.
describe('the files during a hold', () => {
  /** A holding manifest with an id as apps/api/src/holding.ts makes it: version 8. */
  const holding = (w: World, publicationId = '9c1f0b7e-52d4-8a36-b0c8-6e7f1a2b3c4d'): Manifest => ({
    ...holdingManifest({
      id: w.old.displayId,
      canvas: w.old.canvas,
      contentRect: null,
      rotation: 0,
      workingHours: null,
      timeZone: 'Australia/Sydney',
    }),
    publicationId,
  });

  /** The hold has begun: the holding manifest is active in place of the screen's own. */
  async function held(): Promise<World> {
    const w = await world();
    expect((await stagePublication(holding(w), w.deps)).kind).toBe('activated');
    return w;
  }

  const files = (w: World): string[] => [...w.assets.blobs.keys()].sort();
  const hashes = (...assets: TestAsset[]): string[] => assets.map((a) => a.asset.sha256).sort();

  it('removes the old files when a new publication does not fit, and the next try activates it', async () => {
    const w = await held();
    expect(files(w)).toEqual(hashes(w.shared, w.oldOnly));

    // Changed during the hold: it needs 180 bytes more, and 172 are free. Without `oldOnly` it fits.
    w.assets.quota = 300;
    const first = await stagePublication(w.next, w.deps);
    expect(first).toMatchObject({ kind: 'failed', error: { code: 'quota_exceeded' } });
    expect(files(w)).toEqual(hashes(w.shared));

    expect((await stagePublication(w.next, w.deps)).kind).toBe('activated');
    expect(files(w)).toEqual(hashes(w.shared, w.fresh1, w.fresh2));
  });

  it('removes the old files even when the full disk refuses the write that forgets the update', async () => {
    const w = await held();
    w.assets.quota = 300;
    w.state.failing.add('clearStaging');
    expect((await stagePublication(w.next, w.deps)).kind).toBe('failed');
    expect(files(w)).toEqual(hashes(w.shared));
  });

  it('keeps every file when it is another holding screen that does not fit', async () => {
    const w = await held();
    // It has no files: what does not fit is the small write that makes it active.
    w.state.activate = async () => {
      throw new DOMException('injected: full', 'QuotaExceededError');
    };
    const turned = holding(w, '1d7a4e20-8b3c-8f59-9e61-0a4b5c6d7e8f');
    expect(await stagePublication(turned, w.deps)).toMatchObject({
      kind: 'failed',
      error: { code: 'quota_exceeded' },
    });
    expect(files(w)).toEqual(hashes(w.shared, w.oldOnly));
  });

  it('removes the old files when the write fails with another error than a full disk, and keeps the update', async () => {
    const w = await held();
    w.assets.putFailure = 'error';
    expect(await stagePublication(w.next, w.deps)).toMatchObject({
      kind: 'failed',
      error: { code: 'storage_error' },
    });
    expect(files(w)).toEqual(hashes(w.shared));
    expect(w.state.staging).toMatchObject({ manifest: w.next, phase: 'failed' });

    w.assets.putFailure = null;
    expect((await stagePublication(w.next, w.deps)).kind).toBe('activated');
    expect(files(w)).toEqual(hashes(w.shared, w.fresh1, w.fresh2));
  });

  it('removes the files of an earlier failed update that the full disk still has on record', async () => {
    const w = await held();
    w.probeFailure = new PlayerFault('decode_failed', 'injected: cannot decode', {
      assetId: w.fresh1.asset.assetId,
    });
    expect((await stagePublication(w.next, w.deps)).kind).toBe('failed');
    expect(w.state.staging?.manifest).toEqual(w.next);

    // Another publication follows, and nothing can be written any more.
    w.state.putStaging = async () => {
      throw new DOMException('injected: full', 'QuotaExceededError');
    };
    w.state.failing.add('clearStaging');
    const other = makeManifest([w.shared.asset]);
    expect((await stagePublication(other, w.deps)).kind).toBe('failed');
    expect(files(w)).toEqual(hashes(w.shared));
  });

  it('removes the old files even when the failed update cannot be recorded either', async () => {
    const w = await held();
    w.assets.put = async () => {
      w.state.failing.add('putStaging');
      throw new PlayerFault('storage_error', 'injected: write failed');
    };
    expect((await stagePublication(w.next, w.deps)).kind).toBe('failed');
    expect(files(w)).toEqual(hashes(w.shared));
  });

  it('keeps the old files when the store is away, and when it only fails outside a hold', async () => {
    const w = await held();
    w.assets.put = async () => {
      throw new PlayerFault('storage_error', 'injected: restarting', { storeAway: true });
    };
    expect((await stagePublication(w.next, w.deps)).kind).toBe('failed');
    expect(files(w)).toEqual(hashes(w.shared, w.oldOnly));

    const playing = await world();
    const stray = await makeAsset(70);
    playing.assets.seed(stray);
    playing.assets.putFailure = 'error';
    expect((await stagePublication(playing.next, playing.deps)).kind).toBe('failed');
    expect(files(playing)).toEqual(hashes(playing.shared, playing.oldOnly, stray));
  });

  it('forgets a publication that can never fit when a smaller one follows it', async () => {
    const w = await held();
    w.assets.quota = 150;
    const tooBig = w.next; // 244 bytes in all: 64 of them the shared file's
    for (const _try of [1, 2]) {
      const outcome = await stagePublication(tooBig, w.deps);
      expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'quota_exceeded' } });
      // Its own file stays: no try downloads again what an earlier one had.
      expect(files(w)).toEqual(hashes(w.shared));
    }
    // 100 bytes, with 86 free until the shared file goes.
    const smaller = makeManifest([w.fresh1.asset]);
    expect((await stagePublication(smaller, w.deps)).kind).toBe('failed');
    expect(files(w)).toEqual([]);
    expect((await stagePublication(smaller, w.deps)).kind).toBe('activated');
    expect(files(w)).toEqual(hashes(w.fresh1));
  });

  it('brings the same content back with no request for media, as often as the screen is held', async () => {
    const w = await held();
    // Each time the screen is changed during the hold, so another holding screen follows.
    for (const again of [
      '1d7a4e20-8b3c-8f59-9e61-0a4b5c6d7e8f',
      '5b0c9d8e-7f6a-8b1c-a2d3-e4f506172839',
    ]) {
      // As the renderer asks when it has let go of the own content.
      expect((await collectGarbage(w.deps)).removed).toEqual([]);
      expect((await stagePublication(holding(w, again), w.deps)).kind).toBe('activated');
      expect(files(w)).toEqual(hashes(w.shared, w.oldOnly));

      expect((await stagePublication(w.old, w.deps)).kind).toBe('activated');
      expect(w.state.active?.manifest).toEqual(w.old);
      expect((await stagePublication(holding(w), w.deps)).kind).toBe('activated');
    }
    expect(w.api.calls.requestMediaUrls).toEqual([]);
    expect(w.api.calls.fetchMedia).toEqual([]);
  });

  it('downloads only what is new when the content changed, and then removes the old', async () => {
    const w = await held();
    expect((await stagePublication(w.next, w.deps)).kind).toBe('activated');
    expect(w.api.calls.requestMediaUrls).toEqual([
      [w.fresh1.asset.assetId, w.fresh2.asset.assetId],
    ]);
    expect(files(w)).toEqual(hashes(w.shared, w.fresh1, w.fresh2));
  });

  it('downloads everything when an earlier player release had removed the files', async () => {
    const w = await held();
    w.assets.blobs.clear();
    expect((await stagePublication(w.old, w.deps)).kind).toBe('activated');
    expect(w.api.calls.fetchMedia.map((c) => c.assetId)).toEqual([
      w.shared.asset.assetId,
      w.oldOnly.asset.assetId,
    ]);
    expect(files(w)).toEqual(hashes(w.shared, w.oldOnly));
  });

  /** A fault of the bytes on the disk: the length is right, and nothing can draw them. */
  function damage(w: World, asset: TestAsset): void {
    const bytes = asset.data.slice();
    bytes[0] = (bytes[0]! + 1) % 256;
    w.assets.blobs.set(asset.asset.sha256, new Blob([bytes], { type: asset.asset.mediaType }));
  }

  /** As the browser: bytes that are not the file's do not decode. */
  const decodes = (w: World): StagingDeps => ({
    ...w.deps,
    probe: async (asset) => {
      const stored = w.assets.blobs.get(asset.sha256)!;
      if ((await digestBlob(stored)) === asset.sha256) return;
      throw new PlayerFault('decode_failed', 'injected: damaged', { assetId: asset.assetId });
    },
  });

  it('downloads a kept file again that was damaged during the hold, and only that one', async () => {
    const w = await held();
    damage(w, w.oldOnly);
    const deps = decodes(w);
    expect(await stagePublication(w.old, deps)).toMatchObject({
      kind: 'failed',
      error: { code: 'decode_failed', assetId: w.oldOnly.asset.assetId },
    });
    expect((await stagePublication(w.old, deps)).kind).toBe('activated');
    expect(w.api.calls.fetchMedia.map((c) => c.assetId)).toEqual([w.oldOnly.asset.assetId]);
  });

  it('downloads a kept map again that was damaged during the hold', async () => {
    const w = await world();
    const yard = await makeMap();
    w.api.media.set(yard.map.assetId, yard.data);
    const withMap = makeManifestV7([w.fresh1.asset, makeWayfindingItem(yard.map)]);
    expect((await stagePublication(withMap, w.deps)).kind).toBe('activated');
    expect((await stagePublication(holding(w), w.deps)).kind).toBe('activated');
    expect(files(w)).toContain(yard.map.sha256);

    const bytes = yard.data.slice();
    bytes[0] = (bytes[0]! + 1) % 256;
    w.assets.blobs.set(yard.map.sha256, new Blob([bytes], { type: 'application/json' }));
    w.api.calls.fetchMedia.length = 0;
    expect((await stagePublication(withMap, w.deps)).kind).toBe('failed');
    expect((await stagePublication(withMap, w.deps)).kind).toBe('activated');
    expect(w.api.calls.fetchMedia.map((c) => c.assetId)).toEqual([yard.map.assetId]);
  });

  it('keeps a map, and every other file, when the store is away while the map is read', async () => {
    const w = await world();
    const yard = await makeMap();
    w.api.media.set(yard.map.assetId, yard.data);
    const withMap = makeManifestV7([w.fresh1.asset, makeWayfindingItem(yard.map)]);
    expect((await stagePublication(withMap, w.deps)).kind).toBe('activated');
    expect((await stagePublication(holding(w), w.deps)).kind).toBe('activated');
    const before = files(w);
    expect(before).toContain(yard.map.sha256);

    const realRead = w.assets.getBytes.bind(w.assets);
    w.assets.getBytes = async () => {
      throw new PlayerFault('storage_error', 'injected: restarting', { storeAway: true });
    };
    w.api.calls.fetchMedia.length = 0;
    expect((await stagePublication(withMap, w.deps)).kind).toBe('failed');
    expect(files(w)).toEqual(before);
    w.assets.getBytes = realRead;
    expect((await stagePublication(withMap, w.deps)).kind).toBe('activated');
    expect(w.api.calls.fetchMedia).toEqual([]);
  });

  it('downloads a file again that is damaged once more in a later hold of the same page run', async () => {
    const w = await held();
    const deps = decodes(w);
    damage(w, w.oldOnly);
    expect((await stagePublication(w.old, deps)).kind).toBe('failed');
    expect((await stagePublication(w.old, deps)).kind).toBe('activated');

    expect((await stagePublication(holding(w), deps)).kind).toBe('activated');
    damage(w, w.oldOnly);
    expect((await stagePublication(w.old, deps)).kind).toBe('failed');
    expect((await stagePublication(w.old, deps)).kind).toBe('activated');
    expect(w.api.calls.fetchMedia.map((c) => c.assetId)).toEqual([
      w.oldOnly.asset.assetId,
      w.oldOnly.asset.assetId,
    ]);
  });

  it('does not start again with a file that cannot play when another holding screen follows', async () => {
    const w = await held();
    w.probeFailure = new PlayerFault('unsupported_media', 'injected: codec', {
      assetId: w.oldOnly.asset.assetId,
    });
    for (const again of [
      '1d7a4e20-8b3c-8f59-9e61-0a4b5c6d7e8f',
      '5b0c9d8e-7f6a-8b1c-a2d3-e4f506172839',
    ]) {
      expect((await stagePublication(w.old, w.deps)).kind).toBe('failed');
      expect((await stagePublication(w.old, w.deps)).kind).toBe('failed');
      expect((await stagePublication(holding(w, again), w.deps)).kind).toBe('activated');
    }
    expect(w.api.calls.fetchMedia.map((c) => c.assetId)).toEqual([w.oldOnly.asset.assetId]);
  });

  it('keeps a damaged file that comes on screen while the store is asked about it', async () => {
    const w = await held();
    damage(w, w.oldOnly);
    const deps = decodes(w);
    const realHas = w.assets.has.bind(w.assets);
    const outcome = await stagePublication(w.old, {
      ...deps,
      probe: async (asset, url) => {
        w.assets.has = async (sha, bytes) => {
          w.inUse.add(sha);
          return realHas(sha, bytes);
        };
        await deps.probe(asset, url);
      },
    });
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'decode_failed' } });
    expect(w.assets.deleted).toEqual([]);
  });

  it('downloads a kept file again that the store cannot read any more', async () => {
    const w = await held();
    const damaged = w.assets.blobs.get(w.oldOnly.asset.sha256);
    const realOpen = w.assets.openUrl.bind(w.assets);
    w.assets.openUrl = async (sha) => {
      if (w.assets.blobs.get(sha) === damaged) throw new TypeError('injected: cannot read');
      return realOpen(sha);
    };
    expect((await stagePublication(w.old, w.deps)).kind).toBe('failed');
    expect((await stagePublication(w.old, w.deps)).kind).toBe('activated');
    expect(w.api.calls.fetchMedia.map((c) => c.assetId)).toEqual([w.oldOnly.asset.assetId]);
  });

  it('downloads a kept file that this player cannot play once more, not at every try', async () => {
    const w = await held();
    w.probeFailure = new PlayerFault('unsupported_media', 'injected: codec', {
      assetId: w.oldOnly.asset.assetId,
    });
    for (const _try of [1, 2, 3, 4]) {
      expect((await stagePublication(w.old, w.deps)).kind).toBe('failed');
    }
    expect(w.api.calls.fetchMedia.map((c) => c.assetId)).toEqual([w.oldOnly.asset.assetId]);
  });

  it('keeps the files when it is the store that is away for a moment', async () => {
    const w = await held();
    const away = new PlayerFault('storage_error', 'injected: restarting', { storeAway: true });
    const realOpen = w.assets.openUrl.bind(w.assets);
    w.assets.openUrl = async () => {
      throw away;
    };
    expect((await stagePublication(w.old, w.deps)).kind).toBe('failed');

    // It goes while a video loads from it: the page only sees a video that does not play.
    w.assets.openUrl = realOpen;
    const realHas = w.assets.has.bind(w.assets);
    const outcome = await stagePublication(w.old, {
      ...w.deps,
      probe: async (asset) => {
        w.assets.has = async () => {
          throw away;
        };
        throw new PlayerFault('decode_failed', 'injected', { assetId: asset.assetId });
      },
    });
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'decode_failed' } });
    w.assets.has = realHas;

    expect(w.assets.deleted).toEqual([]);
    expect((await stagePublication(w.old, w.deps)).kind).toBe('activated');
    expect(w.api.calls.fetchMedia).toEqual([]);
  });

  it('keeps the files of the publication itself when the store answers too late', async () => {
    const w = await held();
    const realOpen = w.assets.openUrl.bind(w.assets);
    // The device's store reads the entry only: its faults say nothing about the bytes.
    w.assets.openUrl = async () => {
      throw new PlayerFault('storage_error', 'injected: no whole answer in time');
    };
    expect((await stagePublication(w.old, w.deps)).kind).toBe('failed');
    expect(w.assets.deleted).toEqual([]);
    w.assets.openUrl = realOpen;
    expect((await stagePublication(w.old, w.deps)).kind).toBe('activated');
    expect(w.api.calls.fetchMedia).toEqual([]);
  });

  it('leaves a file it has just downloaded, which does not decode, for the next try', async () => {
    const w = await held();
    w.probeFailure = new PlayerFault('decode_failed', 'injected: cannot decode', {
      assetId: w.fresh1.asset.assetId,
    });
    expect((await stagePublication(w.next, w.deps)).kind).toBe('failed');
    expect(files(w)).toEqual(hashes(w.shared, w.oldOnly, w.fresh1, w.fresh2));
  });

  it('leaves a file that does not decode where it is outside a hold, or while it is on screen', async () => {
    const playing = await world();
    damage(playing, playing.shared);
    expect((await stagePublication(playing.next, decodes(playing))).kind).toBe('failed');
    expect(playing.assets.deleted).toEqual([]);

    const paused = await held();
    damage(paused, paused.shared);
    paused.inUse.add(paused.shared.asset.sha256);
    expect((await stagePublication(paused.old, decodes(paused))).kind).toBe('failed');
    expect(paused.assets.deleted).toEqual([]);
  });
});

describe('[B18][B28.4] stagePublication: a map (manifest v7)', () => {
  let w: World;
  let yard: TestMap;
  let withMap: Manifest;
  beforeEach(async () => {
    w = await world();
    yard = await makeMap();
    w.api.media.set(yard.map.assetId, yard.data);
    withMap = makeManifestV7([w.fresh1.asset, makeWayfindingItem(yard.map)]);
  });

  /** Stages `manifest` and expects it to fail with `code`, the old version playing on. */
  async function expectMapRefused(manifest: Manifest, code: string): Promise<void> {
    const outcome = await stagePublication(manifest, w.deps);
    expect(outcome.kind).toBe('failed');
    if (outcome.kind === 'failed') {
      expect(outcome.error.code).toBe(code);
      expect(outcome.error.assetId).toBe(yard.map.assetId);
      // Reported as a bad media file is: by code and asset id, never by its address.
      expect(JSON.stringify(outcome.error)).not.toContain(API_ORIGIN);
      expect(JSON.stringify(outcome.error)).not.toContain('/player/media');
    }
    expectOldVersionIntact(w);
    expect(w.assets.blobs.has(yard.map.sha256)).toBe(false);
  }

  it('downloads the map by the media routes, checks it, keeps it and activates', async () => {
    const outcome = await stagePublication(withMap, w.deps);

    expect(outcome).toEqual({ kind: 'activated', publicationId: withMap.publicationId });
    expect(w.state.active?.manifest).toEqual(withMap);
    // One request for the addresses of every missing file of this publication, the map included.
    expect(w.api.calls.requestMediaUrls).toEqual([[w.fresh1.asset.assetId, yard.map.assetId]]);
    expect(w.api.calls.fetchMedia.map((c) => c.assetId)).toEqual([
      w.fresh1.asset.assetId,
      yard.map.assetId,
    ]);
    // Kept under its SHA-256, exactly the served bytes, typed as JSON.
    const stored = w.assets.blobs.get(yard.map.sha256);
    expect(stored?.type).toBe('application/json');
    expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(yard.data);
    // A map is no picture: the decode probe is for media files only.
    expect(w.probed).toEqual([w.fresh1.asset.assetId]);
  });

  it('counts the map in the room an update needs', async () => {
    // 128 bytes are used by the old version; the image needs 100 more and the map its own size.
    w.assets.quota = 128 + 100 + yard.map.bytes - 1;
    const outcome = await stagePublication(withMap, w.deps);
    expect(outcome.kind === 'failed' && outcome.error.code).toBe('quota_exceeded');
    expectOldVersionIntact(w);
    expect(w.api.calls.fetchMedia).toEqual([]);
    // With one byte more it fits.
    w.assets.quota += 1;
    expect((await stagePublication(withMap, w.deps)).kind).toBe('activated');
  });

  it('refuses a map whose bytes do not have its SHA-256', async () => {
    const other = yard.data.slice();
    other[10] = other[10] === 0x41 ? 0x42 : 0x41;
    w.api.script.set(yard.map.assetId, [{ kind: 'bytes', data: other }]);
    await expectMapRefused(withMap, 'integrity_mismatch');
  });

  it('refuses a map shorter than the manifest says, every time it is asked for', async () => {
    const short = yard.data.slice(0, yard.data.byteLength - 7);
    w.api.script.set(
      yard.map.assetId,
      Array.from({ length: 6 }, () => ({ kind: 'bytes' as const, data: short })),
    );
    await expectMapRefused(withMap, 'size_mismatch');
  });

  it('refuses a download that keeps breaking off', async () => {
    w.api.script.set(
      yard.map.assetId,
      Array.from({ length: 6 }, () => ({ kind: 'break' as const, after: 32 })),
    );
    await expectMapRefused(withMap, 'network_error');
  });

  it('stops a download that runs past the size the manifest says', async () => {
    const longer = new Uint8Array(yard.data.byteLength + 64);
    longer.set(yard.data);
    w.api.script.set(yard.map.assetId, [{ kind: 'bytes', data: longer }]);
    await expectMapRefused(withMap, 'size_mismatch');
  });

  it('refuses a map that is not JSON, and does not keep it', async () => {
    const notJson = await makeMapOfBytes(new TextEncoder().encode('{"format":2,'));
    w.api.media.set(notJson.map.assetId, notJson.data);
    yard = notJson;
    await expectMapRefused(
      makeManifestV7([w.fresh1.asset, makeWayfindingItem(notJson.map)]),
      'decode_failed',
    );
  });

  it('takes the whole document again when its route answers a resumed request with all of it', async () => {
    // The map's route has no ranges (Accept-Ranges: none): after a break, the next answer is a
    // 200 with every byte, which the player takes from the start.
    w.api.script.set(yard.map.assetId, [{ kind: 'break', after: 48 }, { kind: 'ignore_range' }]);
    const outcome = await stagePublication(withMap, w.deps);
    expect(outcome.kind).toBe('activated');
    expect(await digestBlob(w.assets.blobs.get(yard.map.sha256)!)).toBe(yard.map.sha256);
  });

  it('hands the map to a store that takes it in parts, as JSON, which checks it itself', async () => {
    w.assets.inParts = true;
    const outcome = await stagePublication(withMap, w.deps);
    expect(outcome.kind).toBe('activated');
    expect(w.assets.puts).toBe(0);
    expect(w.assets.blobs.get(yard.map.sha256)?.type).toBe('application/json');
  });

  it('removes the map with the publication that named it', async () => {
    await stagePublication(withMap, w.deps);
    expect(w.assets.blobs.has(yard.map.sha256)).toBe(true);
    const without = makeManifest([w.fresh1.asset]);
    expect((await stagePublication(without, w.deps)).kind).toBe('activated');
    expect(w.assets.blobs.has(yard.map.sha256)).toBe(false);
    expect(w.assets.deleted).toContain(yard.map.sha256);
  });

  it('keeps a map that is on screen until it is let go of', async () => {
    await stagePublication(withMap, w.deps);
    w.inUse.add(yard.map.sha256);
    await stagePublication(makeManifest([w.fresh1.asset]), w.deps);
    expect(w.assets.blobs.has(yard.map.sha256)).toBe(true);
  });
});
