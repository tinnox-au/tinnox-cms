// The page with no internet (CMS-208), in headless Chromium: the network is cut once the map is
// drawn, and the visitor goes on. In a file of its own, as ios.browser.test.ts says of layout tests.
// The test browser's provider: it gives `cdp()` the Chrome DevTools Protocol's `send`.
import type {} from '@vitest/browser-playwright';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cdp } from 'vitest/browser';
import demoText from '../dev-map-v2/shopping-centre.json?raw';
import { startWhole } from './app.test-support.ts';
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
  await vi.waitFor(() => expect(shops().length).toBeGreaterThan(0), 15_000);
}

afterEach(async () => {
  await network(false);
  document.body.replaceChildren();
});

describe('a page whose phone loses the internet', { timeout: 60_000 }, () => {
  it('goes on: a search, a place, a level and a route, with no request', async () => {
    await open();
    await network(true);
    // The network is really gone: anything the page asked for now would fail.
    await expect(fetch('/')).rejects.toThrow(TypeError);
    const before = performance.getEntriesByType('resource').length;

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
    expect(performance.getEntriesByType('resource')).toHaveLength(before);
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

  it('does not say it on a page that has no map: "still works" would be untrue', async () => {
    await network(true);
    startWhole({ kind: 'message', message: 'try_again', detail: [] });
    await vi.waitFor(() => expect(seen(byId('problems'))).toBe(true));
    expect(byId('offline-note').hidden).toBe(true);
  });
});
