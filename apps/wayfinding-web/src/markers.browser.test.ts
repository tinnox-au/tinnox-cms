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
  placeCalled,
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

describe('the places on the map, with a keyboard or a screen reader', { timeout: 60_000 }, () => {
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

describe('a finger or a mouse on a place', { timeout: 60_000 }, () => {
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

describe('a place on the map that has the focus', { timeout: 60_000 }, () => {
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
  const alongAll = async (wrong: (marker: HTMLElement) => string | null, least = 2) => {
    const map = byId('map');
    const found = new Set<string>();
    const met = new Set<HTMLElement>();
    for (const key of ['{ArrowDown}', '{ArrowUp}', '{ArrowRight}', '{ArrowLeft}']) {
      for (let before = null; before !== focused();) {
        before = focused();
        expect([map.scrollLeft, map.scrollTop]).toEqual([0, 0]);
        met.add(before);
        const said = wrong(before);
        if (said !== null) found.add(`${before.title}: ${said}`);
        await userEvent.keyboard(key);
      }
    }
    expect(met.size).toBeGreaterThanOrEqual(least);
    return [...found];
  };
  const offline = () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  };
  afterEach(async () => {
    Reflect.deleteProperty(navigator, 'onLine');
    document.body.style.removeProperty('font-family');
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

  // The sentence stands a little off the map's foot: a label can have its middle in that strip.
  it('is not between the line for no internet and the foot of the map', async () => {
    await page.viewport(932, 430);
    document.body.style.setProperty('font-family', "Verdana, 'DejaVu Sans', sans-serif");
    offline();
    const map = await open(
      `&from=${refOf('Ashgrove Department Store')}&to=${refOf('Corvid Electronics Superstore')}`,
    );
    map.getCanvas().focus();
    await userEvent.keyboard('+');
    await mapAtRest(map);
    window.scrollTo(0, 5_000);
    const label = named('Moss & Cedar Skincare');
    const [strip, foot] = [byId('offline-note'), map.getContainer()].map(
      (part) => part.getBoundingClientRect().bottom,
    );
    map.panBy([0, placeOf(label).y - ((strip ?? 0) + (foot ?? 0)) / 2], { animate: false });
    await mapAtRest(map);
    expect(placeOf(label).y).toBeGreaterThan(strip ?? 0);
    expect(placeOf(label).y).toBeLessThan(foot ?? 0);
    expect(isUnder(label, byId('offline-note'))).toBe(true);
    await userEvent.keyboard('{Tab}');
    expect(
      await alongAll((marker) =>
        !marker.matches('.is-emergency') && isUnder(marker, byId('offline-note'))
          ? 'under it'
          : null,
      ),
    ).toEqual([]);
  });

  /** Move the map, without a fit, until this place is at the given point on the screen. */
  const bringTo = async (map: MapLibreMap, name: string, x: number, y: number) => {
    const [lon = 0, lat = 0] = placeCalled(name).geometry.coordinates;
    map.jumpTo({ center: [lon, lat], zoom: 20 });
    await mapAtRest(map);
    const here = placeOf(named(name));
    map.panBy([here.x - x, here.y - y], { animate: false });
    await mapAtRest(map);
    return named(name);
  };
  const metFrom = async (map: MapLibreMap) => {
    await toThePlaces(map);
    const met: string[] = [];
    await alongAll(({ title }) => (met.push(title), null), 1);
    return met;
  };

  const zoomBox = () => {
    const buttons = document.querySelector('.map-zoom');
    if (buttons === null) throw new Error('The map has no zoom buttons');
    return buttons.getBoundingClientRect();
  };

  it('keeps a second arrow press in the same frame from choosing a shop under the zoom buttons', async () => {
    const map = await open();
    const container = map.getContainer();
    const { left, right } = zoomBox();
    const foot = container.getBoundingClientRect().bottom;
    const bean = await bringTo(map, 'Bean Theory', (left + right) / 2, foot - 14);

    named('Bright Pharmacy').focus();
    await mapAtRest(map);
    expect(focused().title).toBe('Bright Pharmacy');
    expect([container.scrollLeft, container.scrollTop]).toEqual([0, 0]);
    const { x, y } = placeOf(bean);
    const zoom = zoomBox();
    expect(x > zoom.left && x < zoom.right && y > zoom.top && y < zoom.bottom).toBe(true);
    const books = named('Wren & Willow Books');
    expect(books.getBoundingClientRect().bottom).toBeGreaterThan(
      container.getBoundingClientRect().bottom,
    );

    // Both presses must reach the map before the browser sends a scroll event.
    const down = () =>
      focused().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
      );
    down();
    expect(focused().title).toBe(books.title);
    down();
    expect(focused().title).toBe(books.title);
    expect([container.scrollLeft, container.scrollTop]).toEqual([0, 0]);
  });

  it('puts the map back immediately for an emergency symbol cut at the bottom', async () => {
    const map = await open();
    const container = map.getContainer();
    const { left, right, bottom } = container.getBoundingClientRect();
    const symbol = await bringTo(map, 'First Aid', (left + right) / 2, bottom - 5);
    const foot = container.getBoundingClientRect().bottom;
    const { x, y } = placeOf(symbol);
    expect(symbol.matches('.is-emergency')).toBe(true);
    expect(x).toBeLessThan(zoomBox().left);
    expect(y).toBeLessThan(foot);
    expect(symbol.getBoundingClientRect().bottom).toBeGreaterThan(foot);
    symbol.focus();
    expect(focused()).toBe(symbol);
    expect([container.scrollLeft, container.scrollTop]).toEqual([0, 0]);
  });

  // A symbol has its own middle there, in sight, where a shop's label has only its name.
  it.each(['Main Entrance', 'Stairs A'])(
    'may be a symbol under the line for no internet, at the foot of the map: %s',
    async (name) => {
      offline();
      const map = await open();
      const line = byId('offline-note').getBoundingClientRect();
      const foot = map.getContainer().getBoundingClientRect().bottom;
      expect(foot - line.bottom).toBeGreaterThan(8);
      const symbol = await bringTo(map, name, line.left + 100, (line.bottom + foot) / 2);
      expect(isUnder(symbol, byId('offline-note'))).toBe(false);
      expect(await metFrom(map)).toContain(name);
    },
  );

  // The emergency symbols are drawn over both.
  it.each([
    [390, 844, 'offline-tag'],
    [1280, 800, 'offline-note'],
  ])('may be an emergency symbol over a line for no internet, at %i by %i', async (w, h, id) => {
    await page.viewport(w, h);
    offline();
    const map = await open();
    const { left, top, right, bottom } = byId(id).getBoundingClientRect();
    const symbol = await bringTo(map, 'First Aid', (left + right) / 2, (top + bottom) / 2);
    const box = symbol.getBoundingClientRect();
    expect([box.left > left, box.right < right, box.top > top, box.bottom < bottom]).toEqual(
      Array(4).fill(true),
    );
    expect(await metFrom(map)).toContain('First Aid');
  });

  // On a narrow screen the few words lie over the map's top, and go with it: no scrolling parts
  // them from a place, and what they cover is where they are drawn.
  it.each([
    [
      390,
      844,
      'Ashgrove Department Store',
      'Corvid Electronics Superstore',
      ['+', '{ArrowDown}', '{ArrowDown}'],
      0,
    ],
    [640, 400, 'Ashgrove Department Store', 'Corvid Electronics Superstore', ['+'], 0],
    [768, 1024, 'West Exit', 'First Aid', [], 150],
  ] as const)(
    'moves no page for the words over the map, at %i by %i',
    async (w, h, from, to, keys, down) => {
      await page.viewport(w, h);
      offline();
      const map = await open(`&from=${refOf(from)}&to=${refOf(to)}`);
      map.getCanvas().focus();
      for (const key of keys) {
        await userEvent.keyboard(key);
        await mapAtRest(map);
      }
      if (down > 0) window.scrollTo(0, down);
      const tag = byId('offline-tag');
      const [top, box] = [scrollY, map.getContainer().getBoundingClientRect()];
      // The whole map is on the screen, so no place on it needs the page to scroll.
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(h - 64);
      await userEvent.keyboard('{Tab}');
      const met = new Set<HTMLElement>();
      expect(
        await alongAll((marker) => {
          met.add(marker);
          if (scrollY !== top) return `the page went from ${top} to ${scrollY}`;
          const [a, b] = [marker.getBoundingClientRect(), tag.getBoundingClientRect()];
          const hidden =
            a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;
          return hidden && !marker.matches('.is-emergency') ? 'under the words' : null;
        }, 1),
      ).toEqual([]);
      const covers = [byId('level-picker'), document.querySelector<HTMLElement>('.map-zoom'), tag];
      const missed = shown().filter((marker) => {
        const { x, y } = at(marker);
        return (
          !met.has(marker) &&
          x > box.left + 5 &&
          x < box.right - 5 &&
          y > box.top + 5 &&
          y < box.bottom - 25 &&
          !covers.some((cover) => cover !== null && isUnder(marker, cover))
        );
      });
      expect(missed.map(({ title }) => title)).toEqual([]);
    },
  );

  it('is not wholly under the words over the map', async () => {
    await page.viewport(390, 844);
    offline();
    const map = await open();
    const [lon = 0, lat = 0] = placeCalled('Stairs A').geometry.coordinates;
    map.jumpTo({ center: [lon, lat], zoom: 20 });
    await mapAtRest(map);
    const symbol = named('Stairs A');
    const tag = byId('offline-tag').getBoundingClientRect();
    const here = middle(symbol);
    expect(symbol.offsetHeight).toBeLessThan(tag.height);
    map.panBy([here.x - (tag.left + tag.right) / 2, here.y - (tag.top + tag.bottom) / 2]);
    await mapAtRest(map);
    expect(isUnder(symbol, byId('offline-tag'))).toBe(true);
    const metNow = async () => {
      await toThePlaces(map);
      const met: string[] = [];
      await alongAll(({ title }) => (met.push(title), null), 1);
      return met;
    };
    expect(await metNow()).not.toContain('Stairs A');
    // Half clear of them, it is a stop again.
    map.panBy([0, -Math.round(tag.height / 2)]);
    await mapAtRest(map);
    expect(await metNow()).toContain('Stairs A');
  });
});
