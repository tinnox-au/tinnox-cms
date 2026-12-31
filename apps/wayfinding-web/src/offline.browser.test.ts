// The page with no internet (CMS-208), in headless Chromium: the network is cut once the map is
// drawn, and the visitor goes on. In a file of its own, as ios.browser.test.ts says of layout tests.
// The test browser's provider: it gives `cdp()` the Chrome DevTools Protocol's `send`.
import type {} from '@vitest/browser-playwright';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import demoText from '../dev-map-v2/shopping-centre.json?raw';
import { startWhole, stopPagesAfterEach } from './app.test-support.ts';
import { mapAtRest, openCentre } from './centre.test-support.ts';
import { checkSite } from './core/site.ts';
import type { PageLoad } from './platform/page-source.ts';
import { drive } from './focus.test-support.ts';
import './styles.css';
import { createMapView } from './ui/map-view.ts';

const NOTE =
  'Your phone has no internet connection. This page still works, but do not reload it. Paths closed since you opened it may not be shown.';

/**
 * Cuts the page's network, or gives it back: every request fails, and the browser reports it. Not
 * the browser's own offline mode, which also cuts the socket this test is run through, so nothing
 * could give the network back.
 */
const network = async (offline: boolean): Promise<void> => {
  await cdp().send('Network.enable');
  await cdp().send('Network.setBlockedURLs', { urls: offline ? ['http://*', 'https://*'] : [] });
  if (offline) Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  else Reflect.deleteProperty(navigator, 'onLine');
};

const byId = (id: string): HTMLElement => {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`no #${id}`);
  return found;
};
const seen = (el: HTMLElement): boolean => el.checkVisibility() && el.getClientRects().length > 0;

/** The shops whose badges the map shows, by name. */
const shops = (): readonly string[] =>
  [...document.querySelectorAll('.map-shop:not([hidden])')].map(
    (shop) => shop.getAttribute('title') ?? '',
  );

/** Types in an open picker's search and presses the first result. */
function choose(which: 'start' | 'destination', words: string): void {
  const box = document.querySelector<HTMLInputElement>(`#${which}-picker .picker-search`);
  if (box === null) throw new Error('no search box');
  box.value = words;
  box.dispatchEvent(new Event('input'));
  const result = document.querySelector<HTMLElement>(
    `#${which}-picker .search-field ~ .place-list .place[data-ref]`,
  );
  if (result === null) throw new Error(`nothing found for ${words}`);
  result.click();
}

/** The demo centre, its car park's level button with these words on it. */
const load = (shortName = 'B1'): PageLoad => {
  const text = demoText.replace(/("short_name":\s*)"B1"/, `$1"${shortName}"`);
  const checked = checkSite({ kind: 'v2', document: JSON.parse(text) as unknown });
  if (!checked.ok) throw new Error('dev-map-v2/shopping-centre.json no longer passes the checker');
  return {
    kind: 'link',
    publicTitle: 'Invented Centre',
    startRef: null,
    closures: [],
    clockOffsetMs: 0,
    checked: checked.checked,
    warnings: [],
  };
};

/** The demo centre as a link opens it, once its map is drawn. */
async function open(shortName?: string): Promise<void> {
  startWhole(load(shortName), { createMapView });
  // On the smallest phones the map has room for no shop's badge, only for the emergency symbols.
  const drawn = '.map-shop:not([hidden]), .map-amenity:not([hidden])';
  await vi.waitFor(() => expect(document.querySelector(drawn)).not.toBeNull(), 15_000);
}

let letters: HTMLStyleElement | null = null;
stopPagesAfterEach();
afterEach(async () => {
  letters?.remove();
  await network(false);
  document.documentElement.removeAttribute('style');
});

describe('a page whose phone loses the internet', { timeout: 60_000 }, () => {
  it('goes on: a search, a place, a level and a route, with no request', async () => {
    await open();
    await vi.waitFor(() => expect(shops().length).toBeGreaterThan(0), 15_000);
    await network(true);
    // The network is really gone: anything the page asked for now would fail.
    await expect(fetch('/')).rejects.toThrow(TypeError);
    const cut = performance.now();

    choose('destination', 'Tansy');
    choose('start', 'Bright Pharmacy');
    expect(byId('status').textContent).toBe('Route to Tansy Tea House');
    expect(document.querySelectorAll('#steps .step').length).toBeGreaterThan(1);
    expect(byId('summary-distance').textContent).toMatch(/^\d+ m$/);

    [...document.querySelectorAll<HTMLElement>('.level')]
      .find((level) => level.textContent.includes('Level 2'))
      ?.click();
    // The map draws the other level's shops.
    await vi.waitFor(() => {
      expect(shops()).toContain('Corvid Electronics Superstore');
      expect(shops()).not.toContain('Bright Pharmacy');
    }, 15_000);
    // By when each was asked for: one under way at the cut is entered in the list after it.
    const asked = performance.getEntriesByType('resource').filter((one) => one.startTime > cut);
    expect(asked.map((one) => one.name)).toEqual([]);
    expect(seen(byId('map-message'))).toBe(false);
  });

  it('says so while there is none, to a screen reader too, and at no other time', async () => {
    await open();
    const note = () => byId('offline-note');
    expect(seen(note())).toBe(false);
    await network(true);
    await vi.waitFor(() => expect(note().textContent).toBe(NOTE), 5_000);
    expect(seen(note())).toBe(true);
    expect(note().getAttribute('aria-live')).toBe('polite');
    await network(false);
    await vi.waitFor(() => expect(seen(note())).toBe(false), 5_000);
  });

  /** Everything a finger may be on, by its place on the screen. */
  const pressable = () =>
    [...document.querySelectorAll<HTMLElement>('button, a, input, summary')]
      // A place on the map is a button for the keyboard: a finger there is on the map.
      .filter((el) => seen(el) && getComputedStyle(el).pointerEvents !== 'none')
      .map((el) => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return `${el.textContent.trim() || el.id} ${[left, top, width, height].map(Math.round).join()}`;
      });
  const states: readonly (readonly [string, () => void])[] = [
    ['the places to choose from', () => undefined],
    [
      'the results of a search',
      () => {
        const box = document.querySelector<HTMLInputElement>('#destination-picker .picker-search');
        box?.focus();
        if (box) box.value = 'Tansy';
        box?.dispatchEvent(new Event('input'));
      },
    ],
    [
      'the steps of a route',
      () => {
        choose('destination', 'Tansy');
        choose('start', 'Bright Pharmacy');
      },
    ],
  ];

  it.each(
    [
      [390, 844],
      [360, 640],
      [1180, 820],
    ].flatMap(([w = 0, h = 0]) => states.map(([name, show]) => [name, w, h, show] as const)),
  )('moves nothing under a finger by saying so: %s, at %i by %i', async (_name, w, h, show) => {
    await page.viewport(w, h);
    // As in Safari, which does not hold what is on the screen when something comes above it.
    document.documentElement.style.setProperty('overflow-anchor', 'none');
    await open();
    show();
    for (const y of [0, 200]) {
      window.scrollTo(0, y);
      const before = pressable();
      expect(before.length).toBeGreaterThan(5);
      await network(true);
      await vi.waitFor(() => expect(seen(byId('offline-note'))).toBe(true), 5_000);
      expect(pressable()).toEqual(before);
      await network(false);
      await vi.waitFor(() => expect(seen(byId('offline-note'))).toBe(false), 5_000);
      expect(pressable()).toEqual(before);
    }
  });

  /** The page says it: the few words on a phone's map, the whole sentence on a wide screen's. */
  const said = async (): Promise<HTMLElement> => {
    await network(true);
    await vi.waitFor(() => expect(seen(byId('offline-note'))).toBe(true), 5_000);
    return byId(seen(byId('offline-tag')) ? 'offline-tag' : 'offline-note');
  };
  const meet = (a: DOMRect, b: DOMRect): boolean =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  it.each(
    [
      [390, 844, 100],
      [390, 844, 125],
      [375, 553, 100],
      [320, 568, 100],
      [844, 390, 100],
      [899, 700, 100],
      [900, 700, 100],
      [1180, 820, 100],
    ].flatMap(([w = 0, h = 0, text = 0]) =>
      ['the places to choose from', 'a route'].map((state) => [state, w, h, text] as const),
    ),
  )(
    'says it over the map, with %s, clear of every button there and at the foot, at %i by %i with text at %i per cent',
    async (state, w, h, text) => {
      await page.viewport(w, h);
      document.documentElement.style.setProperty('font-size', `${text}%`);
      await open();
      if (state === 'a route') {
        choose('destination', 'Tansy');
        choose('start', 'Bright Pharmacy');
      }
      const line = await said();
      const box = line.getBoundingClientRect();
      const map = byId('map').getBoundingClientRect();
      expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
      expect(box.top).toBeGreaterThanOrEqual(Math.max(map.top, 0));
      expect(box.left).toBeGreaterThanOrEqual(map.left);
      expect(box.right).toBeLessThanOrEqual(map.right);
      expect(box.bottom).toBeLessThanOrEqual(Math.min(map.bottom, window.innerHeight));
      const over = document.querySelectorAll('.level, .map-zoom__button, #sheet, #actions');
      expect(over.length).toBeGreaterThan(4);
      for (const other of over) {
        expect(meet(box, other.getBoundingClientRect()), other.id || other.textContent).toBe(false);
      }
    },
  );

  // A level's short name has up to 8 characters.
  it.each(
    ['Basement', 'WWWWWWWW'].flatMap((name) =>
      [
        [320, 568, 100],
        [390, 844, 125],
      ].map(([w = 0, h = 0, text = 0]) => [name, w, h, text] as const),
    ),
  )(
    'says it beside a level button that reads %s, at %i by %i with text at %i per cent',
    async (name, w, h, text) => {
      await page.viewport(w, h);
      document.documentElement.style.setProperty('font-size', `${text}%`);
      await open(name);
      const levels = [...document.querySelectorAll<HTMLElement>('.level')];
      expect(levels.map((level) => level.textContent).join()).toContain(name);
      const line = await said();
      const box = line.getBoundingClientRect();
      expect(line.id).toBe('offline-tag');
      for (const level of levels) expect(meet(box, level.getBoundingClientRect())).toBe(false);
      expect(box.right).toBeLessThanOrEqual(byId('map').getBoundingClientRect().right);
    },
  );

  /** The page and the map's names in these letters; in their own with none. */
  const lettersOf = (font: string) => {
    if (font === '') return;
    const sheet = document.createElement('style');
    sheet.textContent = `body, #map { font-family: ${font} !important; }`;
    document.head.append(sheet);
    letters = sheet;
  };

  /** A press, a move of so many pixels to the right, and the end of it, where the page takes it. */
  const drag = (x: number, y: number, by: number) => {
    const on = document.elementFromPoint(x, y);
    const send = (target: EventTarget | null, type: string, clientX: number) =>
      target?.dispatchEvent(
        new MouseEvent(type, { clientX, clientY: y, bubbles: true, buttons: 1, view: window }),
      );
    send(on, 'mousedown', x);
    if (by !== 0) for (const part of [0.5, 1]) send(window.document, 'mousemove', x + by * part);
    send(by === 0 ? on : window.document, 'mouseup', x + by);
    send(on, 'click', x + by);
  };
  const middle = (el: HTMLElement): readonly [number, number] => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return [left + width / 2, top + height / 2];
  };

  it.each([
    [390, 844],
    [1180, 820],
  ])('chooses no place hidden under it, at %i by %i', async (w, h) => {
    await page.viewport(w, h);
    await open();
    await vi.waitFor(() => expect(shops().length).toBeGreaterThan(0), 15_000);
    const line = await said();
    // The line lies on a shop: moved there, as the map may be moved under it.
    const shop = document.querySelector<HTMLElement>('.map-shop:not([hidden]) > :first-child');
    if (shop === null) throw new Error('no shop on the map');
    const [x, y] = middle(shop);
    const at = line.getBoundingClientRect();
    line.style.setProperty('translate', `${x - at.left - 20}px ${y - at.top - 10}px`);
    drag(x, y, 0);
    expect(byId('destination-name').textContent).toBe('Choose where you are going');
    // The same tap once the line has gone.
    await network(false);
    await vi.waitFor(() => expect(seen(line)).toBe(false), 5_000);
    drag(x, y, 0);
    expect(byId('destination-name').textContent).not.toBe('Choose where you are going');
  });

  /** The label of a place, once it has not moved for half a second in which the page was drawn. */
  const atRest = async (label: () => HTMLElement | null, name: string): Promise<HTMLElement> => {
    let [last, since, frames] = ['', performance.now(), 0];
    let frame = requestAnimationFrame(function drawn() {
      frames += 1;
      frame = requestAnimationFrame(drawn);
    });
    await vi
      .waitFor(() => {
        const now = label()?.style.transform ?? '';
        if (now !== last) [last, since, frames] = [now, performance.now(), 0];
        expect(label()?.textContent).toContain(name);
        expect(performance.now() - since).toBeGreaterThan(500);
        expect(frames).toBeGreaterThan(5);
      }, 10_000)
      .finally(() => cancelAnimationFrame(frame));
    return label() as HTMLElement;
  };

  it.each([
    [320, 568],
    [1180, 820],
  ])('leaves an emergency symbol that lies over it to be pressed, at %i by %i', async (w, h) => {
    await page.viewport(w, h);
    await open();
    // Before the map's first fit the defibrillator is near enough to take the press beside it.
    const sign = await atRest(
      () =>
        [...document.querySelectorAll<HTMLElement>('.map-amenity.is-emergency')].find(
          (one) => !one.hidden && one.textContent.includes('First Aid'),
        ) ?? null,
      'First Aid',
    );
    const line = await said();
    const [x, y] = middle(sign.firstElementChild as HTMLElement);
    const at = line.getBoundingClientRect();
    line.style.setProperty(
      'translate',
      `${x - at.left - at.width / 2}px ${y - at.top - at.height / 2}px`,
    );
    // On the line beside the symbol: nothing, whatever is under it.
    drag(x - 40, y, 0);
    expect(byId('destination-name').textContent).toBe('Choose where you are going');
    drag(x, y, 0);
    expect(byId('destination-name').textContent).toBe('First Aid');
  });

  it.each([
    [320, 568],
    [1180, 820],
  ])('lies under the emergency symbols, and lets the map be dragged, at %i by %i', async (w, h) => {
    await page.viewport(w, h);
    await open();
    const sign = document.querySelector<HTMLElement>('.map-amenity.is-emergency:not([hidden])');
    if (sign === null) throw new Error('no emergency symbol on the map');
    const line = await said();
    const [x, y] = middle(line);
    const before = sign.style.transform;
    drag(x, y, 30);
    await vi.waitFor(() => expect(sign.style.transform).not.toBe(before));
    expect(byId('destination-name').textContent).toBe('Choose where you are going');
    // Which of the two is painted above, where they meet: neither takes a press by itself.
    const badge = sign.firstElementChild as HTMLElement;
    const at = line.getBoundingClientRect();
    const [signX, signY] = middle(badge);
    line.style.setProperty(
      'translate',
      `${signX - at.left - at.width / 2}px ${signY - at.top - at.height / 2}px`,
    );
    for (const el of [line, sign, badge]) el.style.setProperty('pointer-events', 'auto');
    expect(document.elementFromPoint(signX, signY)?.closest('.map-amenity')).toBe(sign);
  });

  // The starts that were under it, at one size or another, before the fit kept clear of it.
  const WIDE = ['Bright Pharmacy', 'Information Desk', 'Bean Theory', 'Wren', 'Main Entrance'];
  const PHONE = ['Volt', 'Orbit', 'Harlow', 'Ironwood', 'Tidal'];
  // The letters are the phone's own, and their width decides how many lines the top of the page
  // takes, and so how much of the map is in sight: wide ones (DejaVu Sans is Verdana's on Linux).
  const LETTERS = [
    ['its own', ''],
    ['wide', "Verdana, 'DejaVu Sans', sans-serif"],
  ] as const;
  /** The start's label, once it is at rest. */
  const startAtRest = (start: string) =>
    atRest(() => document.querySelector<HTMLElement>('.is-start:not([hidden])'), start);

  // Where the map has the room for it. On smaller phones the destination comes first (below).
  it.each(
    (
      [
        [1180, 820, 100, WIDE],
        [1024, 768, 100, WIDE],
        [1366, 768, 150, WIDE],
        [390, 844, 100, PHONE],
      ] as const
    ).flatMap(([w, h, text, starts]) =>
      LETTERS.map(([name, font]) => [w, h, text, name, font, starts] as const),
    ),
  )(
    'hides no start of a route fitted after it came, at %i by %i with text at %i per cent in %s letters',
    async (w, h, text, _name, font, starts) => {
      await page.viewport(w, h);
      document.documentElement.style.setProperty('font-size', `${text}%`);
      lettersOf(font);
      await open();
      const line = await said();
      choose('destination', 'Tansy');
      for (const start of starts) {
        if (byId('start-picker').hidden) byId('start-field').click();
        choose('start', start);
        const label = await startAtRest(start);
        expect(meet(label.getBoundingClientRect(), line.getBoundingClientRect()), start).toBe(
          false,
        );
      }
    },
  );

  // The line stands a rem off the map's foot, which is as far as a cover may be at 100 per cent: it
  // is one only by the size of the text.
  it.each(LETTERS)(
    'hides no destination of a route fitted with text at 150 per cent, in %s letters',
    async (_name, font) => {
      await page.viewport(1366, 768);
      document.documentElement.style.setProperty('font-size', '150%');
      lettersOf(font);
      await open();
      const line = await said();
      choose('destination', 'Main Gate');
      choose('start', 'Loading Dock');
      await startAtRest('Loading Dock');
      for (const end of ['.is-destination:not([hidden])', '.map-pin']) {
        const box = document.querySelector(end)?.getBoundingClientRect();
        expect(box?.height, end).toBeGreaterThan(0);
        expect(meet(box as DOMRect, line.getBoundingClientRect()), end).toBe(false);
      }
    },
  );

  // Driving, the page is taller than the screen, and the map with it.
  it.each([
    [1366, 768, 'Main Gate', 'Loading Dock'],
    [1366, 768, 'Loading Dock', 'Main Gate'],
    [1280, 800, 'Main Gate', 'Loading Dock'],
    [1280, 800, 'Loading Dock', 'Main Gate'],
  ])(
    'hides no end of a way to drive, at %i by %i with text at 150 per cent in wide letters, from %s to %s',
    async (w, h, start, destination) => {
      await page.viewport(w, h);
      document.documentElement.style.setProperty('font-size', '150%');
      lettersOf(LETTERS[1][1]);
      await open();
      const line = await said();
      choose('destination', destination);
      choose('start', start);
      drive('4.2');
      await startAtRest(start);
      expect(byId('map').getBoundingClientRect().bottom).toBeGreaterThan(h);
      for (const end of ['.is-start:not([hidden])', '.is-destination:not([hidden])']) {
        const box = document.querySelector(end)?.getBoundingClientRect();
        expect(box?.top, end).toBeGreaterThan(0);
        expect(box?.bottom, end).toBeLessThan(h);
        expect(meet(box as DOMRect, line.getBoundingClientRect()), end).toBe(false);
      }
    },
  );

  it.each(
    (
      [
        [1366, 768, 150, 'Main Entrance', 'Harlow'],
        [390, 664, 125, 'Ironwood', 'Teal'],
        [320, 568, 100, 'Ironwood', 'Teal'],
      ] as const
    ).flatMap((route) => LETTERS.map(([name, font]) => [...route, name, font] as const)),
  )(
    'pushes no destination away for the start’s name, at %i by %i with text at %i per cent, from %s to %s in %s letters',
    async (w, h, text, start, destination, _name, font) => {
      await page.viewport(w, h);
      document.documentElement.style.setProperty('font-size', `${text}%`);
      lettersOf(font);
      await open();
      await said();
      choose('destination', destination);
      choose('start', start);
      /** How much of it is in the map and not under the page's foot, in pixels of its height. */
      const inSight = (selector: string): number => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        if (box === undefined) throw new Error(`no ${selector}`);
        const map = byId('map').getBoundingClientRect();
        const foot = ['sheet', 'actions']
          .map((id) => byId(id).getBoundingClientRect())
          .filter((part) => part.left < map.right && map.left < part.right)
          .map((part) => part.top);
        return Math.max(0, Math.min(box.bottom, map.bottom, ...foot) - Math.max(box.top, map.top));
      };
      const shown = () => ['.is-destination:not([hidden])', '.map-pin'].map(inSight);
      const label = await startAtRest(start);
      const withName = shown();
      // The same fit with no name to make room for: the start's label is taken as empty.
      for (const size of ['offsetWidth', 'offsetHeight'])
        Object.defineProperty(label, size, { configurable: true, value: 0 });
      byId('recentre').click();
      await startAtRest(start);
      const without = shown();
      withName.forEach((seenOfIt, n) => {
        expect(seenOfIt).toBeGreaterThanOrEqual((without[n] ?? 0) - 1);
      });
      expect(withName[1]).toBeGreaterThan(0);
    },
  );

  it('does not move the map when it comes', async () => {
    await page.viewport(1180, 820);
    const map = await openCentre();
    await vi.waitFor(() => expect(shops().length).toBeGreaterThan(0), 15_000);
    const where = () =>
      [...document.querySelectorAll<HTMLElement>('.map-shop')].map((shop) => shop.style.transform);
    await mapAtRest(map);
    const before = where();
    await said();
    await mapAtRest(map);
    expect(where()).toEqual(before);
  });

  it.each([
    ['the map cannot be drawn', 100, () => null],
    ['the text is twice as large, so the map has no room', 200, createMapView],
  ])('says it at the end of the page alone where %s', async (_name, text, map) => {
    await page.viewport(390, 844);
    document.documentElement.style.setProperty('font-size', `${text}%`);
    startWhole(load(), { createMapView: map });
    await network(true);
    await vi.waitFor(() => expect(seen(byId('offline-note'))).toBe(true), 5_000);
    const tag = byId('offline-tag');
    expect(seen(tag) && tag.getBoundingClientRect().right > 0).toBe(false);
  });

  it('does not say it on a page that has no map: "still works" would be untrue', async () => {
    await network(true);
    startWhole({ kind: 'message', message: 'try_again', detail: [] });
    await vi.waitFor(() => expect(seen(byId('problems'))).toBe(true));
    expect(byId('offline-note').hidden).toBe(true);
    expect(byId('offline-tag').hidden).toBe(true);
  });
});
