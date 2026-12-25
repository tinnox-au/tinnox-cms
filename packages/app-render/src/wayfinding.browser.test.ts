// The wayfinding screen as Chromium draws it (CMS-117; docs/wayfinding-plan.md section 6.5,
// step 3.2): the map turned to the viewer with its text upright, the "You are here" mark, the
// level, the directory with its times, arrows and plain no-route rows, its paging, the code, the
// state for a map that cannot be shown, and map text that cannot become markup or reorder its
// neighbours. The input is the plain view @tinnox/domain works out; it is written by hand here,
// so each expected position follows from the numbers below and not from the renderer's sums.
// Runs in the component project, in headless Chromium.
import {
  WAYFINDING_V2_PLACE_KINDS,
  type WayfindingDirectoryRow,
  type WayfindingScreen,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { qrPath } from './qr.ts';
import { renderWayfinding, type WayfindingShow } from './wayfinding.ts';

const CODE = 'https://map.example.test/#t=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function row(
  ref: string,
  name: string,
  more: Partial<WayfindingDirectoryRow> = {},
): WayfindingDirectoryRow {
  return {
    ref,
    name,
    kind: 'shop',
    category: 'fashion',
    level: 'g',
    walkMinutes: 3,
    stepFreeMinutes: 3,
    arrowDegrees: 0,
    ...more,
  };
}

/**
 * Ground: "You are here" at the middle, East Shop 30 m east of it, North Room 30 m north.
 * Level 1: Upper Shop. Positions are metres east and north of the map's centre.
 */
function view(more: Partial<WayfindingScreenView> = {}): WayfindingScreenView {
  return {
    facingDegrees: 0,
    here: { ref: 'info', name: 'Information', level: 'g', at: [0, 0] },
    levels: [
      {
        ref: 'g',
        name: 'Ground',
        shortName: 'G',
        ordinal: 0,
        outline: [
          [
            [-50, -50],
            [50, -50],
            [50, 50],
            [-50, 50],
            [-50, -50],
          ],
        ],
        areas: [
          {
            kind: 'shop',
            category: 'fashion',
            rings: [
              [
                [25, -5],
                [40, -5],
                [40, 5],
                [25, 5],
                [25, -5],
              ],
            ],
          },
        ],
        paths: [
          [
            [-40, 0],
            [40, 0],
          ],
          [
            [0, -40],
            [0, 40],
          ],
        ],
        places: [
          { ref: 'info', name: 'Information', kind: 'information', category: null, at: [0, 0] },
          { ref: 'east', name: 'East Shop', kind: 'shop', category: 'fashion', at: [30, 0] },
          { ref: 'north', name: 'North Room', kind: 'room', category: null, at: [0, 30] },
        ],
      },
      {
        ref: 'l1',
        name: 'Level 1',
        shortName: 'L1',
        ordinal: 1,
        outline: [
          [
            [-50, -50],
            [50, -50],
            [50, 50],
            [-50, 50],
            [-50, -50],
          ],
        ],
        areas: [],
        paths: [
          [
            [-40, 10],
            [40, 10],
          ],
        ],
        places: [{ ref: 'up', name: 'Upper Shop', kind: 'shop', category: 'health', at: [10, 10] }],
      },
    ],
    directory: [
      row('east', 'East Shop'),
      row('cafe', 'Corner Café', {
        category: 'food',
        walkMinutes: 1,
        stepFreeMinutes: 1,
        arrowDegrees: 180,
      }),
      row('up', 'Upper Shop', {
        category: 'health',
        level: 'l1',
        walkMinutes: 2,
        stepFreeMinutes: 5,
        arrowDegrees: 90,
      }),
      row('locked', 'Locked Room', {
        category: 'services',
        walkMinutes: null,
        stepFreeMinutes: null,
        arrowDegrees: null,
      }),
      row('steps', 'Step Shop', { category: 'home', walkMinutes: 4, stepFreeMinutes: null }),
    ],
    directoryNotListed: 0,
    code: CODE,
    ...more,
  };
}

/** The rows of the default view with these references, so that they fit on one page. */
function only(...refs: string[]): WayfindingDirectoryRow[] {
  return view().directory.filter((entry) => refs.includes(entry.ref));
}

const mounted: { dispose(): void; host: HTMLElement }[] = [];

afterEach(() => {
  for (const { dispose, host } of mounted.splice(0)) {
    dispose();
    host.remove();
  }
  vi.useRealTimers();
});

async function draw(
  screen: WayfindingScreen,
  size: { width: number; height: number } = { width: 1600, height: 900 },
  show: WayfindingShow = {},
  reducedMotion = false,
): Promise<HTMLElement> {
  const host = document.createElement('div');
  host.style.setProperty('position', 'relative');
  host.style.setProperty('width', `${String(size.width)}px`);
  host.style.setProperty('height', `${String(size.height)}px`);
  document.body.append(host);
  const drawn = renderWayfinding(screen, { reducedMotion }, show);
  host.append(drawn.element);
  mounted.push({ dispose: () => drawn.dispose(), host });
  await drawn.ready;
  return host;
}

const ok = (v: WayfindingScreenView): WayfindingScreen => ({ ok: true, view: v });

/** The centre of the map text whose content is `text`. */
function textCentre(host: HTMLElement, text: string): { x: number; y: number } {
  const found = [...host.querySelectorAll('text')].find((el) => el.textContent === text);
  if (found === undefined) throw new Error(`no map text "${text}"`);
  const box = found.getBoundingClientRect();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function hereCentre(host: HTMLElement): { x: number; y: number } {
  const mark = host.querySelector('[data-wayfinding="here"]');
  if (mark === null) throw new Error('no here mark');
  const box = mark.getBoundingClientRect();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The texts of the map, in the order drawn. */
function labelsOf(host: HTMLElement): string[] {
  return [...host.querySelectorAll('[data-wayfinding="map"] text')].map((el) => el.textContent);
}

const directoryText = (host: HTMLElement): string =>
  host.querySelector('[data-wayfinding="directory"]')?.textContent ?? '';

function directoryRow(host: HTMLElement, name: string): HTMLElement {
  const rows = [...host.querySelectorAll<HTMLElement>('[data-wayfinding="row"]')];
  const found = rows.find(
    (el) => el.querySelector('[data-wayfinding="name"]')?.textContent === name,
  );
  if (found === undefined) throw new Error(`no row "${name}"`);
  return found;
}

describe('renderWayfinding: the map', () => {
  it('draws north at the top for a viewer facing north', async () => {
    const host = await draw(ok(view()));
    const here = hereCentre(host);
    const east = textCentre(host, 'East Shop');
    const north = textCentre(host, 'North Room');
    expect(east.x).toBeGreaterThan(here.x);
    expect(Math.abs(east.y - here.y)).toBeLessThan(20);
    expect(north.y).toBeLessThan(here.y);
  });

  it('turns the map so that what is ahead of the viewer is at the top', async () => {
    // Facing east: east is ahead (up), north is to the left.
    const host = await draw(ok(view({ facingDegrees: 90 })));
    const here = hereCentre(host);
    const east = textCentre(host, 'East Shop');
    const north = textCentre(host, 'North Room');
    expect(east.y).toBeLessThan(here.y - 50);
    expect(north.x).toBeLessThan(here.x - 50);
    expect(Math.abs(north.y - here.y)).toBeLessThan(20);
  });

  it('keeps every text upright, whatever way the map is turned', async () => {
    const host = await draw(ok(view({ facingDegrees: 137 })));
    const texts = [...host.querySelectorAll('text')];
    expect(texts.length).toBeGreaterThan(2);
    for (const text of texts) {
      for (let el: Element | null = text; el !== null && el !== host; el = el.parentElement) {
        expect(el.getAttribute('transform'), el.tagName).toBeNull();
        expect(getComputedStyle(el).transform, el.tagName).toBe('none');
      }
    }
  });

  it('shows the level of "You are here" with its name, and the mark at its place', async () => {
    const host = await draw(ok(view()));
    expect(host.querySelector('[data-wayfinding="level"]')?.textContent).toBe('Ground');
    expect(host.querySelector('[data-wayfinding="here"]')).not.toBeNull();
    expect(labelsOf(host)).toContain('You are here');
    expect(labelsOf(host)).not.toContain('Upper Shop');
  });

  it('shows another level when asked, without the mark, and its own places', async () => {
    const host = await draw(ok(view()), undefined, { level: 'L1' });
    expect(host.querySelector('[data-wayfinding="level"]')?.textContent).toBe('Level 1');
    expect(host.querySelector('[data-wayfinding="here"]')).toBeNull();
    expect(labelsOf(host)).toContain('Upper Shop');
    expect(labelsOf(host)).not.toContain('East Shop');
  });

  it('shows the level of "You are here" for a level the map does not have', async () => {
    const host = await draw(ok(view()), undefined, { level: 'roof' });
    expect(host.querySelector('[data-wayfinding="level"]')?.textContent).toBe('Ground');
  });

  it('draws a route given to it on the level shown, and none by default', async () => {
    const plain = await draw(ok(view()));
    expect(plain.querySelector('[data-wayfinding="route"]')).toBeNull();
    const route = {
      legs: [
        {
          level: 'g',
          points: [
            [0, 0],
            [0, 20],
            [30, 20],
          ] as const,
        },
        {
          level: 'l1',
          points: [
            [10, 10],
            [-30, 10],
          ] as const,
        },
      ],
    };
    const host = await draw(ok(view()), undefined, { route });
    const lines = host.querySelectorAll('[data-wayfinding="route"]');
    expect(lines).toHaveLength(1);
    expect(lines[0]?.getAttribute('points')?.trim().split(/\s+/)).toHaveLength(3);
  });

  /** From the middle of the ground north and east to East Shop's level change, then west on level 1. */
  const TWO_LEVELS = {
    legs: [
      {
        level: 'g',
        points: [
          [0, 0],
          [0, 20],
          [30, 20],
        ] as const,
      },
      {
        level: 'l1',
        points: [
          [10, 10],
          [-30, 10],
        ] as const,
      },
    ],
  };
  const has = (host: HTMLElement, what: string): boolean =>
    host.querySelector(`[data-wayfinding="${what}"]`) !== null;

  it('marks where a route leaves a level and where it comes in, with the other level by name', async () => {
    const ground = await draw(ok(view()), undefined, { route: TWO_LEVELS });
    expect(has(ground, 'leave')).toBe(true);
    expect(has(ground, 'arrive')).toBe(false);
    expect(has(ground, 'end')).toBe(false);
    expect(labelsOf(ground)).toContain('Up to L1');
    const upper = await draw(ok(view()), undefined, { route: TWO_LEVELS, level: 'l1' });
    expect(has(upper, 'arrive')).toBe(true);
    expect(has(upper, 'leave')).toBe(false);
    expect(has(upper, 'end')).toBe(true);
    expect(labelsOf(upper)).toContain('From G');
    const down = { legs: [...TWO_LEVELS.legs].reverse() };
    const back = await draw(ok(view()), undefined, { route: down, level: 'l1' });
    expect(labelsOf(back)).toContain('Down to G');
  });

  it('says "To", with no arrow up or down, for a change between two levels of one height', async () => {
    const [ground, upper] = view().levels;
    if (ground === undefined || upper === undefined) throw new Error('fixture');
    const outside = { ...upper, name: 'Outside', shortName: 'Out', ordinal: ground.ordinal };
    const door = ok(view({ levels: [ground, outside] }));
    const sign = (host: HTMLElement, mark: string): string => {
      const drawn = host.querySelector(`[data-wayfinding="${mark}"]`)?.nextElementSibling;
      return drawn?.getAttribute('d') ?? '';
    };
    const inside = await draw(door, undefined, { route: TWO_LEVELS });
    const out = await draw(door, undefined, { route: TWO_LEVELS, level: 'l1' });
    expect(labelsOf(inside)).toContain('To Out');
    expect(labelsOf(out)).toContain('From G');
    // Not the arrow that a lift's mark has, whichever way up.
    const lift = await draw(ok(view()), undefined, { route: TWO_LEVELS });
    expect(sign(lift, 'leave')).not.toBe('');
    for (const other of [sign(inside, 'leave'), sign(out, 'arrive')]) {
      expect(other).not.toBe('');
      expect(other).not.toBe(sign(lift, 'leave'));
    }
  });

  it('puts the end of a route where its last line ends, and none of its marks without a route', async () => {
    const host = await draw(ok(view()), undefined, {
      route: { legs: [TWO_LEVELS.legs[0] ?? { level: 'g', points: [] }] },
    });
    const pin = host.querySelector('[data-wayfinding="end"]')?.getBoundingClientRect();
    const here = hereCentre(host);
    const east = textCentre(host, 'East Shop');
    if (pin === undefined) throw new Error('no end');
    // 30 m east and 20 m north of "You are here": the pin's point is its lowest part.
    expect(pin.x + pin.width / 2).toBeLessThan(east.x);
    expect(pin.x).toBeGreaterThan(here.x);
    expect(pin.bottom).toBeLessThan(here.y);
    const plain = await draw(ok(view()));
    for (const what of ['route', 'leave', 'arrive', 'end']) expect(has(plain, what)).toBe(false);
  });

  it('draws one symbol for each place and its name beside it', async () => {
    const host = await draw(ok(view()));
    const symbols = host.querySelectorAll('[data-wayfinding="place"]');
    expect(symbols).toHaveLength(3);
    expect(labelsOf(host)).toEqual(expect.arrayContaining(['East Shop', 'North Room']));
  });
});

describe('renderWayfinding: the symbols', () => {
  it('draws a different symbol for each kind of place', async () => {
    const v = view();
    const [ground, upper] = v.levels;
    if (ground === undefined || upper === undefined) throw new Error('fixture');
    const places = WAYFINDING_V2_PLACE_KINDS.map((kind, n) => ({
      ref: kind,
      name: kind,
      kind,
      category: null,
      at: [-45 + 4 * n, -45 + 4 * n] as const,
    }));
    const host = await draw(ok({ ...v, levels: [{ ...ground, places }, upper] }));
    const marks = [...host.querySelectorAll('[data-wayfinding="place"]')];
    expect(marks).toHaveLength(WAYFINDING_V2_PLACE_KINDS.length);
    const looks = marks.map((mark) => {
      const glyph =
        mark.nextElementSibling?.tagName === 'text' ? mark.nextElementSibling.textContent : '';
      return `${mark.tagName} ${String(mark.getAttribute('fill'))} ${glyph}`;
    });
    expect(new Set(looks).size).toBe(WAYFINDING_V2_PLACE_KINDS.length);
  });
});

describe('renderWayfinding: the directory', () => {
  it('gives each place its level, walking time and the way to go', async () => {
    const host = await draw(ok(view({ directory: only('east', 'cafe') })));
    const east = directoryRow(host, 'East Shop');
    expect(east.querySelector('[data-wayfinding="detail"]')?.textContent).toBe('Ground');
    expect(east.querySelector('[data-wayfinding="time"]')?.textContent).toBe('3 min');
    expect(east.querySelector('[data-wayfinding="arrow"]')?.getAttribute('aria-label')).toBe(
      'ahead',
    );
    const cafe = directoryRow(host, 'Corner Café');
    expect(cafe.querySelector('[data-wayfinding="time"]')?.textContent).toBe('1 min');
    expect(cafe.querySelector('[data-wayfinding="arrow"]')?.getAttribute('aria-label')).toBe(
      'behind',
    );
  });

  it('gives the step-free time beside it only when it differs', async () => {
    const host = await draw(ok(view({ directory: only('up', 'east') })));
    const up = directoryRow(host, 'Upper Shop');
    expect(up.querySelector('[data-wayfinding="time"]')?.textContent).toBe('2 min');
    expect(up.querySelector('[data-wayfinding="detail"]')?.textContent).toBe(
      'Level 1 · Step-free 5 min',
    );
    expect(up.querySelector('[data-wayfinding="arrow"]')?.getAttribute('aria-label')).toBe('right');
    expect(directoryRow(host, 'East Shop').textContent).not.toContain('Step-free');
  });

  it('says plainly when there is no route, or no step-free route', async () => {
    const host = await draw(ok(view({ directory: only('locked', 'steps') })));
    const locked = directoryRow(host, 'Locked Room');
    expect(locked.querySelector('[data-wayfinding="time"]')?.textContent).toBe('No route');
    expect(locked.querySelector('[data-wayfinding="arrow"]')).toBeNull();
    const steps = directoryRow(host, 'Step Shop');
    expect(steps.querySelector('[data-wayfinding="time"]')?.textContent).toBe('4 min');
    expect(steps.querySelector('[data-wayfinding="detail"]')?.textContent).toBe(
      'Ground · No step-free route',
    );
  });

  it('names each category beside its colour, never by colour alone', async () => {
    vi.useFakeTimers();
    const host = await draw(ok(view()));
    // The rows may take more than one page: every heading of every page, in order.
    const names: string[] = [];
    for (let step = 0; step < 400; step += 1) {
      for (const heading of host.querySelectorAll('[data-wayfinding="category"]')) {
        expect(heading.querySelector('[data-wayfinding="swatch"]')).not.toBeNull();
        if (!names.includes(heading.textContent)) names.push(heading.textContent);
      }
      await vi.advanceTimersByTimeAsync(250);
    }
    expect(names).toEqual(['Fashion', 'Food and drink', 'Health and beauty', 'Services', 'Home']);
  });

  it('names the places with no category under their kind, with its symbol beside the words', async () => {
    const host = await draw(
      ok(
        view({
          directory: [
            row('wc', 'Toilets', { kind: 'toilet', category: null }),
            row('lib', 'Library', { kind: 'library', category: null }),
          ],
        }),
      ),
    );
    const headings = [...host.querySelectorAll('[data-wayfinding="kind"]')];
    // The words, beside the symbol (whose glyph is a picture, hidden from assistive technology).
    const words = (el: Element) =>
      [...el.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join('');
    expect(headings.map(words)).toEqual(['Toilets', 'Libraries']);
    for (const heading of headings) {
      // The symbol's glyph is a picture for the eye: hidden, so the words are the heading.
      expect(heading.querySelector('[data-wayfinding="symbol"]')?.getAttribute('aria-hidden')).toBe(
        'true',
      );
    }
    expect(directoryRow(host, 'Toilets').textContent).toContain('3 min');
  });

  it('pages through itself when the rows do not fit, at a pace it can be read', async () => {
    vi.useFakeTimers();
    const many = Array.from({ length: 40 }, (_, n) =>
      row(`r${String(n)}`, `Shop ${String(n).padStart(2, '0')}`),
    );
    const host = await draw(ok(view({ directory: many })), { width: 960, height: 540 });
    const page = () => host.querySelector('[data-wayfinding="page"]')?.textContent ?? '';
    const first = () =>
      host.querySelector('[data-wayfinding="row"] [data-wayfinding="name"]')?.textContent;
    const total = Number(/^1 \/ (\d+)$/.exec(page())?.[1]);
    expect(total).toBeGreaterThan(2);
    expect(first()).toBe('Shop 00');
    const shown = host.querySelectorAll('[data-wayfinding="row"]').length;
    // A page stays up for at least 3 s and 1.2 s for each row it shows.
    await vi.advanceTimersByTimeAsync(3000 + 1200 * shown - 100);
    expect(page()).toBe(`1 / ${String(total)}`);
    await vi.advanceTimersByTimeAsync(200);
    expect(page()).toBe(`2 / ${String(total)}`);
    expect(first()).toBe(`Shop ${String(shown).padStart(2, '0')}`);
    // Every row is on some page, in order, and it comes round to the first page again.
    const seen = new Set<string>();
    for (let n = 0; n < shown; n += 1) seen.add(`Shop ${String(n).padStart(2, '0')}`);
    const pages = [page()];
    for (let step = 0; step < 2000 && pages.length <= total; step += 1) {
      for (const el of host.querySelectorAll('[data-wayfinding="row"] [data-wayfinding="name"]')) {
        seen.add(el.textContent);
      }
      await vi.advanceTimersByTimeAsync(250);
      if (page() !== pages.at(-1)) pages.push(page());
    }
    expect(pages).toEqual([
      ...Array.from({ length: total - 1 }, (_, n) => `${String(n + 2)} / ${String(total)}`),
      `1 / ${String(total)}`,
      `2 / ${String(total)}`,
    ]);
    expect(seen.size).toBe(40);
  });

  it('puts the heading of a group on every page the group is on', async () => {
    vi.useFakeTimers();
    const many = Array.from({ length: 40 }, (_, n) => row(`r${String(n)}`, `Shop ${String(n)}`));
    const host = await draw(ok(view({ directory: many })), { width: 960, height: 540 });
    const page = () => host.querySelector('[data-wayfinding="page"]')?.textContent;
    expect(host.querySelectorAll('[data-wayfinding="category"]')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(
      3000 + 1200 * host.querySelectorAll('[data-wayfinding="row"]').length,
    );
    expect(page()).toMatch(/^2 \//);
    expect(host.querySelectorAll('[data-wayfinding="category"]')).toHaveLength(1);
  });

  it('turns no page once it is disposed', async () => {
    vi.useFakeTimers();
    const many = Array.from({ length: 40 }, (_, n) => row(`r${String(n)}`, `Shop ${String(n)}`));
    const host = await draw(ok(view({ directory: many })), { width: 960, height: 540 });
    mounted.at(-1)?.dispose();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(host.querySelector('[data-wayfinding="page"]')?.textContent).toMatch(/^1 \//);
  });

  it('changes page without motion when reduced motion is asked for, with a fade otherwise', async () => {
    vi.useFakeTimers();
    const animate = vi.spyOn(Element.prototype, 'animate');
    const many = Array.from({ length: 40 }, (_, n) => row(`r${String(n)}`, `Shop ${String(n)}`));
    const still = await draw(ok(view({ directory: many })), { width: 960, height: 540 }, {}, true);
    const page = () => still.querySelector('[data-wayfinding="page"]')?.textContent;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page()).not.toMatch(/^1 \//);
    expect(animate).not.toHaveBeenCalled();
    await draw(ok(view({ directory: many })), { width: 960, height: 540 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(animate).toHaveBeenCalled();
    animate.mockRestore();
  });

  it('says so when it lists no place', async () => {
    const host = await draw(ok(view({ directory: [] })));
    expect(directoryText(host)).toContain('No places are listed.');
    expect(host.querySelector('[data-wayfinding="page"]')?.textContent).toBe('');
  });

  it('says how many places it does not list', async () => {
    const host = await draw(ok(view({ directoryNotListed: 7 })));
    expect(directoryText(host)).toContain('7 more places on the map on your phone');
  });
});

describe('renderWayfinding: the code', () => {
  it('draws the code as a QR code and nothing else: no link, no address on the page', async () => {
    const host = await draw(ok(view()));
    const code = host.querySelector('[data-wayfinding="code"]');
    expect(code?.querySelector('path')?.getAttribute('d')).toBe(qrPath(CODE).d);
    expect(host.querySelector('a, [href], image, img, iframe, object, embed')).toBeNull();
    expect(host.textContent).not.toContain('map.example.test');
  });

  it('draws no code when the item has none', async () => {
    const host = await draw(ok(view({ code: null })));
    expect(host.querySelector('[data-wayfinding="code"]')).toBeNull();
  });
});

describe('renderWayfinding: fails closed', () => {
  it('says only that the map cannot be shown', async () => {
    for (const reason of ['map_refused', 'not_public', 'here_unknown', 'failed'] as const) {
      const host = await draw({ ok: false, reason });
      expect(host.textContent).toBe('This map cannot be shown.');
      expect(host.querySelector('svg')).toBeNull();
    }
  });

  it('draws no map when "You are here" is on no level it was given', async () => {
    const v = view();
    const host = await draw(ok({ ...v, here: { ...v.here, level: 'nowhere' } }));
    expect(host.textContent).toBe('This map cannot be shown.');
  });
});

describe('renderWayfinding: a view from any caller', () => {
  it('draws a kind, an area kind or a category outside its lists with a plain default', async () => {
    const v = view();
    const [ground, upper] = v.levels;
    if (ground === undefined || upper === undefined) throw new Error('fixture');
    // Outside the type's closed lists: what a caller other than the domain module could hand in.
    const strange = JSON.parse(
      JSON.stringify({
        ...v,
        levels: [
          {
            ...ground,
            areas: [{ ...ground.areas[0], kind: 'constructor', category: 'toString' }],
            places: [
              ...ground.places,
              { ref: 'odd', name: 'Odd Place', kind: 'teleporter', category: null, at: [-20, -20] },
            ],
          },
          upper,
        ],
        directory: [
          row('odd', 'Odd Place', { kind: 'teleporter' as never, category: '__proto__' as never }),
        ],
      }),
    ) as WayfindingScreenView;
    const host = await draw(ok(strange));
    expect(host.querySelectorAll('[data-wayfinding="place"]')).toHaveLength(4);
    expect(labelsOf(host)).toContain('Odd Place');
    expect(directoryRow(host, 'Odd Place').textContent).toContain('3 min');
    expect(directoryText(host)).toContain('Other places');
  });

  it('fails closed on a fault of its own: a code too long for a QR code', async () => {
    const host = await draw(ok(view({ code: `https://map.example.test/#t=${'A'.repeat(5000)}` })));
    expect(host.textContent).toBe('This map cannot be shown.');
    expect(host.querySelector('svg')).toBeNull();
  });
});

describe('renderWayfinding: map text is text', () => {
  const MARKUP = '<img src=x onerror="window.__pwned=1">';
  const OVERRIDE = '‮dlrow olleh';
  const LONG = 'W'.repeat(400);

  function hostile(): WayfindingScreenView {
    const v = view();
    const [ground, upper] = v.levels;
    if (ground === undefined || upper === undefined) throw new Error('fixture');
    return {
      ...v,
      levels: [
        {
          ...ground,
          name: MARKUP,
          places: [
            ...ground.places,
            { ref: 'x1', name: MARKUP, kind: 'shop', category: null, at: [-30, -30] },
            { ref: 'x2', name: OVERRIDE, kind: 'shop', category: null, at: [-30, 30] },
            { ref: 'x3', name: LONG, kind: 'shop', category: null, at: [0, -42] },
          ],
        },
        upper,
      ],
      directory: [
        row('x1', MARKUP),
        row('x2', OVERRIDE, { walkMinutes: 7, stepFreeMinutes: 7 }),
        row('x3', LONG, { walkMinutes: 9, stepFreeMinutes: 9 }),
      ],
    };
  }

  it('[B28.5] never parses a name as markup', async () => {
    const host = await draw(ok(hostile()));
    expect(host.querySelector('img')).toBeNull();
    expect((window as unknown as Record<string, unknown>)['__pwned']).toBeUndefined();
    expect(host.querySelector('[data-wayfinding="level"]')?.textContent).toBe(MARKUP);
    expect(directoryRow(host, MARKUP)).toBeDefined();
  });

  it('[B28.5] keeps a direction override inside its own name: the time beside it stays as it is', async () => {
    const host = await draw(ok(hostile()));
    const overridden = directoryRow(host, OVERRIDE);
    const name = overridden.querySelector<HTMLElement>('[data-wayfinding="name"]');
    const time = overridden.querySelector<HTMLElement>('[data-wayfinding="time"]');
    expect(time?.textContent).toBe('7 min');
    // The name is isolated: its own direction cannot run on into the time drawn after it.
    expect(name?.getAttribute('dir')).toBe('auto');
    expect(name && getComputedStyle(name).unicodeBidi).toBe('isolate');
    const nameBox = name?.getBoundingClientRect();
    const timeBox = time?.getBoundingClientRect();
    expect(nameBox && timeBox && nameBox.right <= timeBox.left).toBe(true);
  });

  it('keeps a level’s name apart from our words before it on the map', async () => {
    const v = hostile();
    const levels = v.levels.map((l) => (l.ref === 'l1' ? { ...l, shortName: OVERRIDE } : l));
    const route = {
      legs: [
        {
          level: 'g',
          points: [
            [0, 0],
            [30, 0],
          ],
        },
        {
          level: 'l1',
          points: [
            [30, 0],
            [10, 10],
          ],
        },
      ],
    } as const;
    const host = await draw(ok({ ...v, levels }), undefined, { route });
    const name = [...host.querySelectorAll('[data-wayfinding="map"] tspan')].find(
      (el) => el.textContent === OVERRIDE,
    );
    expect(name && getComputedStyle(name).unicodeBidi).toBe('isolate');
    expect(name?.parentElement?.textContent).toBe(`Up to ${OVERRIDE}`);
  });

  it('keeps a very long name inside its label and its row', async () => {
    const host = await draw(ok(hostile()));
    const label = [...host.querySelectorAll('[data-wayfinding="map"] text')].find((el) =>
      el.textContent.startsWith('WWW'),
    );
    // Cut to 24 characters and an ellipsis on the map.
    expect(label?.textContent).toBe(`${'W'.repeat(24)}…`);
    // Cut to 40 characters in the directory.
    const long = directoryRow(host, `${'W'.repeat(40)}…`);
    const name = long.querySelector<HTMLElement>('[data-wayfinding="name"]');
    const time = long.querySelector<HTMLElement>('[data-wayfinding="time"]');
    const rowBox = long.getBoundingClientRect();
    const nameBox = name?.getBoundingClientRect();
    expect(time?.textContent).toBe('9 min');
    expect(nameBox && nameBox.right <= rowBox.right).toBe(true);
    expect(nameBox && time && nameBox.right <= time.getBoundingClientRect().left).toBe(true);
  });
});
