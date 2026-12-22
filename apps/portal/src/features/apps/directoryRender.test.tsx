/**
 * The Directory app as Chromium draws it (CMS-142, docs/portal-v2/directory-app-plan.md sections
 * 4.1 to 4.3 and 5.4): the bars and row slots in the settings' colours, stripes on every second
 * slot, arrows as SVG, the page chosen by the clock or by the preview, and the timer stopped by
 * dispose. The arithmetic is tested in Node (packages/app-render/src/directory-layout.test.ts);
 * this measures real text in the browser.
 */
import { renderApp, type AppEnv, type AppView } from '@tinnox/app-render';
import type { DirectorySettings } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

const NAMES = [
  'Acme Legal',
  'Birch & Partners Accountants',
  'Cedar Dental',
  'Delta Architects',
  'Echo Media',
  'Fern Physiotherapy',
  'Granite Capital',
  'Harbour Insurance Brokers',
  'Iris Optometry',
  'Juniper Consulting',
  'Kestrel Engineering',
  'Laurel Family Law',
  'Maple Recruitment',
  'Nimbus Software',
  'Oak Financial Planning',
  'Pine Psychology',
  'Quartz Design Studio',
  'Rowan Migration Agents',
  'Sage Pathology',
  'Thistle Travel',
  'Umber Property Group',
];

/** Example (b): a portrait board of 21 tenants in 26 fixed slots under a title bar. */
const CARLOW: DirectorySettings = {
  title: 'CARLOW HOUSE | 289 FLINDERS LANE',
  columns: [
    { kind: 'text', header: 'LVL' },
    { kind: 'text', header: 'TENANTS - A to Z' },
  ],
  rows: NAMES.map((name, i) => [String((i % 12) + 1), name]),
  sort: 'a-z',
  textColour: '#ffffff',
  backgroundColour: '#102030',
  titleBarColour: '#c8a04b',
  titleTextColour: '#000000',
  headerRowColour: '#405060',
  headerTextColour: '#f0f0f0',
  rowStripeColour: '#203040',
  rowSlots: 26,
  textSize: 'auto',
  pageSeconds: 10,
};

/**
 * 70 rows on a 1080 x 1080 box: 994 px inside the padding hold 32 lines at the floor of 27 px,
 * the header and 31 slots, so three pages (31, 31, 8).
 */
const LONG: DirectorySettings = {
  ...CARLOW,
  title: '',
  rows: Array.from({ length: 70 }, (_, i) => [String(i + 1), `Tenant ${String(i + 1)}`]),
  rowSlots: 'auto',
};

const rgb = (hex: string): string => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `rgb(${String(r)}, ${String(g)}, ${String(b)})`;
};

const views: AppView[] = [];

afterEach(() => {
  for (const view of views.splice(0)) {
    view.dispose();
    view.element.parentElement?.remove();
  }
  vi.useRealTimers();
});

async function draw(
  settings: DirectorySettings,
  env: Partial<AppEnv> = {},
  width = 1080,
  height = 1920,
): Promise<AppView> {
  const box = document.createElement('div');
  box.style.setProperty('position', 'relative');
  box.style.setProperty('width', `${String(width)}px`);
  box.style.setProperty('height', `${String(height)}px`);
  document.body.append(box);
  const view = renderApp(
    { type: 'directory', settings },
    {
      now: () => 0,
      timeZone: null,
      reducedMotion: false,
      ...env,
    },
  );
  box.append(view.element);
  views.push(view);
  await view.ready;
  return view;
}

const part = (view: AppView, name: string): HTMLElement[] => [
  ...view.element.querySelectorAll<HTMLElement>(`[data-part="${name}"]`),
];
const cells = (row: HTMLElement): string[] => [...row.children].map((c) => c.textContent);
const marker = (view: AppView): string | undefined => part(view, 'marker')[0]?.textContent;
const firstCells = (view: AppView): string[] => part(view, 'slot').map((s) => cells(s)[1] ?? '');

describe('renderApp, a directory: example (b) on a portrait 1080 x 1920 box', () => {
  it('draws the title bar, the header row and 26 even slots, 21 of them filled', async () => {
    const onOverflow = vi.fn();
    const view = await draw(CARLOW, { onOverflow });

    const [title] = part(view, 'title');
    expect(title?.textContent).toBe(CARLOW.title);
    expect(getComputedStyle(title!).backgroundColor).toBe(rgb('#c8a04b'));
    expect(getComputedStyle(title!).color).toBe(rgb('#000000'));

    const [header] = part(view, 'header');
    expect(cells(header!)).toEqual(['LVL', 'TENANTS - A to Z']);
    expect(getComputedStyle(header!).backgroundColor).toBe(rgb('#405060'));
    expect(getComputedStyle(header!).color).toBe(rgb('#f0f0f0'));
    // One page: no marker.
    expect(part(view, 'marker')).toEqual([]);

    const slots = part(view, 'slot');
    expect(slots).toHaveLength(26);
    expect(slots.slice(0, 21).map((s) => cells(s))).toEqual(CARLOW.rows);
    for (const empty of slots.slice(21)) expect(empty.textContent).toBe('');

    // The root is 1080 x 1920 with a padding of 43 px: 1834 px over 28 bands.
    for (const band of [title!, header!, ...slots]) {
      expect(band.getBoundingClientRect().height).toBeCloseTo(1834 / 28, 1);
    }
    expect(onOverflow).toHaveBeenLastCalledWith(false);
    // Nothing else is in the view: the measuring element is emptied after the layout.
    expect(view.element.textContent).toBe(
      [CARLOW.title, 'LVL', 'TENANTS - A to Z', ...CARLOW.rows.flat()].join(''),
    );
  });

  it('lays out again when its box changes size', async () => {
    const view = await draw(CARLOW);
    const box = view.element.parentElement!;
    box.style.setProperty('height', '960px');
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    // 960 - 2 x 38 px over 28 bands.
    expect(part(view, 'slot')[0]!.getBoundingClientRect().height).toBeCloseTo(884 / 28, 1);
  });

  it('stripes every second slot, the empty ones included', async () => {
    const view = await draw(CARLOW);
    const fills = part(view, 'slot').map((s) => getComputedStyle(s).backgroundColor);
    fills.forEach((fill, i) => {
      expect(fill).toBe(i % 2 === 1 ? rgb('#203040') : 'rgba(0, 0, 0, 0)');
    });
    expect(getComputedStyle(view.element).backgroundColor).toBe(rgb('#102030'));
  });

  it('left-aligns the names and right-aligns the level, every name whole', async () => {
    const view = await draw(CARLOW);
    for (const slot of part(view, 'slot').slice(0, 21)) {
      const [level, name] = [...slot.children] as HTMLElement[];
      expect(getComputedStyle(level!).textAlign).toBe('right');
      expect(getComputedStyle(name!).textAlign).toBe('left');
      expect(name!.scrollWidth).toBeLessThanOrEqual(name!.clientWidth);
    }
  });

  it('takes a fixed text size as its share of the slot height', async () => {
    const view = await draw({ ...CARLOW, textSize: 'medium' });
    const [slot] = part(view, 'slot');
    const name = slot!.children[1] as HTMLElement;
    expect(parseFloat(getComputedStyle(name).fontSize)).toBeCloseTo(0.65 * (1834 / 28), 1);
  });

  it('cuts a name too long for a fixed size with an ellipsis and reports it', async () => {
    const onOverflow = vi.fn();
    const long = 'Wide Name '.repeat(8).trim();
    const view = await draw(
      { ...CARLOW, textSize: 'large', rows: [['1', long], ...CARLOW.rows.slice(1)] },
      { onOverflow },
      540,
      1920,
    );
    const name = part(view, 'slot')[0]!.children[1] as HTMLElement;
    // The ellipsis is text, not `text-overflow` (the stylesheet scan, FCU-03): the longest start
    // of the name that fits with it.
    const shown = name.textContent;
    const start = shown.slice(0, -1);
    expect(shown.endsWith('…')).toBe(true);
    expect(start.length).toBeGreaterThan(0);
    expect(long.startsWith(start)).toBe(true);
    // The next longer start, with the ellipsis, does not fit.
    let end = start.length + 1;
    while (long.slice(0, end).trimEnd() === start) end++;
    const next = `${long.slice(0, end).trimEnd()}…`;
    const style = getComputedStyle(name);
    const room =
      parseFloat(style.width) - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const widthOf = (text: string): number => {
      const probe = document.createElement('span');
      probe.style.setProperty('position', 'absolute');
      probe.style.setProperty('white-space', 'nowrap');
      probe.textContent = text;
      name.append(probe);
      const width = probe.getBoundingClientRect().width;
      probe.remove();
      return width;
    };
    expect(widthOf(shown)).toBeLessThanOrEqual(room);
    expect(widthOf(next)).toBeGreaterThan(room);
    expect(onOverflow).toHaveBeenLastCalledWith(true);
  });

  it('tells the preview which rows were shrunk or cut, and keeps a shrunk name on the line', async () => {
    const onDirectoryLayout = vi.fn();
    const shrunk = 'Birch & Partners Chartered Accountants Pty';
    const cut = 'Wide Name '.repeat(8).trim();
    const view = await draw(
      { ...CARLOW, textSize: 'medium', rows: [['1', cut], ['2', shrunk], ...CARLOW.rows.slice(2)] },
      { onDirectoryLayout },
    );
    expect(onDirectoryLayout).toHaveBeenCalledOnce();
    expect(onDirectoryLayout).toHaveBeenCalledWith({ pageCount: 1, shrunkRows: [1], cutRows: [0] });

    const [level, name] = [...part(view, 'slot')[1]!.children] as HTMLElement[];
    expect(parseFloat(getComputedStyle(name!).fontSize)).toBeLessThan(
      parseFloat(getComputedStyle(level!).fontSize),
    );
    // A zero-height inline box sits on its line's baseline.
    const baseline = (el: HTMLElement): number => {
      const mark = document.createElement('span');
      mark.style.setProperty('display', 'inline-block');
      el.append(mark);
      return mark.getBoundingClientRect().bottom;
    };
    expect(baseline(name!)).toBeCloseTo(baseline(level!), 0);
  });
});

/** Where each arrow points, as signs of x and y on the screen (y grows downwards). */
const POINTING: Record<string, number[]> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1],
  'up-left': [-1, -1],
  'up-right': [1, -1],
};

describe('renderApp, a directory: arrows', () => {
  it('draws each direction as an SVG hidden from assistive technology, and none as nothing', async () => {
    const arrows = ['left', 'right', 'up', 'down', 'up-left', 'up-right', 'none'];
    const view = await draw({
      ...CARLOW,
      columns: [{ kind: 'arrow', header: '' }, ...CARLOW.columns],
      rows: arrows.map((arrow, i) => [arrow, String(i + 1), `Tenant ${String(i + 1)}`]),
    });
    const drawn = part(view, 'slot').map((slot) => slot.children[0]!);
    arrows.forEach((arrow, i) => {
      const cell = drawn[i]!;
      // No arrow characters: the shape does not depend on the device's fonts.
      expect(cell.textContent).toBe('');
      const svg = cell.querySelector('svg');
      if (arrow === 'none') {
        expect(svg).toBeNull();
        return;
      }
      expect(svg?.namespaceURI).toBe('http://www.w3.org/2000/svg');
      expect(svg?.getAttribute('data-arrow')).toBe(arrow);
      expect(svg?.getAttribute('aria-hidden')).toBe('true');
      expect(svg!.getBoundingClientRect().width).toBeGreaterThan(0);
      // The tip of the shape (24-unit box, drawn pointing right) after its turn.
      const matrix = svg!.querySelector('path')!.transform.baseVal.consolidate()!.matrix;
      const tip = new DOMPoint(22, 12).matrixTransform(matrix);
      const direction = [tip.x - 12, tip.y - 12].map((d) => Math.sign(Math.round(d)));
      expect(direction).toEqual(POINTING[arrow]);
    });
  });
});

describe('renderApp, a directory: pages (decision Q6 a)', () => {
  it("shows the clock's page, and turns at the next page's time", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let now = 10_000; // page 2 of 3 at 10 s a page
    const view = await draw(LONG, { now: () => now }, 1080, 1080);
    expect(part(view, 'slot')).toHaveLength(31);
    expect(marker(view)).toBe('2 / 3');
    expect(firstCells(view).slice(0, 2)).toEqual(['Tenant 32', 'Tenant 33']);

    // Within the page nothing is drawn again.
    const changes: MutationRecord[] = [];
    const watch = new MutationObserver((records) => changes.push(...records));
    watch.observe(view.element, { subtree: true, childList: true, characterData: true });
    now = 15_000;
    vi.advanceTimersByTime(5_000);
    await Promise.resolve();
    expect(watch.takeRecords().length + changes.length).toBe(0);

    now = 20_000;
    vi.advanceTimersByTime(5_000);
    expect(marker(view)).toBe('3 / 3');
    const third = firstCells(view);
    expect(third.slice(0, 8)).toEqual(LONG.rows.slice(62).map((row) => row[1]));
    expect(third.slice(8).every((text) => text === '')).toBe(true);
    watch.disconnect();
  });

  it('fades the text of a new page in, not the stripes, and at once with reduced motion', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let now = 0;
    const moving = await draw(LONG, { now: () => now }, 1080, 1080);
    const still = await draw(LONG, { now: () => now, reducedMotion: true }, 1080, 1080);
    now = 10_000;
    vi.advanceTimersByTime(10_000);
    expect(marker(moving)).toBe('2 / 3');
    expect(marker(still)).toBe('2 / 3');
    expect(still.element.getAnimations({ subtree: true })).toHaveLength(0);
    expect(moving.element.getAnimations({ subtree: true })).not.toHaveLength(0);
    const [first, striped] = part(moving, 'slot');
    expect(getComputedStyle(first!.children[1]!).color).not.toBe(rgb('#ffffff'));
    expect(getComputedStyle(striped!).backgroundColor).toBe(rgb('#203040'));
    expect(getComputedStyle(striped!.parentElement!).opacity).toBe('1');
  });

  it('cancels a fade when it lays out again or is disposed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let now = 0;
    const view = await draw(LONG, { now: () => now }, 1080, 1080);
    now = 10_000;
    vi.advanceTimersByTime(10_000);
    expect(view.element.getAnimations({ subtree: true })).not.toHaveLength(0);
    view.element.parentElement!.style.setProperty('width', '1000px');
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(view.element.getAnimations({ subtree: true })).toHaveLength(0);

    now = 20_000;
    vi.advanceTimersByTime(10_000);
    expect(view.element.getAnimations({ subtree: true })).not.toHaveLength(0);
    view.dispose();
    expect(view.element.getAnimations({ subtree: true })).toHaveLength(0);
  });

  it('tells the preview the page count and shows its chosen page whatever the clock says', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let now = 0;
    const onDirectoryLayout = vi.fn();
    const view = await draw(LONG, { now: () => now, onDirectoryLayout }, 1080, 1080);
    expect(onDirectoryLayout).toHaveBeenLastCalledWith({
      pageCount: 3,
      shrunkRows: [],
      cutRows: [],
    });
    const header = part(view, 'header')[0];
    view.setPage(2);
    // At once, in the same drawing.
    expect(marker(view)).toBe('3 / 3');
    expect(part(view, 'header')[0]).toBe(header);
    now = 10_000;
    vi.advanceTimersByTime(10_000);
    expect(marker(view)).toBe('3 / 3');
    expect(firstCells(view)[0]).toBe('Tenant 63');
    view.setPage(7);
    expect(marker(view)).toBe('3 / 3');
    view.setPage(0);
    expect(marker(view)).toBe('1 / 3');
  });

  it('ignores a chosen page once disposed', async () => {
    const view = await draw(LONG, {}, 1080, 1080);
    view.dispose();
    view.setPage(1);
    expect(marker(view)).toBe('1 / 3');
    expect(view.element.getAnimations({ subtree: true })).toHaveLength(0);
  });

  it('stops its timer on dispose', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const view = await draw(LONG, {}, 1080, 1080);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    view.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
