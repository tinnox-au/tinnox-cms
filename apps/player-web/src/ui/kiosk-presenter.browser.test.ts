// A map that visitors use by touch, as the presenter mounts it in Chromium (CMS-118, step 4.2):
// where touch is on (docs/wayfinding-kiosk-design.md 6.3), the drawing kept from one turn to the
// next (6.4), and the endings from outside. With the engine, the driver and the drawing as they
// are; the clock, the panel's size and the device's answer are the test's.
import {
  manifestZones,
  type Manifest,
  type ManifestItem,
  type ManifestV7,
  type ManifestWayfindingItem,
} from '@tinnox/contracts';
import { renderWayfindingKiosk } from '@tinnox/app-render';
import { prepareWayfindingKioskV2 } from '@tinnox/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page as frame } from 'vitest/browser';
import { MemoryAssetStore } from '../core/fakes.test-support.ts';
import { KIOSK_CHANGE_GAP_MS, KioskDriver, KioskSessions } from '../core/kiosk.ts';
import { MapScreens } from '../core/maps.ts';
import {
  inventedMapDocument,
  makeDirectoryItem,
  makeManifestV7,
  makeMap,
  makeWayfindingItem,
} from '../core/maps.test-support.ts';
import { WebGate, type WebFeatures } from '../core/web.ts';
import { DomPresenter } from './presenter.ts';
import { DomStage } from './stage.ts';
import '../styles.css';

let cleanup: (() => void)[] = [];
afterEach(() => {
  for (const run of cleanup) run();
  cleanup = [];
  document.body.replaceChildren();
});

/** A 24 inch panel, upright, in its own pixels: a control is never under 44 of them. */
const PORTRAIT = { width: 1080, height: 1920 };
const TOUCH = { idleSeconds: 60, panelDiagonalMm: 610, panelLowerEdgeMm: null };

async function page(
  options: {
    zones?: number;
    size?: { width: number; height: number };
    features?: () => Promise<WebFeatures>;
  } = {},
) {
  const size = options.size ?? PORTRAIT;
  const root = document.createElement('div');
  for (const [name, value] of Object.entries({
    position: 'fixed',
    left: '0',
    top: '0',
    width: `${String(size.width)}px`,
    height: `${String(size.height)}px`,
  })) {
    root.style.setProperty(name, value);
  }
  document.body.append(root);
  // A touch is taken where the page shows something: all of the panel is in the window.
  await frame.viewport(size.width, size.height);
  const stage = new DomStage(root);
  const store = new MemoryAssetStore();
  const maps = new MapScreens(store);
  const sessions = new KioskSessions();
  const timers = new Set<() => void>();
  const faults: unknown[][] = [];
  let nowMs = 0;
  const presenters = Array.from(
    { length: options.zones ?? 1 },
    (_, zone) =>
      new DomPresenter(
        stage,
        zone,
        (sha) => store.openUrl(sha),
        () => Date.now(),
        {
          platform: {
            window: null,
            features:
              options.features ??
              (() => Promise.resolve({ window: false, frame: true, touch: true, sound: false })),
          },
          turns: null,
          gate: new WebGate({ hideWindow: null, onRelease: () => undefined }),
          timers: { sleep: () => Promise.resolve(), now: () => nowMs },
        },
        maps,
        {
          clock: {
            now: () => nowMs,
            every: (_ms, run) => {
              timers.add(run);
              return () => {
                timers.delete(run);
              };
            },
          },
          sessions,
          onFault: (...args: unknown[]) => {
            faults.push(args);
          },
          panel: () => size,
        },
      ),
  );
  cleanup.push(() => {
    for (const presenter of presenters) presenter.clear();
    stage.dispose();
  });
  const abort = new AbortController();
  const self = {
    root,
    presenters,
    sessions,
    timers,
    faults,
    abort,
    keep: async (document: unknown = inventedMapDocument()) => {
      const map = await makeMap(document);
      store.blobs.set(map.map.sha256, new Blob([map.data], { type: 'application/json' }));
      return map.map;
    },
    show: (item: ManifestItem, manifest: Manifest, zone = 0) =>
      presenters[zone]!.show(item, manifest, abort.signal, 'cut'),
    /** Seconds going by, with the timers that run. */
    wait: (seconds: number) => {
      for (let n = 0; n < seconds; n += 1) {
        nowMs += 1_000;
        for (const run of [...timers]) run();
      }
    },
    /** A finished press on what the page shows at the middle of `element`. */
    press: (element: Element | null | undefined) => {
      if (element === null || element === undefined) throw new Error('nothing to press');
      nowMs += 1_000;
      const at = element.getBoundingClientRect();
      const where = {
        clientX: at.x + at.width / 2,
        clientY: at.y + at.height / 2,
        pointerId: 1,
        button: 0,
        isPrimary: true,
        bubbles: true,
        cancelable: true,
        pointerType: 'touch',
      };
      const target = document.elementFromPoint(where.clientX, where.clientY) ?? document.body;
      target.dispatchEvent(new PointerEvent('pointerdown', where));
      target.dispatchEvent(new PointerEvent('pointerup', where));
    },
    /** The control or part of the drawing named `id`. */
    part: (id: string) => root.querySelector(`[data-kiosk="${id}"]`),
    /** The control that says `words`, or a key that says just that letter. */
    control: (words: string) =>
      [...root.querySelectorAll('button')].find(({ textContent }) =>
        words.length === 1 ? textContent === words : textContent.includes(words),
      ),
    get text() {
      return root.querySelector('[data-testid="active-layer"]')?.textContent ?? '';
    },
    get inSession() {
      return self.control('Done') !== undefined;
    },
    open: () => {
      self.press(root);
      expect(self.inSession).toBe(true);
    },
  };
  return self;
}

/** An upright manifest of these items: the canvas is the panel's shape. */
const upright = (items: readonly ManifestItem[], over: Partial<ManifestV7> = {}): ManifestV7 =>
  makeManifestV7(items, { canvas: { width: 1080, height: 1920 }, contentRect: null, ...over });

async function touchMap(
  p: Awaited<ReturnType<typeof page>>,
  over: Partial<ManifestWayfindingItem> = {},
) {
  const item = makeWayfindingItem(await p.keep(), { touch: TOUCH, ...over });
  return { item, manifest: upright([item]) };
}

describe('where touch is on (6.3)', () => {
  it('a touch on the map opens the search, and a place its route', async () => {
    const p = await page();
    const { item, manifest } = await touchMap(p);
    expect(await p.show(item, manifest)).toEqual({ finished: null });
    expect(p.text).toContain('You are here');
    expect(p.inSession).toBe(false);
    p.open();
    p.press(p.control('C'));
    p.press(p.control('Yard café'));
    expect(p.text).toContain('Avoid steps');
    p.press(p.control('Done'));
    expect(p.inSession).toBe(false);
    expect(p.timers.size).toBe(0);
  });

  const off: [
    string,
    (p: Awaited<ReturnType<typeof page>>) => Promise<[ManifestItem, Manifest]>,
  ][] = [
    [
      'the item has no touch',
      async (p) => {
        const { item, manifest } = await touchMap(p, { touch: undefined });
        return [item, manifest];
      },
    ],
    [
      'something else is in the playlist',
      async (p) => {
        const { item } = await touchMap(p);
        return [item, upright([item, makeDirectoryItem()])];
      },
    ],
    [
      'the panel’s size is not known',
      async (p) => {
        const { item, manifest } = await touchMap(p, {
          touch: { ...TOUCH, panelDiagonalMm: null },
        });
        return [item, manifest];
      },
    ],
    [
      'the panel is too small for the controls',
      async (p) => {
        const { item, manifest } = await touchMap(p, { touch: { ...TOUCH, panelDiagonalMm: 300 } });
        return [item, manifest];
      },
    ],
    [
      'the map’s zone is high on the panel, out of reach',
      async (p) => {
        const { item } = await touchMap(p, { touch: { ...TOUCH, panelDiagonalMm: 1400 } });
        const manifest = upright([item, makeDirectoryItem()], {
          zones: [
            {
              rect: { x: 0, y: 0, width: 1080, height: 960 },
              count: 1,
              transition: 'cut',
              shuffle: false,
            },
            {
              rect: { x: 0, y: 960, width: 1080, height: 960 },
              count: 1,
              transition: 'cut',
              shuffle: false,
            },
          ],
        });
        const view = manifestZones(manifest)[0]!;
        return [view.assets[0]!, view];
      },
    ],
    [
      'the map cannot be shown',
      async (p) => {
        const item = makeWayfindingItem(await p.keep({ format: 2 }), { touch: TOUCH });
        return [item, upright([item])];
      },
    ],
  ];
  it.each(off)('[B29.4] a touch does nothing when %s', async (_why, make) => {
    const p = await page();
    const [item, manifest] = await make(p);
    await p.show(item, manifest);
    p.press(p.root);
    expect(p.inSession).toBe(false);
    expect(p.part('root')).toBeNull();
  });

  it('[B29.4] is on for the map that is alone in its own playlist, not for one beside a playlist of one', async () => {
    const run = { transition: 'cut' as const, shuffle: false };
    const scheduled = (counts: readonly number[], items: readonly ManifestItem[]) =>
      upright(items, {
        schedule: { playlists: counts.map((count) => ({ ...run, count })), events: [] },
      });
    // A schedule whose default playlist is one directory; the map shares its playlist.
    const p = await page();
    const { item } = await touchMap(p);
    const mixed = scheduled([1, 2], [makeDirectoryItem(), item, makeDirectoryItem()]);
    await p.show(mixed.assets[1]!, mixed);
    p.press(p.root);
    expect(p.inSession).toBe(false);
    expect(p.control('Touch to find your way')).toBeUndefined();
    // The same schedule the other way round: the map is its playlist's only item.
    const alone = scheduled([2, 1], [makeDirectoryItem(), makeDirectoryItem(), item]);
    await p.show(alone.assets[2]!, alone);
    p.open();
  });

  it('is on in the lower zone of a layout, and a touch in the other zone does nothing', async () => {
    const p = await page({ zones: 2 });
    const { item } = await touchMap(p, { touch: { ...TOUCH, panelDiagonalMm: 1400 } });
    const half = (y: number) => ({
      rect: { x: 0, y, width: 1080, height: 960 },
      count: 1,
      transition: 'cut' as const,
      shuffle: false,
    });
    const directory = makeDirectoryItem();
    const [high, low] = manifestZones(upright([directory, item], { zones: [half(0), half(960)] }));
    await p.show(high!.assets[0]!, high!, 0);
    await p.show(low!.assets[0]!, low!, 1);
    const [other, map] = [
      p.root.querySelector('[data-testid="active-layer"]'),
      p.root.querySelector('[data-testid="zone-1-active-layer"]'),
    ];
    p.press(other);
    expect(p.inSession).toBe(false);
    p.press(map);
    expect(p.inSession).toBe(true);
    p.press(other);
    expect(p.inSession).toBe(true);
  });

  it.each([
    ['turns the screen round', { rotation: 180 as const }, 1],
    ['changes the canvas', { canvas: { width: 2160, height: 3840 } }, 2],
  ])(
    'is on in a later zone from its first turn after a push that %s, though that zone shows first',
    async (_what, change, scale) => {
      const p = await page({ zones: 2 });
      const { item } = await touchMap(p, { touch: { ...TOUCH, panelDiagonalMm: 1400 } });
      const directory = makeDirectoryItem();
      const layout = (over: Partial<ManifestV7>, by: number) => {
        const half = (y: number) => ({
          rect: { x: 0, y: y * by, width: 1080 * by, height: 960 * by },
          count: 1,
          transition: 'cut' as const,
          shuffle: false,
        });
        return manifestZones(upright([directory, item], { zones: [half(0), half(960)], ...over }));
      };
      const [high, low] = layout({}, 1);
      await p.show(high!.assets[0]!, high!, 0);
      await p.show(low!.assets[0]!, low!, 1);
      // The push reaches the map's zone before the main one: the canvas is still the old one.
      const [highNow, lowNow] = layout(change, scale);
      const later = p.show(lowNow!.assets[0]!, lowNow!, 1);
      await new Promise((resolve) => setTimeout(resolve, 100));
      await p.show(highNow!.assets[0]!, highNow!, 0);
      await later;
      p.press(p.root.querySelector('[data-testid="zone-1-active-layer"]'));
      expect(p.inSession).toBe(true);
    },
  );

  it('reads the panel’s height the way its viewer sees it, on a screen turned by the player', async () => {
    // An upright panel driven as a 1920 by 1080 window; the publication turns its canvas.
    for (const rotation of [90, 270] as const) {
      const p = await page({ size: { width: 1920, height: 1080 } });
      const { item } = await touchMap(p);
      await p.show(
        item,
        makeManifestV7([item], { canvas: { width: 1080, height: 1920 }, rotation }),
      );
      p.open();
      const controls = p.control('Z')!.getBoundingClientRect();
      // The controls are at the viewer's lower end: the window's left at 90, its right at 270.
      if (rotation === 90) expect(controls.right).toBeLessThan(960);
      else expect(controls.left).toBeGreaterThan(960);
    }
  });
});

describe('a device’s image (6.3, condition 3)', () => {
  it.each([false, null])('[B29.4] that answers %s takes no touch', async (touch) => {
    const p = await page({
      features: () => Promise.resolve({ window: false, frame: false, touch, sound: false }),
    });
    const { item, manifest } = await touchMap(p);
    await p.show(item, manifest);
    p.press(p.root);
    expect(p.inSession).toBe(false);
    expect(p.text).toContain('You are here');
  });

  it('takes touch from the turn after it has answered, and not before', async () => {
    let answer: ((features: WebFeatures) => void) | null = null;
    const answered = new Promise<WebFeatures>((resolve) => {
      answer = resolve;
    });
    const p = await page({ features: () => answered });
    const { item, manifest } = await touchMap(p);
    await p.show(item, manifest);
    p.press(p.root);
    expect(p.inSession).toBe(false);
    answer!({ window: false, frame: false, touch: true, sound: false });
    p.press(p.root);
    expect(p.inSession).toBe(false);
    await p.show(item, manifest);
    p.open();
  });
});

describe('a device that answers late', () => {
  it('keeps the session on its last answer, and takes a no when it comes', async () => {
    const yes: WebFeatures = { window: false, frame: false, touch: true, sound: false };
    let answer: () => Promise<WebFeatures> = () => Promise.resolve(yes);
    const p = await page({ features: () => answer() });
    const { item, manifest } = await touchMap(p);
    await p.show(item, manifest);
    p.open();
    p.press(p.control('F'));
    answer = () => new Promise(() => undefined);
    await p.show(item, manifest);
    expect(p.part('typed')?.textContent).toBe('F');
    answer = () => Promise.resolve({ ...yes, touch: false });
    await p.show(item, manifest);
    expect(p.inSession).toBe(false);
  });
});

describe('the pages of a list, by the engine and the drawing together', () => {
  /** The invented map with a place for each `[kind, category, name]` more, side by side. */
  function withPlaces(more: readonly (readonly [string, string | null, string])[]) {
    const document = inventedMapDocument() as {
      places: { features: { geometry: object; properties: Record<string, unknown> }[] };
    };
    const [gate] = document.places.features;
    more.forEach(([kind, category, name], n) => {
      const { category: _category, ...properties } = gate!.properties;
      document.places.features.push({
        ...gate!,
        geometry: { type: 'Point', coordinates: [135.00002 + n * 0.00001, -30.00001] },
        properties: {
          ...properties,
          ref: `more-${String(n)}`,
          kind,
          name,
          ...(category === null ? {} : { category }),
        },
      });
    });
    return document;
  }
  const rows = (p: Awaited<ReturnType<typeof page>>) =>
    [...p.root.querySelectorAll('[data-kiosk^="row-"], [data-kiosk="notice"]')].map(
      ({ textContent }) => textContent,
    );

  it.each([
    [
      'more places than are listed',
      withPlaces(
        Array.from({ length: 31 }, (_, n) => ['room', null, `Store ${String(n + 1)}`] as const),
      ),
      {},
      'S',
      30,
      'Keep typing to see fewer places.',
    ],
    [
      'no place, over the groups',
      withPlaces([
        ['shop', 'fashion', 'Coat hall'],
        ['room', 'health', 'Dentist'],
        ['toilet', null, 'Toilets'],
        ['first_aid', null, 'First aid'],
        ['room', null, 'Meeting room'],
        ['office', null, 'Office'],
        ['dock', null, 'Dock 1'],
      ]),
      { categories: ['fashion' as const, 'food' as const, 'health' as const] },
      'QQQQQ',
      9,
      'No place matches. Pick a group below.',
    ],
  ])(
    'go to the last row of %s, our sentence with them',
    async (_what, document, over, letters, listed, sentence) => {
      const p = await page();
      const item = makeWayfindingItem(await p.keep(document), { touch: TOUCH, ...over });
      await p.show(item, upright([item]));
      p.open();
      for (const letter of letters) p.press(p.control(letter));
      const seen = rows(p);
      for (let turns = 0; p.control('More') !== undefined; turns += 1) {
        expect(turns).toBeLessThan(20);
        p.press(p.control('More'));
        seen.push(...rows(p));
      }
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen).toHaveLength(listed + 1);
      expect(seen).toContain(sentence);
      // The last page says it is the last.
      const at = [...p.root.querySelectorAll('span')]
        .map(({ textContent }) => /^(\d+) of (\d+)$/.exec(textContent))
        .find((found) => found !== null);
      expect(at?.[1]).toBeDefined();
      expect(at?.[1]).toBe(at?.[2]);
    },
  );
});

describe('the turn (6.4)', () => {
  it('keeps the drawing, the session and its letters when the same map comes round', async () => {
    const p = await page();
    const { item, manifest } = await touchMap(p);
    await p.show(item, manifest);
    const layer = p.root.querySelector('[data-testid="active-layer"]');
    p.open();
    p.press(p.control('F'));
    expect(p.part('typed')?.textContent).toBe('F');
    expect(await p.show(item, manifest)).toEqual({ finished: null });
    // A publication of the same map, as another item of another version.
    const again = { ...item, appId: crypto.randomUUID() };
    expect(await p.show(again, upright([again]))).toEqual({ finished: null });
    expect(p.root.querySelector('[data-testid="active-layer"]')).toBe(layer);
    expect(p.root.querySelectorAll('.layer')).toHaveLength(1);
    expect(p.part('typed')?.textContent).toBe('F');
  });

  it.each([
    ['direction', { facingDegrees: 90 }],
    ['place', { hereRef: 'cafe' }],
    ['categories', { categories: ['food' as const] }],
    ['idle time', { touch: { ...TOUCH, idleSeconds: 90 } }],
    ['panel', { touch: { ...TOUCH, panelDiagonalMm: 620 } }],
    ['code', { code: `https://maps.example.com/#t=${'k'.repeat(43)}` }],
  ])('ends the session when a push changes the map’s %s', async (_what, change) => {
    const p = await page();
    const { item, manifest } = await touchMap(p);
    await p.show(item, manifest);
    p.open();
    const changed = { ...item, ...change };
    await p.show(changed, upright([changed]));
    expect(p.inSession).toBe(false);
    expect(p.timers.size).toBe(0);
    p.open();
  });

  it('ends the session when a push changes only the map’s place on the panel', async () => {
    const p = await page({ zones: 2 });
    const { item } = await touchMap(p, { touch: { ...TOUCH, panelDiagonalMm: 1000 } });
    const at = (y: number) => {
      const zone = { count: 1, transition: 'cut' as const, shuffle: false };
      const rect = (top: number, height: number) => ({ x: 0, y: top, width: 1080, height });
      return manifestZones(
        upright([makeDirectoryItem(), item], {
          zones: [
            { ...zone, rect: rect(0, y) },
            { ...zone, rect: rect(y, 900) },
          ],
        }),
      )[1]!;
    };
    await p.show(item, at(1_020), 1);
    p.press(p.root.querySelector('[data-testid="zone-1-active-layer"]'));
    expect(p.inSession).toBe(true);
    await p.show(item, at(1_020), 1);
    expect(p.inSession).toBe(true);
    await p.show(item, at(1_000), 1);
    expect(p.inSession).toBe(false);
    // Not because its new place takes no touch.
    p.press(p.root.querySelector('[data-testid="zone-1-active-layer"]'));
    expect(p.inSession).toBe(true);
  });

  it('ends the session when a push only turns the screen round', async () => {
    const p = await page();
    const { item, manifest } = await touchMap(p);
    await p.show(item, manifest);
    p.open();
    await p.show(item, upright([item], { rotation: 180 }));
    expect(p.inSession).toBe(false);
    expect(p.timers.size).toBe(0);
  });

  it('ends the session when a push changes only the canvas, which makes the map narrower', async () => {
    const p = await page();
    const { item, manifest } = await touchMap(p);
    await p.show(item, manifest);
    p.open();
    // As tall as before and no higher on the panel: nothing of the panel's own measures moves.
    await p.show(item, upright([item], { canvas: { width: 1000, height: 1920 } }));
    expect(p.inSession).toBe(false);
    expect(p.timers.size).toBe(0);
    p.open();
  });

  it('ends the session when a push moves the map’s zone sideways and no higher', async () => {
    const p = await page({ zones: 2 });
    const { item } = await touchMap(p, { touch: { ...TOUCH, panelDiagonalMm: 1000 } });
    const at = (x: number) => {
      const zone = { count: 1, transition: 'cut' as const, shuffle: false };
      return manifestZones(
        upright([makeDirectoryItem(), item], {
          zones: [
            { ...zone, rect: { x: 0, y: 0, width: 1080, height: 1_020 } },
            { ...zone, rect: { x, y: 1_020, width: 1080 - x, height: 900 } },
          ],
        }),
      )[1]!;
    };
    await p.show(item, at(0), 1);
    p.press(p.root.querySelector('[data-testid="zone-1-active-layer"]'));
    expect(p.inSession).toBe(true);
    await p.show(item, at(60), 1);
    expect(p.inSession).toBe(false);
    // Not because its new place takes no touch.
    p.press(p.root.querySelector('[data-testid="zone-1-active-layer"]'));
    expect(p.inSession).toBe(true);
  });

  it('does not keep a map that could not be drawn: the next turn draws it again', async () => {
    const p = await page();
    const { item, manifest } = await touchMap(p);
    const broken = vi.spyOn(document, 'createElementNS').mockImplementation(() => {
      throw new Error('the drawing broke');
    });
    expect(await p.show(item, manifest)).toMatchObject({ substitute: true });
    broken.mockRestore();
    expect(await p.show(item, manifest)).toEqual({ finished: null });
    expect(p.text).toContain('You are here');
    p.open();
  });

  it('ends the session when touch is taken off the map, or other content comes', async () => {
    const p = await page();
    const { item, manifest } = await touchMap(p);
    await p.show(item, manifest);
    p.open();
    const { touch: _touch, ...plain } = item;
    await p.show(plain, upright([plain]));
    expect(p.inSession).toBe(false);
    await p.show(item, manifest);
    p.open();
    const directory = makeDirectoryItem();
    await p.show(directory, upright([directory]));
    expect(p.inSession).toBe(false);
    expect(p.timers.size).toBe(0);
  });

  it('never keeps the plain state', async () => {
    const p = await page();
    const item = makeWayfindingItem((await makeMap()).map, { touch: TOUCH });
    expect(await p.show(item, upright([item]))).toMatchObject({ substitute: true });
    await p.keep();
    // The file is there now: another map of the same bytes has the same hash.
    const readable = makeWayfindingItem(await p.keep(), { touch: TOUCH });
    expect(readable.map.sha256).toBe(item.map.sha256);
    expect(await p.show(item, upright([item]))).toEqual({ finished: null });
    p.open();
  });
});

describe('the endings from outside', () => {
  it('[B29.2] drops every session at once, and lets none begin while a message holds them', async () => {
    const p = await page();
    const { item, manifest } = await touchMap(p);
    await p.show(item, manifest);
    p.open();
    p.press(p.control('F'));
    p.sessions.hold();
    expect(p.inSession).toBe(false);
    p.press(p.root);
    expect(p.inSession).toBe(false);
    p.sessions.release();
    p.open();
    expect(p.part('typed')?.textContent).not.toContain('F');
  });

  it('leaves nothing behind when the zone is cleared', async () => {
    const p = await page();
    const { item, manifest } = await touchMap(p);
    await p.show(item, manifest);
    p.open();
    p.presenters[0]!.clear();
    expect(p.timers.size).toBe(0);
    expect(p.root.querySelector('button')).toBeNull();
    expect(document.documentElement.classList.contains('input-held')).toBe(false);
  });
});

// No player asks what is closed yet (step 5 of docs/wayfinding-kiosk-closures-design.md), so the
// parts are put together here as the presenter does.
describe('a closure that moves the buttons under a visitor, by engine, driver and drawing', () => {
  /** The invented map with a defibrillator at each end, 29 m from the kiosk, by a path of its own. */
  function twoDefibrillators() {
    type Feature = { geometry: object; properties: Record<string, unknown> };
    const document = inventedMapDocument() as Record<'places' | 'paths', { features: Feature[] }>;
    const [gate, kiosk, cafe] = document.places.features;
    const [path] = document.paths.features;
    const defibrillator = (at: Feature, ref: string, name: string) => ({
      ...at,
      properties: { ...gate!.properties, ref, name, kind: 'aed' },
    });
    const along = (ref: string, from: number, to: number) => ({
      geometry: {
        type: 'LineString',
        coordinates: [
          [from, -30],
          [to, -30],
        ],
      },
      type: 'Feature',
      properties: { ...path!.properties, ref },
    });
    document.places.features = [
      kiosk!,
      defibrillator(gate!, 'at-gate', 'Gate house'),
      defibrillator(cafe!, 'at-yard', 'Yard house'),
    ];
    document.paths.features = [along('west', 135, 135.0003), along('east', 135.0003, 135.0007)];
    return document;
  }

  /** The device's two faces, and beside each one of about the same widths. */
  const FACES = {
    Liberation: "'Liberation Sans', Arial, sans-serif",
    DejaVu: "'DejaVu Sans', Verdana, sans-serif",
  };

  /** On the way to the nearest defibrillator, on 15.6 inches upright; the clock is the test's. */
  async function onRoute(font = FACES.DejaVu) {
    const made = prepareWayfindingKioskV2(twoDefibrillators(), {
      hereRef: 'kiosk',
      facingDegrees: 0,
      categories: [],
      code: null,
      idleSeconds: 60,
    });
    if (!made.ok) throw new Error(made.reason);
    const root = document.createElement('div');
    for (const [name, value] of Object.entries({
      position: 'fixed',
      left: '0',
      top: '0',
      width: '1080px',
      height: '1920px',
    })) {
      root.style.setProperty(name, value);
    }
    document.body.append(root);
    await frame.viewport(1080, 1920);
    let nowMs = 5_000;
    const view = renderWayfindingKiosk(
      {
        reducedMotion: true,
        touchPanel: true,
        pxPerMm: Math.hypot(1080, 1920) / (15.6 * 25.4),
        panelHeightMm: 345,
        boxAboveEdgeMm: 0,
      },
      (action) => {
        driver.act(action);
      },
      () => {
        driver.touch();
      },
      () => {
        driver.fault();
      },
    );
    const driver = new KioskDriver({
      kiosk: made.kiosk,
      draw: (next, notice) => {
        view.update(next, notice);
      },
      clock: { now: () => nowMs, every: () => () => undefined },
      onFault: () => undefined,
      held: () => false,
      touched: () => view.touched,
    });
    cleanup.push(() => {
      driver.dispose();
      view.dispose();
    });
    view.element.style.setProperty('font-family', font);
    root.append(view.element);
    driver.refresh();
    await view.ready;
    const part = (id: string) => root.querySelector(`[data-kiosk="${id}"]`);
    const middle = (id: string) => {
      const { x, y, width, height } = part(id)!.getBoundingClientRect();
      return { clientX: x + width / 2, clientY: y + height / 2 };
    };
    /** A tap `ms` later: 60 ms on the glass. */
    const tap = (ms: number, where: { clientX: number; clientY: number }) => {
      nowMs += ms;
      const more = { pointerId: 1, isPrimary: true, bubbles: true, cancelable: true };
      const target = document.elementFromPoint(where.clientX, where.clientY)!;
      target.dispatchEvent(new PointerEvent('pointerdown', { ...where, ...more }));
      nowMs += 60;
      target.dispatchEvent(new PointerEvent('pointerup', { ...where, ...more }));
    };
    tap(1_000, middle('open'));
    const nearest = [...root.querySelectorAll('button')].find(({ textContent }) =>
      textContent.includes('Nearest defibrillator'),
    );
    tap(1_000, middle(nearest!.dataset['kiosk']!));
    nowMs += 5_000;
    return { root, driver, part, middle, tap };
  }

  it.each(Object.entries(FACES))(
    'takes no press where a button was, 300 ms after the change, and takes the next, in %s',
    async (family, font) => {
      const at = await onRoute(font);
      const before = at.middle('back');
      expect(at.part('to')?.textContent).toBe('Yard house');
      at.driver.hear({ paths: ['east'], connectors: [] }, 'some_closed');
      expect(at.part('to')?.textContent).toBe('Gate house');
      expect(at.root.textContent).toContain('This route has changed.');
      // Where "Back" was there is another button now.
      const there = document.elementFromPoint(before.clientX, before.clientY)?.closest('button');
      expect(there?.dataset['kiosk']).toBe('steps-next');
      const shown = at.root.textContent;
      at.tap(300, before);
      expect(at.root.textContent).toBe(shown);
      at.tap(KIOSK_CHANGE_GAP_MS, at.middle('steps-next'));
      expect(at.root.textContent).not.toContain('This route has changed.');
      // On the first page why it has or, in the wider face, on the next: there the first page
      // said nothing else, and counts no more.
      if (family === 'Liberation') {
        expect(shown).toContain('This route leads to another one.');
        expect(at.part('steps-previous')).not.toBeNull();
      }
      const read = [shown, at.root.textContent];
      while (at.part('steps-next') !== null) {
        at.tap(KIOSK_CHANGE_GAP_MS, at.middle('steps-next'));
        read.push(at.root.textContent);
      }
      expect(read.join()).toContain('This route leads to another one.');
      expect(new Set(read).size).toBe(read.length);
    },
  );

  it('takes "Done" at once: it is where it was', async () => {
    const at = await onRoute();
    const before = at.middle('done');
    at.driver.hear({ paths: ['east'], connectors: [] }, 'some_closed');
    expect(at.middle('done')).toEqual(before);
    at.tap(1, before);
    expect(at.part('done')).toBeNull();
  });
});

describe('the stage, which is hidden from assistive technology', () => {
  it('is not while it holds controls, and is again when they go', async () => {
    const p = await page();
    p.root.setAttribute('aria-hidden', 'true');
    const { item, manifest } = await touchMap(p);
    await p.show(item, manifest);
    expect(p.root.hasAttribute('aria-hidden')).toBe(false);
    const directory = makeDirectoryItem();
    await p.show(directory, upright([directory]));
    expect(p.root.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('the input rules in a browser tab (8.3)', () => {
  it('hold while a map that takes touches is in the page, and no longer', async () => {
    const p = await page();
    const { item, manifest } = await touchMap(p);
    const held = () => {
      const wheel = new WheelEvent('wheel', { cancelable: true, ctrlKey: true, bubbles: true });
      document.body.dispatchEvent(wheel);
      return wheel.defaultPrevented;
    };
    expect(held()).toBe(false);
    await p.show(item, manifest);
    expect(held()).toBe(true);
    await p.show(item, manifest);
    const directory = makeDirectoryItem();
    await p.show(directory, upright([directory]));
    expect(held()).toBe(false);
  });
});
