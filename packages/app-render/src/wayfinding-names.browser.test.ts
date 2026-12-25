// Where the names and symbols of the map go (CMS-174): a shop's name is inside its shop or on none,
// and no symbol covers another. Measured in Chromium, from maps written by hand here.
import type { WayfindingScreenPoint, WayfindingScreenView } from '@tinnox/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWayfinding } from './wayfinding.ts';

type Level = WayfindingScreenView['levels'][number];

const box = (x: number, y: number, w: number, h: number): WayfindingScreenPoint[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
  [x, y],
];
const shop = (ring: WayfindingScreenPoint[], kind: Level['areas'][number]['kind'] = 'shop') => ({
  kind,
  category: null,
  rings: [ring],
});
const place = (
  name: string,
  x: number,
  y: number,
  kind: Level['places'][number]['kind'] = 'shop',
): Level['places'][number] => ({ ref: name, name, kind, category: null, at: [x, y] });

const mounted: { dispose(): void; host: HTMLElement }[] = [];
afterEach(() => {
  for (const { dispose, host } of mounted.splice(0)) {
    dispose();
    host.remove();
  }
});

/** The map drawn on a floor of 100 m by 80 m, "You are here" at its foot: 9.8 pixels a metre. */
async function draw(
  areas: Level['areas'],
  places: Level['places'],
  facingDegrees = 0,
): Promise<SVGSVGElement> {
  const at: WayfindingScreenPoint = [0, -38];
  const drawn = renderWayfinding(
    {
      ok: true,
      view: {
        facingDegrees,
        here: { ref: 'here', name: 'Here', level: 'g', at },
        levels: [
          {
            ref: 'g',
            name: 'Ground',
            shortName: 'G',
            ordinal: 0,
            outline: [box(-50, -40, 100, 80)],
            areas,
            paths: [],
            places: [{ ...place('here', 0, -38, 'information') }, ...places],
          },
        ],
        directory: [],
        directoryNotListed: 0,
        code: null,
      },
    },
    { reducedMotion: true },
  );
  const host = document.createElement('div');
  host.style.setProperty('position', 'relative');
  host.style.setProperty('width', '1920px');
  host.style.setProperty('height', '1080px');
  document.body.append(host);
  host.append(drawn.element);
  mounted.push({ dispose: () => drawn.dispose(), host });
  await drawn.ready;
  const map = host.querySelector<SVGSVGElement>('[data-wayfinding="map"]');
  if (map === null) throw new Error('no map');
  return map;
}

/** The written names, each with its lines joined, and the box its letters take. */
const namesOn = (map: SVGSVGElement) =>
  [...map.querySelectorAll<SVGTextElement>('text:not([aria-hidden])')].map((el) => ({
    name: el.textContent,
    lines: Math.max(1, el.querySelectorAll('tspan[x]').length),
    size: Number(el.getAttribute('font-size')),
    box: el.getBBox(),
  }));
const nameOn = (map: SVGSVGElement, name: string) => namesOn(map).find((n) => n.name === name);
const areaAt = (map: SVGSVGElement, n: number): SVGPathElement => {
  // The floor is the first path; the areas follow in their order.
  const path = map.querySelectorAll<SVGPathElement>('path[fill-rule]')[n + 1];
  if (path === undefined) throw new Error('no area');
  return path;
};
/** Points along the sides of a name's box, but for the room above and below its letters. */
const edgeOf = ({ x, y, width, height }: DOMRect): DOMPoint[] =>
  [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].flatMap((t) => [
    new DOMPoint(x + t * width, y + 0.15 * height),
    new DOMPoint(x + t * width, y + 0.85 * height),
    new DOMPoint(x, y + (0.15 + 0.7 * t) * height),
    new DOMPoint(x + width, y + (0.15 + 0.7 * t) * height),
  ]);
const isInside = (path: SVGPathElement, rect: DOMRect): boolean =>
  edgeOf(rect).every((point) => path.isPointInFill(point));
const isOff = (path: SVGPathElement, rect: DOMRect): boolean =>
  edgeOf(rect).every((point) => !path.isPointInFill(point));

describe('the name of a shop', () => {
  it('stays on one line at its own size where the shop is wide enough', async () => {
    const map = await draw([shop(box(0, 0, 30, 10))], [place('Orbit Toys', 1, 5)]);
    const name = nameOn(map, 'Orbit Toys');
    expect(name?.lines).toBe(1);
    expect(name?.size).toBeCloseTo(0.026 * 1080, 1);
    expect(name && isInside(areaAt(map, 0), name.box)).toBe(true);
  });

  it('goes on more lines, inside the shop, where one is too long', async () => {
    const map = await draw(
      [shop(box(0, 0, 18, 16)), shop(box(18, 0, 18, 16))],
      [place('Wren & Willow Books', 1, 8)],
    );
    const name = nameOn(map, 'Wren & Willow Books');
    expect(name?.lines).toBeGreaterThan(1);
    expect(name && isInside(areaAt(map, 0), name.box)).toBe(true);
  });

  it('is written smaller, never below 2 hundredths, before it is left out', async () => {
    const sizes: number[] = [];
    for (let width = 30; width > 4; width -= 1) {
      const map = await draw([shop(box(0, 0, width, 8))], [place('Pharmacy', 1, 4)]);
      const name = nameOn(map, 'Pharmacy');
      if (name === undefined || !isInside(areaAt(map, 0), name.box)) break;
      sizes.push(name.size);
    }
    expect(new Set(sizes).size).toBeGreaterThan(1);
    expect(sizes).toEqual(sizes.toSorted((a, b) => b - a));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(0.02 * 1080 - 0.01);
  });

  it('is found from the shop’s door, on the corridor beside it', async () => {
    const map = await draw(
      [shop(box(0, 0, 25, 10)), shop(box(0, -14, 25, 10))],
      [place('Loom', 12, -1)],
    );
    const name = nameOn(map, 'Loom');
    expect(name && isInside(areaAt(map, 0), name.box)).toBe(true);
  });

  it('goes beside a shop too small for it, over no other shop', async () => {
    const map = await draw(
      [shop(box(0, 0, 4, 4)), shop(box(4, 0, 30, 4))],
      [place('Quill & Ink Stationery', 2, 0.5)],
    );
    const name = nameOn(map, 'Quill & Ink Stationery');
    expect(name).toBeDefined();
    for (const n of [0, 1]) expect(name && isOff(areaAt(map, n), name.box)).toBe(true);
  });

  it('is left out, its symbol kept, where every way of writing it is over another shop', async () => {
    const around = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((y) => shop(box(5 * x, 5 * y, 5, 5))));
    const map = await draw(
      [
        ...around,
        shop(box(-45, -25, 40, 60)),
        shop(box(10, -25, 35, 60)),
        shop(box(-5, 10, 15, 25)),
        shop(box(-5, -25, 15, 20)),
      ],
      [place('Supermarket', 2.5, 2.5)],
    );
    expect(namesOn(map).map(({ name }) => name)).toEqual(['You are here']);
    expect(map.querySelectorAll('[data-wayfinding="place"]')).toHaveLength(2);
  });

  it('is inside the walls of a shop that is not an upright box, whatever way the map is turned', async () => {
    const corner: WayfindingScreenPoint[] = [
      [0, 0],
      [30, 0],
      [30, 9],
      [20, 9],
      [20, 30],
      [0, 30],
      [0, 0],
    ];
    let written = 0;
    for (const facing of [0, 25, 90, 140, 200, 315]) {
      const map = await draw([shop(corner)], [place('Volt Mobile', 10, 15)], facing);
      const name = nameOn(map, 'Volt Mobile');
      if (name === undefined) continue;
      written += 1;
      const area = areaAt(map, 0);
      expect(isInside(area, name.box) || isOff(area, name.box), String(facing)).toBe(true);
    }
    expect(written).toBeGreaterThan(3);
  });
});

describe('the other names', () => {
  it('keep off the shops: a lift between two', async () => {
    const map = await draw(
      [shop(box(-40, 0, 38, 10)), shop(box(2, 0, 38, 10))],
      [place('Lift to the car park', 0, 9, 'lift')],
    );
    const name = nameOn(map, 'Lift to the car park');
    expect(name).toBeDefined();
    for (const n of [0, 1]) expect(name && isOff(areaAt(map, n), name.box)).toBe(true);
  });

  it('are written before the names of shops too small for theirs', async () => {
    const map = await draw(
      [shop(box(-6, 0, 5, 40)), shop(box(1, 0, 5, 40)), shop(box(-6, -30, 12, 25))],
      [place('Bright Pharmacy', 3, 0.5), place('Information', 0, -2.5, 'information')],
    );
    expect(namesOn(map).map(({ name }) => name)).toContain('Information');
  });

  it('of emergency places are never left out for a shop', async () => {
    const map = await draw(
      [shop(box(-45, -30, 90, 65))],
      [place('Defibrillator (AED)', 0, 5, 'aed')],
    );
    expect(nameOn(map, 'Defibrillator (AED)')).toBeDefined();
  });

  it('of emergency places go on two lines rather than over a shop', async () => {
    const map = await draw(
      [
        shop(box(-45, -10, 38, 40)),
        shop(box(12, -10, 33, 40)),
        shop(box(-7, 9, 19, 20)),
        shop(box(-7, -30, 19, 31)),
      ],
      [place('First Aid', 0, 5, 'first_aid')],
    );
    const name = nameOn(map, 'First Aid');
    expect(name?.lines).toBe(2);
    for (const n of [0, 1, 2, 3]) expect(name && isOff(areaAt(map, n), name.box)).toBe(true);
  });
});

describe('the symbols', () => {
  it('stand clear of one another, close to where they are', async () => {
    const map = await draw(
      [],
      [
        place('Toilets', 10, 5, 'toilet'),
        place('Accessible Toilet', 10.5, 5, 'accessible_toilet'),
        place('Lift', 10, 5.5, 'lift'),
      ],
    );
    const marks = [...map.querySelectorAll<SVGGraphicsElement>('[data-wayfinding="place"]')]
      .slice(1)
      .map((el) => el.getBBox());
    expect(marks).toHaveLength(3);
    marks.forEach((a, n) => {
      expect(Math.hypot(a.x - (marks[0]?.x ?? 0), a.y - (marks[0]?.y ?? 0))).toBeLessThan(75);
      for (const b of marks.slice(n + 1)) {
        const apart =
          a.x + a.width <= b.x + 0.01 ||
          b.x + b.width <= a.x + 0.01 ||
          a.y + a.height <= b.y + 0.01 ||
          b.y + b.height <= a.y + 0.01;
        expect(apart).toBe(true);
      }
    });
  });

  it('that cover no other stay where they are', async () => {
    const one = await draw([], [place('Toilets', 10, 5, 'toilet')]);
    const two = await draw([], [place('Toilets', 10, 5, 'toilet'), place('Lift', 30, 5, 'lift')]);
    const first = (map: SVGSVGElement) =>
      map.querySelectorAll('[data-wayfinding="place"]')[1]?.getAttribute('x');
    expect(first(two)).toBe(first(one));
  });
});

it('a map of thousands of shops and names is drawn in time', async () => {
  const areas: Level['areas'][number][] = [];
  const places: Level['places'][number][] = [];
  for (let n = 0; n < 4000; n += 1) {
    const [x, y] = [-49 + (n % 80) * 1.2, -36 + Math.floor(n / 80) * 1.4];
    areas.push(shop(box(x, y, 1.1, 1.3)));
    places.push(place(`Shop of number ${String(n)}`, x + 0.5, y + 0.6));
  }
  const start = performance.now();
  await draw(areas, places);
  expect(performance.now() - start).toBeLessThan(4000);
});
