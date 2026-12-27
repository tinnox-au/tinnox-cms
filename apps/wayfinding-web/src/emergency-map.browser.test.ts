// Emergency places on the phone page as it is laid out, with its own stylesheet and MapLibre
// (plan step 5.5, record 14.45): what is in sight when the page opens on a small phone, and what
// the map does with their symbols.
import type { CheckedWayfindingMap } from '@tinnox/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import centreText from '../test-site/shopping-centre.json?raw';
import { startWhole, stopPagesAfterEach } from './app.test-support.ts';
import { INITIAL_SESSION, reduceSession, viewSession } from './core/session.ts';
import { checkSite } from './core/site.ts';
import './styles.css';
import { createMapView } from './ui/map-view.ts';

interface Document {
  places: {
    features: {
      geometry: { type: 'Point'; coordinates: number[] };
      properties: Record<string, unknown>;
    }[];
  };
}
type More = { ref: string; kind: string; name: string; at: number[] };
const CENTRE = JSON.parse(centreText) as Document;
const AED = CENTRE.places.features.find(({ properties }) => properties['kind'] === 'aed');
const AT = AED?.geometry.coordinates ?? [];

function centre(...more: More[]): CheckedWayfindingMap {
  const document = structuredClone(CENTRE);
  for (const { ref, kind, name, at } of more) {
    document.places.features.push({
      ...structuredClone(document.places.features[0]),
      geometry: { type: 'Point', coordinates: at },
      properties: {
        ref,
        level: AED?.properties['level'],
        name,
        kind,
        code: null,
        audience: 'public',
      },
    });
  }
  const checked = checkSite({ kind: 'v2', document });
  if (!checked.ok) throw new Error(checked.faults.join('; '));
  return checked.checked;
}

stopPagesAfterEach();
afterEach(() => {
  Reflect.deleteProperty(navigator, 'onLine');
  document.body.removeAttribute('style');
});

const boxOf = (selector: string): DOMRect => {
  const found = document.querySelector(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found.getBoundingClientRect();
};
const meet = (a: DOMRect, b: DOMRect): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const signs = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>('.map-amenity.is-emergency:not([hidden])'),
];
/** The symbol of a marker, without its name. */
const badge = (sign: HTMLElement): DOMRect =>
  (sign.firstElementChild ?? sign).getBoundingClientRect();

describe('the page as it opens', { timeout: 30_000 }, () => {
  // The same widths on every computer: a phone's own fonts are about these.
  const FONT = "'Liberation Sans', Arial, sans-serif";

  it.each([
    [390, 664],
    [360, 640],
    [375, 553],
  ])('has the first nearest button in sight at %i by %i, and a map', async (width, height) => {
    await page.viewport(width, height);
    document.body.style.setProperty('font-family', FONT);
    startWhole(
      {
        kind: 'link',
        publicTitle: 'Invented Centre',
        startRef: null,
        closures: [],
        clockOffsetMs: 0,
        checked: centre(),
        warnings: [],
      },
      { createMapView },
    );
    await vi.waitFor(() => expect(signs().length).toBeGreaterThan(0), 10_000);
    const button = boxOf('[data-nearest="aed"]');
    expect(window.scrollY).toBe(0);
    expect(button.height).toBeGreaterThanOrEqual(44);
    expect(button.bottom).toBeLessThanOrEqual(boxOf('.actions').top);
    // On top there, not under the bar or the map.
    const over = document.elementFromPoint(button.left + 9, button.top + button.height / 2);
    expect(over?.closest('[data-nearest]')).not.toBeNull();
    expect(boxOf('#map').height).toBeGreaterThanOrEqual(128);
    // No symbol is under what lies over the map.
    await vi.waitFor(() => {
      for (const over of ['.map-zoom', '#level-picker', '#sheet'])
        expect(signs().filter((sign) => meet(badge(sign), boxOf(over)))).toEqual([]);
    });
  });
});

describe('the height of the map while a picker is open', { timeout: 30_000 }, () => {
  async function open(width: number, height: number): Promise<void> {
    await page.viewport(width, height);
    startWhole(
      {
        kind: 'link',
        publicTitle: 'Invented Centre',
        startRef: null,
        closures: [],
        clockOffsetMs: 0,
        checked: centre(),
        warnings: [],
      },
      { createMapView },
    );
    await vi.waitFor(() => expect(signs().length).toBeGreaterThan(0), 10_000);
  }

  it.each([
    [1280, 800],
    [900, 700],
  ])('is all of the window beside the panel, at %i by %i', async (width, height) => {
    await open(width, height);
    expect(boxOf('#destination-picker .emergency').height).toBeGreaterThan(0);
    expect(boxOf('#map').height).toBe(height);
    document.querySelector<HTMLElement>('#start-field')?.click();
    await vi.waitFor(() => expect(boxOf('#start-picker').height).toBeGreaterThan(0));
    expect(boxOf('#map').height).toBe(height);
  });

  // As they were before the wide layout had its own height back.
  it.each([
    [390, 844, 287],
    [390, 664, 188],
    [360, 640, 164],
    [375, 553, 128],
    [899, 700, 224],
  ])('leaves the emergency buttons their room, at %i by %i', async (width, height, map) => {
    // The same widths on every computer, as above.
    document.body.style.setProperty('font-family', "'Liberation Sans', Arial, sans-serif");
    await open(width, height);
    const room = () => {
      expect(boxOf('#map').height).toBeCloseTo(map, 0);
      expect(boxOf('[data-nearest="aed"]').bottom).toBeLessThanOrEqual(boxOf('.actions').top);
    };
    room();
    // And with no internet, which the page then says (CMS-208).
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    await vi.waitFor(() => expect(boxOf('#offline-note').height).toBeGreaterThan(0), 5_000);
    room();
  });

  it('is a third of the window over the start’s picker, which has no such buttons', async () => {
    await open(390, 664);
    document.querySelector<HTMLElement>('#start-field')?.click();
    await vi.waitFor(() => expect(boxOf('#start-picker').height).toBeGreaterThan(0));
    expect(boxOf('#map').height).toBeCloseTo(0.34 * 664, 0);
  });
});

describe('their symbols on the phone’s map', { timeout: 30_000 }, () => {
  /** The map alone in a box of this size, as it opens. */
  async function draw(checked: CheckedWayfindingMap, width = 390, height = 400) {
    await page.viewport(width + 100, height + 100);
    const box = document.createElement('div');
    box.className = 'map';
    box.style.setProperty('position', 'relative');
    box.style.setProperty('width', `${String(width)}px`);
    box.style.setProperty('height', `${String(height)}px`);
    document.body.append(box);
    const tapped = vi.fn();
    const map = createMapView(box, checked, tapped);
    if (map === null) throw new Error('no map');
    const session = reduceSession(INITIAL_SESSION, { type: 'map_loaded', checked });
    map.show(viewSession(session, 0));
    await vi.waitFor(() => expect(signs().length).toBeGreaterThan(0), 10_000);
    // The map's own stylesheet, and its first fit.
    await vi.waitFor(() => expect(getComputedStyle(signs()[0] as Element).display).toBe('flex'));
    // At rest: nothing has moved, come or gone for a second.
    let [seen, since] = ['', performance.now()];
    await vi.waitFor(() => {
      const now = [...document.querySelectorAll<HTMLElement>('.map-amenity, .map-shop')]
        .map((marker) => `${String(marker.hidden)} ${marker.style.transform}`)
        .join();
      if (now !== seen) [seen, since] = [now, performance.now()];
      expect(performance.now() - since).toBeGreaterThan(1000);
    }, 10_000);
    return { box, tapped };
  }
  const crowd = ['aed', 'first_aid', 'assembly_point'].map((kind, n) => ({
    ref: `more-${String(n)}`,
    kind,
    name: `Sign ${String(n)}`,
    at: AT,
  }));

  it('are all shown, none on another, when they are at one spot', async () => {
    await draw(centre(...crowd));
    const shown = signs();
    expect(shown).toHaveLength(5);
    shown.forEach((one, n) => {
      for (const other of shown.slice(n + 1)) expect(meet(badge(one), badge(other))).toBe(false);
    });
  });

  it('are above no name and no other symbol: those give way', async () => {
    // As large as a computer's window, where the shops have their names.
    await draw(centre(...crowd), 1300, 900);
    await vi.waitFor(() => {
      const others = [
        ...document.querySelectorAll<HTMLElement>(
          '.map-amenity:not(.is-emergency):not([hidden]), .map-shop:not([hidden])',
        ),
      ];
      expect(others.length).toBeGreaterThan(5);
      for (const sign of signs()) {
        const under = others.filter((other) => meet(badge(sign), other.getBoundingClientRect()));
        expect(under).toEqual([]);
      }
    }, 10_000);
  });

  it.each([200, 220, 240, 260])('stand clear of the zoom buttons, %i px high', async (height) => {
    await draw(centre(), 300, height);
    expect(signs()).toHaveLength(2);
    const zoom = boxOf('.map-zoom');
    expect(signs().filter((sign) => meet(badge(sign), zoom))).toEqual([]);
  });

  it('are chosen by a tap where they are drawn, moved or not', async () => {
    const { box, tapped } = await draw(centre(...crowd));
    const canvas = box.querySelector('canvas');
    for (const sign of signs()) {
      tapped.mockClear();
      const { left, top, width, height } = badge(sign);
      const at = { clientX: left + width / 2, clientY: top + height - 4, bubbles: true };
      for (const type of ['mousedown', 'mouseup', 'click'])
        canvas?.dispatchEvent(new MouseEvent(type, at));
      expect(tapped).toHaveBeenCalledTimes(1);
      const [ref] = tapped.mock.calls[0] as [string];
      const place = [...CENTRE.places.features.map(({ properties }) => properties), ...crowd].find(
        (entry) => entry['ref' as keyof typeof entry] === ref,
      );
      expect(sign.textContent).toContain(place?.['name' as keyof typeof place]);
    }
  });
});
