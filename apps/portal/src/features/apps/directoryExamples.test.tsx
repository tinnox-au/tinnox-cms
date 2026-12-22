/**
 * The client boards of docs/portal-v2/directory-app-plan.md section 2 as Chromium draws them
 * (CMS-142, slice 3c): example (a), one section of a square board, and example (b), the portrait
 * board, at the sizes they are shown at, and a list too long for a page.
 */
import { renderApp, type AppEnv, type AppView } from '@tinnox/app-render';
import type { DirectorySettings } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CARLOW_HOUSE, LONG_LIST, SQUARE_A_TO_G } from './directoryFixtures';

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
});

async function draw(
  settings: DirectorySettings,
  width: number,
  height: number,
  env: Partial<AppEnv> = {},
): Promise<AppView> {
  const box = document.createElement('div');
  box.style.setProperty('position', 'relative');
  box.style.setProperty('width', `${String(width)}px`);
  box.style.setProperty('height', `${String(height)}px`);
  document.body.append(box);
  const view = renderApp(
    { type: 'directory', settings },
    { now: () => 0, timeZone: null, reducedMotion: false, ...env },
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
/** The last cell of each slot: the tenant. */
const tenants = (view: AppView): string[] => part(view, 'slot').map((s) => cells(s).at(-1) ?? '');

/** Every band (title, header, slots) is `(side - 2 x 4% of the short side) / bands` tall. */
function expectEvenBands(view: AppView, width: number, height: number, bands: number): void {
  const expected = (height - 2 * 0.04 * Math.min(width, height)) / bands;
  const all = [...part(view, 'title'), ...part(view, 'header'), ...part(view, 'slot')];
  expect(all).toHaveLength(bands);
  for (const band of all) expect(band.getBoundingClientRect().height).toBeCloseTo(expected, 1);
}

function expectNamesWhole(view: AppView, filled: number): void {
  for (const slot of part(view, 'slot').slice(0, filled)) {
    const name = slot.lastElementChild as HTMLElement;
    expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
  }
}

function expectStripes(view: AppView): void {
  part(view, 'slot').forEach((slot, i) => {
    expect(getComputedStyle(slot).backgroundColor).toBe(
      i % 2 === 1 ? rgb('#203040') : 'rgba(0, 0, 0, 0)',
    );
  });
}

const ONE_PAGE = { pageCount: 1, shrunkRows: [], cutRows: [] };

describe('example (a): a section of the square board', () => {
  const rows = SQUARE_A_TO_G.rows;

  it.each([
    ['a square 1080 x 1080 box', 1080, 1080],
    ['a 540 x 760 zone of a four-zone layout', 540, 760],
  ])('fits 25 tenants in 26 even striped slots in %s', async (_, width, height) => {
    const onOverflow = vi.fn();
    const onDirectoryLayout = vi.fn();
    const view = await draw(SQUARE_A_TO_G, width, height, { onOverflow, onDirectoryLayout });

    expect(part(view, 'title')).toEqual([]);
    expect(cells(part(view, 'header')[0]!)).toEqual(['', 'LVL', 'TENANTS - A to G']);
    // 26 slots and the header row.
    expectEvenBands(view, width, height, 27);
    const slots = part(view, 'slot');
    expect(tenants(view).slice(0, 25)).toEqual(rows.map((row) => row[2]));
    expect(tenants(view)[25]).toBe('');
    expect(slots[25]!.children).toHaveLength(0);
    expect(slots.slice(0, 25).map((s) => (s.children[1] as HTMLElement).textContent)).toEqual(
      rows.map((row) => row[1]),
    );
    // An arrow for every row, pointing as set; the empty slot has none.
    expect(
      slots.slice(0, 25).map((s) => s.querySelector('svg')?.getAttribute('data-arrow')),
    ).toEqual(rows.map((row) => row[0]));
    expect(slots[25]!.querySelector('svg')).toBeNull();
    expectNamesWhole(view, 25);
    expectStripes(view);
    // One page, nothing cut or shrunk, nothing too big.
    expect(part(view, 'marker')).toEqual([]);
    expect(onDirectoryLayout).toHaveBeenLastCalledWith(ONE_PAGE);
    expect(onOverflow).toHaveBeenLastCalledWith(false);
  });

  it('uses both arrow directions and levels 1 to 12', () => {
    expect(new Set(rows.map((row) => row[0]))).toEqual(new Set(['left', 'right']));
    expect(new Set(rows.map((row) => Number(row[1])))).toEqual(
      new Set(Array.from({ length: 12 }, (_, i) => i + 1)),
    );
  });

  it('reports overflow and cuts a name that fits no column even at the floor', async () => {
    const onOverflow = vi.fn();
    const onDirectoryLayout = vi.fn();
    const huge = 'Gum Leaf '.repeat(8).trim();
    const view = await draw(
      { ...SQUARE_A_TO_G, rows: [['left', '3', huge], ...rows.slice(1)] },
      540,
      760,
      { onOverflow, onDirectoryLayout },
    );
    expect(onOverflow).toHaveBeenLastCalledWith(true);
    expect(onDirectoryLayout).toHaveBeenLastCalledWith(expect.objectContaining({ cutRows: [0] }));
    const name = part(view, 'slot')[0]!.lastElementChild as HTMLElement;
    // The ellipsis is text, after the longest start of the name that fits (FCU-03).
    expect(name.textContent.endsWith('…')).toBe(true);
    expect(huge.startsWith(name.textContent.slice(0, -1))).toBe(true);
  });
});

describe('example (b): the portrait board', () => {
  const rows = CARLOW_HOUSE.rows;

  it.each([
    ['portrait 1080 x 1920', 1080, 1920],
    ['landscape 1920 x 1080', 1920, 1080],
    ['small portrait 540 x 960', 540, 960],
  ])('fits 21 tenants in 26 even striped slots at %s', async (_, width, height) => {
    const onOverflow = vi.fn();
    const onDirectoryLayout = vi.fn();
    const view = await draw(CARLOW_HOUSE, width, height, { onOverflow, onDirectoryLayout });

    const [title] = part(view, 'title');
    expect(title!.textContent).toBe('CARLOW HOUSE | 289 FLINDERS LANE');
    expect(title!.scrollWidth).toBeLessThanOrEqual(title!.clientWidth);
    const [header] = part(view, 'header');
    expect(cells(header!)).toEqual(['LVL', 'TENANTS - A to Z']);
    // The title, the header row and 26 slots.
    expectEvenBands(view, width, height, 28);
    const slots = part(view, 'slot');
    expect(slots.slice(0, 21).map((s) => cells(s))).toEqual(rows);
    for (const empty of slots.slice(21)) expect(empty.textContent).toBe('');
    expectNamesWhole(view, 21);
    expectStripes(view);
    expect(part(view, 'marker')).toEqual([]);
    expect(onDirectoryLayout).toHaveBeenLastCalledWith(ONE_PAGE);
    expect(onOverflow).toHaveBeenLastCalledWith(false);
  });

  it('keeps every slot as tall as before when a tenant is added', async () => {
    const before = await draw(CARLOW_HOUSE, 1080, 1920);
    const more = { ...CARLOW_HOUSE, rows: [...CARLOW_HOUSE.rows, ['4', 'Vine Law']] };
    const after = await draw(more, 1080, 1920);
    const heights = (v: AppView): number[] =>
      part(v, 'slot').map((s) => s.getBoundingClientRect().height);
    expect(heights(after)).toEqual(heights(before));
    expect(tenants(after)[21]).toBe('Vine Law');
  });

  it('reports overflow and cuts the title where it cannot fit even at the floor', async () => {
    const onOverflow = vi.fn();
    const title = 'CARLOW HOUSE | 289 FLINDERS LANE '.repeat(3).trim();
    const view = await draw({ ...CARLOW_HOUSE, title }, 540, 960, { onOverflow });
    expect(onOverflow).toHaveBeenLastCalledWith(true);
    const shown = part(view, 'title')[0]!.firstElementChild!.textContent;
    expect(shown.endsWith('…')).toBe(true);
    expect(title.startsWith(shown.slice(0, -1))).toBe(true);
  });
});

describe('a list of 80 tenants with automatic slots, at 1080 x 1920', () => {
  const names = LONG_LIST.rows.map((row) => row[1]!);

  it('fills a page to the readability floor and says there are two', async () => {
    const onOverflow = vi.fn();
    const onDirectoryLayout = vi.fn();
    const view = await draw(LONG_LIST, 1080, 1920, { onOverflow, onDirectoryLayout });
    // 1834 px at a floor of 27 px x 1.15 holds 59 bands: the title, the header and 57 slots.
    expect(part(view, 'slot')).toHaveLength(57);
    expectEvenBands(view, 1080, 1920, 59);
    expect(part(view, 'marker')[0]!.textContent).toBe('1 / 2');
    expect(tenants(view)).toEqual(names.slice(0, 57));
    expectNamesWhole(view, 57);
    expectStripes(view);
    expect(onDirectoryLayout).toHaveBeenLastCalledWith({ ...ONE_PAGE, pageCount: 2 });
    // Paging is what takes the rows, so nothing is over.
    expect(onOverflow).toHaveBeenLastCalledWith(false);
  });

  it('shows the next rows on page 2, then empty slots', async () => {
    const view = await draw(LONG_LIST, 1080, 1920, { now: () => 10_000 });
    expect(part(view, 'marker')[0]!.textContent).toBe('2 / 2');
    const shown = tenants(view);
    expect(shown.slice(0, 23)).toEqual(names.slice(57));
    expect(shown.slice(23).every((t) => t === '')).toBe(true);
    expect(part(view, 'slot')).toHaveLength(57);
    // Page 2 stripes the same slots as page 1.
    expectStripes(view);
    expectEvenBands(view, 1080, 1920, 59);
  });
});
