import type { WayfindingAreaV2, WayfindingPlaceV2 } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { buildWayfindingGraphV2 } from './wayfinding-graph-v2.ts';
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

/** The room of the place "p": its outline's corners in whole metres, or null for none that is sure. */
function roomOf(
  layers: { areas: WayfindingAreaV2[]; places: WayfindingPlaceV2[] },
  audience: 'public' | 'all' = 'public',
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
  const outline = graph.roomOutline(graph.placeIndex('p') ?? -1, audience);
  if (outline === null) return null;
  // The graph measures from the map's centre, here the origin.
  return outline.map(({ x, y }) => `${String(Math.round(x))},${String(Math.round(y))}`).join(' ');
}

const shop = (where: Metres = [5, 5], name = 'Shoes', more = {}) =>
  placeV2('p', 'g', 'shop', name, where, more);
const room = (ref: string, corners: Metres[], more = {}) => areaV2(ref, 'g', 'shop', corners, more);
const ROOM = box(1, 2, 9, 8);
const DRAWN = '1,2 9,2 9,8 1,8 1,2';

describe('the outline of a place', () => {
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

  it('is the one of its own name where it stands in two, and none where that is not one', () => {
    const inner = room('inner', box(4, 4, 6, 6), { name: 'Shoes' });
    const hall = room('hall', box(0, 0, 30, 30), { name: 'Hall' });
    expect(roomOf({ areas: [hall, inner], places: [shop()] })).toBe('4,4 6,4 6,6 4,6 4,4');
    const both = room('both', box(0, 0, 30, 30), { name: ' SHOES ' });
    expect(roomOf({ areas: [both, inner], places: [shop()] })).toBeNull();
    expect(roomOf({ areas: [hall, room('x', ROOM)], places: [shop()] })).toBeNull();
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
    // Not when two places or two rooms of the level have the name.
    const twin = placeV2('q', 'g', 'shop', 'shoes', [-20, 1]);
    expect(roomOf({ areas: [named], places: [shop([5, 1]), twin] })).toBeNull();
    const other = room('s', box(-30, 2, -20, 8), { name: 'Shoes' });
    expect(roomOf({ areas: [named, other], places: [shop([5, 1])] })).toBeNull();
    expect(roomOf({ areas: [room('r', ROOM)], places: [shop([5, 1])] })).toBeNull();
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
      expect(both).toBe(where[0] === 9 ? null : DRAWN);
      // Another place on the wall is in it as well.
      const other = placeV2('q', 'g', 'atm', 'Cash', where);
      expect(roomOf({ areas: [room('r', ROOM)], places: [shop(), other] })).toBeNull();
    }
    expect(roomOf({ areas: [room('r', ROOM)], places: [shop([9.2, 5])] })).toBeNull();
  });

  it('is not the room around a hole the place stands in', () => {
    const ring = room('r', box(0, 0, 20, 20), { name: 'Garden' });
    const hole = room('hole', box(3, 3, 7, 7)).geometry.coordinates[0];
    if (hole === undefined) throw new Error('a ring');
    ring.geometry.coordinates.push(hole);
    expect(roomOf({ areas: [ring], places: [shop()] })).toBeNull();
    expect(roomOf({ areas: [ring], places: [shop([12, 12])] })).toBe('0,0 20,0 20,20 0,20 0,0');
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
      [{ areas: [seen, secret], places: [shop()] }, null],
      [{ areas: [seen, secret], places: [shop([5, 1])] }, null],
      [{ areas: [plain], places: [shop(), inside] }, null],
      [{ areas: [seen], places: [shop([5, 1]), twin] }, null],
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
    const staffFirst = built();
    expect(staffFirst.roomOutline(0, 'all')).not.toBeNull();
    expect(staffFirst.roomOutline(0, 'public')).toBeNull();
    const publicFirst = built();
    expect(publicFirst.roomOutline(0, 'public')).toBeNull();
    expect(publicFirst.roomOutline(0, 'all')).not.toBeNull();
    // It is kept, and nobody can change what is kept.
    const kept = publicFirst.roomOutline(0, 'all');
    expect(publicFirst.roomOutline(0, 'all')).toBe(kept);
    expect(Object.isFrozen(kept) && kept?.every((corner) => Object.isFrozen(corner))).toBe(true);
    expect(publicFirst.roomOutline(-1, 'all')).toBeNull();
  });
});
