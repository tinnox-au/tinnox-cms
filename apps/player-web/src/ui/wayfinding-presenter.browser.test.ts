// A map and a directory as the presenter draws them in Chromium from a version 7 manifest
// (CMS-117 step 3.3; CMS-142): the map read from the store and drawn turned to its viewer with
// its directory, the plain state for a map that cannot be shown, and the Directory app with and
// without a map beside it, in one playlist and in two zones. Runs in the component project.
import {
  manifestZones,
  type Manifest,
  type ManifestItem,
  type WayfindingScreen,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { makeAsset, MemoryAssetStore } from '../core/fakes.test-support.ts';
import { MapScreens } from '../core/maps.ts';
import {
  makeDirectoryItem,
  makeMap,
  makeManifestV7,
  makeWayfindingItem,
  type TestMap,
} from '../core/maps.test-support.ts';
import { DomPresenter } from './presenter.ts';
import { DomStage } from './stage.ts';
import '../styles.css';

let cleanup: (() => void)[] = [];
afterEach(() => {
  for (const run of cleanup) run();
  cleanup = [];
  document.body.replaceChildren();
});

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

/**
 * A 960 by 540 stage with a presenter for each zone asked for, sharing one MapScreens. `change`
 * alters a screen that was worked out, before it is drawn.
 */
function page(zones = 1, change?: (view: WayfindingScreenView) => WayfindingScreenView) {
  const root = document.createElement('div');
  root.style.position = 'fixed';
  root.style.left = '0';
  root.style.top = '0';
  root.style.width = '960px';
  root.style.height = '540px';
  document.body.append(root);
  const stage = new DomStage(root);
  const store = new CountingStore();
  const screens = new MapScreens(store);
  const maps: Pick<MapScreens, 'screenFor' | 'kioskFor'> = {
    kioskFor: (item, idleSeconds) => screens.kioskFor(item, idleSeconds),
    screenFor: async (item): Promise<WayfindingScreen> => {
      const screen = await screens.screenFor(item);
      return screen.ok && change !== undefined ? { ok: true, view: change(screen.view) } : screen;
    },
  };
  const presenters = Array.from(
    { length: zones },
    (_, zone) =>
      new DomPresenter(
        stage,
        zone,
        (sha) => store.openUrl(sha),
        () => Date.now(),
        null,
        maps,
      ),
  );
  cleanup.push(() => {
    for (const presenter of presenters) presenter.clear();
    stage.dispose();
  });
  const abort = new AbortController();
  const show = (item: ManifestItem, manifest: Manifest, zone = 0) =>
    presenters[zone]!.show(item, manifest, abort.signal, 'cut');
  return { root, store, presenters, show };
}

const textOf = (element: Element | null): string => element?.textContent ?? '';

describe('a map in a version 7 manifest', () => {
  it('is drawn from the stored document: the map, "You are here", its level and its directory', async () => {
    const p = page();
    const yard = await makeMap();
    keep(p.store, yard);
    const item = makeWayfindingItem(yard.map);
    expect(await p.show(item, makeManifestV7([item]))).toEqual({ finished: null });

    const layer = p.root.querySelector('[data-testid="active-layer"]');
    expect(layer?.getAttribute('data-app-type')).toBe('wayfinding');
    expect(layer?.querySelector('svg')).not.toBeNull();
    const text = textOf(layer);
    expect(text).toContain('You are here');
    expect(text).toContain('Ground');
    expect(text).toContain('Yard café');
    expect(text).toContain('Front gate');
    expect(text).not.toContain('cannot be shown');
    // The map fills its zone's box.
    const box = layer!.getBoundingClientRect();
    expect([box.width, box.height]).toEqual([960, 540]);
  });

  it('is drawn the same with the touch object and without it', async () => {
    const yard = await makeMap();
    const item = makeWayfindingItem(yard.map);
    const drawn: string[] = [];
    for (const shown of [
      item,
      { ...item, touch: { idleSeconds: 60, panelDiagonalMm: null, panelLowerEdgeMm: null } },
    ]) {
      const p = page();
      keep(p.store, yard);
      expect(await p.show(shown, makeManifestV7([shown]))).toEqual({ finished: null });
      drawn.push(new XMLSerializer().serializeToString(p.root));
    }
    expect(drawn[0]).toContain('You are here');
    expect(drawn[1]).toBe(drawn[0]);
  });

  it('reads and works the map out once, however often its turn comes', async () => {
    const p = page();
    const yard = await makeMap();
    keep(p.store, yard);
    const item = makeWayfindingItem(yard.map);
    const manifest = makeManifestV7([item]);
    for (let turn = 0; turn < 3; turn += 1) await p.show(item, manifest);
    expect(p.store.reads).toBe(1);
  });

  it('draws the plain state for its time when the map cannot be shown, and goes on', async () => {
    const p = page();
    const notAMap = await makeMap({ format: 2, levels: [] });
    keep(p.store, notAMap);
    const item = makeWayfindingItem(notAMap.map);
    const image = (await makeAsset(1)).asset;
    // The map does not fail its turn: the loop times it as any item without an end of its own.
    // What shows stands in for the map, so no play record says the map was shown.
    expect(await p.show(item, makeManifestV7([item, image]))).toEqual({
      finished: null,
      substitute: true,
    });
    const layer = p.root.querySelector('[data-testid="active-layer"]');
    expect(textOf(layer)).toBe('This map cannot be shown.');
  });

  it('draws the plain state when the map is not in the store', async () => {
    const p = page();
    const yard = await makeMap();
    const item = makeWayfindingItem(yard.map);
    expect(await p.show(item, makeManifestV7([item]))).toEqual({
      finished: null,
      substitute: true,
    });
    expect(textOf(p.root.querySelector('[data-testid="active-layer"]'))).toBe(
      'This map cannot be shown.',
    );
  });

  // The map was read and worked out, and the drawing itself failed: the same stand-in.
  it.each([
    [
      'while it is built (a code too long for a QR code)',
      (view: WayfindingScreenView) => ({ ...view, code: 'A'.repeat(5000) }),
    ],
    [
      'while it is laid out',
      (view: WayfindingScreenView) =>
        Object.defineProperty({ ...view }, 'directory', {
          get: () => {
            throw new Error('a fault of the drawing');
          },
        }),
    ],
  ])('is a stand-in when the drawing fails %s', async (_when, change) => {
    const p = page(1, change);
    const yard = await makeMap();
    keep(p.store, yard);
    const item = makeWayfindingItem(yard.map);
    const shown = await p.show(item, makeManifestV7([item]));
    expect(textOf(p.root.querySelector('[data-testid="active-layer"]'))).toBe(
      'This map cannot be shown.',
    );
    expect(shown).toEqual({ finished: null, substitute: true });
  });

  it('keeps the map’s file from the garbage collector while it is on screen', async () => {
    const p = page();
    const yard = await makeMap();
    keep(p.store, yard);
    const item = makeWayfindingItem(yard.map);
    await p.show(item, makeManifestV7([item]));
    expect(p.presenters[0]!.inUse()).toEqual(new Set([yard.map.sha256]));
  });
});

describe('a Directory app in a version 7 manifest', () => {
  it('plays on its own', async () => {
    const p = page();
    const directory = makeDirectoryItem();
    expect(await p.show(directory, makeManifestV7([directory]))).toEqual({ finished: null });
    const layer = p.root.querySelector('[data-testid="active-layer"]');
    expect(layer?.getAttribute('data-app-type')).toBe('directory');
    expect(textOf(layer)).toContain('Reception');
  });

  it('plays after a map in the same playlist, and the map after it', async () => {
    const p = page();
    const yard = await makeMap();
    keep(p.store, yard);
    const map = makeWayfindingItem(yard.map);
    const directory = makeDirectoryItem();
    const manifest = makeManifestV7([map, directory]);
    await p.show(map, manifest);
    await p.show(directory, manifest);
    expect(textOf(p.root.querySelector('[data-testid="active-layer"]'))).toContain('Reception');
    await p.show(map, manifest);
    expect(textOf(p.root.querySelector('[data-testid="active-layer"]'))).toContain('Yard café');
    // Only what is on screen is in the document.
    expect(p.root.querySelectorAll('.layer')).toHaveLength(1);
  });

  it('plays in one zone while a map plays in the other', async () => {
    const p = page(2);
    const yard = await makeMap();
    keep(p.store, yard);
    const map = makeWayfindingItem(yard.map);
    const directory = makeDirectoryItem();
    const manifest = makeManifestV7([map, directory], {
      zones: [
        {
          rect: { x: 0, y: 0, width: 1280, height: 1080 },
          count: 1,
          transition: 'cut',
          shuffle: false,
        },
        {
          rect: { x: 1280, y: 0, width: 640, height: 1080 },
          count: 1,
          transition: 'cut',
          shuffle: false,
        },
      ],
    });
    const [mapZone, directoryZone] = manifestZones(manifest);
    await p.show(map, mapZone!, 0);
    await p.show(directory, directoryZone!, 1);
    const layers = [...p.root.querySelectorAll('[data-testid$="active-layer"]')];
    expect(layers.map((layer) => layer.getAttribute('data-app-type')).sort()).toEqual([
      'directory',
      'wayfinding',
    ]);
    const mapLayer = layers.find((layer) => layer.getAttribute('data-app-type') === 'wayfinding');
    expect(textOf(mapLayer ?? null)).toContain('Yard café');
    // The canvas is 1920 wide on a 960 stage: the map's zone is two thirds of it.
    expect(Math.round(mapLayer!.getBoundingClientRect().width)).toBe(640);
  });
});
