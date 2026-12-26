import { WAYFINDING_V2_LIMITS, type WayfindingAreaV2 } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { wayfindingRoomsFollowing } from './wayfinding-rooms.ts';
import { areaV2, box, placeV2, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';

type Place = ReturnType<typeof placeV2>;

// On the invented building's first floor (`l1`): the room "Room 1.01", the corridor "Hall", a room
// with no name, and the hidden room "Archive".
function building(more: readonly WayfindingAreaV2[]) {
  const map = wayfindingV2Fixture();
  map.areas.features.push(
    areaV2('hall', 'l1', 'corridor', box(-2, -5, 45, 5), { name: 'Hall' }),
    areaV2('blank', 'l1', 'room', box(12, 5, 20, 15)),
    areaV2('kept', 'l1', 'room', box(22, 5, 30, 15), { name: 'Archive', audience: 'hidden' }),
    ...more,
  );
  return map;
}
const IN = { room: [5, 10], blank: [15, 10], kept: [25, 10], hall: [30, 0] } as const;
const hidden = { audience: 'hidden' } as const;
const p = (
  name: string,
  where: readonly [number, number],
  more: Partial<Place['properties']> = {},
) => placeV2('p', 'l1', 'room', name, where, more);
const q = (
  name: string,
  where: readonly [number, number],
  more: Partial<Place['properties']> = {},
) => placeV2('q', 'l1', 'room', name, where, more);

/** What a save that turns the places `before` into `after` does to the rooms, in short. */
function follow(before: Place[], after: Place[], more: readonly WayfindingAreaV2[] = []) {
  const [was, now] = [building(more), building(more)];
  was.places.features = before;
  now.places.features = after;
  const { rooms, map } = wayfindingRoomsFollowing(was, now);
  return {
    rooms: rooms.map(({ place, room, ...rest }) => ({
      ...rest,
      room: room.properties.ref,
      place: place.properties.ref,
      ...('other' in rest ? { other: rest.other.properties.ref } : {}),
    })),
    /** The areas the save changes, as they are after it. */
    areas: map.areas.features.flatMap((area, n) =>
      area === now.areas.features[n]
        ? []
        : [[area.properties.ref, area.properties.name, area.properties.audience]],
    ),
    untouched: map === now,
  };
}
const NOTHING = { rooms: [], areas: [], untouched: true };

describe('wayfindingRoomsFollowing', () => {
  it('hides the room of a place the save hides, and touches no other area', () => {
    expect(follow([p('Store', IN.room)], [p('Store', IN.room, hidden)])).toEqual({
      rooms: [{ room: 'r-1-01', place: 'p', inside: true, does: 'hidden' }],
      areas: [['r-1-01', 'Room 1.01', 'hidden']],
      untouched: false,
    });
  });

  it('gives the room of a renamed place its new name, as typed, when it had the old one', () => {
    for (const old of ['Room 1.01', 'ROOM  1.01']) {
      expect(follow([p(old, IN.room)], [p('Studio 2', IN.room)])).toEqual({
        rooms: [{ room: 'r-1-01', place: 'p', inside: true, does: 'renamed', name: 'Studio 2' }],
        areas: [['r-1-01', 'Studio 2', 'public']],
        untouched: false,
      });
    }
  });

  it('leaves a room of another name as it is under a renamed place, and says so', () => {
    expect(follow([p('Workshop', IN.room)], [p('Studio', IN.room)])).toEqual({
      rooms: [{ room: 'r-1-01', place: 'p', inside: true, does: 'left', why: 'other_name' }],
      areas: [],
      untouched: true,
    });
  });

  it('changes nothing when no place is hidden, shown or renamed', () => {
    expect(follow([p('Store', IN.room)], [p('Store', IN.room, { code: 'S1' })])).toEqual(NOTHING);
    // A place hidden by an earlier version, which this save does not touch.
    expect(follow([p('Store', IN.room, hidden)], [p('Store', IN.room, hidden)])).toEqual(NOTHING);
    // Only the capitals change: the names agree as before.
    expect(follow([p('room 1.01', IN.room)], [p('Room 1.01', IN.room)])).toEqual(NOTHING);
  });

  it('leaves the room of a place that an earlier version hid, and says so', () => {
    const left = {
      rooms: [{ room: 'r-1-01', place: 'p', inside: true, does: 'left', why: 'hidden_before' }],
      areas: [],
      untouched: true,
    };
    expect(
      follow([p('Store', IN.room, hidden)], [p('Store', IN.room, { ...hidden, code: 'S1' })]),
    ).toEqual(left);
    // Never the hidden place's new name on a room visitors see.
    expect(follow([p('Room 1.01', IN.room, hidden)], [p('Secret', IN.room, hidden)])).toEqual(left);
  });

  it('says each room once, in the order of the map’s areas', () => {
    // Shown on the ground floor, hidden on the first: the ground floor's room is drawn first.
    const plant = placeV2('plant', 'g', 'room', 'Plant', [22, -20]);
    const hid = placeV2('plant', 'g', 'room', 'Plant', [22, -20], hidden);
    const cash = q('Cash machine', [6, 11]);
    // A third place in the first floor's room, hidden before, gets another code.
    const old = (code: string | null) =>
      placeV2('old', 'l1', 'room', 'Old store', [7, 12], { ...hidden, code });
    expect(
      follow(
        [p('Store', IN.room), cash, old(null), hid],
        [p('Store', IN.room, hidden), cash, old('O'), plant],
      ).rooms,
    ).toEqual([
      { room: 'plant', place: 'plant', inside: true, does: 'shown', name: null },
      { room: 'r-1-01', place: 'p', inside: true, does: 'left', why: 'holds', other: 'q' },
    ]);
  });
});

describe('wayfindingRoomsFollowing, the doubtful cases', () => {
  it('1. follows on the place’s own level only, where a name is on several', () => {
    const toilets = [
      areaV2('t-g', 'g', 'room', box(32, 5, 40, 15), { name: 'Toilets' }),
      areaV2('t-1', 'l1', 'room', box(32, 5, 40, 15), { name: 'Toilets' }),
    ];
    const below = placeV2('below', 'g', 'toilet', 'Toilets', [35, 10]);
    for (const [where, inside] of [
      [[35, 10], true],
      [IN.hall, false],
    ] as const) {
      expect(
        follow([below, p('Toilets', where)], [below, p('Toilets', where, hidden)], toilets),
      ).toEqual({
        rooms: [{ room: 't-1', place: 'p', inside, does: 'hidden' }],
        areas: [['t-1', 'Toilets', 'hidden']],
        untouched: false,
      });
    }
  });

  it('2. follows by the name alone only where one place and one public area have it', () => {
    const vacant = (n: number, more: Partial<Place['properties']> = {}) =>
      placeV2(`v-${n}`, 'l1', 'shop', 'Vacant', [20 + n, 0], more);
    const five = [0, 1, 2, 3, 4].map((n) => vacant(n));
    const room = (ref: string, west: number) =>
      areaV2(ref, 'l1', 'shop', box(west, 5, west + 4, 15), { name: 'Vacant' });
    const shared = { inside: false, does: 'left', why: 'name_shared' };
    // Five places of the name, none in the room.
    expect(follow(five, [vacant(0, hidden), ...five.slice(1)], [room('v', 32)])).toEqual({
      rooms: [{ ...shared, room: 'v', place: 'v-0', places: 5, rooms: 1 }],
      areas: [],
      untouched: true,
    });
    // A place that had the name counts as one of them.
    expect(
      follow(
        five,
        [placeV2('v-0', 'l1', 'shop', 'Shop', [20, 0]), ...five.slice(1)],
        [room('v', 32)],
      ),
    ).toEqual({
      rooms: [{ ...shared, room: 'v', place: 'v-0', places: 5, rooms: 1 }],
      areas: [],
      untouched: true,
    });
    // One place, two rooms of the name.
    expect(follow([vacant(0)], [vacant(0, hidden)], [room('v', 32), room('w', 38)])).toEqual({
      rooms: ['v', 'w'].map((ref) => ({ ...shared, room: ref, place: 'v-0', places: 1, rooms: 2 })),
      areas: [],
      untouched: true,
    });
  });

  it('3a. leaves a room in which a public place stands, and names that place', () => {
    const cash = q('Cash machine', [6, 11]);
    expect(follow([p('Store', IN.room), cash], [p('Store', IN.room, hidden), cash])).toEqual({
      rooms: [{ room: 'r-1-01', place: 'p', inside: true, does: 'left', why: 'holds', other: 'q' }],
      areas: [],
      untouched: true,
    });
  });

  it('3b. hides a room once when every place in it is hidden, by this save or before', () => {
    const hides = {
      rooms: [{ room: 'r-1-01', place: 'p', inside: true, does: 'hidden' }],
      areas: [['r-1-01', 'Room 1.01', 'hidden']],
      untouched: false,
    };
    // The other was hidden before and has the room's name; this save may change it too.
    const other = q('Room 1.01', [6, 11], hidden);
    expect(
      follow([p('Cupboard', IN.room), other], [p('Cupboard', IN.room, hidden), other]),
    ).toEqual(hides);
    expect(
      follow(
        [p('Cupboard', IN.room), other],
        [p('Cupboard', IN.room, hidden), q('Room 1.01', [6, 11], { ...hidden, code: 'R' })],
      ),
    ).toEqual(hides);
    // Both by this save: by the one that has the room's name.
    expect(
      follow(
        [p('Cupboard', IN.room), q('Room 1.01', [6, 11])],
        [p('Cupboard', IN.room, hidden), other],
      ),
    ).toEqual({ ...hides, rooms: [{ room: 'r-1-01', place: 'q', inside: true, does: 'hidden' }] });
  });

  it('3c. renames a room with the place it is named for, whoever else stands in it', () => {
    const cash = q('Cash machine', [6, 11]);
    expect(follow([p('Room 1.01', IN.room), cash], [p('Studio', IN.room), cash])).toEqual({
      rooms: [{ room: 'r-1-01', place: 'p', inside: true, does: 'renamed', name: 'Studio' }],
      areas: [['r-1-01', 'Studio', 'public']],
      untouched: false,
    });
  });

  it('3d. leaves a room when the other place in it is renamed, and says nothing', () => {
    const own = p('Room 1.01', IN.room);
    expect(follow([own, q('Cash machine', [6, 11])], [own, q('ATM', [6, 11])])).toEqual(NOTHING);
  });

  it('4. follows a room found by its name only, and says that the place is not inside it', () => {
    expect(follow([p('Room 1.01', IN.hall)], [p('Room 1.01', IN.hall, hidden)])).toEqual({
      rooms: [{ room: 'r-1-01', place: 'p', inside: false, does: 'hidden' }],
      areas: [['r-1-01', 'Room 1.01', 'hidden']],
      untouched: false,
    });
    expect(follow([p('Room 1.01', IN.hall)], [p('Studio', IN.hall)])).toEqual({
      rooms: [{ room: 'r-1-01', place: 'p', inside: false, does: 'renamed', name: 'Studio' }],
      areas: [['r-1-01', 'Studio', 'public']],
      untouched: false,
    });
  });

  it('5. renames a corridor that has the place’s name, and never hides it', () => {
    expect(follow([p('Hall', IN.hall)], [p('Main hall', IN.hall)])).toEqual({
      rooms: [{ room: 'hall', place: 'p', inside: true, does: 'renamed', name: 'Main hall' }],
      areas: [['hall', 'Main hall', 'public']],
      untouched: false,
    });
    expect(follow([p('Hall', IN.hall)], [p('Hall', IN.hall, hidden)])).toEqual({
      rooms: [{ room: 'hall', place: 'p', inside: true, does: 'left', why: 'shared' }],
      areas: [],
      untouched: true,
    });
    // Two places of the corridor's name: neither is the one it is named for.
    const twin = q('Hall', [20, 0]);
    expect(follow([p('Hall', IN.hall), twin], [p('Main hall', IN.hall), twin])).toEqual(NOTHING);
    const apart = q('Hall', IN.room);
    expect(follow([p('Hall', IN.hall), apart], [p('Main hall', IN.hall), apart])).toEqual({
      rooms: [
        {
          room: 'hall',
          place: 'p',
          inside: true,
          does: 'left',
          why: 'name_shared',
          places: 2,
          rooms: 1,
        },
      ],
      areas: [],
      untouched: true,
    });
  });

  it('6. shows a hidden room with the place in it that the save shows again', () => {
    const shown = (name: string | null, now = 'Archive') => ({
      rooms: [{ room: 'kept', place: 'p', inside: true, does: 'shown', name }],
      areas: [['kept', now, 'public']],
      untouched: false,
    });
    expect(follow([p('Archive', IN.kept, hidden)], [p('Archive', IN.kept)])).toEqual(shown(null));
    // The room's own name comes with it.
    expect(follow([p('Reading room', IN.kept, hidden)], [p('Reading room', IN.kept)])).toEqual(
      shown(null),
    );
    // Shown and renamed in one save: the room that had its old name gets the new one.
    expect(follow([p('Archive', IN.kept, hidden)], [p('Records', IN.kept)])).toEqual(
      shown('Records', 'Records'),
    );
    // With another hidden place in it, of another name.
    const cupboard = q('Cupboard', [26, 11], hidden);
    expect(
      follow([p('Archive', IN.kept, hidden), cupboard], [p('Archive', IN.kept), cupboard]),
    ).toEqual(shown(null));
  });

  it('6. keeps a room hidden that has the name of another place still hidden, on any level', () => {
    for (const other of [
      q('archive', [26, 11], hidden),
      placeV2('q', 'g', 'room', 'Archive', [10, 3], hidden),
    ]) {
      expect(
        follow([p('Reading room', IN.kept, hidden), other], [p('Reading room', IN.kept), other]),
      ).toEqual({
        rooms: [
          { room: 'kept', place: 'p', inside: true, does: 'left', why: 'names_hidden', other: 'q' },
        ],
        areas: [],
        untouched: true,
      });
      // The shown place's own name is public with it, whoever else has it.
      expect(
        follow([p('Archive', IN.kept, hidden), other], [p('Archive', IN.kept), other]),
      ).toEqual({
        rooms: [{ room: 'kept', place: 'p', inside: true, does: 'shown', name: null }],
        areas: [['kept', 'Archive', 'public']],
        untouched: false,
      });
    }
  });

  it('6. shows no room by its name alone, no corridor, and nothing for a room already public', () => {
    expect(follow([p('Archive', IN.hall, hidden)], [p('Archive', IN.hall)])).toEqual(NOTHING);
    const back = areaV2('back', 'l1', 'corridor', box(32, 5, 40, 15), {
      name: 'Back corridor',
      audience: 'hidden',
    });
    expect(
      follow([p('Back corridor', [35, 10], hidden)], [p('Back corridor', [35, 10])], [back]),
    ).toEqual(NOTHING);
    expect(follow([p('Store', IN.room, hidden)], [p('Store', IN.room)])).toEqual(NOTHING);
  });

  it('7. hides a room with no name with its place, and gives it no name', () => {
    expect(follow([p('Store', IN.blank)], [p('Store', IN.blank, hidden)])).toEqual({
      rooms: [{ room: 'blank', place: 'p', inside: true, does: 'hidden' }],
      areas: [['blank', null, 'hidden']],
      untouched: false,
    });
    expect(follow([p('Store', IN.blank)], [p('Shop', IN.blank)])).toEqual(NOTHING);
    // Shown again, it has no name to show.
    const plant = placeV2('p', 'g', 'room', 'Plant', [22, -20]);
    const was = { ...plant, properties: { ...plant.properties, ...hidden } };
    expect(follow([was], [plant])).toEqual({
      rooms: [{ room: 'plant', place: 'p', inside: true, does: 'shown', name: null }],
      areas: [['plant', null, 'public']],
      untouched: false,
    });
  });

  it('8. says nothing of a room that already has the place’s new name', () => {
    expect(follow([p('Studio', IN.room)], [p('Room 1.01', IN.room)])).toEqual(NOTHING);
  });

  it('9. changes names alone under a save that hides and shows nothing, as a list is', () => {
    const vacant = areaV2('v', 'l1', 'shop', box(32, 5, 40, 15), { name: 'Vacant' });
    expect(
      follow(
        [p('Room 1.01', IN.room), q('Vacant', [35, 10], hidden)],
        [p('Studio', IN.room), q('Empty', [35, 10], hidden)],
        [vacant],
      ),
    ).toEqual({
      rooms: [
        { room: 'r-1-01', place: 'p', inside: true, does: 'renamed', name: 'Studio' },
        { room: 'v', place: 'q', inside: true, does: 'left', why: 'hidden_before' },
      ],
      areas: [['r-1-01', 'Studio', 'public']],
      untouched: false,
    });
  });

  it('answers in under two seconds for as many as a map may hold', () => {
    const half = WAYFINDING_V2_LIMITS.maxFeatures / 2;
    const [was, now] = [wayfindingV2Fixture(), wayfindingV2Fixture()];
    const numbers = Array.from({ length: half }, (_, n) => n);
    const corner = (n: number) => [100 + (n % 100) * 10, 100 + Math.floor(n / 100) * 10] as const;
    for (const map of [was, now]) {
      map.areas.features = numbers.map((n) => {
        const [x, y] = corner(n);
        return areaV2(`room-${n}`, 'l1', 'shop', box(x, y, x + 8, y + 8), { name: `Shop ${n}` });
      });
      map.places.features = numbers.map((n) => {
        const [x, y] = corner(n);
        return placeV2(`p-${n}`, 'l1', 'shop', `Shop ${n}`, [x + 4, y + 4], {
          audience: map === now ? 'hidden' : 'public',
        });
      });
    }
    const from = performance.now();
    const { rooms, map } = wayfindingRoomsFollowing(was, now);
    expect(performance.now() - from).toBeLessThan(2000);
    expect(rooms).toHaveLength(half);
    expect(map.areas.features.every(({ properties }) => properties.audience === 'hidden')).toBe(
      true,
    );
  });
});
