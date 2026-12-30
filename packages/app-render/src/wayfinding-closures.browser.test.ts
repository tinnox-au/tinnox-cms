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

async function mount(view: WayfindingScreenView, width = 1920, height = 1080) {
  const host = document.createElement('div');
  host.style.setProperty('position', 'relative');
  host.style.setProperty('width', `${String(width)}px`);
  host.style.setProperty('height', `${String(height)}px`);
  document.body.append(host);
  const drawn = renderWayfinding({ ok: true, view }, { reducedMotion: true });
  host.append(drawn.element);
  mounted.push({ drawn, host });
  await drawn.ready;
  const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-wayfinding="${id}"]`)];
  const written = () => new XMLSerializer().serializeToString(drawn.element);
  return { drawn, host, all, written };
}

const box = (el: Element | null | undefined) => el?.getBoundingClientRect() ?? new DOMRect();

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
      expect(box(all('row')[0]).bottom).toBeLessThanOrEqual(box(list).bottom + 0.5);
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
});
