import { wayfindingPlaceNameKey, type WayfindingMapV2 } from '@tinnox/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { wayfindingRoomsFollowing } from './wayfinding-rooms.ts';
import { areaV2, box, placeV2, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';

// Six cells in a row on two levels. An area is drawn over a cell, a place stands in one, or in
// the seventh, where nothing is drawn. Few names, so that many places and areas share one.
const NAMES = ['Store', 'store', 'Vacant', 'Archive'] as const;
const LEVELS = ['g', 'l1'] as const;
const audience = fc.constantFrom('public' as const, 'hidden' as const);
const save = fc.record({
  areas: fc.array(
    fc.record({
      level: fc.constantFrom(...LEVELS),
      cell: fc.nat(5),
      kind: fc.constantFrom('room' as const, 'shop' as const, 'corridor' as const),
      name: fc.option(fc.constantFrom(...NAMES)),
      audience,
    }),
    { maxLength: 8 },
  ),
  places: fc.array(
    fc.record({
      level: fc.constantFrom(...LEVELS),
      cell: fc.nat(6),
      was: fc.record({ name: fc.constantFrom(...NAMES), audience }),
      now: fc.record({ name: fc.constantFrom(...NAMES), audience }),
    }),
    { minLength: 1, maxLength: 8 },
  ),
});

type Save = typeof save extends fc.Arbitrary<infer Value> ? Value : never;

function mapsOf({ areas, places }: Save): [WayfindingMapV2, WayfindingMapV2] {
  const [before, after] = [wayfindingV2Fixture(), wayfindingV2Fixture()];
  for (const map of [before, after]) {
    map.areas.features = areas.map(({ level, cell, ...rest }, n) =>
      areaV2(`a-${n}`, level, rest.kind, box(cell * 10, 5, cell * 10 + 8, 15), rest),
    );
    map.places.features = places.map(({ level, cell, was, now }, n) =>
      placeV2(`p-${n}`, level, 'room', '', [cell * 10 + 4, 10], map === before ? was : now),
    );
  }
  return [before, after];
}

describe('wayfindingRoomsFollowing, for any save', () => {
  it('changes only the rooms it names, and shows no name of a place that stays hidden', () => {
    fc.assert(
      fc.property(save, (given) => {
        const [before, after] = mapsOf(given);
        const { rooms, map } = wayfindingRoomsFollowing(before, after);
        const hiddenNames = new Set(
          after.places.features
            .filter(({ properties }) => properties.audience === 'hidden')
            .map(({ properties }) => wayfindingPlaceNameKey(properties.name)),
        );
        const said = new Map(rooms.map((one) => [one.room.properties.ref, one]));
        expect(said.size).toBe(rooms.length);
        map.areas.features.forEach((area, n) => {
          const drawn = after.areas.features[n];
          const one = said.get(area.properties.ref);
          const does = one?.does ?? 'left';
          const { name, audience: shown, kind } = area.properties;
          // Everything but the name and the audience is as it was, and those only as said.
          expect({
            ...area,
            properties: { ...area.properties, name: null, audience: null },
          }).toEqual({
            ...drawn,
            properties: { ...drawn?.properties, name: null, audience: null },
          });
          expect(shown).toBe(
            does === 'hidden' ? 'hidden' : does === 'shown' ? 'public' : drawn?.properties.audience,
          );
          const renamed = one !== undefined && 'name' in one && one.name !== null;
          expect(name).toBe(renamed ? one.place.properties.name : drawn?.properties.name);
          if (does === 'left') expect(area).toBe(drawn);
          if (kind === 'corridor') expect(shown).toBe(drawn?.properties.audience);
          // No room is hidden around a place visitors see.
          if (does === 'hidden') {
            const { level, cell } = given.areas[n] ?? {};
            expect(
              given.places.filter(
                (place) =>
                  place.now.audience === 'public' && place.level === level && place.cell === cell,
              ),
            ).toEqual([]);
          }
          // What visitors newly see of a room is never the name of a place hidden from them,
          // unless it is the name of the public place the room follows.
          if (one !== undefined && (does === 'shown' || does === 'renamed') && name !== null) {
            const key = wayfindingPlaceNameKey(name);
            const own = wayfindingPlaceNameKey(one.place.properties.name);
            expect(one.place.properties.audience).toBe('public');
            expect(key === own || !hiddenNames.has(key)).toBe(true);
          }
        });
        // A save that hides, shows and renames nothing changes no area.
        const acts = given.places.some(
          ({ was, now }) =>
            was.audience !== now.audience ||
            wayfindingPlaceNameKey(was.name) !== wayfindingPlaceNameKey(now.name),
        );
        if (!acts) expect(map).toBe(after);
      }),
      { numRuns: 500 },
    );
  });
});
