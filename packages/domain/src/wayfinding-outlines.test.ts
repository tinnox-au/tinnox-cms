import type { WayfindingAreaV2, WayfindingPlaceV2 } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { buildWayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { localFrame, toMetres } from './wayfinding-metres.ts';
import { wayfindingOutlines } from './wayfinding-outlines.ts';
import {
  areaV2,
  box,
  checkedForTest,
  levelV2,
  mapV2,
  pathV2,
  placeV2,
  type Metres,
} from './wayfinding-v2.test-support.ts';

const FLOOR = box(-50, -50, 50, 50);

/**
 * The rooms the place "p" could be: each outline's corners in whole metres, null for none, or
 * 'too many'. Asked from where the place is, or from `near`.
 */
function roomOf(
  layers: { areas: WayfindingAreaV2[]; places: WayfindingPlaceV2[] },
  audience: 'public' | 'all' = 'public',
  near?: Metres,
): string | null {
  const graph = buildWayfindingGraphV2(
    checkedForTest(
      mapV2({
        levels: [levelV2('g', 0, FLOOR), levelV2('h', 1, FLOOR, { audience: 'hidden' })],
        paths: [
          pathV2('g', [
            [-40, 0],
            [40, 0],
          ]),
        ],
        ...layers,
      }),
    ),
  );
  // The graph measures from the map's centre, here the origin.
  const index = graph.placeIndex('p') ?? -1;
  const from = near === undefined ? graph.places[index]?.xy : { x: near[0], y: near[1] };
  const outlines = graph.roomOutlines(index, audience, from ?? { x: 0, y: 0 }, 25);
  if (outlines === null) return 'too many';
  const drawn = outlines.map((outline) =>
    outline.map(({ x, y }) => `${String(Math.round(x))},${String(Math.round(y))}`).join(' '),
  );
  return drawn.length === 0 ? null : drawn.sort().join(' | ');
}

const shop = (where: Metres = [5, 5], name = 'Shoes', more = {}) =>
  placeV2('p', 'g', 'shop', name, where, more);
const room = (ref: string, corners: Metres[], more = {}) => areaV2(ref, 'g', 'shop', corners, more);
const ROOM = box(1, 2, 9, 8);
const DRAWN = '1,2 9,2 9,8 1,8 1,2';

describe('the rooms a place could be', () => {
  it('is the one room the place stands in alone, whatever the room is called', () => {
    expect(roomOf({ areas: [room('r', ROOM)], places: [shop()] })).toBe(DRAWN);
    expect(roomOf({ areas: [room('r', ROOM, { name: 'G.12' })], places: [shop()] })).toBe(DRAWN);
    expect(roomOf({ areas: [], places: [shop()] })).toBeNull();
    // On the same level only.
    const upstairs = areaV2('r', 'h', 'shop', ROOM, { audience: 'hidden' });
    expect(roomOf({ areas: [upstairs], places: [shop()] }, 'all')).toBeNull();
  });

  it('is never an area that holds many places by what it is', () => {
    for (const kind of ['corridor', 'lobby', 'building', 'yard', 'parking'] as const) {
      const area = areaV2('r', 'g', kind, ROOM, { name: 'Shoes' });
      expect(roomOf({ areas: [area], places: [shop()] })).toBeNull();
      expect(roomOf({ areas: [area], places: [shop([20, 20])] })).toBeNull();
    }
  });

  it('is the one of its own name where it stands in two, and each where that is not one', () => {
    const inner = room('inner', box(4, 4, 6, 6), { name: 'Shoes' });
    const hall = room('hall', box(0, 0, 30, 30), { name: 'Hall' });
    expect(roomOf({ areas: [hall, inner], places: [shop()] })).toBe('4,4 6,4 6,6 4,6 4,4');
    const both = room('both', box(0, 0, 30, 30), { name: ' SHOES ' });
    const HALL = '0,0 30,0 30,30 0,30 0,0';
    expect(roomOf({ areas: [both, inner], places: [shop()] })).toBe(
      `${HALL} | 4,4 6,4 6,6 4,6 4,4`,
    );
    // Both are where it stands, from however far off that is asked.
    expect(roomOf({ areas: [both, inner], places: [shop()] }, 'public', [-45, -45])).toBe(
      `${HALL} | 4,4 6,4 6,6 4,6 4,4`,
    );
    expect(roomOf({ areas: [hall, room('x', ROOM)], places: [shop()] })).toBe(`${HALL} | ${DRAWN}`);
  });

  it('is not a room it shares with another place, unless the room has its name', () => {
    const stall = placeV2('q', 'g', 'food', 'Soup', [3, 3]);
    expect(roomOf({ areas: [room('r', ROOM)], places: [shop(), stall] })).toBeNull();
    const named = room('r', ROOM, { name: 'Shoes' });
    expect(roomOf({ areas: [named], places: [shop(), stall] })).toBe(DRAWN);
  });

  it('is the one room of its name for a place that stands outside, in the corridor', () => {
    const named = room('r', ROOM, { name: 'Shoes' });
    expect(roomOf({ areas: [named], places: [shop([5, 1])] })).toBe(DRAWN);
    expect(roomOf({ areas: [room('r', ROOM)], places: [shop([5, 1])] })).toBeNull();
    // However far off, when it is the only room and the place the only place of the name.
    const far = room('r', box(-40, 2, -35, 8), { name: 'Shoes' });
    const FAR = '-40,2 -35,2 -35,8 -40,8 -40,2';
    expect(roomOf({ areas: [far], places: [shop([5, 1])] })).toBe(FAR);
    const twin = placeV2('q', 'g', 'shop', 'shoes', [-20, 1]);
    expect(roomOf({ areas: [far], places: [shop([5, 1]), twin] })).toBeNull();
    const other = room('s', box(-48, 2, -42, 8), { name: 'Shoes' });
    expect(roomOf({ areas: [far, other], places: [shop([5, 1])] })).toBeNull();
  });

  it('is every room of its name within 25 m of the person as well, sure or not', () => {
    const near = room('near', box(20, 2, 28, 8), { name: 'shoes' });
    const NEAR = '20,2 28,2 28,8 20,8 20,2';
    const far = room('far', box(-40, 2, -35, 8), { name: 'Shoes' });
    const named = room('r', ROOM, { name: 'Shoes' });
    // In a room of the name, in a hall alone, in a hall with another shop, in the corridor.
    expect(roomOf({ areas: [named, near, far], places: [shop()] })).toBe(`${DRAWN} | ${NEAR}`);
    const hall = room('r', ROOM, { name: 'Hall' });
    expect(roomOf({ areas: [hall, near, far], places: [shop()] })).toBe(`${DRAWN} | ${NEAR}`);
    const stall = placeV2('q', 'g', 'food', 'Soup', [3, 3]);
    expect(roomOf({ areas: [hall, near, far], places: [shop(), stall] })).toBe(NEAR);
    expect(roomOf({ areas: [named, near, far], places: [shop([12, 1])] })).toBe(
      `${DRAWN} | ${NEAR}`,
    );
    // Never in place of the room it stands in.
    expect(roomOf({ areas: [hall, far], places: [shop()] })).toBe(DRAWN);
    // From where the person stands, on any side of the room, corners too: 25 m to its bounds.
    const from = (where: Metres) =>
      roomOf({ areas: [hall, near], places: [shop()] }, 'public', where) === `${DRAWN} | ${NEAR}`;
    for (const [close, off] of [
      [
        [-4.9, 5],
        [-5.1, 5],
      ],
      [
        [24, -22.9],
        [24, -23.1],
      ],
      [
        [24, 32.9],
        [24, 33.1],
      ],
      [
        [2.4, -15.6],
        [2.2, -15.8],
      ],
    ] satisfies [Metres, Metres][]) {
      expect([close, from(close), from(off)]).toEqual([close, true, false]);
    }
    expect(from([52.9, 5])).toBe(true);
    expect(from([53.1, 5])).toBe(false);
  });

  it('counts a place on the wall as in the room, on whichever wall it is', () => {
    // On two rooms' one wall it stands in both.
    const beside = room('s', box(9, 2, 20, 8));
    for (const where of [
      [1, 5],
      [9, 5],
      [5, 2],
      [5, 8],
      [1, 2],
      [9, 8],
    ] satisfies Metres[]) {
      expect(roomOf({ areas: [room('r', ROOM)], places: [shop(where)] })).toBe(DRAWN);
      const both = roomOf({ areas: [room('r', ROOM), beside], places: [shop(where)] });
      expect(both).toBe(where[0] === 9 ? `${DRAWN} | 9,2 20,2 20,8 9,8 9,2` : DRAWN);
      // Another place on the wall is in it as well.
      const other = placeV2('q', 'g', 'atm', 'Cash', where);
      expect(roomOf({ areas: [room('r', ROOM)], places: [shop(), other] })).toBeNull();
    }
    // Up to 5 cm off it.
    expect(roomOf({ areas: [room('r', ROOM)], places: [shop([9.03, 5])] })).toBe(DRAWN);
    expect(roomOf({ areas: [room('r', ROOM)], places: [shop([9.07, 5])] })).toBeNull();
    expect(roomOf({ areas: [room('r', ROOM)], places: [shop([5, 1.97])] })).toBe(DRAWN);
    expect(roomOf({ areas: [room('r', ROOM)], places: [shop([5, 1.93])] })).toBeNull();
  });

  it('is not the room around a hole the place stands in', () => {
    const GARDEN = '0,0 20,0 20,20 0,20 0,0';
    const ring = room('r', box(0, 0, 20, 20), { name: 'Garden' });
    const hole = room('hole', box(3, 3, 7, 7)).geometry.coordinates[0];
    if (hole === undefined) throw new Error('a ring');
    ring.geometry.coordinates.push(hole);
    expect(roomOf({ areas: [ring], places: [shop()] })).toBeNull();
    expect(roomOf({ areas: [ring], places: [shop([12, 12])] })).toBe(GARDEN);
    // On the hole's wall it stands in the room.
    expect(roomOf({ areas: [ring], places: [shop([3.03, 5])] })).toBe(GARDEN);
    expect(roomOf({ areas: [ring], places: [shop([3.07, 5])] })).toBeNull();
  });

  it('shows the public nothing of a hidden room or place: not one, and not that one is missing', () => {
    const hidden = { audience: 'hidden' } as const;
    const secret = room('r', ROOM, { name: 'Shoes', ...hidden });
    expect(roomOf({ areas: [secret], places: [shop()] })).toBeNull();
    expect(roomOf({ areas: [secret], places: [shop()] }, 'all')).toBe(DRAWN);
    // A hidden room over a public one, a hidden room of the name, a hidden place in the room, a
    // hidden place of the name: the public one is the same with each and without it.
    const seen = room('seen', ROOM, { name: 'Shoes' });
    const plain = room('plain', ROOM);
    const inside = placeV2('q', 'g', 'office', 'Cash Office', [3, 3], hidden);
    const twin = placeV2('q', 'g', 'shop', 'Shoes', [-20, 1], hidden);
    for (const [layers, all] of [
      [{ areas: [seen, secret], places: [shop()] }, `${DRAWN} | ${DRAWN}`],
      [{ areas: [seen, secret], places: [shop([5, 1])] }, `${DRAWN} | ${DRAWN}`],
      [{ areas: [plain], places: [shop(), inside] }, null],
      [{ areas: [seen], places: [shop([5, 1]), twin] }, DRAWN],
    ] as const) {
      const map = { areas: [...layers.areas], places: [...layers.places] };
      expect(roomOf(map)).toBe(DRAWN);
      expect(roomOf(map, 'all')).toBe(all);
    }
  });

  it('keeps the two audiences apart on one graph, whichever asks first', () => {
    const secret = room('r', ROOM, { name: 'Shoes', audience: 'hidden' });
    const built = () =>
      buildWayfindingGraphV2(
        checkedForTest(
          mapV2({
            levels: [levelV2('g', 0, FLOOR)],
            areas: [secret],
            places: [shop(), placeV2('q', 'g', 'shop', 'Hats', [2, 3])],
            paths: [
              pathV2('g', [
                [-40, 0],
                [40, 0],
              ]),
            ],
          }),
        ),
      );
    const here = { x: 5, y: 5 };
    const asked = (graph: ReturnType<typeof built>, audience: 'public' | 'all') =>
      graph.roomOutlines(0, audience, here, 25);
    const staffFirst = built();
    expect(asked(staffFirst, 'all')).toHaveLength(1);
    expect(asked(staffFirst, 'public')).toEqual([]);
    const publicFirst = built();
    expect(asked(publicFirst, 'public')).toEqual([]);
    expect(asked(publicFirst, 'all')).toHaveLength(1);
    // An outline is kept, and nobody can change what is kept.
    const kept = asked(publicFirst, 'all')?.[0];
    expect(asked(publicFirst, 'all')?.[0]).toBe(kept);
    expect(Object.isFrozen(kept) && kept?.every((corner) => Object.isFrozen(corner))).toBe(true);
    expect(publicFirst.roomOutlines(-1, 'all', here, 25)).toEqual([]);
  });
});

describe('what it takes to find the rooms of a place', () => {
  const [lon0, lat0] = shop([0, 0]).geometry.coordinates;
  const frame = localFrame({ lon: lon0, lat: lat0 });

  /** The rooms of a map's places, and how many corners have been read off its areas so far. */
  function counted(areas: WayfindingAreaV2[], places: WayfindingPlaceV2[]) {
    let read = 0;
    for (const { geometry } of areas) {
      geometry.coordinates = geometry.coordinates.map(
        (ring) =>
          new Proxy(ring, {
            get(target, key, receiver) {
              if (typeof key === 'string' && /^\d+$/.test(key)) read += 1;
              return Reflect.get(target, key, receiver) as unknown;
            },
          }),
      );
    }
    const map = mapV2({ levels: [levelV2('g', 0, FLOOR)], paths: [], areas, places });
    const find = wayfindingOutlines(map, ([lon, lat]) => toMetres(frame, lon, lat));
    return {
      read: () => read,
      ask: (place: number) => find(place, 'public', { x: 0, y: 0 }, 25),
    };
  }
  /** A room round three sides of a yard, its long inner wall in steps, with `corners` corners. */
  const horseshoe = (corners: number, more = {}): WayfindingAreaV2 => {
    const steps = Array.from({ length: corners - 7 }, (_, n): Metres => [
      -40 + (80 * n) / (corners - 8),
      n % 2 === 0 ? -40 : -39.9,
    ]);
    return room(
      'u',
      [[-45, -45], [45, -45], [45, 45], [40, 45], ...steps.reverse(), [-40, 45], [-45, 45]],
      more,
    );
  };

  it('counts other places in a room only while that is little work, and then takes it as its own', () => {
    // 2,000 places in the yard, none of them in the room, and 50 that stand in it.
    const yard = Array.from({ length: 2000 }, (_, n) =>
      placeV2(`y${String(n)}`, 'g', 'shop', `Yard ${String(n)}`, [
        -35 + (n % 50),
        -30 + Math.floor(n / 50),
      ]),
    );
    const shops = Array.from({ length: 50 }, (_, n) =>
      placeV2(`s${String(n)}`, 'g', 'shop', `Shop ${String(n)}`, [-25 + n, -42]),
    );
    const fine = counted([horseshoe(5000)], [...shops, ...yard]);
    for (let n = 0; n < 50; n += 1) expect(fine.ask(n)).toHaveLength(1);
    // Each asks once whether it is in the room. All 2,050 for each corner were 20 million.
    expect(fine.read()).toBeLessThan(50 * 5000 * 6);
    const before = fine.read();
    for (let n = 0; n < 50; n += 1) fine.ask(n);
    // The outline alone is kept: nothing is read again.
    expect(fine.read()).toBe(before);
    // A room as a person draws it is worked out: it holds 50 shops, and is no one's own.
    const plain = counted([horseshoe(20)], [...yard, ...shops]);
    for (let n = 2000; n < 2050; n += 1) expect(plain.ask(n)).toEqual([]);
    expect(plain.read()).toBeLessThan(250_000 * 4);
    // The first shop is alone in it, and all of the yard is asked, once.
    const alone = counted([horseshoe(20)], [...shops.slice(0, 1), ...yard]);
    expect(alone.ask(0)).toHaveLength(1);
  });

  it('gives up on a place with more rooms round it than anyone draws', () => {
    const nested = (count: number) =>
      Array.from({ length: count }, (_, n) =>
        room(`n${String(n)}`, box(-1 - n / 10, -1 - n / 10, 1 + n / 10, 1 + n / 10)),
      );
    const stall = [placeV2('p', 'g', 'shop', 'Stall', [0, 0])];
    expect(counted(nested(32), stall).ask(0)).toHaveLength(32);
    const many = counted(nested(33), stall);
    expect(many.ask(0)).toBeNull();
    // Only the outer ring of each, for its bounds.
    expect(many.read()).toBeLessThan(33 * 5 * 2);
  });
});
