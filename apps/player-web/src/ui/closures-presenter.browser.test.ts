// What is closed, on the maps the presenter mounts in Chromium (CMS-168): with the engine, the
// driver and the drawings as they are. What the screen was told is the test's; when a player asks
// and what it makes of the answers is core/closures.test.ts.
import {
  manifestZones,
  type Manifest,
  type ManifestItem,
  type ManifestWayfindingItem,
  type ManifestWayfindingMap,
  type WayfindingPathsNotice,
} from '@tinnox/contracts';
import type { WayfindingHeardClosures, WayfindingKiosk } from '@tinnox/domain';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page as frame } from 'vitest/browser';
import type { HearClosures } from '../core/closures.ts';
import { MemoryAssetStore } from '../core/fakes.test-support.ts';
import { KioskSessions } from '../core/kiosk.ts';
import { MapScreens } from '../core/maps.ts';
import {
  inventedMapDocument,
  makeDirectoryItem,
  makeManifestV7,
  makeMap,
  makeWayfindingItem,
  twoWaysMapDocument,
} from '../core/maps.test-support.ts';
import { WebGate } from '../core/web.ts';
import { DomPresenter } from './presenter.ts';
import { DomStage } from './stage.ts';
import '../styles.css';

const PANEL = { width: 1080, height: 1920 };
const TOUCH = { idleSeconds: 60, panelDiagonalMm: 610, panelLowerEdgeMm: null };
const NOTHING = { paths: [], connectors: [] };
const SHORT = { paths: ['short'], connectors: [] };
const SOME = 'Some paths are closed for now. Follow the signs.';
const UNSURE = 'This screen may not know which paths are closed. Follow the signs.';

let cleanup: (() => void)[] = [];
afterEach(() => {
  for (const run of cleanup) run();
  cleanup = [];
  document.body.replaceChildren();
});

async function page(zones = 1) {
  const root = document.createElement('div');
  for (const [name, value] of Object.entries({
    position: 'fixed',
    left: '0',
    top: '0',
    width: `${String(PANEL.width)}px`,
    height: `${String(PANEL.height)}px`,
  }))
    root.style.setProperty(name, value);
  document.body.append(root);
  await frame.viewport(PANEL.width, PANEL.height);
  const stage = new DomStage(root);
  const store = new MemoryAssetStore();
  /** What the screen was told of each map, and who is told of it. */
  const told = new Map<string, [WayfindingHeardClosures, WayfindingPathsNotice | null]>();
  const watching = new Set<readonly [string, HearClosures]>();
  let nowMs = 0;
  const timers = new Set<() => void>();
  const maps = new MapScreens(store);
  const presenters = Array.from(
    { length: zones },
    (_, zone) =>
      new DomPresenter(
        stage,
        zone,
        (sha) => store.openUrl(sha),
        () => Date.now(),
        {
          platform: {
            window: null,
            features: () =>
              Promise.resolve({ window: false, frame: true, touch: true, sound: false }),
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
          sessions: new KioskSessions(),
          onFault: () => undefined,
          panel: () => PANEL,
        },
        null,
        {
          watch: (assetId, hear) => {
            hear(...(told.get(assetId) ?? [NOTHING, 'may_not_know']));
            const watcher = [assetId, hear] as const;
            watching.add(watcher);
            return () => {
              watching.delete(watcher);
            };
          },
        },
      ),
  );
  cleanup.push(() => {
    for (const presenter of presenters) presenter.clear();
    stage.dispose();
  });
  const point = (type: string, element: Element): void => {
    const { x, y, width, height } = element.getBoundingClientRect();
    const where = { clientX: x + width / 2, clientY: y + height / 2 };
    const target = document.elementFromPoint(where.clientX, where.clientY)!;
    target.dispatchEvent(
      new PointerEvent(type, {
        ...where,
        pointerId: 1,
        isPrimary: true,
        bubbles: true,
        cancelable: true,
        pointerType: 'touch',
      }),
    );
  };
  const self = {
    root,
    maps,
    presenters,
    watching,
    keep: async (document: unknown = twoWaysMapDocument()) => {
      const map = await makeMap(document);
      store.blobs.set(map.map.sha256, new Blob([map.data], { type: 'application/json' }));
      return map.map;
    },
    store,
    /** The screen is told that this is closed on `map`, before or while it is drawn. */
    tell: (
      map: ManifestWayfindingMap,
      closed: WayfindingHeardClosures,
      notice: WayfindingPathsNotice | null,
    ) => {
      told.set(map.assetId, [closed, notice]);
      for (const [assetId, hear] of watching) if (assetId === map.assetId) hear(closed, notice);
    },
    show: (item: ManifestItem, manifest: Manifest, zone = 0) =>
      presenters[zone]!.show(item, manifest, new AbortController().signal, 'cut'),
    layer: (zone = 0) => root.querySelectorAll('[data-testid$="active-layer"]')[zone] ?? null,
    text: (zone = 0) => self.layer(zone)?.textContent ?? '',
    control: (words: string) =>
      [...root.querySelectorAll('button')].find(({ textContent }) =>
        words.length === 1 ? textContent === words : textContent.includes(words),
      )!,
    down: (element: Element) => {
      nowMs += 1_000;
      point('pointerdown', element);
    },
    up: (element: Element) => {
      point('pointerup', element);
    },
    press: (element: Element) => {
      self.down(element);
      self.up(element);
    },
    wait: (seconds: number) => {
      for (let n = 0; n < seconds; n += 1) {
        nowMs += 1_000;
        for (const run of [...timers]) run();
      }
    },
  };
  return self;
}

const upright = (items: readonly ManifestItem[]) =>
  makeManifestV7(items, { canvas: PANEL, contentRect: null });

/** A map alone on the screen, drawn: a kiosk with touch, a plain map without. */
async function one(over: Partial<ManifestWayfindingItem> = {}) {
  const p = await page();
  const map = await p.keep();
  p.tell(map, NOTHING, null);
  const item = makeWayfindingItem(map, over);
  await p.show(item, upright([item]));
  return Object.assign(p, { map, item });
}

describe.each([
  ['a plain map', {}],
  ['a kiosk at rest', { touch: TOUCH }],
])('%s', (_, over) => {
  it('goes round what is closed, in the drawing that is on the glass', async () => {
    const p = await one(over);
    const drawing = p.layer();
    const open = p.text();
    expect(open).not.toContain(SOME);
    p.tell(p.map, SHORT, 'some_closed');
    await vi.waitFor(() => {
      expect(p.text()).toContain(SOME);
    });
    expect(p.layer()).toBe(drawing);
    // The way round takes 2 minutes and not 1.
    expect(open).toContain('1 min');
    expect(p.text()).toContain('2 min');
    p.tell(p.map, SHORT, 'may_not_know');
    await vi.waitFor(() => {
      expect(p.text()).toContain(UNSURE);
    });
    expect(p.text()).not.toContain(SOME);
    expect(p.text()).toContain('2 min');
    p.tell(p.map, NOTHING, null);
    await vi.waitFor(() => {
      expect(p.text()).toBe(open);
    });
  });

  it('is first drawn with what is known', async () => {
    const p = await page();
    const map = await p.keep();
    p.tell(map, SHORT, 'some_closed');
    const item = makeWayfindingItem(map, over);
    await p.show(item, upright([item]));
    expect(p.text()).toContain(SOME);
    expect(p.text()).toContain('2 min');
  });

  it('says that it may not know before the first answer', async () => {
    const p = await page();
    const item = makeWayfindingItem(await p.keep(), over);
    await p.show(item, upright([item]));
    expect(p.text()).toContain(UNSURE);
    expect(p.text()).toContain('1 min');
  });

  it('says so of a name it does not have, and goes round the rest', async () => {
    const p = await one(over);
    p.tell(p.map, { paths: ['short', 'gone'], connectors: [] }, 'some_closed');
    await vi.waitFor(() => {
      expect(p.text()).toContain(UNSURE);
    });
    expect(p.text()).toContain('2 min');
  });

  it('says so of what it cannot work out, and keeps what was closed', async () => {
    const p = await one(over);
    p.tell(p.map, SHORT, 'some_closed');
    p.tell(p.map, { paths: null, connectors: [] } as never, null);
    await vi.waitFor(() => {
      expect(p.text()).toContain(UNSURE);
    });
    expect(p.text()).toContain('2 min');
  });

  it('hears of the version that is pushed, also when its bytes are the same', async () => {
    const p = await one(over);
    const next = { ...p.map, assetId: crypto.randomUUID() };
    p.tell(next, SHORT, 'some_closed');
    const item = { ...p.item, map: next };
    await p.show(item, upright([item]));
    expect(p.text()).toContain(SOME);
    p.tell(p.map, NOTHING, null);
    expect(p.text()).toContain(SOME);
    expect(p.watching.size).toBe(1);
  });

  it('hears nothing more once it has gone', async () => {
    const p = await one(over);
    expect(p.watching.size).toBe(1);
    const other = makeDirectoryItem();
    await p.show(other, upright([other]));
    expect(p.watching.size).toBe(0);
    // Nor does one that is not shown at all, or that cannot be.
    p.store.blobs.clear();
    const lost = makeWayfindingItem(await p.keep({ format: 2 }), over);
    await p.show(lost, upright([lost]));
    expect(p.text()).toBe('This map cannot be shown.');
    expect(p.watching.size).toBe(0);
  });

  it.each([
    ['without touch', {}],
    ['with touch', { touch: TOUCH }],
  ])('is not waited for longer than 15 seconds, %s', async (_, over) => {
    const p = await page();
    const item = makeWayfindingItem(await p.keep(), over);
    vi.spyOn(p.maps, 'kioskFor').mockReturnValue(new Promise(() => undefined));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const shown = p.show(item, upright([item]));
    await vi.advanceTimersByTimeAsync(15_000);
    vi.useRealTimers();
    await shown;
    expect(p.text()).toBe('This map cannot be shown.');
  });
});

describe('a map in a playlist', () => {
  it('goes round what is closed also where a kiosk takes no touch, beside other content', async () => {
    const p = await page();
    const item = makeWayfindingItem(await p.keep(), { touch: TOUCH });
    p.tell(item.map, NOTHING, null);
    await p.show(item, upright([item, makeDirectoryItem()]));
    expect(p.root.querySelector('button')).toBeNull();
    expect(p.text()).toContain('1 min');
    p.tell(item.map, SHORT, 'some_closed');
    await vi.waitFor(() => {
      expect(p.text()).toContain(SOME);
    });
    expect(p.text()).toContain('2 min');
  });

  it.each(['some_closed', 'may_not_know'] as const)(
    'comes back with what is closed, and works each answer out once: %s',
    async (notice) => {
      const p = await page();
      const item = makeWayfindingItem(await p.keep());
      const other = makeDirectoryItem();
      const manifest = upright([item, other]);
      p.tell(item.map, SHORT, notice);
      const made = await p.maps.kioskFor(item);
      if (!made.ok) throw new Error(made.reason);
      /** Each map that came out of an answer, whichever it was worked out from. */
      const worked = new Set<object>();
      const follow = (kiosk: WayfindingKiosk): void => {
        const real = kiosk.withClosures;
        vi.spyOn(kiosk, 'withClosures').mockImplementation((...args) => {
          const next = real(...args);
          if (next !== null && next.kiosk !== kiosk && !worked.has(next.kiosk)) {
            worked.add(next.kiosk);
            follow(next.kiosk);
          }
          return next;
        });
      };
      follow(made.kiosk);
      const turns = async (said: string) => {
        for (let turn = 0; turn < 3; turn += 1) {
          await p.show(item, manifest);
          expect(p.text()).toContain(said);
          await p.show(other, manifest);
        }
      };
      await turns('2 min');
      expect(worked.size).toBe(1);
      p.tell(item.map, { paths: ['short', 'long'], connectors: [] }, notice);
      await turns('No route');
      expect(worked.size).toBe(2);
    },
  );
});

describe('two maps on one screen', () => {
  it('each go round what is closed on their own', async () => {
    const p = await page(2);
    const [upper, lower] = [await p.keep(), await p.keep(inventedMapDocument())];
    const half = (y: number) => ({
      rect: { x: 0, y, width: 1080, height: 960 },
      count: 1,
      transition: 'cut' as const,
      shuffle: false,
    });
    const items = [makeWayfindingItem(upper), makeWayfindingItem(lower)] as const;
    const zones = manifestZones({ ...upright(items), zones: [half(0), half(960)] });
    p.tell(upper, SHORT, 'some_closed');
    p.tell(lower, NOTHING, null);
    await p.show(items[0], zones[0]!, 0);
    await p.show(items[1], zones[1]!, 1);
    expect([p.text(0).includes(SOME), p.text(1).includes(SOME)]).toEqual([true, false]);
    p.tell(lower, NOTHING, 'may_not_know');
    await vi.waitFor(() => {
      expect(p.text(1)).toContain(UNSURE);
    });
    expect(p.text(0)).not.toContain(UNSURE);
  });
});

describe('a visitor at a kiosk', () => {
  it('is led round what is closed, but not while a finger is on the glass', async () => {
    const p = await one({ touch: TOUCH });
    p.press(p.root);
    p.press(p.control('C'));
    p.press(p.control('café'));
    const changed = 'This route has changed. A path on it was closed.';
    expect(p.text()).toContain('30 m');
    p.down(p.root.querySelector('svg')!);
    p.tell(p.map, SHORT, 'some_closed');
    expect(p.text()).toContain('30 m');
    expect(p.text()).not.toContain(changed);
    p.up(p.root.querySelector('svg')!);
    p.wait(1);
    expect(p.text()).toContain(changed);
    expect(p.text()).toContain(SOME);
  });
});
