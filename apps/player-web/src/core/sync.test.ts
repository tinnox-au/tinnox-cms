import type { ManifestAppItem, PlayerError } from '@tinnox/contracts';
import { DEVICE_STORED_MANIFEST_VERSION } from '@tinnox/player-state';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlayerFault, RevokedError } from './errors.ts';
import {
  API_ORIGIN,
  digestBlob,
  DISPLAY_ID,
  EVERY_DAY,
  FakeDeviceApi,
  instantSleep,
  makeAsset,
  makeManifest,
  makeManifestV2,
  makeManifestV3,
  makeManifestV4,
  makeManifestV5,
  makeManifestV6,
  makeManifestV8,
  makeWebItem,
  makeAppItem,
  MemoryAssetStore,
  MemoryStateStore,
  REGISTRATION_ID,
  type TestAsset,
} from './fakes.test-support.ts';
import { MapScreens } from './maps.ts';
import {
  makeDirectoryItem,
  makeMap,
  makeManifestV7,
  makeWayfindingItem,
} from './maps.test-support.ts';
import { SyncLoop, syncCycle, type CycleResult, type SyncDeps } from './sync.ts';
import { sleep } from './timing.ts';

interface World {
  state: MemoryStateStore;
  assets: MemoryAssetStore;
  api: FakeDeviceApi;
  reported: PlayerError[];
  attempts: string[];
  deps: SyncDeps;
  a: TestAsset;
  b: TestAsset;
}

async function world(): Promise<World> {
  const state = new MemoryStateStore();
  const assets = new MemoryAssetStore();
  const api = new FakeDeviceApi();
  const reported: PlayerError[] = [];
  const attempts: string[] = [];
  const a = await makeAsset(1);
  const b = await makeAsset(2);
  api.serve(a);
  api.serve(b);
  return {
    state,
    assets,
    api,
    reported,
    attempts,
    a,
    b,
    deps: {
      registrationId: REGISTRATION_ID,
      displayId: DISPLAY_ID,
      apiOrigin: API_ORIGIN,
      state,
      assets,
      api,
      digest: digestBlob,
      probe: async () => undefined,
      inUse: () => new Set(),
      repaired: new Set(),
      clock: { now: () => Date.parse('2026-11-14T03:00:00.000Z') },
      sleep: instantSleep(),
      random: () => 0.5,
      signal: new AbortController().signal,
      report: (e) => reported.push(e),
      onAttempt: (id) => attempts.push(id),
    },
  };
}

describe('syncCycle', () => {
  let w: World;
  beforeEach(async () => {
    w = await world();
  });

  it('first publication: polls without If-None-Match, downloads and activates', async () => {
    const manifest = makeManifest([w.a.asset]);
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    const result = await syncCycle(w.deps);
    expect(result).toEqual({ kind: 'activated', publicationId: manifest.publicationId });
    expect(w.api.calls.fetchManifest[0]).toBeNull();
    expect(w.state.active?.manifest).toEqual(manifest);
    expect(w.reported).toEqual([]);
  });

  it('sends the active publication as If-None-Match and does nothing on 304', async () => {
    const manifest = makeManifest([w.a.asset]);
    w.assets.seed(w.a);
    w.state.active = { manifest, activatedAt: '2026-11-14T02:00:00.000Z' };
    w.api.manifestResults = [{ kind: 'not_modified' }];
    expect(await syncCycle(w.deps)).toEqual({ kind: 'up_to_date' });
    expect(w.api.calls.fetchManifest).toEqual([manifest.publicationId]);
    expect(w.api.calls.requestMediaUrls).toEqual([]);
  });

  it('keeps playing when nothing is published (204)', async () => {
    const manifest = makeManifest([w.a.asset]);
    w.state.active = { manifest, activatedAt: '2026-11-14T02:00:00.000Z' };
    w.api.manifestResults = [{ kind: 'none' }];
    expect(await syncCycle(w.deps)).toEqual({ kind: 'up_to_date' });
    expect(w.state.active.manifest).toEqual(manifest);
  });

  it('ignores a repeat of the publication that is already active (stale or uncached response)', async () => {
    const manifest = makeManifest([w.a.asset]);
    w.assets.seed(w.a);
    w.state.active = { manifest, activatedAt: '2026-11-14T02:00:00.000Z' };
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    expect(await syncCycle(w.deps)).toEqual({ kind: 'up_to_date' });
    expect(w.attempts).toEqual([]);
    expect(w.state.putStagingCalls).toBe(0);
  });

  it('downloads media that went missing from the cache, for the publication already active', async () => {
    // The browser evicted the media but kept the active version (FCX-02).
    const manifest = makeManifest([w.a.asset, w.b.asset]);
    w.assets.seed(w.a);
    w.state.active = { manifest, activatedAt: '2026-11-14T02:00:00.000Z' };
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    const result = await syncCycle(w.deps);
    expect(result).toEqual({
      kind: 'activated',
      publicationId: manifest.publicationId,
      repair: true,
    });
    // Asked without If-None-Match, so a 304 cannot hide the publication it needs. (The
    // second question is staging's usual "anything newer?" before it activates.)
    expect(w.api.calls.fetchManifest[0]).toBeNull();
    // Only the missing file is downloaded again.
    expect(w.api.calls.requestMediaUrls.flat()).toEqual([w.b.asset.assetId]);
    expect(await w.assets.has(w.b.asset.sha256, w.b.asset.bytes)).toBe(true);
    expect(w.state.active.manifest).toEqual(manifest);
  });

  it('repairs the cache from whatever the server now wants, when that is a newer publication', async () => {
    const old = makeManifest([w.a.asset]);
    const newer = makeManifest([w.b.asset]);
    w.state.active = { manifest: old, activatedAt: '2026-11-14T02:00:00.000Z' };
    w.api.manifestResults = [{ kind: 'manifest', raw: newer }];
    expect(await syncCycle(w.deps)).toEqual({
      kind: 'activated',
      publicationId: newer.publicationId,
    });
    expect(w.api.calls.fetchManifest[0]).toBeNull();
  });

  it('keeps asking with If-None-Match while every file of the active publication is cached', async () => {
    const manifest = makeManifest([w.a.asset, w.b.asset]);
    w.assets.seed(w.a);
    w.assets.seed(w.b);
    w.state.active = { manifest, activatedAt: '2026-11-14T02:00:00.000Z' };
    w.api.manifestResults = [{ kind: 'not_modified' }];
    expect(await syncCycle(w.deps)).toEqual({ kind: 'up_to_date' });
    expect(w.api.calls.fetchManifest).toEqual([manifest.publicationId]);
  });

  it('reports an unreachable server and changes nothing', async () => {
    const manifest = makeManifest([w.a.asset]);
    w.state.active = { manifest, activatedAt: '2026-11-14T02:00:00.000Z' };
    w.api.manifestResults = [new PlayerFault('network_error', 'manifest poll: server unreachable')];
    const result = await syncCycle(w.deps);
    expect(result.kind).toBe('unreachable');
    expect(w.reported.map((e) => e.code)).toEqual(['network_error']);
    expect(w.state.active.manifest).toEqual(manifest);
  });

  it.each([
    ['not an object', 'just text'],
    ['no schema version', { publicationId: 'x' }],
    ['missing assets', { schemaVersion: 1, publicationId: crypto.randomUUID() }],
    ['empty asset list', null],
    ['unknown extra field', undefined],
    ['bad hash', undefined],
    ['content rectangle outside the canvas', undefined],
  ])('rejects a malformed manifest (%s) and keeps the current version', async (name, raw) => {
    const current = makeManifest([w.a.asset]);
    w.state.active = { manifest: current, activatedAt: '2026-11-14T02:00:00.000Z' };
    const base = makeManifest([w.b.asset]);
    let body: unknown = raw;
    if (name === 'empty asset list') body = { ...base, assets: [] };
    if (name === 'unknown extra field') body = { ...base, script: 'alert(1)' };
    if (name === 'bad hash') body = { ...base, assets: [{ ...w.b.asset, sha256: 'ABC' }] };
    if (name === 'content rectangle outside the canvas') {
      body = { ...base, contentRect: { x: 1900, y: 0, width: 100, height: 100 } };
    }
    w.api.manifestResults = [{ kind: 'manifest', raw: body }];
    const result = await syncCycle(w.deps);
    expect(result.kind).toBe('update_failed');
    expect(w.reported.map((e) => e.code)).toEqual(['manifest_malformed']);
    expect(w.state.active.manifest).toEqual(current);
    expect(w.state.staging).toBeNull();
    expect(w.api.calls.requestMediaUrls).toEqual([]);
  });

  it('downloads and activates a v2 manifest', async () => {
    const manifest = makeManifestV2([w.a.asset], { transition: 'fade', rotation: 90 });
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    const result = await syncCycle(w.deps);
    expect(result).toEqual({ kind: 'activated', publicationId: manifest.publicationId });
    expect(w.state.active?.manifest).toEqual(manifest);
  });

  it('downloads and activates a v3 manifest with an app between media items', async () => {
    const manifest = makeManifestV3([w.a.asset, makeAppItem(), w.b.asset]);
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    const result = await syncCycle(w.deps);
    expect(result).toEqual({ kind: 'activated', publicationId: manifest.publicationId });
    expect(w.state.active?.manifest).toEqual(manifest);
    expect(w.api.calls.requestMediaUrls).toEqual([[w.a.asset.assetId, w.b.asset.assetId]]);
  });

  it('downloads and activates a v4 manifest with the media of every playlist', async () => {
    const manifest = makeManifestV4(
      [{ items: [w.a.asset] }, { items: [w.b.asset] }],
      [{ playlist: 1, days: EVERY_DAY, start: '09:00', end: '17:00' }],
    );
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    const result = await syncCycle(w.deps);
    expect(result).toEqual({ kind: 'activated', publicationId: manifest.publicationId });
    expect(w.state.active?.manifest).toEqual(manifest);
    expect(w.api.calls.requestMediaUrls).toEqual([[w.a.asset.assetId, w.b.asset.assetId]]);
  });

  it('downloads and activates a v5 manifest with the media of both zones', async () => {
    const manifest = makeManifestV5([
      { rect: { x: 0, y: 0, width: 1920, height: 918 }, items: [w.a.asset] },
      { rect: { x: 0, y: 918, width: 1920, height: 162 }, items: [makeAppItem(), w.b.asset] },
    ]);
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    const result = await syncCycle(w.deps);
    expect(result).toEqual({ kind: 'activated', publicationId: manifest.publicationId });
    expect(w.state.active?.manifest).toEqual(manifest);
    expect(w.api.calls.requestMediaUrls).toEqual([[w.a.asset.assetId, w.b.asset.assetId]]);
    expect(await w.assets.has(w.b.asset.sha256, w.b.asset.bytes)).toBe(true);
  });

  it('reports an unsupported manifest version separately', async () => {
    w.api.manifestResults = [
      { kind: 'manifest', raw: { ...makeManifestV3([w.a.asset]), schemaVersion: 10 } },
    ];
    const result = await syncCycle(w.deps);
    expect(result.kind).toBe('update_failed');
    expect(w.reported.map((e) => e.code)).toEqual(['manifest_unsupported_version']);
    expect(w.state.active).toBeNull();
  });

  it('takes a version 6 manifest: a web item is stored as published and its fallback image downloaded', async () => {
    const fallback = {
      assetId: w.b.asset.assetId,
      mediaType: 'image/png' as const,
      bytes: w.b.asset.bytes,
      sha256: w.b.asset.sha256,
      fit: 'contain' as const,
      width: 640,
      height: 360,
    };
    const manifest = makeManifestV6([w.a.asset, makeWebItem({ fallback }), makeWebItem()]);
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    expect(await syncCycle(w.deps)).toEqual({
      kind: 'activated',
      publicationId: manifest.publicationId,
    });
    expect(w.state.active?.manifest).toEqual(manifest);
    expect(w.api.calls.requestMediaUrls).toEqual([[w.a.asset.assetId, w.b.asset.assetId]]);
    expect(await w.assets.has(w.b.asset.sha256, w.b.asset.bytes)).toBe(true);
    expect(w.reported).toEqual([]);
  });

  it('takes a version 7 manifest: its map is downloaded and kept, and a directory app needs nothing', async () => {
    const yard = await makeMap();
    w.api.media.set(yard.map.assetId, yard.data);
    const manifest = makeManifestV7([w.a.asset, makeWayfindingItem(yard.map), makeDirectoryItem()]);
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    expect(await syncCycle(w.deps)).toEqual({
      kind: 'activated',
      publicationId: manifest.publicationId,
    });
    expect(w.state.active?.manifest).toEqual(manifest);
    expect(w.api.calls.requestMediaUrls).toEqual([[w.a.asset.assetId, yard.map.assetId]]);
    expect(await w.assets.has(yard.map.sha256, yard.map.bytes)).toBe(true);
    expect(w.reported).toEqual([]);
  });

  /** An event on its own dates in a version 8 manifest: the default playlist, and the event's. */
  const datedManifest = () =>
    makeManifestV8(
      [{ items: [w.a.asset] }, { items: [w.b.asset] }],
      [
        {
          playlist: 1,
          days: EVERY_DAY,
          start: '09:00',
          end: '17:00',
          startDate: '2026-12-01',
          endDate: null,
        },
      ],
    );

  it('takes a version 8 manifest: the dates of its events are stored as published, and the files of an event that has not begun are downloaded', async () => {
    const manifest = datedManifest();
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    expect(await syncCycle(w.deps)).toEqual({
      kind: 'activated',
      publicationId: manifest.publicationId,
    });
    expect(w.state.active?.manifest).toEqual(manifest);
    expect(await w.assets.has(w.b.asset.sha256, w.b.asset.bytes)).toBe(true);
    expect(w.reported).toEqual([]);
  });

  it('the device, whose supervisor stores no version 8 (stored-state level 3), refuses it as unsupported and keeps its content', async () => {
    const old = makeManifestV7([w.a.asset]);
    w.assets.seed(w.a);
    w.state.active = { manifest: old, activatedAt: '2026-11-14T02:00:00.000Z' };
    w.api.manifestResults = [{ kind: 'manifest', raw: datedManifest() }];
    const deps = { ...w.deps, manifestVersion: DEVICE_STORED_MANIFEST_VERSION } as const;
    expect((await syncCycle(deps)).kind).toBe('update_failed');
    expect(w.reported.map((e) => e.code)).toEqual(['manifest_unsupported_version']);
    expect(w.state.active.manifest).toEqual(old);
    expect(w.api.calls.requestMediaUrls).toEqual([]);
  });

  it('takes a text app with a size, weight and side (version 8) as published, and the device refuses it as unsupported', async () => {
    const styled: ManifestAppItem = {
      kind: 'app',
      appId: '7b0ee9d8-4f0c-4d1e-9a51-2f6d1c0a9e01',
      durationMs: 5000,
      content: {
        type: 'text',
        settings: {
          heading: 'Lift closed',
          body: 'Use lift 3',
          textColour: '#ffffff',
          backgroundColour: '#000000',
          textSize: 'small',
          textWeight: 'normal',
          textAlign: 'left',
        },
      },
    };
    const { schedule: _none, ...base } = makeManifestV8([{ items: [w.a.asset] }], []);
    const flat = { ...base, assets: [...base.assets, styled] };
    w.api.manifestResults = [{ kind: 'manifest', raw: flat }];
    expect(await syncCycle(w.deps)).toEqual({
      kind: 'activated',
      publicationId: flat.publicationId,
    });
    expect(w.state.active?.manifest).toEqual(flat);

    const next = { ...flat, publicationId: crypto.randomUUID() };
    w.api.manifestResults = [{ kind: 'manifest', raw: next }];
    const device = { ...w.deps, manifestVersion: DEVICE_STORED_MANIFEST_VERSION } as const;
    expect((await syncCycle(device)).kind).toBe('update_failed');
    expect(w.reported.map((e) => e.code)).toEqual(['manifest_unsupported_version']);
    expect(w.state.active?.manifest).toEqual(flat);
  });

  it('draws the kept map with the network gone, and does not download it again', async () => {
    const yard = await makeMap();
    w.api.media.set(yard.map.assetId, yard.data);
    const item = makeWayfindingItem(yard.map);
    const manifest = makeManifestV7([item]);
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    expect((await syncCycle(w.deps)).kind).toBe('activated');

    // The network goes: every call to the API now fails.
    w.api.manifestResults = [new PlayerFault('network_error', 'injected: offline')];
    w.api.mediaUrlsFailure = new PlayerFault('network_error', 'injected: offline');
    w.api.media.clear();
    expect((await syncCycle(w.deps)).kind).toBe('unreachable');
    expect(w.state.active?.manifest).toEqual(manifest);

    const screen = await new MapScreens(w.assets).screenFor(item);
    expect(screen.ok && screen.view.here.name).toBe('Visitor kiosk');
    expect(w.api.calls.fetchMedia.map((c) => c.assetId)).toEqual([yard.map.assetId]);
  });

  it('[B19.5] the device of the release that first reads stored-state level 3 (its supervisor still writes level 2) refuses version 7 as unsupported and keeps its content', async () => {
    const old = makeManifestV6([w.a.asset]);
    w.assets.seed(w.a);
    w.state.active = { manifest: old, activatedAt: '2026-11-14T02:00:00.000Z' };
    const yard = await makeMap();
    w.api.media.set(yard.map.assetId, yard.data);
    w.api.manifestResults = [
      { kind: 'manifest', raw: makeManifestV7([makeWayfindingItem(yard.map)]) },
    ];
    const result = await syncCycle({ ...w.deps, manifestVersion: 6 });
    expect(result.kind).toBe('update_failed');
    expect(w.reported.map((e) => e.code)).toEqual(['manifest_unsupported_version']);
    expect(w.state.active.manifest).toEqual(old);
    expect(w.api.calls.requestMediaUrls).toEqual([]);
  });

  it('[B19.5] a player whose platform stores fewer versions than its code reads (the device of 0.8.0, whose supervisor wrote level 1) refuses the newer one as unsupported and keeps its content', async () => {
    const manifest = makeManifestV6([w.a.asset, makeWebItem()]);
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    const result = await syncCycle({ ...w.deps, manifestVersion: 5 });
    expect(result.kind).toBe('update_failed');
    expect(w.reported.map((e) => e.code)).toEqual(['manifest_unsupported_version']);
    // The report says the version, never an item of the document.
    expect(JSON.stringify(w.reported)).not.toContain('pages.example.com');
    expect(w.state.active).toBeNull();
    expect(w.state.staging).toBeNull();
  });

  it("remembers the publication of a manifest it refuses, when the document's id can be read", async () => {
    const unsupported = { ...makeManifestV3([w.a.asset]), schemaVersion: 10 };
    const malformed = { ...makeManifest([w.b.asset]), script: 'alert(1)' };
    w.api.manifestResults = [
      { kind: 'manifest', raw: unsupported },
      { kind: 'manifest', raw: malformed },
    ];
    // The answer and the report stay as they were: no publication id in either.
    expect(await syncCycle(w.deps)).toMatchObject({ kind: 'update_failed', publicationId: null });
    expect(await syncCycle(w.deps)).toMatchObject({ kind: 'update_failed', publicationId: null });
    expect(w.reported.map((e) => [e.code, e.publicationId])).toEqual([
      ['manifest_unsupported_version', null],
      ['manifest_malformed', null],
    ]);
    expect(w.attempts).toEqual([unsupported.publicationId, malformed.publicationId]);
  });

  it.each([
    ['not an object', 'just text'],
    ['null', null],
    ['an array', [{ publicationId: crypto.randomUUID() }]],
    ['no publication id', { schemaVersion: 7 }],
    ['an id that is not a UUID', { schemaVersion: 7, publicationId: 'x' }],
    ['an id that is not a string', { schemaVersion: 7, publicationId: { id: 1 } }],
  ])('remembers nothing for a refused document without a usable id (%s)', async (_name, raw) => {
    w.api.manifestResults = [{ kind: 'manifest', raw }];
    expect((await syncCycle(w.deps)).kind).toBe('update_failed');
    expect(w.attempts).toEqual([]);
  });

  it('refuses a manifest addressed to another display', async () => {
    const foreign = makeManifest([w.a.asset], { displayId: crypto.randomUUID() });
    w.api.manifestResults = [{ kind: 'manifest', raw: foreign }];
    const result = await syncCycle(w.deps);
    expect(result.kind).toBe('update_failed');
    expect(w.reported[0]?.code).toBe('manifest_malformed');
    expect(w.state.active).toBeNull();
    expect(w.api.calls.requestMediaUrls).toEqual([]);
  });

  it('reports a failed update with its publication id and keeps the old version', async () => {
    const current = makeManifest([w.a.asset]);
    w.assets.seed(w.a);
    w.state.active = { manifest: current, activatedAt: '2026-11-14T02:00:00.000Z' };
    const next = makeManifest([w.b.asset]);
    w.api.media.delete(w.b.asset.assetId);
    w.api.manifestResults = [{ kind: 'manifest', raw: next }];
    const result = await syncCycle(w.deps);
    expect(result).toMatchObject({ kind: 'update_failed', publicationId: next.publicationId });
    expect(w.reported.map((e) => e.code)).toEqual(['download_failed']);
    expect(w.state.active.manifest).toEqual(current);
    expect(w.attempts).toEqual([next.publicationId]);
  });

  it('follows a publication that was superseded during the download and activates the newest', async () => {
    const first = makeManifest([w.a.asset]);
    const second = makeManifest([w.b.asset]);
    w.api.manifestResults = [
      { kind: 'manifest', raw: first }, // the poll
      { kind: 'manifest', raw: second }, // the check before activating `first`
      { kind: 'not_modified' }, // the check before activating `second`
    ];
    const result = await syncCycle(w.deps);
    expect(result).toEqual({ kind: 'activated', publicationId: second.publicationId });
    expect(w.attempts).toEqual([first.publicationId, second.publicationId]);
    expect(w.state.active?.manifest).toEqual(second);
    // The superseded publication's asset is not left behind.
    expect(w.assets.blobs.has(w.a.asset.sha256)).toBe(false);
  });

  it('gives up for this cycle when publications keep changing', async () => {
    const chain = [
      makeManifest([w.a.asset]),
      makeManifest([w.b.asset]),
      makeManifest([w.a.asset]),
      makeManifest([w.b.asset]),
    ];
    w.api.manifestResults = chain.map((raw) => ({ kind: 'manifest', raw }) as const);
    const result = await syncCycle(w.deps);
    expect(result.kind).toBe('update_failed');
    expect(w.state.active).toBeNull();
  });

  it('passes revocation up from the manifest poll', async () => {
    w.api.manifestResults = [new RevokedError()];
    await expect(syncCycle(w.deps)).rejects.toBeInstanceOf(RevokedError);
  });
});

describe('SyncLoop', () => {
  it('tells the app about every finished cycle, so resolved errors can be cleared', async () => {
    const w = await world();
    const manifest = makeManifest([w.a.asset]);
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }, { kind: 'not_modified' }];
    const abort = new AbortController();
    const settled: CycleResult[] = [];
    const activated: string[] = [];
    const done = new Promise<void>((resolve) => {
      const loop = new SyncLoop(
        { ...w.deps, signal: abort.signal },
        {
          onRevoked: () => undefined,
          onActivated: (id) => activated.push(id),
          onSettled: (result) => {
            settled.push(result);
            if (settled.length === 2) {
              abort.abort();
              resolve();
            }
          },
        },
      );
      loop.start();
    });
    await done;
    expect(activated).toEqual([manifest.publicationId]);
    expect(settled).toEqual([
      { kind: 'activated', publicationId: manifest.publicationId },
      { kind: 'up_to_date' },
    ]);
  });

  it.each([
    ['a new publication', false],
    ['a repair of the publication already active', true],
  ])('tells the app whether an activation is %s', async (_what, repair) => {
    const w = await world();
    const manifest = makeManifest([w.a.asset]);
    // Active with its file gone from the cache.
    if (repair) w.state.active = { manifest, activatedAt: '2026-11-14T02:00:00.000Z' };
    w.api.manifestResults = [{ kind: 'manifest', raw: manifest }];
    const abort = new AbortController();
    const activated = await new Promise((resolve) => {
      new SyncLoop(
        { ...w.deps, signal: abort.signal },
        {
          onRevoked: () => undefined,
          onActivated: (...args) => {
            abort.abort();
            resolve(args);
          },
        },
      ).start();
    });
    expect(activated).toEqual([manifest.publicationId, repair]);
  });
});

describe('SyncLoop.hintDesired', () => {
  it("an unsupported manifest's publication is remembered; a heartbeat hint for it does not wake the loop", async () => {
    const w = await world();
    const refused = { ...makeManifestV3([w.a.asset]), schemaVersion: 10 };
    w.api.defaultManifestResult = { kind: 'manifest', raw: refused };
    const abort = new AbortController();
    // The real sleep: after the refusal the loop waits out its update backoff (30 s or more).
    const loop = new SyncLoop(
      { ...w.deps, sleep, signal: abort.signal },
      { onRevoked: () => undefined, onActivated: () => undefined },
    );
    try {
      loop.start();
      await vi.waitFor(() => {
        expect(loop.status.lastResult).toBe('update_failed');
      });
      expect(w.api.calls.fetchManifest).toHaveLength(1);
      expect(loop.status.lastAttemptedPublicationId).toBe(refused.publicationId);

      // Every heartbeat answer names the refused publication again: the backoff is left alone.
      loop.hintDesired(refused.publicationId, null);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(w.api.calls.fetchManifest).toHaveLength(1);

      // Another publication is news: the loop looks at once.
      loop.hintDesired(crypto.randomUUID(), null);
      await vi.waitFor(() => {
        expect(w.api.calls.fetchManifest).toHaveLength(2);
      });
    } finally {
      abort.abort();
    }
  });
});
