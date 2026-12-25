// Where the names and symbols of the map go (CMS-174): a shop's name is inside its shop or on none,
// and the symbols are kept off one another. Measured in Chromium, from maps written by hand here.
import type { WayfindingScreenPoint, WayfindingScreenView } from '@tinnox/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { svg } from './dom.ts';
import { drawMap } from './wayfinding-map.ts';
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

const mounted: { dispose(): void; host: Element }[] = [];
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

const marksOn = (map: SVGSVGElement): DOMRect[] =>
  [...map.querySelectorAll<SVGGraphicsElement>('[data-wayfinding="place"]')].map((el) =>
    el.getBBox(),
  );
const isApart = (a: DOMRect, b: DOMRect): boolean =>
  a.x + a.width <= b.x + 0.01 ||
  b.x + b.width <= a.x + 0.01 ||
  a.y + a.height <= b.y + 0.01 ||
  b.y + b.height <= a.y + 0.01;

/** One level alone, 1300 by 1080, with "You are here" on another; and a route to a place on it. */
function drawLevel(
  outline: WayfindingScreenPoint[],
  areas: Level['areas'],
  places: Level['places'],
  here: WayfindingScreenPoint | null = null,
  destination: Level['places'][number] | null = null,
) {
  const level: Level = {
    ref: 'g',
    name: 'Ground',
    shortName: 'G',
    ordinal: 0,
    outline: [outline],
    areas,
    paths: [],
    places,
  };
  const map = svg('svg', { width: '1300', height: '1080' });
  document.body.append(map);
  mounted.push({ dispose: () => undefined, host: map });
  const start = performance.now();
  drawMap(
    map,
    {
      facingDegrees: 0,
      here: { ref: 'here', name: 'Here', level: here ? 'g' : 'other', at: here ?? [0, 0] },
      levels: [level],
      directory: [],
      directoryNotListed: 0,
      code: null,
    },
    level,
    destination && { legs: [{ level: 'g', points: [[-20, 0], destination.at] }] },
    { width: 1300, height: 1080, top: 0, u: 10.8 },
    destination?.ref ?? null,
  );
  return { map, ms: performance.now() - start };
}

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

  it('is inside the walls of a round shop, wherever its place stands in it', async () => {
    const round = Array.from({ length: 120 }, (_, n): WayfindingScreenPoint => {
      const turn = (n * Math.PI) / 60;
      return [14 * Math.cos(turn), 14 * Math.sin(turn)];
    });
    for (const [x, y] of [
      [0, 0],
      [0, 11],
      [0, -11],
      [11, 0],
      [-11, 0],
    ] as const) {
      const map = await draw([shop(round)], [place('Volt Mobile', x, y)]);
      const name = nameOn(map, 'Volt Mobile');
      expect(name && isInside(areaAt(map, 0), name.box), `${String(x)}, ${String(y)}`).toBe(true);
    }
  });

  it('is not looked for in a shop farther off than a door', async () => {
    const map = await draw([shop(box(0, 0, 25, 10))], [place('Loom', 12, -8)]);
    const name = nameOn(map, 'Loom');
    expect(name && isOff(areaAt(map, 0), name.box)).toBe(true);
  });

  it('is in the smallest shop its place stands in', async () => {
    const map = await draw(
      [shop(box(-40, -20, 80, 50), 'room'), shop(box(2, 0, 16, 10))],
      [place('Loom', 16.5, 5)],
    );
    const inner = nameOn(map, 'Loom');
    expect(inner && isInside(areaAt(map, 1), inner.box)).toBe(true);
  });

  it('is over no shop that stands inside its own', async () => {
    const map = await draw(
      [shop(box(-40, -20, 80, 50), 'room'), shop(box(2, 0, 16, 10))],
      [place('Food Court Seating', 0, 5, 'room')],
    );
    const outer = nameOn(map, 'Food Court Seating');
    expect(outer && isInside(areaAt(map, 0), outer.box)).toBe(true);
    expect(outer && isOff(areaAt(map, 1), outer.box)).toBe(true);
  });

  it('covers no symbol where the walls push it far from its own', async () => {
    // A small level: 3 metres to the door are more than the name is long.
    const { map } = drawLevel(
      box(-8, -7, 21, 14),
      [shop(box(2.9, -6, 10, 8))],
      [place('Kay', 0, 0), place('Lift', 3.4, -0.6, 'lift')],
    );
    const name = nameOn(map, 'Kay');
    expect(name).toBeDefined();
    for (const mark of marksOn(map)) expect(name && isApart(name.box, mark)).toBe(true);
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
    // One strip between the shops, with room for one of the two names.
    const map = await draw(
      [
        shop(box(-3, 0, 3, 4)),
        shop(box(-45, 4, 90, 30)),
        shop(box(-45, -30, 90, 30)),
        shop(box(-45, 0, 42, 4)),
        shop(box(27, 0, 18, 4)),
      ],
      [place('Bright Pharmacy', -1.5, 2), place('Information', 25, 2, 'information')],
    );
    const names = namesOn(map).map(({ name }) => name);
    expect(names).toContain('Information');
    expect(names).not.toContain('Bright Pharmacy');
  });

  it('stand in the hole of a shop, not over its edge', async () => {
    const ring = {
      ...shop(box(-45, -30, 90, 65)),
      rings: [box(-45, -30, 90, 65), box(0, 0, 30, 12)],
    };
    const map = await draw([ring], [place('Lift', 27, 6, 'lift')]);
    const name = nameOn(map, 'Lift');
    expect(name && isOff(areaAt(map, 0), name.box)).toBe(true);
  });

  it('of emergency places are written over a shop rather than left out', async () => {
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

  it('of emergency places cover a symbol rather than one another', async () => {
    // The second is over a shop on every side, and has symbols on all but the first's.
    const dots = [
      [3, 5],
      [6, 5],
      [-2, 9],
      [2, 9],
      [-2, 1],
      [2, 1],
      [-4, 9],
      [4, 9],
      [-4, 1],
      [4, 1],
    ].map(([x = 0, y = 0], n) => place(`Kiosk ${String(n)}`, x, y));
    const map = await draw(
      [shop(box(-4, -20, 40, 50))],
      [place('Defibrillator', -30, 5, 'aed'), place('Extinguishers', 0, 5, 'first_aid'), ...dots],
    );
    const [one, two] = [nameOn(map, 'Defibrillator'), nameOn(map, 'Extinguishers')];
    expect(one && two && isApart(one.box, two.box)).toBe(true);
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
    const marks = marksOn(map).slice(1);
    expect(marks).toHaveLength(3);
    marks.forEach((a, n) => {
      expect(Math.hypot(a.x - (marks[0]?.x ?? 0), a.y - (marks[0]?.y ?? 0))).toBeLessThan(75);
      for (const b of marks.slice(n + 1)) expect(isApart(a, b)).toBe(true);
    });
  });

  it('move to under neither "You are here" nor an emergency symbol, with their names beside them', () => {
    const floor = box(-50, -40, 100, 80);
    const toilets = (x: number) => [
      place('Toilets', x, 0, 'toilet'),
      place('Accessible Toilet', x, 0.01, 'accessible_toilet'),
    ];
    const near = drawLevel(floor, [], toilets(3.6), [7, 0]).map;
    const hereMark = near.querySelector<SVGGraphicsElement>('[data-wayfinding="here"]')?.getBBox();
    const moved = marksOn(near)[1];
    expect(hereMark && moved && isApart(moved, hereMark)).toBe(true);

    const { map } = drawLevel(floor, [], [...toilets(0), place('AED', 3.4, 0, 'aed')]);
    const [toilet, accessible, aed] = marksOn(map);
    expect(toilet && accessible && isApart(toilet, accessible)).toBe(true);
    expect(accessible && aed && isApart(accessible, aed)).toBe(true);

    const alone = drawLevel(floor, [], toilets(0)).map;
    const [mark, name] = [marksOn(alone)[1], nameOn(alone, 'Accessible Toilet')?.box];
    if (mark === undefined || name === undefined) throw new Error('not drawn');
    const across = Math.max(name.x - mark.x - mark.width, mark.x - name.x - name.width);
    const down = Math.max(name.y - mark.y - mark.height, mark.y - name.y - name.height);
    expect(Math.max(across, down)).toBeGreaterThan(0);
    expect(Math.max(across, down)).toBeLessThan(12);
    const off =
      across > 0
        ? name.y + name.height / 2 - mark.y - mark.height / 2
        : name.x + name.width / 2 - mark.x - mark.width / 2;
    expect(Math.abs(off)).toBeLessThan(5);
  });

  it('move off the one a route ends at, which stays under the pin', () => {
    const end = place('Accessible Toilet', 10, 0.01, 'accessible_toilet');
    const { map } = drawLevel(
      box(-50, -40, 100, 80),
      [],
      [place('Toilets', 10, 0, 'toilet'), end],
      null,
      end,
    );
    const [toilet, target] = marksOn(map);
    const pin = map.querySelector<SVGGraphicsElement>('[data-wayfinding="end"]')?.getBBox();
    if (toilet === undefined || target === undefined || pin === undefined) throw new Error('none');
    expect(pin.x + pin.width / 2).toBeCloseTo(target.x + target.width / 2, 0);
    expect(pin.y + pin.height).toBeCloseTo(target.y + target.height / 2, 0);
    expect(isApart(toilet, target)).toBe(true);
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
