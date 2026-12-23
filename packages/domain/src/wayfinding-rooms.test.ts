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
    map.places.features.pop();
    const drawn = map.areas.features.at(-1);
    if (drawn !== undefined) drawn.properties.audience = 'hidden';
    expect(told()).toEqual([]);
  });
});
