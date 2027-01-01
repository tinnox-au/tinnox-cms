// What the resting screen says of closed paths, and a directory that changes on the glass, as
// Chromium draws them (CMS-168; docs/wayfinding-kiosk-closures-design.md sections 6 and 7). The
// touch kiosk's own are in wayfinding-kiosk.browser.test.ts. Runs in the component project, in
// headless Chromium.
import type {
  WayfindingDirectoryRow,
  WayfindingPathsNotice,
  WayfindingScreenView,
} from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { renderWayfinding, type WayfindingAppView } from './wayfinding.ts';

const SAID: Readonly<Record<WayfindingPathsNotice, string>> = {
  some_closed: 'Some paths are closed for now. Follow the signs.',
  may_not_know: 'This screen may not know which paths are closed. Follow the signs.',
};
const NOTICES = ['some_closed', 'may_not_know'] as const;

const square = [
  [
    [-50, -30],
    [50, -30],
    [50, 30],
    [-50, 30],
    [-50, -30],
  ],
] as const;
const row = (n: number, more: Partial<WayfindingDirectoryRow> = {}): WayfindingDirectoryRow => ({
  ref: `p${String(n)}`,
  name: `Shop ${String(n)}`,
  kind: 'shop',
  category: 'fashion',
  level: 'g',
  walkMinutes: 2,
  stepFreeMinutes: 2,
  arrowDegrees: 0,
  ...more,
});
/** What a defibrillator's row says at most: its name, what it is and where, and no way for all. */
const AED = row(0, { kind: 'aed', category: null, name: 'Lobby' });
const AED_BY_STEPS = { ...AED, walkMinutes: 12, stepFreeMinutes: null };

const viewOf = (
  directory: readonly WayfindingDirectoryRow[],
  more: Partial<WayfindingScreenView> = {},
): WayfindingScreenView => ({
  facingDegrees: 0,
  here: { ref: 'info', name: 'Information', level: 'g', at: [0, 0] },
  levels: [
    {
      ref: 'g',
      name: 'Lower ground floor, northern car park and loading docks',
      shortName: 'G',
      ordinal: 0,
      outline: square,
      areas: [],
      paths: [],
      places: [{ ref: 'p1', name: 'Shop 1', kind: 'shop', category: 'fashion', at: [20, 0] }],
    },
  ],
  directory,
  directoryNotListed: 0,
  code: null,
  ...more,
});
const SHOPS = [1, 2, 3].map((n) => row(n));

const mounted: { drawn: WayfindingAppView; host: HTMLElement }[] = [];
beforeEach(async () => {
  await page.viewport(1920, 1920);
});
afterEach(() => {
  vi.useRealTimers();
  for (const { drawn, host } of mounted.splice(0)) {
    drawn.dispose();
    host.remove();
  }
});

async function mount(view: WayfindingScreenView, width = 1920, height = 1080, font?: string) {
  const host = document.createElement('div');
  host.style.setProperty('position', 'relative');
  host.style.setProperty('width', `${String(width)}px`);
  host.style.setProperty('height', `${String(height)}px`);
  document.body.append(host);
  const drawn = renderWayfinding({ ok: true, view }, { reducedMotion: true });
  if (font !== undefined) drawn.element.style.setProperty('font-family', font);
  host.append(drawn.element);
  mounted.push({ drawn, host });
  await drawn.ready;
  const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-wayfinding="${id}"]`)];
  const written = () => new XMLSerializer().serializeToString(drawn.element);
  return { drawn, host, all, written };
}

const box = (el: Element | null | undefined) => el?.getBoundingClientRect() ?? new DOMRect();
/** Where the lowest of its words end: a row has room of its own under them. */
const footOfWords = (el: Element | null | undefined): number => {
  const range = document.createRange();
  const texts = el ? document.createTreeWalker(el, NodeFilter.SHOW_TEXT) : null;
  let foot = Number.NEGATIVE_INFINITY;
  while (texts?.nextNode()) {
    range.selectNodeContents(texts.currentNode);
    foot = Math.max(foot, range.getBoundingClientRect().bottom);
  }
  return foot;
};

describe('the line about closed paths', () => {
  it('is not there until the player says so, and goes when it says so no more', async () => {
    const { drawn, all, written } = await mount(viewOf(SHOPS));
    const before = written();
    expect(all('paths')).toHaveLength(0);
    for (const notice of NOTICES) {
      drawn.update(viewOf(SHOPS), notice);
      expect(all('paths').map((el) => el.textContent)).toEqual([SAID[notice]]);
    }
    drawn.update(viewOf(SHOPS), null);
    expect(written()).toBe(before);
  });

  it('is there from the first drawing when it is known by then', async () => {
    const host = document.createElement('div');
    host.style.setProperty('position', 'relative');
    host.style.setProperty('width', '1920px');
    host.style.setProperty('height', '1080px');
    document.body.append(host);
    const view = viewOf(SHOPS);
    const drawn = renderWayfinding({ ok: true, view }, { reducedMotion: true });
    mounted.push({ drawn, host });
    drawn.update(view, 'some_closed');
    host.append(drawn.element);
    await drawn.ready;
    expect(host.textContent).toContain(SAID.some_closed);
    expect(host.textContent).toContain('Shop 3');
  });

  it.each([
    ['landscape', 1920, 1080, 'x'],
    ['landscape, small', 1280, 720, 'x'],
    ['portrait', 1080, 1920, 'x'],
    ['nearly wide', 1200, 1080, 'x'],
    ['just wide', 1242, 1080, 'x'],
    ['square', 1080, 1080, null],
    ['square, with a code', 1080, 1080, 'x'],
    ['small square, with a code', 480, 480, 'x'],
    ['a low, wide zone', 1920, 480, 'x'],
    ['a narrow, tall zone', 480, 1080, 'x'],
  ])('is whole, and cuts no row that a closure makes grow, %s', async (_, width, height, code) => {
    for (const notice of NOTICES) {
      const { drawn, host, all } = await mount(viewOf([AED, ...SHOPS], { code }), width, height);
      const side = box(all('code')[0]).width;
      drawn.update(viewOf([AED_BY_STEPS, ...SHOPS], { code }), notice);
      const [line] = all('paths');
      expect(line?.scrollWidth).toBeLessThanOrEqual((line?.clientWidth ?? 0) + 1);
      expect(line?.scrollHeight).toBeLessThanOrEqual((line?.clientHeight ?? 0) + 1);
      expect(host.textContent).toContain('No step-free route');
      const list = all('row')[0]?.parentElement;
      expect(box(line).bottom).toBeLessThanOrEqual(box(list).top + 0.5);
      // The list is measured in whole pixels, so a part of one of the row's own room can pass it.
      expect(footOfWords(all('row')[0])).toBeLessThanOrEqual(box(list).bottom);
      expect(list?.scrollHeight).toBeLessThanOrEqual((list?.clientHeight ?? 0) + 1);
      // Everything of the directory is inside it, and the code is as large as it was.
      const panel = box(all('directory')[0]);
      for (const el of all('directory')[0]?.children ?? []) {
        expect(box(el).bottom).toBeLessThanOrEqual(panel.bottom + 0.5);
      }
      expect(box(all('code')[0]).width).toBe(side);
      drawn.dispose();
      host.remove();
    }
  });
});

describe('the line about closed paths, in a box about as wide as it is high', () => {
  /** What stands below the list of the first page, or below the box: '' where all of it is seen. */
  const cutOff = (all: (id: string) => HTMLElement[]): string => {
    const list = all('row')[0]?.closest('[data-wayfinding="directory"] > *');
    const foot = Math.min(box(list).bottom, box(all('directory')[0]).bottom) + 1;
    const rows = [...all('row'), ...all('emergency-rest'), ...all('paths')];
    return rows
      .filter((el) => box(el).bottom > foot)
      .map((el) => el.textContent)
      .join(' | ');
  };
  const LONG = 'Wentworth and Mortimer Homewares';
  // The tallest row there is: an emergency place with no step-free way, and how many more there are.
  const views: Record<string, WayfindingScreenView> = {
    'one emergency place': viewOf([AED_BY_STEPS, ...SHOPS], { code: 'x' }),
    'more emergency places than are listed': viewOf([AED_BY_STEPS, ...SHOPS], {
      code: 'x',
      emergencyNotListed: 4,
    }),
    'more places than are listed': viewOf([{ ...AED_BY_STEPS, name: LONG }, ...SHOPS], {
      code: 'x',
      directoryNotListed: 30,
    }),
    'more of both': viewOf([AED_BY_STEPS, ...SHOPS], {
      code: 'x',
      emergencyNotListed: 4,
      directoryNotListed: 30,
    }),
  };
  const near = (height: number) =>
    [0.9, 0.97, 1, 1.03, 1.06, 1.1, 1.14].map((part) => [Math.round(part * height), height]);
  // At the limit we draw 32 boxes × 2 fonts × 4 views in turn, each waiting for a frame.
  it.each([
    ['600 px high', near(600)],
    ['1080 px high', near(1080)],
    ['2160 px high', near(2160)],
    // Here the map can give just what is short, but for the rounding of what is measured.
    [
      'at the limit',
      [360, 396, 538, 576, 1128, 1168, 1172, 1220].flatMap((width) => [
        [width, width],
        [width, width + 24],
        [width, width + 25],
        [width, width + 31],
      ]),
    ],
  ])('cuts nothing that is whole without it, %s', { timeout: 60_000 }, async (_where, boxes) => {
    let whole = 0;
    for (const font of ['Arial', 'Verdana']) {
      for (const [width = 0, height = 0] of boxes) {
        for (const [name, view] of Object.entries(views)) {
          const { drawn, host, all } = await mount(view, width, height, font);
          if (cutOff(all) === '') {
            whole += 1;
            for (const notice of NOTICES) {
              drawn.update(view, notice);
              expect(cutOff(all), `${font}, ${String([width, height])}, ${name}, ${notice}`).toBe(
                '',
              );
            }
          }
          drawn.dispose();
          host.remove();
        }
      }
    }
    // Most are whole without it, or this would hold nothing.
    expect(whole).toBeGreaterThan(30);
  });
});

describe('what the map gives for the line', () => {
  it('is what the list is short and no more, and without the line what it is today', async () => {
    const view = viewOf([AED_BY_STEPS, ...SHOPS], {
      code: 'x',
      emergencyNotListed: 4,
      directoryNotListed: 30,
    });
    for (let side = 1000; side <= 1400; side += 4) {
      const { drawn, host, all } = await mount(view, side, side, 'Arial');
      const own = Math.round(side * 0.58);
      const gives = () => own - box(all('map')[0]).height;
      const name = `${String(side)} px`;
      // 15% of its height at most, as section 6.5 of the plan says of a square screen.
      const today = gives();
      expect(today, name).toBeLessThanOrEqual(0.15 * own);
      for (const notice of NOTICES) {
        drawn.update(view, notice);
        const line = box(all('paths')[0]).height + side / 100 + 2;
        expect(gives(), `${name}, ${notice}`).toBeLessThanOrEqual(0.15 * own + line + 1);
      }
      drawn.update(view, null);
      expect(gives(), name).toBe(today);
      drawn.dispose();
      host.remove();
    }
  });

  it('is drawn again for each size of the box, also for one it had before', async () => {
    const { host, written } = await mount(viewOf(SHOPS), 1000, 1000);
    const before = written();
    for (const [width, isSame] of [
      [700, false],
      [1000, true],
    ] as const) {
      host.style.setProperty('width', `${String(width)}px`);
      // The drawing changes when ResizeObserver delivers the new size on a frame.
      await vi.waitFor(
        () => {
          expect(written() === before, String(width)).toBe(isSame);
        },
        { timeout: 5_000 },
      );
    }
  });
});

describe('a directory that changes on the glass', () => {
  const nowBySteps = viewOf([row(1, { walkMinutes: 9, stepFreeMinutes: null }), row(2)]);

  it('has the new times, arrows and rows in the drawing that is there, and the map stays', async () => {
    const { drawn, all, host } = await mount(viewOf([row(1), row(2)]));
    const map = all('map')[0];
    const inside = [...(map?.childNodes ?? [])];
    drawn.update(nowBySteps, 'some_closed');
    expect(all('time').map((el) => el.textContent)).toEqual(['9 min', '2 min']);
    expect(host.textContent).toContain('No step-free route');
    expect(all('map')[0]).toBe(map);
    expect([...(map?.childNodes ?? [])]).toEqual(inside);
    expect(inside.every((node) => node.isConnected)).toBe(true);
  });

  it('draws nothing for an answer that changes nothing', async () => {
    const view = viewOf(SHOPS);
    const { drawn } = await mount(view);
    drawn.update(view, 'some_closed');
    const changes: MutationRecord[] = [];
    const watch = new MutationObserver((records) => changes.push(...records));
    watch.observe(drawn.element, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    drawn.update(view, 'some_closed');
    expect([...changes, ...watch.takeRecords()]).toEqual([]);
    watch.disconnect();
  });

  it('goes round its pages by one timer, from the first page', async () => {
    vi.useFakeTimers();
    const many = Array.from({ length: 40 }, (_, n) => row(n));
    const { drawn, all } = await mount(viewOf(many), 960, 540);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(all('page')[0]?.textContent).not.toMatch(/^1 \//);
    drawn.update(viewOf(many.map((each) => ({ ...each, walkMinutes: 7 }))), 'may_not_know');
    expect(all('page')[0]?.textContent).toMatch(/^1 \//);
    expect(vi.getTimerCount()).toBe(1);
    drawn.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is still laid out anew when its box changes', async () => {
    const { drawn, host, all } = await mount(viewOf([row(1), row(2)]));
    drawn.update(nowBySteps, 'some_closed');
    host.style.setProperty('width', '1080px');
    await expect.poll(() => box(all('directory')[0]).width).toBe(1080);
    expect(all('paths').map((el) => el.textContent)).toEqual([SAID.some_closed]);
    expect(all('time')[0]?.textContent).toBe('9 min');
    // The map too: as on a screen of that size from the start.
    const fresh = await mount(viewOf([row(1), row(2)]), 1080, 1080);
    fresh.drawn.update(nowBySteps, 'some_closed');
    const mapOf = (screen: typeof fresh) =>
      new XMLSerializer().serializeToString(screen.all('map')[0] ?? document);
    expect(mapOf({ ...fresh, all })).toBe(mapOf(fresh));
  });

  it('keeps its rows when it changes while its box is hidden for a moment', async () => {
    const { drawn, host, all } = await mount(viewOf([row(1), row(2)]));
    host.hidden = true;
    drawn.update(nowBySteps, 'some_closed');
    host.hidden = false;
    await expect.poll(() => all('time').map((el) => el.textContent)).toEqual(['9 min', '2 min']);
  });

  it('is left alone once disposed, and where the map cannot be shown', async () => {
    const { drawn, written } = await mount(viewOf(SHOPS));
    drawn.dispose();
    const before = written();
    drawn.update(nowBySteps, 'some_closed');
    expect(written()).toBe(before);
    const plain = renderWayfinding({ ok: false, reason: 'failed' }, { reducedMotion: true });
    plain.update(nowBySteps, 'some_closed');
    expect(plain.element.textContent).toBe('This map cannot be shown.');
  });

  it('is the plain state after a fault, and says that it is not drawn', async () => {
    const { drawn, host } = await mount(viewOf(SHOPS));
    const bad = { ...viewOf(SHOPS), directory: [null as unknown as WayfindingDirectoryRow] };
    drawn.update(bad, 'some_closed');
    expect(host.textContent).toBe('This map cannot be shown.');
    expect(drawn.drawn).toBe(false);
  });

  it('is ready after a fault too, when the player says what is closed before the first drawing', async () => {
    const bad = { ...viewOf(SHOPS), directory: [null as unknown as WayfindingDirectoryRow] };
    const drawn = renderWayfinding({ ok: true, view: viewOf(SHOPS) }, { reducedMotion: true });
    const { host } = await mount(viewOf(SHOPS));
    host.replaceChildren(drawn.element);
    drawn.update(bad, 'may_not_know');
    await drawn.ready;
    expect(drawn.drawn).toBe(false);
    drawn.dispose();
  });
});
