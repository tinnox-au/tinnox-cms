// What a screen shows for a stored map (CMS-117, step 3.3): read back, checked again, prepared
// once per map, and the renderer's plain state for anything that cannot be shown.
import { beforeEach, describe, expect, it } from 'vitest';
import type { ManifestV7 } from '@tinnox/contracts';
import { makeAppItem, makeAsset, makeManifestV4, MemoryAssetStore } from './fakes.test-support.ts';
import { MapScreens, readStoredMap } from './maps.ts';
import { playableIndexes, scheduleOf } from './time-rules.ts';
import {
  inventedMapDocument,
  makeMap,
  makeMapOfBytes,
  makeWayfindingItem,
  type TestMap,
} from './maps.test-support.ts';

/** A store that counts its reads. */
class CountingStore extends MemoryAssetStore {
  reads = 0;
  override async getBytes(
    sha256: string,
    maxBytes: number,
  ): Promise<Uint8Array<ArrayBuffer> | null> {
    this.reads += 1;
    return super.getBytes(sha256, maxBytes);
  }
}

function keep(store: MemoryAssetStore, map: TestMap): void {
  store.blobs.set(map.map.sha256, new Blob([map.data], { type: 'application/json' }));
}

describe('MapScreens', () => {
  let store: CountingStore;
  let yard: TestMap;
  beforeEach(async () => {
    store = new CountingStore();
    yard = await makeMap();
    keep(store, yard);
  });

  it('shows the map at the item’s place, with its directory, from the stored bytes', async () => {
    const screen = await new MapScreens(store).screenFor(makeWayfindingItem(yard.map));
    expect(screen.ok).toBe(true);
    if (!screen.ok) return;
    expect(screen.view.here).toMatchObject({ ref: 'kiosk', name: 'Visitor kiosk' });
    expect(screen.view.levels.map((level) => level.name)).toEqual(['Ground']);
    // Every named place but the screen's own: the café under Food, then the gate under its kind.
    expect(screen.view.directory.map((row) => row.name)).toEqual(['Yard café', 'Front gate']);
    expect(screen.view.code).toBeNull();
  });

  it('reads and prepares a map once, however many turns, zones and items show it', async () => {
    const screens = new MapScreens(store);
    const item = makeWayfindingItem(yard.map);
    const first = await screens.screenFor(item);
    // The same item at every turn, and another item of another app with the same settings.
    for (let turn = 0; turn < 5; turn += 1) expect(await screens.screenFor(item)).toBe(first);
    expect(await screens.screenFor({ ...item, appId: crypto.randomUUID() })).toBe(first);
    expect(store.reads).toBe(1);
  });

  it('shows the same screen for a map that takes touch: this player reads the object and ignores it', async () => {
    const screens = new MapScreens(store);
    const item = makeWayfindingItem(yard.map);
    const resting = await screens.screenFor(item);
    const touch = { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: 800 };
    expect(await screens.screenFor({ ...item, touch })).toBe(resting);
    // And when it is the first to be worked out.
    expect(await new MapScreens(store).screenFor({ ...item, touch })).toEqual(resting);
  });

  it('makes a map ready for touch once, for its idle time, with the same resting view', async () => {
    const screens = new MapScreens(store);
    const item = makeWayfindingItem(yard.map);
    const resting = await screens.screenFor(item);
    const kiosk = await screens.kioskFor(item, 60);
    expect(kiosk.ok && { ok: true, view: kiosk.kiosk.screen }).toEqual(resting);
    expect(await screens.kioskFor({ ...item, appId: crypto.randomUUID() }, 60)).toBe(kiosk);
    expect(store.reads).toBe(2);
    expect(await screens.kioskFor(item, 90)).not.toBe(kiosk);
  });

  it('gives no kiosk for a map that cannot be read, and asks again at the next turn', async () => {
    store.blobs.clear();
    const screens = new MapScreens(store);
    const item = makeWayfindingItem(yard.map);
    expect(await screens.kioskFor(item, 60)).toEqual({ ok: false, reason: 'failed' });
    keep(store, yard);
    expect((await screens.kioskFor(item, 60)).ok).toBe(true);
  });

  it('prepares again for other settings of the same map', async () => {
    const screens = new MapScreens(store);
    const north = await screens.screenFor(makeWayfindingItem(yard.map));
    const east = await screens.screenFor(makeWayfindingItem(yard.map, { facingDegrees: 90 }));
    expect(north.ok && north.view.facingDegrees).toBe(0);
    expect(east.ok && east.view.facingDegrees).toBe(90);
    expect(store.reads).toBe(2);
  });

  it('draws the plain state for a document the checker refuses, and keeps that answer', async () => {
    const notAMap = await makeMap({ format: 2, levels: 'no' });
    keep(store, notAMap);
    const screens = new MapScreens(store);
    const item = makeWayfindingItem(notAMap.map);
    expect(await screens.screenFor(item)).toEqual({ ok: false, reason: 'map_refused' });
    await screens.screenFor(item);
    expect(store.reads).toBe(1);
  });

  it('draws the plain state for a place the map does not have', async () => {
    const screen = await new MapScreens(store).screenFor(
      makeWayfindingItem(yard.map, { hereRef: 'loading-dock' }),
    );
    expect(screen).toEqual({ ok: false, reason: 'here_unknown' });
  });

  it('draws the plain state for a document with a hidden feature: a screen is given the public part', async () => {
    const document = inventedMapDocument() as { places: { features: unknown[] } };
    document.places.features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [135.0001, -30.00001] },
      properties: {
        ref: 'plant',
        level: 'ground',
        kind: 'room',
        name: 'Plant room',
        code: null,
        audience: 'hidden',
      },
    });
    const withHidden = await makeMap(document);
    keep(store, withHidden);
    const screen = await new MapScreens(store).screenFor(makeWayfindingItem(withHidden.map));
    expect(screen).toEqual({ ok: false, reason: 'not_public' });
  });

  it('[B28.4] draws the plain state for a stored file that changed, and reads it again at the next turn', async () => {
    // Still JSON, still a map the screen could show and of the same size: only its hash tells.
    const text = new TextDecoder().decode(yard.data);
    const changed = new TextEncoder().encode(text.replace('"Visitor kiosk"', '"Visitor kiosK"'));
    expect(changed).not.toEqual(yard.data);
    store.blobs.set(yard.map.sha256, new Blob([changed]));
    const screens = new MapScreens(store);
    const item = makeWayfindingItem(yard.map);
    expect(await screens.screenFor(item)).toEqual({ ok: false, reason: 'failed' });
    // Downloaded again by a later update: the next turn reads the good bytes.
    keep(store, yard);
    expect((await screens.screenFor(item)).ok).toBe(true);
    expect(store.reads).toBe(2);
  });

  it('draws the plain state for a map that is not in the store', async () => {
    store.blobs.clear();
    const screen = await new MapScreens(store).screenFor(makeWayfindingItem(yard.map));
    expect(screen).toEqual({ ok: false, reason: 'failed' });
  });

  it('lets go of the oldest prepared screen past eight, and prepares it again when it comes back', async () => {
    const screens = new MapScreens(store);
    const items = Array.from({ length: 9 }, (_, n) =>
      makeWayfindingItem(yard.map, { facingDegrees: n * 10 }),
    );
    for (const item of items) await screens.screenFor(item);
    expect(store.reads).toBe(9);
    await screens.screenFor(items[8]!);
    expect(store.reads).toBe(9);
    await screens.screenFor(items[0]!);
    expect(store.reads).toBe(10);
  });
});

describe('readStoredMap', () => {
  it('parses the stored bytes once their size and SHA-256 are the map’s', async () => {
    const store = new MemoryAssetStore();
    const yard = await makeMap();
    keep(store, yard);
    expect(await readStoredMap(store, yard.map)).toEqual(inventedMapDocument());
  });

  it.each([
    ['another size', (map: TestMap) => ({ ...map.map, bytes: map.map.bytes + 1 }), 'storage_error'],
    [
      'another SHA-256',
      (map: TestMap) => ({ ...map.map, sha256: 'ef'.repeat(32) }),
      'storage_error',
    ],
  ])('[B28.4] refuses a stored file of %s, before parsing it', async (_name, named, code) => {
    const store = new MemoryAssetStore();
    const yard = await makeMap();
    const file = named(yard);
    store.blobs.set(file.sha256, new Blob([yard.data]));
    await expect(readStoredMap(store, file)).rejects.toMatchObject({ code });
  });

  it('[B28.4] asks its store for no more than the map’s own size', async () => {
    const yard = await makeMap();
    const limits: number[] = [];
    await readStoredMap(
      {
        getBytes: (_sha256, maxBytes) => {
          limits.push(maxBytes);
          return Promise.resolve(yard.data);
        },
      },
      yard.map,
    );
    expect(limits).toEqual([yard.data.byteLength]);
  });

  it('refuses bytes that are not JSON as decode_failed', async () => {
    const store = new MemoryAssetStore();
    const broken = await makeMapOfBytes(new TextEncoder().encode('{"format":'));
    keep(store, broken);
    await expect(readStoredMap(store, broken.map)).rejects.toMatchObject({
      code: 'decode_failed',
    });
  });
});

describe('the time rules of a version 7 manifest', () => {
  it('follow its schedule: a map in an event’s playlist plays in the event, the default outside it', async () => {
    const image = (await makeAsset(1)).asset;
    const v4 = makeManifestV4(
      [{ items: [image] }, { items: [makeAppItem()] }],
      [
        {
          playlist: 1,
          days: [true, true, true, true, true, true, true],
          start: '09:00',
          end: '17:00',
        },
      ],
    );
    const { schemaVersion: _v, ...body } = v4;
    const yard = await makeMap();
    const v7: ManifestV7 = {
      ...body,
      schemaVersion: 7,
      assets: [v4.assets[0]!, makeWayfindingItem(yard.map)],
    };
    expect(scheduleOf(v7)).toBe(v7.schedule);
    // Melbourne is UTC+11 on 16 November 2026: 02:00Z is 13:00 there, 08:00Z is 19:00.
    expect(playableIndexes(v7, Date.parse('2026-11-16T02:00:00Z'))).toEqual([1]);
    expect(playableIndexes(v7, Date.parse('2026-11-16T08:00:00Z'))).toEqual([0]);
  });
});
