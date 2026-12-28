// The places on the map as buttons (CMS-243): one stop of the Tab key, the arrow keys between them,
// and a finger or a mouse on one as before. In a file of its own, as ios.browser.test.ts says of
// layout tests.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import './a11y.test-support.ts';
import { stopPagesAfterEach } from './app.test-support.ts';
import {
  byId,
  centreWith,
  drawn,
  LINK,
  mapAtRest,
  openCentre,
  refOf,
} from './centre.test-support.ts';
import { contrast } from './core/contrast.test-support.ts';
import { drive } from './focus.test-support.ts';
import './styles.css';

stopPagesAfterEach();
beforeEach(() => page.viewport(1280, 800));

const shown = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>('.map-shop:not([hidden]), .map-amenity:not([hidden])'),
];
const named = (name: string): HTMLElement => {
  const found = shown().find((marker) => marker.title === name);
  if (found === undefined) throw new Error(`${name} is not on the map`);
  return found;
};
const middle = (marker: Element): { x: number; y: number } => {
  const { left, right, top, bottom } = (marker.firstElementChild ?? marker).getBoundingClientRect();
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
};
/** Where a place is drawn: the middle of a shop's label, or of a symbol, whose name is under it. */
const placeOf = (marker: HTMLElement): { x: number; y: number } => {
  if (marker.classList.contains('map-amenity')) return middle(marker);
  const { left, right, top, bottom } = marker.getBoundingClientRect();
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
};
const focused = () => document.activeElement as HTMLElement;

/** Tabs from the drawing of the map to the one stop among its places, after these keys on it. */
async function toThePlaces(map: MapLibreMap, ...keys: readonly string[]): Promise<void> {
  map.getCanvas().focus();
  for (const key of keys) {
    await userEvent.keyboard(key);
    await mapAtRest(map);
  }
  await userEvent.keyboard('{Tab}');
}

async function open(values = ''): Promise<MapLibreMap> {
  const map = await openCentre(values);
  await mapAtRest(map);
  return map;
}

describe('the places on the map, with a keyboard or a screen reader', () => {
  it('are named buttons, and one of them is the stop of the Tab key', async () => {
    const map = await open();
    expect(shown().length).toBeGreaterThan(5);
    for (const marker of shown()) {
      expect(marker.tagName).toBe('BUTTON');
      expect(marker.getAttribute('aria-label')).toContain(marker.title);
    }
    expect(shown().filter((marker) => marker.tabIndex === 0)).toHaveLength(1);
    await toThePlaces(map);
    expect(shown()).toContain(focused());
    await userEvent.keyboard('{Tab}');
    expect(focused().getAttribute('aria-label')).toBe('Zoom in');
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    expect(shown()).toContain(focused());
  });

  it.each([
    ['{ArrowRight}', '{ArrowLeft}', 'x'],
    ['{ArrowDown}', '{ArrowUp}', 'y'],
  ] as const)('are all reached with %s and %s, and the map stays', async (on, back, axis) => {
    const map = await open();
    const centre = map.getCenter().toString();
    await toThePlaces(map);
    const box = map.getContainer().getBoundingClientRect();
    const covers = [byId('level-picker'), document.querySelector('.map-zoom')].map((cover) =>
      cover?.getBoundingClientRect(),
    );
    const inSight = shown().filter((marker) => {
      const { x, y } = middle(marker);
      return (
        x > box.left + 5 &&
        x < box.right - 5 &&
        y > box.top + 5 &&
        y < box.bottom - 5 &&
        !covers.some(
          (c) =>
            c !== undefined &&
            x > c.left - 5 &&
            x < c.right + 5 &&
            y > c.top - 25 &&
            y < c.bottom + 5,
        )
      );
    });
    const go = async (key: string) => {
      const seen = [focused()];
      for (;;) {
        await userEvent.keyboard(key);
        if (seen.includes(focused())) return seen;
        seen.push(focused());
      }
    };
    await go(back);
    const seen = await go(on);
    expect(inSight.filter((marker) => !seen.includes(marker)).map(({ title }) => title)).toEqual(
      [],
    );
    const along = seen.map((marker) => placeOf(marker)[axis]);
    along.forEach((at, n) => expect(at).toBeGreaterThanOrEqual((along[n - 1] ?? -Infinity) - 1));
    expect(map.getCenter().toString()).toBe(centre);
    expect(shown().filter((marker) => marker.tabIndex === 0)).toEqual([focused()]);
  });

  it.each(['{Enter}', ' ', 'a click with no finger'])(
    'are chosen with %s, as by a tap',
    async (how) => {
      await open();
      const marker = named('Harlow & Finch');
      marker.focus();
      if (how === 'a click with no finger') marker.click();
      else await userEvent.keyboard(how);
      expect(byId('destination-name').textContent).toBe('Harlow & Finch');
      // As after a tap: the start is asked for next, and has the focus.
      expect(byId('start-picker').hidden).toBe(false);
      expect(byId('start-picker').contains(focused())).toBe(true);
      named('Greenway Market').click();
      expect(byId('start-name').textContent).toBe('Greenway Market');
      expect(byId('destination-name').textContent).toBe('Harlow & Finch');
    },
  );

  it('keep the focus on the map when the one that had it goes', async () => {
    const map = await open();
    const lost: (Element | null)[] = [];
    const goneFrom = async (how: () => void) => {
      await vi.waitFor(() => expect(shown()).toContain(named('Harlow & Finch')), 10_000);
      await mapAtRest(map);
      const marker = named('Harlow & Finch');
      marker.focus({ preventScroll: true });
      expect(focused()).toBe(marker);
      how();
      await mapAtRest(map);
      lost.push(focused());
    };
    // Zoomed out until no badge has room, on another level, and moved off the side.
    await goneFrom(() => map.zoomTo(14));
    byId('recentre').click();
    await goneFrom(() => document.querySelector<HTMLElement>('.level')?.click());
    [...document.querySelectorAll<HTMLElement>('.level')][2]?.click();
    await goneFrom(() => map.panBy([2_000, 0]));
    expect(lost).toEqual([map.getCanvas(), map.getCanvas(), map.getCanvas()]);
  });

  it('keep the focus on one that stays', async () => {
    const map = await open();
    const marker = named('Harlow & Finch');
    const { x, y } = middle(marker);
    const { left, top } = map.getContainer().getBoundingClientRect();
    map.jumpTo({ center: map.unproject([x - left, y - top]) });
    await mapAtRest(map);
    marker.focus({ preventScroll: true });
    await userEvent.keyboard('+');
    await mapAtRest(map);
    expect(focused()).toBe(marker);
  });

  it('say that a kiosk is no destination, and is a start', async () => {
    const load = { ...LINK, checked: centreWith({ 'Information Desk': 'kiosk' }) };
    const map = await openCentre(`&from=${refOf('Wren & Willow Books')}`, {}, load);
    await mapAtRest(map);
    map.zoomTo(20);
    await mapAtRest(map);
    const kiosk = [...document.querySelectorAll<HTMLElement>('.map-amenity, .map-shop')].find(
      ({ title }) => title === 'Information Desk',
    );
    if (byId('destination-picker').hidden) byId('destination-field').click();
    expect(kiosk?.getAttribute('aria-disabled')).toBe('true');
    byId('start-field').click();
    expect(kiosk?.getAttribute('aria-disabled')).toBeNull();
    kiosk?.click();
    expect(byId('start-name').textContent).toBe('Information Desk');
  });
});

describe('a finger or a mouse on a place', () => {
  it('meets the map, which pans, zooms and chooses as it did', async () => {
    const map = await open();
    const marker = named('Harlow & Finch');
    const at = middle(marker);
    // Nothing of a marker takes a press, so no browser gives it the focus or keeps a drag from
    // the map.
    for (const each of shown()) {
      const { x, y } = middle(each);
      const under = document.elementFromPoint(x, y);
      expect(each.contains(under)).toBe(false);
    }
    expect(document.elementFromPoint(at.x, at.y)).toBe(map.getCanvas());
    const box = map.getCanvas().getBoundingClientRect();
    const position = { x: at.x - box.left, y: at.y - box.top };
    const before = map.getCenter().lng;
    await userEvent.dragAndDrop(map.getCanvas(), map.getCanvas(), {
      sourcePosition: position,
      targetPosition: { x: position.x + 120, y: position.y },
    });
    await mapAtRest(map);
    expect(map.getCenter().lng).toBeLessThan(before);
    expect(byId('destination-name').textContent).toBe('Choose where you are going');
    const now = middle(named('Harlow & Finch'));
    await userEvent.click(map.getCanvas(), {
      position: { x: now.x - box.left, y: now.y - box.top },
    });
    expect(byId('destination-name').textContent).toBe('Harlow & Finch');
  });
});

describe('a place on the map that has the focus', () => {
  /** The middle of a badge or a symbol, on the screen. */
  const at = (marker: HTMLElement) => {
    const { x, y } = middle(marker);
    return new DOMPoint(x, y);
  };
  const isUnder = (marker: HTMLElement, cover: HTMLElement) => {
    const { x, y } = at(marker);
    const box = cover.getBoundingClientRect();
    return x > box.left && x < box.right && y > box.top && y < box.bottom;
  };
  /** Every place that the arrow keys come to, with what is wrong where each of them is. */
  const alongAll = async (wrong: (marker: HTMLElement) => string | null) => {
    const found = new Set<string>();
    const met = new Set<HTMLElement>();
    for (const key of ['{ArrowDown}', '{ArrowUp}', '{ArrowRight}', '{ArrowLeft}']) {
      for (let before = null; before !== focused();) {
        before = focused();
        met.add(before);
        const said = wrong(before);
        if (said !== null) found.add(`${before.title}: ${said}`);
        await userEvent.keyboard(key);
      }
    }
    expect(met.size).toBeGreaterThan(1);
    return [...found];
  };
  const offline = () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  };
  afterEach(async () => {
    Reflect.deleteProperty(navigator, 'onLine');
    await commands.emulateColorScheme(null);
  });

  // The colour of the ring is not 3:1 from every shop it can lie on: it is from the band inside it.
  it.each(['light', 'dark'] as const)('has a ring of two colours, in the %s', async (scheme) => {
    await commands.emulateColorScheme(scheme);
    const map = await open();
    await toThePlaces(map);
    const poor: string[] = [];
    for (const marker of shown()) {
      marker.focus({ preventScroll: true });
      const { left, top, height } = marker.getBoundingClientRect();
      // From the ring's outer edge to the marker's own: the ring, then the band.
      const { data } = await drawn(
        new DOMRect(Math.round(left) - 6, Math.round(top + height / 2), 6, 1),
      );
      const colours = Array.from({ length: 6 }, (_, n) =>
        [0, 1, 2].reduce(
          (hex, c) => hex + (data[4 * n + c] ?? 0).toString(16).padStart(2, '0'),
          '#',
        ),
      );
      const [ring = '', band = ''] = [colours[1], colours[4]];
      if (contrast(ring, band) < 3) poor.push(`${marker.title}: ${colours.join(' ')}`);
    }
    expect(poor).toEqual([]);
  });

  it.each([
    ['zoomed in', false],
    ['zoomed in, with no internet', true],
    ['driving', false],
    ['driving, with no internet', true],
  ])('is on the screen where the map is taller than it: %s', async (what, without) => {
    await page.viewport(932, 430);
    if (without) offline();
    const driving = what.startsWith('driving');
    const map = await open(
      driving ? `&from=${refOf('Main Gate')}&to=${refOf('Loading Dock')}` : '',
    );
    if (driving) drive('4.2');
    await mapAtRest(map);
    await toThePlaces(map, ...(driving ? [] : ['+', '{ArrowUp}', '{ArrowUp}']));
    expect(
      await alongAll((marker) => {
        const { y } = at(marker);
        // Its ring too: 6 px round it.
        if (y < 6 || y > innerHeight - 6) return `at ${Math.round(y)} of ${innerHeight}`;
        if (without && !marker.matches('.is-emergency') && isUnder(marker, byId('offline-note')))
          return 'under the line for no internet';
        return null;
      }),
    ).toEqual([]);
  });

  it.each([
    [1280, 720, ['+', '{ArrowUp}']],
    [1366, 768, ['+', '{ArrowUp}', '{ArrowUp}', '{ArrowRight}', '+']],
  ] as const)('is not under the line for no internet, at %i by %i', async (w, h, keys) => {
    await page.viewport(w, h);
    offline();
    const map = await open();
    await toThePlaces(map, ...keys);
    expect(
      await alongAll((marker) =>
        !marker.matches('.is-emergency') && isUnder(marker, byId('offline-note'))
          ? 'under it'
          : null,
      ),
    ).toEqual([]);
  });
});
