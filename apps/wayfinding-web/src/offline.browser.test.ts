// The page with no internet (CMS-208), in headless Chromium: the network is cut once the map is
// drawn, and the visitor goes on. In a file of its own, as ios.browser.test.ts says of layout tests.
// The test browser's provider: it gives `cdp()` the Chrome DevTools Protocol's `send`.
import type {} from '@vitest/browser-playwright';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import demoText from '../dev-map-v2/shopping-centre.json?raw';
import { startWhole, stopPagesAfterEach } from './app.test-support.ts';
import { checkSite } from './core/site.ts';
import type { PageLoad } from './platform/page-source.ts';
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

const load = (): PageLoad => {
  const checked = checkSite({ kind: 'v2', document: JSON.parse(demoText) as unknown });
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
async function open(): Promise<void> {
  startWhole(load(), { createMapView });
  // On the smallest phones the map has room for no shop's badge, only for the emergency symbols.
  const drawn = '.map-shop:not([hidden]), .map-amenity:not([hidden])';
  await vi.waitFor(() => expect(document.querySelector(drawn)).not.toBeNull(), 15_000);
}

stopPagesAfterEach();
afterEach(async () => {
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
      .filter(seen)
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

  it.each([
    [390, 844, 100],
    [375, 553, 100],
    [320, 568, 100],
    [390, 844, 125],
    [899, 700, 100],
    [900, 700, 100],
    [1180, 820, 100],
  ])(
    'says it over the foot of the map, clear of the buttons there, at %i by %i with text at %i per cent',
    async (w, h, text) => {
      await page.viewport(w, h);
      document.documentElement.style.setProperty('font-size', `${text}%`);
      await open();
      await network(true);
      await vi.waitFor(() => expect(seen(byId('offline-note'))).toBe(true), 5_000);
      // A phone's map has room for a few words, a wide screen's for all of them.
      const line = byId(seen(byId('offline-tag')) ? 'offline-tag' : 'offline-note');
      const box = line.getBoundingClientRect();
      const map = byId('map').getBoundingClientRect();
      expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
      expect(box.top).toBeGreaterThanOrEqual(map.top);
      expect(box.left).toBeGreaterThanOrEqual(map.left);
      expect(box.right).toBeLessThanOrEqual(map.right);
      const sheet = byId('sheet').getBoundingClientRect();
      expect(box.bottom <= sheet.top || box.left >= sheet.right).toBe(true);
      expect(box.bottom).toBeLessThanOrEqual(map.bottom);
      for (const button of document.querySelectorAll('.level, .map-zoom__button')) {
        const other = button.getBoundingClientRect();
        const apart =
          box.right <= other.left ||
          other.right <= box.left ||
          box.bottom <= other.top ||
          other.bottom <= box.top;
        expect(apart, button.textContent).toBe(true);
      }
    },
  );

  it.each([
    ['the map cannot be drawn', 100, () => null],
    ['the text is twice as large, so the map has no room', 200, createMapView],
  ])('says it at the end of the page alone where %s', async (_name, text, map) => {
    await page.viewport(390, 844);
    document.documentElement.style.setProperty('font-size', `${text}%`);
    startWhole(load(), { createMapView: map });
    await network(true);
    await vi.waitFor(() => expect(seen(byId('offline-note'))).toBe(true), 5_000);
    expect(seen(byId('offline-tag'))).toBe(false);
  });

  it('does not say it on a page that has no map: "still works" would be untrue', async () => {
    await network(true);
    startWhole({ kind: 'message', message: 'try_again', detail: [] });
    await vi.waitFor(() => expect(seen(byId('problems'))).toBe(true));
    expect(byId('offline-note').hidden).toBe(true);
    expect(byId('offline-tag').hidden).toBe(true);
  });
});
