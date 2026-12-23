import { WAYFINDING_V2_LIMITS } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { checkWayfindingMapV2 } from './wayfinding-check-v2.ts';
import { wayfindingRoomsLeftPublic } from './wayfinding-rooms.ts';
import { areaV2, box, placeV2, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';

// On the invented building's first floor (`l1`), where "Room 1.01" is drawn at (-2, 5) to (10, 15).
function building() {
  const map = wayfindingV2Fixture();
  map.areas.features.push(
    areaV2('hall', 'l1', 'corridor', box(-2, -5, 45, 5), { name: 'Hall' }),
    areaV2('blank', 'l1', 'room', box(12, 5, 20, 15)),
    areaV2('kept', 'l1', 'room', box(22, 5, 30, 15), { name: 'Archive', audience: 'hidden' }),
  );
  return map;
}
const left = (
  place: ReturnType<typeof placeV2>,
  oldNames: Record<string, string> = {},
  map = building(),
) => {
  map.places.features = [place];
  return wayfindingRoomsLeftPublic(map, new Map(Object.entries(oldNames))).map(({ why, room }) => [
    why,
    room.properties.ref,
  ]);
};
const hidden = { audience: 'hidden' } as const;

describe('wayfindingRoomsLeftPublic', () => {
  it('finds the public room a hidden place stands in, with a name or none, and never a hidden one', () => {
    expect(left(placeV2('p', 'l1', 'room', 'Store', [5, 10], hidden))).toEqual([
      ['hidden', 'r-1-01'],
    ]);
    expect(left(placeV2('p', 'l1', 'room', 'Store', [15, 10], hidden))).toEqual([
      ['hidden', 'blank'],
    ]);
    expect(left(placeV2('p', 'l1', 'room', 'Archive', [25, 10], hidden))).toEqual([]);
  });

  it('finds a room by the place’s name, or the one it had, when the place stands outside it', () => {
    expect(left(placeV2('p', 'l1', 'room', 'room  1.01', [30, 0], hidden))).toEqual([
      ['hidden', 'r-1-01'],
    ]);
    expect(left(placeV2('p', 'l1', 'room', 'X', [30, 0], hidden), { p: 'Room 1.01' })).toEqual([
      ['hidden', 'r-1-01'],
    ]);
    // Another level's room of that name is another room.
    expect(left(placeV2('p', 'g', 'room', 'Room 1.01', [30, 0], hidden))).toEqual([]);
  });

  it('says that a renamed place’s room keeps another name, and is silent once they agree', () => {
    const at = (name: string) => placeV2('p', 'l1', 'room', name, [5, 10]);
    expect(left(at('Studio'), { p: 'Room 1.01' })).toEqual([['renamed', 'r-1-01']]);
    expect(left(at('Studio'), { p: 'Workshop' })).toEqual([['renamed', 'r-1-01']]);
    expect(left(at('Room 1.01'), { p: 'Studio' })).toEqual([]);
    expect(left(at('ROOM 1.01'), { p: 'Room 1.01' })).toEqual([]);
    // A room with no name shows no old one.
    expect(left(placeV2('p', 'l1', 'room', 'Studio', [15, 10]), { p: 'Store' })).toEqual([]);
    expect(left(at('Room 1.01'))).toEqual([]);
  });

  it('leaves out a corridor or a yard that merely holds the place, and another place’s room', () => {
    expect(left(placeV2('p', 'l1', 'room', 'Desk', [30, 0], hidden))).toEqual([]);
    const map = building();
    const other = placeV2('q', 'l1', 'room', 'Room 1.01', [5, 10]);
    map.places.features = [placeV2('p', 'l1', 'room', 'New', [30, 0]), other];
    expect(wayfindingRoomsLeftPublic(map, new Map([['p', 'Room 1.01']]))).toEqual([]);
    // A cupboard hidden inside that public room, too.
    map.places.features = [placeV2('p', 'l1', 'room', 'Cupboard', [6, 11], hidden), other];
    expect(wayfindingRoomsLeftPublic(map, new Map())).toEqual([]);
  });

  it('looks only at the places asked for', () => {
    const map = building();
    map.places.features = [placeV2('p', 'l1', 'room', 'Store', [5, 10], hidden)];
    expect(wayfindingRoomsLeftPublic(map, new Map(), new Set(['q']))).toEqual([]);
    expect(wayfindingRoomsLeftPublic(map, new Map(), new Set(['p']))).toHaveLength(1);
  });
});

describe('places and rooms of one name', () => {
  /** `count` rooms in a grid on `l1`, all of one name, with a place in each that `inside` makes. */
  function row(count: number, inside: (n: number) => ReturnType<typeof placeV2>[]) {
    const map = building();
    const at = (n: number) => [100 + (n % 100) * 10, 100 + Math.floor(n / 100) * 10] as const;
    const numbers = Array.from({ length: count }, (_, n) => n);
    map.areas.features = numbers.map((n) => {
      const [x, y] = at(n);
      return areaV2(`room-${n}`, 'l1', 'shop', box(x, y, x + 8, y + 8), { name: 'Vacant' });
    });
    map.places.features = numbers.flatMap((n) => {
      const [x, y] = at(n);
      return inside(n).map((place) => ({
        ...place,
        geometry: placeV2('', 'l1', 'shop', '', [x + 4, y + 4]).geometry,
      }));
    });
    return map;
  }
  const vacant = (n: number, audience: 'public' | 'hidden') =>
    placeV2(`p-${n}`, 'l1', 'shop', 'Vacant', [0, 0], { audience });
  const pairs = (map: ReturnType<typeof building>, old = new Map<string, string>()) =>
    wayfindingRoomsLeftPublic(map, old).map(({ place, room }) => [
      place.properties.ref,
      room.properties.ref,
    ]);

  it('gives each of twenty hidden shops of one name its own room, once', () => {
    const map = row(20, (n) => [vacant(n, 'hidden')]);
    expect(pairs(map)).toEqual(Array.from({ length: 20 }, (_, n) => [`p-${n}`, `room-${n}`]));
  });

  it('claims no room by name where another place of the name stands, hidden or public', () => {
    // Three rooms, held by a hidden place, a public one and none. A fourth place stands outside.
    const map = row(3, (n) => (n === 2 ? [] : [vacant(n, n === 0 ? 'hidden' : 'public')]));
    map.places.features.push(vacant(9, 'hidden'));
    expect(pairs(map).map(([, room]) => room)).toEqual(['room-0', 'room-2']);
    // The places asked for decide who is named, not who stands in a room.
    expect(
      wayfindingRoomsLeftPublic(map, new Map(), new Set(['p-9'])).map(
        ({ room }) => room.properties.ref,
      ),
    ).toEqual(['room-2']);
  });

  it('names a room once when two hidden places stand in it, by the one that has its name', () => {
    const map = row(1, () => [
      placeV2('cupboard', 'l1', 'room', 'Cupboard', [0, 0], hidden),
      vacant(0, 'hidden'),
    ]);
    expect(pairs(map)).toEqual([['p-0', 'room-0']]);
  });

  it('names a room that only the name gives by the hidden place, before a renamed one', () => {
    // Nobody stands in the room. The first place had its name; the second has it and is hidden.
    const map = row(1, () => []);
    map.places.features.push(
      placeV2('renamed', 'l1', 'shop', 'Shop', [0, 0]),
      placeV2('hidden', 'l1', 'shop', 'Vacant', [0, 0], { audience: 'hidden' }),
    );
    const found = wayfindingRoomsLeftPublic(map, new Map([['renamed', 'Vacant']]));
    expect(found.map(({ why, place }) => [why, place.properties.ref])).toEqual([
      ['hidden', 'hidden'],
    ]);
  });

  it('gives each of several renamed places the room it stands in', () => {
    const map = row(3, (n) => [placeV2(`p-${n}`, 'l1', 'shop', `Shop ${n}`, [0, 0])]);
    const old = new Map([0, 1, 2].map((n) => [`p-${n}`, 'Vacant']));
    expect(pairs(map, old)).toEqual([0, 1, 2].map((n) => [`p-${n}`, `room-${n}`]));
  });

  it('answers in under two seconds for as many as a map may hold', () => {
    const half = WAYFINDING_V2_LIMITS.maxFeatures / 2;
    for (const map of [
      row(half, (n) => [vacant(n, 'hidden')]),
      // Every place outside every room, so that only the names could match.
      (() => {
        const apart = row(half, (n) => [vacant(n, 'hidden')]);
        for (const { geometry } of apart.places.features) {
          geometry.coordinates = placeV2('', 'l1', 'shop', '', [0, 0]).geometry.coordinates;
        }
        return apart;
      })(),
    ]) {
      const from = performance.now();
      expect(wayfindingRoomsLeftPublic(map, new Map())).toHaveLength(half);
      expect(performance.now() - from).toBeLessThan(2000);
    }
  });
});

describe('the checker, on a hidden place whose room is public', () => {
  it('warns at the area, by the name they share on one level, and accepts the map', () => {
    const map = wayfindingV2Fixture();
    const plant = map.places.features.find(({ properties }) => properties.audience === 'hidden');
    if (plant === undefined) throw new Error('the building has a hidden place');
    const { name, level } = plant.properties;
    const told = () => {
      const result = checkWayfindingMapV2(map);
      if (!result.ok) throw new Error(JSON.stringify(result.faults));
      return result.warnings.filter(({ code }) => code === 'hidden_place_room_public');
    };
    expect(told()).toEqual([]);
    map.areas.features.push(
      areaV2('drawn', level, 'other', box(16, -24, 20, -20), { name: name.toUpperCase() }),
    );
    expect(told()).toMatchObject([
      { layer: 'areas', featureIndex: map.areas.features.length - 1, featureRef: 'drawn' },
    ]);
    // A visitors' place of that name is on the level: the room is that one's, unless the hidden
    // one stands in it.
    map.places.features.push(placeV2('twin', level, plant.properties.kind, name, [10, 0]));
    expect(told()).toEqual([]);
    // It stands in this one, so the twin's name excuses nothing.
    const around = areaV2('around', level, 'other', box(21, -21, 23, -19), { name });
    map.areas.features.push(around);
    expect(told()).toMatchObject([{ featureRef: 'around' }]);
    map.areas.features.pop();
    map.places.features.pop();
    const drawn = map.areas.features.at(-1);
    if (drawn === undefined) throw new Error('the room was drawn above');
    // The same name on another level is another room.
    drawn.properties.level = 'l1';
    expect(told()).toEqual([]);
    drawn.properties.level = level;
    expect(told()).toHaveLength(1);
    drawn.properties.audience = 'hidden';
    expect(told()).toEqual([]);
  });
});
