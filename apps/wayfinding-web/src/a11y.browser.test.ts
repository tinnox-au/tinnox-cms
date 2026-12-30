// The accessibility scan (axe) of the phone page's main states (CMS-209), as the page is laid out,
// with its map, where it has one: light and dark, at a phone's width, with text as it is and twice as large.
// In a file of its own, as ios.browser.test.ts says of layout tests.
import { Map as MapLibreMap } from 'maplibre-gl';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commands, page } from 'vitest/browser';
import demoText from '../dev-map-v2/shopping-centre.json?raw';
import { expectAccessible, usePageDocument } from './a11y.test-support.ts';
import { startWhole } from './app.test-support.ts';
import type { AppDependencies } from './app.ts';
import { addStop } from './centre.test-support.ts';
import { twoBuildings } from './core/buildings.test-support.ts';
import { parseFragment } from './core/fragment.ts';
import { checkSite } from './core/site.ts';
import type { LinkLoad } from './platform/page-source.ts';
import { drive, inSight, nameOf, ringOf, stops } from './focus.test-support.ts';
import { silentSpeech } from './speech.test-support.ts';
import './styles.css';
import { createMapView } from './ui/map-view.ts';

const checked = (() => {
  const result = checkSite({ kind: 'v2', document: JSON.parse(demoText) as unknown });
  if (!result.ok) throw new Error('dev-map-v2/shopping-centre.json no longer passes the checker');
  return result.checked;
})();
const refOf = (name: string): string => {
  const found = checked.map.places.features.find(({ properties }) => properties.name === name);
  if (found === undefined) throw new Error(`the demo map has no place called ${name}`);
  return found.properties.ref;
};
const START = refOf('Bright Pharmacy');
const SHOP = refOf('Tansy Tea House');

const LINK: LinkLoad = {
  kind: 'link',
  publicTitle: 'Invented Centre',
  startRef: null,
  closures: [],
  clockOffsetMs: 0,
  checked,
  warnings: [],
};

const byId = (id: string): HTMLElement => {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`no #${id}`);
  return found;
};
const status = () => byId('status').textContent;

/** The page opened through a link with these values, once its map is drawn, its canvas as well. */
async function open(
  values: string,
  load: LinkLoad = LINK,
  overrides: Partial<AppDependencies> = {},
): Promise<void> {
  const link = parseFragment(`#t=${'A'.repeat(43)}${values}`);
  const made = vi.spyOn(MapLibreMap.prototype, 'addControl');
  startWhole(load, { link, createMapView, ...overrides });
  // The names and symbols come before the canvas is drawn, and stand still meanwhile.
  await vi.waitFor(() => {
    expect((made.mock.contexts[0] as MapLibreMap | undefined)?.loaded()).toBe(true);
  }, 15_000);
  made.mockRestore();
  await vi.waitFor(() => {
    expect(document.querySelector('.maplibregl-marker:not([hidden])')).not.toBeNull();
  }, 15_000);
}

/** Waits until nothing in the document has changed for half a second: the map has come to rest. */
const atRest = () =>
  new Promise<void>((resolve) => {
    const done = () => {
      changes.disconnect();
      resolve();
    };
    let timer = setTimeout(done, 500);
    const changes = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(done, 500);
    });
    changes.observe(document, { subtree: true, childList: true, attributes: true });
  });

/** Each state, and how a visitor comes to it. None of them presses the link to 000. */
const STATES: readonly (readonly [string, () => Promise<void>])[] = [
  [
    'loading, with the line for a slow one',
    () => {
      startWhole(LINK, { loadPage: () => new Promise(() => undefined) });
      for (const animation of byId('slow-note').getAnimations()) animation.finish();
      expect(byId('slow-note').checkVisibility({ visibilityProperty: true })).toBe(true);
      return Promise.resolve();
    },
  ],
  [
    'choosing a place',
    async () => {
      await open('');
      // A category open and a search made: the two lists of places.
      const box = document.querySelector<HTMLInputElement>('#destination-picker .picker-search');
      if (box === null) throw new Error('no search box');
      box.value = 'te';
      box.dispatchEvent(new Event('input'));
      expect(
        document.querySelectorAll('#destination-picker .place[data-ref]').length,
      ).toBeGreaterThan(1);
    },
  ],
  [
    'a route, its address copied, and "About this map"',
    async () => {
      await open(`&from=${START}&to=${SHOP}`, LINK, {
        share: () => Promise.resolve('copied'),
        speech: silentSpeech(),
      });
      expect(byId('read-aloud').checkVisibility()).toBe(true);
      expect(status()).toBe('Route to Tansy Tea House');
      byId('share').click();
      await vi.waitFor(() => expect(byId('share-note').hidden).toBe(false));
      byId('about').setAttribute('open', '');
    },
  ],
  [
    'a route between two buildings',
    async () => {
      const result = checkSite({ kind: 'v2', document: twoBuildings() });
      if (!result.ok) throw new Error(result.faults.join('\n'));
      await open('&from=east-2-office&to=west-1-toilet&step-free=1', {
        ...LINK,
        checked: result.checked,
      });
      expect(status()).toBe('Route to Toilets');
      expect(byId('level-picker').querySelectorAll('[role="group"]')).toHaveLength(3);
    },
  ],
  [
    'adding a stop',
    async () => {
      await open(`&from=${START}&to=${SHOP}`);
      byId('add-stop').click();
      expect(byId('stop-search').checkVisibility()).toBe(true);
    },
  ],
  [
    'a route with five stops',
    async () => {
      await open(`&from=${START}&to=${SHOP}`);
      for (const name of ['Orbit Toys', 'Bean Theory', 'Gwindle Gifts', 'Food Court'])
        addStop(name);
      expect(document.querySelectorAll('#stops li')).toHaveLength(5);
      expect(byId('next-stop').checkVisibility()).toBe(true);
    },
  ],
  [
    'a route, with no internet',
    async () => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
      await open(`&from=${START}&to=${SHOP}`);
      expect(byId('offline-note').checkVisibility()).toBe(true);
    },
  ],
  [
    'the nearest defibrillator',
    async () => {
      await open(`&from=${START}`);
      document.querySelector<HTMLElement>('[data-nearest="aed"]')?.click();
      expect(status()).toMatch(/^Nearest defibrillator: /);
      expect(byId('emergency-dial').checkVisibility()).toBe(true);
    },
  ],
  [
    'no route, with paths closed',
    async () => {
      const pathRefs = checked.map.paths.features.flatMap(({ properties }) => properties.ref ?? []);
      const closures = [
        { pathRefs, connectorRefs: [], reason: 'works' as const, endsAtMs: Date.now() + 3_600_000 },
      ];
      await open(`&from=${START}&to=${SHOP}`, { ...LINK, closures });
      expect(document.querySelectorAll('#steps .step')).toHaveLength(0);
      expect(status()).toMatch(/no .*route|no way/i);
      expect(byId('closure-note').hidden).toBe(false);
    },
  ],
  [
    'a map that cannot be drawn',
    async () => {
      startWhole(LINK, { createMapView: () => null });
      await vi.waitFor(() => expect(byId('map-message').checkVisibility()).toBe(true));
    },
  ],
  [
    'a vehicle whose height is wrong',
    async () => {
      await open(`&from=${refOf('Main Gate')}&to=${refOf('Loading Dock')}`);
      drive('11');
      byId('height').focus();
      byId('locate').focus();
      await vi.waitFor(() => expect(byId('height-error').checkVisibility()).toBe(true));
    },
  ],
  [
    'a link that does not open',
    async () => {
      startWhole({ kind: 'message', message: 'not_answering', detail: [] });
      await vi.waitFor(() => expect(byId('problems').hidden).toBe(false));
    },
  ],
];

beforeEach(async () => {
  usePageDocument();
  await page.viewport(390, 844);
  // The page writes its lines again each second, and so does every page an earlier test left; the
  // scan starts again when the document changes under it. What is scanned is the page at rest.
  vi.spyOn(window, 'setInterval').mockReturnValue(0 as unknown as ReturnType<typeof setInterval>);
});
afterEach(() => {
  // The map's drawing is given back: else every map made so far is painted again when the scheme
  // changes, and the next one waits for them all.
  for (const canvas of document.querySelectorAll('canvas')) {
    canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'onLine');
  document.documentElement.style.removeProperty('font-size');
  document.body.removeAttribute('style');
  document.body.replaceChildren();
  document.body.className = '';
});
afterAll(() => commands.emulateColorScheme(null));

describe.each([
  ['light', 100, 390, 844],
  ['dark', 100, 390, 844],
  ['light', 200, 390, 844],
  ['dark', 200, 390, 844],
  // Beside the map, where larger text once left the directions no room.
  ['light', 200, 1280, 800],
] as const)(
  'the phone page in %s, with text at %i per cent, at %i by %i',
  { timeout: 60_000 },
  (scheme, text, w, h) => {
    it.each(STATES)('has no accessibility fault that axe finds: %s', async (name, show) => {
      await commands.emulateColorScheme(scheme);
      await page.viewport(w, h);
      document.documentElement.style.setProperty('font-size', `${text}%`);
      expect(matchMedia(`(prefers-color-scheme: ${scheme})`).matches).toBe(true);
      await show();
      // At the page's end the foot's two buttons lie in their own place. Anywhere else they are held
      // over the page, and axe takes what is under them, which scrolls clear, for a target too small.
      window.scrollTo(0, document.documentElement.scrollHeight);
      await atRest();
      await expectAccessible(`wayfinding ${name} (${scheme}, ${text} %, ${w} px)`);
    });
  },
);

describe('going through a route with a keyboard, which axe does not try', () => {
  it.each([
    [390, 844, 100],
    [820, 1180, 100],
    // Where the words of the two buttons take a second line, and the bar is higher.
    [320, 568, 100],
    [390, 844, 125],
  ])(
    'shows what has the focus clear of the buttons held at the foot, at %i by %i with text at %i per cent',
    async (w, h, text) => {
      await page.viewport(w, h);
      document.documentElement.style.setProperty('font-size', `${text}%`);
      // The same widths on every computer: a phone's own fonts are about these.
      document.body.style.setProperty('font-family', "'Liberation Sans', Arial, sans-serif");
      await open(`&from=${START}&to=${SHOP}`);
      window.scrollTo(0, 0);
      const stops = [byId('share'), ...document.querySelectorAll<HTMLElement>('.step-button')];
      expect(stops.length).toBeGreaterThan(5);
      const under = stops.filter((stop) => {
        stop.focus();
        // The outline is drawn 3 px off, and 3 px wide.
        return (
          stop.getBoundingClientRect().bottom + 6 > byId('actions').getBoundingClientRect().top
        );
      });
      expect(under.map((stop) => stop.textContent)).toEqual([]);
    },
  );
});

describe('going through the whole page with a keyboard', { timeout: 120_000 }, () => {
  const walk = ['choosing a place', 'a vehicle whose height is wrong'];
  it.each(
    (
      [
        ['light', 100, 390, 844],
        ['dark', 200, 390, 844],
        ['light', 200, 1280, 800],
      ] as const
    ).flatMap((how) =>
      STATES.filter(([name]) => walk.includes(name)).map((one) => [...how, ...one] as const),
    ),
  )(
    'shows each stop, clear of what lies over it, with a ring that is drawn: %s, %i per cent, %i by %i, %s',
    async (scheme, text, w, h, _name, show) => {
      await commands.emulateColorScheme(scheme);
      await page.viewport(w, h);
      document.documentElement.style.setProperty('font-size', `${text}%`);
      await show();
      await atRest();
      const faults: string[] = [];
      let count = 0;
      await stops(async (stop) => {
        count += 1;
        if (!inSight(stop)) faults.push(`${nameOf(stop)} is not in sight`);
        // A line of a pixel all the way round, at the least.
        const ring = await ringOf(stop);
        if (ring < 1) faults.push(`${nameOf(stop)} has ${ring.toFixed(2)} of a ring`);
      });
      expect(faults).toEqual([]);
      expect(count).toBeGreaterThan(14);
    },
  );
});
