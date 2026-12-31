import {
  WAYFINDING_V2_LIMITS,
  type WayfindingMapV2,
  type WayfindingPlaceAdd,
  type WayfindingPlaceEdit,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { checkWayfindingMapV2 } from './wayfinding-check-v2.ts';
import type { CheckedWayfindingMap } from './wayfinding-checked.ts';
import { applyWayfindingPlaceEdits, wayfindingMapMetres } from './wayfinding-place-edits.ts';
import { deriveWayfindingPublicMap } from './wayfinding-public.ts';
import {
  areaV2,
  box,
  levelV2,
  mapV2,
  pathV2,
  PLACE_V2,
  placeV2,
  wayfindingV2Fixture,
  type Metres,
} from './wayfinding-v2.test-support.ts';
import { at } from './wayfinding.test-support.ts';

// The seam is `applyWayfindingPlaceEdits` alone: a checked map and edits in, the checker's answer
// about the new map or the refusals out. The site is the invented building.

function checkedMap(map: WayfindingMapV2 = wayfindingV2Fixture()): CheckedWayfindingMap {
  const result = checkWayfindingMapV2(map);
  if (!result.ok) throw new Error(JSON.stringify(result.faults));
  return result.checked;
}

const base = checkedMap();
const position = (ref: string, to: Metres): WayfindingPlaceEdit => ({
  edit: 'position',
  ref,
  to: at(...to),
});

function accepted(edits: readonly WayfindingPlaceEdit[], from = base) {
  const result = applyWayfindingPlaceEdits(from, edits);
  if (!result.ok) throw new Error(JSON.stringify(result.refusals));
  return result;
}
function refusals(edits: readonly WayfindingPlaceEdit[], from = base) {
  const result = applyWayfindingPlaceEdits(from, edits);
  if (result.ok) throw new Error('the edits were accepted');
  return result.refusals;
}
const place = (map: CheckedWayfindingMap, ref: string) =>
  map.map.places.features.find(({ properties }) => properties.ref === ref);

describe('wayfindingMapMetres', () => {
  it('gives each place back where it stands, and a metre east and north as a metre', () => {
    const { pointOf, coordinateOf } = wayfindingMapMetres(base.map);
    for (const { geometry } of base.map.places.features) {
      expect(coordinateOf(pointOf(geometry.coordinates))).toEqual(geometry.coordinates);
    }
    const from = pointOf(at(0, 0));
    const to = pointOf(at(3, 4));
    expect(to.eastM - from.eastM).toBeCloseTo(3, 1);
    expect(to.northM - from.northM).toBeCloseTo(4, 1);
  });
});

describe('edits that can be done', () => {
  it('sets what each edit names and leaves everything else as it was', () => {
    const { checked } = accepted([
      { edit: 'name', ref: PLACE_V2.reception, to: '  Welcome Desk ' },
      { edit: 'kind', ref: PLACE_V2.reception, to: 'office' },
      { edit: 'code', ref: PLACE_V2.reception, to: 'G.01' },
      { edit: 'hours', ref: PLACE_V2.reception, to: 'Mon to Fri 9 am to 5 pm' },
      position(PLACE_V2.reception, [12, 2]),
      { edit: 'code', ref: PLACE_V2.room, to: null },
    ]);
    const expected = wayfindingV2Fixture();
    expected.places.features = expected.places.features.map((feature) => {
      if (feature.properties.ref === PLACE_V2.reception) {
        return placeV2(PLACE_V2.reception, 'g', 'office', 'Welcome Desk', [12, 2], {
          code: 'G.01',
          hours: 'Mon to Fri 9 am to 5 pm',
        });
      }
      return feature.properties.ref === PLACE_V2.room
        ? placeV2(PLACE_V2.room, 'l1', 'room', 'Room 1.01', [2, 3])
        : feature;
    });
    expect(checked.map).toEqual(checkedMap(expected).map);
    // The map given is unchanged.
    expect(place(base, PLACE_V2.reception)?.properties.name).toBe('Reception');
  });

  it('takes the hours away again, leaving no member', () => {
    const open = accepted([{ edit: 'hours', ref: PLACE_V2.room, to: 'Always' }]).checked;
    const none = accepted([{ edit: 'hours', ref: PLACE_V2.room, to: null }], open).checked;
    expect(none.map).toEqual(base.map);
    expect('hours' in (place(none, PLACE_V2.room)?.properties ?? { hours: 1 })).toBe(false);
  });

  it('finds the place whatever capitals the reference is written in, and never changes it', () => {
    const { checked } = accepted([{ edit: 'name', ref: 'RECEPTION', to: 'Desk' }]);
    expect(place(checked, PLACE_V2.reception)?.properties.name).toBe('Desk');
    expect(checked.map.places.features.map(({ properties }) => properties.ref)).toEqual(
      base.map.places.features.map(({ properties }) => properties.ref),
    );
  });

  it('gives the same map for no edits', () => {
    expect(accepted([]).checked.map).toEqual(base.map);
  });

  it('answers with the checker’s warnings of the new map', () => {
    const { warnings } = accepted([{ edit: 'name', ref: PLACE_V2.reception, to: 'Cash office' }]);
    expect(warnings.map(({ code }) => code)).toContain('sensitive_name_public');
  });

  it('hides a place, and keeps opening hours out of the public part', () => {
    const { checked } = accepted([
      { edit: 'audience', ref: PLACE_V2.reception, to: 'hidden' },
      { edit: 'hours', ref: PLACE_V2.room, to: 'Weekdays only' },
    ]);
    const shown = deriveWayfindingPublicMap(checked);
    expect(shown.places.features.map(({ properties }) => properties.ref)).not.toContain(
      PLACE_V2.reception,
    );
    expect(JSON.stringify(shown)).not.toContain('hours');
    expect(place(checked, PLACE_V2.room)?.properties.hours).toBe('Weekdays only');
  });

  // "Room 1.01" stands at the door of the room drawn under its name, on the first floor.
  it('lets a room follow the place that an edit hides or renames, and says what it did', () => {
    const room = ({ map }: CheckedWayfindingMap) =>
      map.areas.features.find(({ properties }) => properties.ref === 'r-1-01')?.properties;
    const said = ({ rooms }: ReturnType<typeof accepted>) =>
      rooms.map((one) => [one.does, one.room.properties.ref, one.place.properties.ref]);

    const hid = accepted([{ edit: 'audience', ref: PLACE_V2.room, to: 'hidden' }]);
    expect(said(hid)).toEqual([['hidden', 'r-1-01', PLACE_V2.room]]);
    expect(room(hid.checked)).toMatchObject({ name: 'Room 1.01', audience: 'hidden' });
    expect(
      deriveWayfindingPublicMap(hid.checked).areas.features.map(({ properties }) => properties.ref),
    ).not.toContain('r-1-01');

    const renamed = accepted([{ edit: 'name', ref: PLACE_V2.room, to: ' Studio ' }]);
    expect(said(renamed)).toEqual([['renamed', 'r-1-01', PLACE_V2.room]]);
    expect(room(renamed.checked)).toMatchObject({ name: 'Studio', audience: 'public' });

    // Shown again from the version that hid it, the room comes back only where the place stands
    // in it: here it is the place's by its name alone.
    const shown = accepted([{ edit: 'audience', ref: PLACE_V2.room, to: 'public' }], hid.checked);
    expect(shown.rooms).toEqual([]);
    expect(room(shown.checked)).toMatchObject({ audience: 'hidden' });

    // The map given is unchanged, and an edit of anything else leaves every area as it was.
    expect(room(base)).toMatchObject({ name: 'Room 1.01', audience: 'public' });
    const other = accepted([{ edit: 'code', ref: PLACE_V2.room, to: '9' }]);
    expect(other.rooms).toEqual([]);
    expect(other.checked.map.areas).toEqual(base.map.areas);
  });

  it('says what the other edits do to rooms when one is refused, and nothing of that one', () => {
    const hide = { edit: 'audience', ref: PLACE_V2.room, to: 'hidden' } as const;
    const nameless = { edit: 'name', ref: PLACE_V2.reception, to: ' ' } as const;
    const result = applyWayfindingPlaceEdits(base, [hide, nameless]);
    expect(result.ok).toBe(false);
    expect(result.rooms.map((one) => [one.does, one.room.properties.ref])).toEqual([
      ['hidden', 'r-1-01'],
    ]);
    const own = applyWayfindingPlaceEdits(base, [{ edit: 'name', ref: PLACE_V2.room, to: ' ' }]);
    expect([own.ok, own.rooms]).toEqual([false, []]);
  });

  it('leaves a room as it is where the rule says so, with the reason', () => {
    // A parking area holds other places: renamed with its place, never hidden.
    const { rooms, checked } = accepted([
      { edit: 'audience', ref: PLACE_V2.basementParking, to: 'hidden' },
    ]);
    expect(
      rooms.map((one) => [one.does, 'why' in one && one.why, one.room.properties.ref]),
    ).toEqual([['left', 'shared', 'bays']]);
    expect(checked.map.areas).toEqual(base.map.areas);
  });
});

describe('edits that cannot be done', () => {
  it('refuses each one by itself, in the order given, and changes nothing', () => {
    const found = refusals([
      { edit: 'name', ref: 'nowhere', to: 'Nowhere' },
      { edit: 'name', ref: PLACE_V2.room, to: 'Room 1' },
      { edit: 'name', ref: PLACE_V2.reception, to: '\u202eDesk' },
      { edit: 'name', ref: PLACE_V2.room.toUpperCase(), to: 'Room 2' },
      position(PLACE_V2.groundToilets, [38, -20]),
    ]);
    expect(found.map(({ index, ref, code }) => [index, ref, code])).toEqual([
      [0, 'nowhere', 'place_unknown'],
      [2, PLACE_V2.reception, 'value_refused'],
      [3, PLACE_V2.room, 'edited_twice'],
      [4, PLACE_V2.groundToilets, 'far_from_path'],
    ]);
  });

  it('refuses what is no edit at all, one by one, before it uses anything of it', () => {
    const strangers = [
      null,
      'name',
      {},
      { edit: 'name', to: 'X' },
      { edit: 'name', ref: 7, to: 'X' },
      { edit: 'ref', ref: PLACE_V2.room, to: 'other' },
      { edit: 'name', ref: PLACE_V2.room, to: 'X', level: 'g' },
    ] as unknown as WayfindingPlaceEdit[];
    expect(refusals(strangers).map(({ index, ref, code }) => [index, ref, code])).toEqual([
      [0, null, 'value_refused'],
      [1, null, 'value_refused'],
      [2, null, 'value_refused'],
      [3, null, 'value_refused'],
      [4, null, 'value_refused'],
      [5, PLACE_V2.room, 'value_refused'],
      [6, PLACE_V2.room, 'value_refused'],
    ]);
  });

  it('says what is wrong with a value in a sentence', () => {
    const said = (edit: WayfindingPlaceEdit) => refusals([edit])[0]?.message;
    expect(said({ edit: 'name', ref: PLACE_V2.room, to: ' ' })).toBe('Place name is required.');
    expect(said({ edit: 'code', ref: PLACE_V2.room, to: 'x'.repeat(33) })).toBe(
      'The code can be at most 32 characters.',
    );
    expect(said({ edit: 'hours', ref: PLACE_V2.room, to: 'a\u0000b' })).toBe(
      'Opening hours must not contain control characters.',
    );
  });

  it('refuses a place moved off its level or away from its paths', () => {
    // North of the building's wall at 25: outside the floor, though a path is near on the ground.
    expect(refusals([position(PLACE_V2.reception, [10, 27])])[0]).toMatchObject({
      index: 0,
      code: 'outside_level',
      message:
        '“Reception” would be outside Ground Floor. A place stays on its level: put it inside the level’s outline.',
    });
    expect(refusals([position(PLACE_V2.groundToilets, [36, -20])])[0]).toMatchObject({
      code: 'far_from_path',
      message:
        '“Toilets” would be more than 15 m from every path of Ground Floor, so no route could reach it. Move it nearer to a path.',
    });
  });

  it('takes a place on the outline itself: a door stands in the wall', () => {
    expect(accepted([position(PLACE_V2.reception, [-2, 0])]).ok).toBe(true);
    expect(accepted([position(PLACE_V2.reception, [-2.4, 0])]).ok).toBe(true);
    expect(refusals([position(PLACE_V2.reception, [-2.6, 0])])[0]?.code).toBe('outside_level');
  });

  it('refuses a place in a hole of its level', () => {
    const map = mapV2({
      levels: [levelV2('g', 0, box(0, 0, 40, 40))],
      places: [placeV2('a', 'g', 'room', 'A', [2, 2]), placeV2('b', 'g', 'room', 'B', [38, 2])],
      paths: [
        pathV2('g', [
          [1, 5],
          [39, 5],
        ]),
      ],
    });
    const hole = box(10, 7, 30, 30).map(([east, north]) => at(east, north));
    map.levels.features[0]?.geometry.coordinates.push([...hole, ...hole.slice(0, 1)]);
    expect(refusals([position('a', [20, 12])], checkedMap(map))[0]?.code).toBe('outside_level');
  });

  it('refuses to show a place whose way in is hidden, unless it moves to a public path', () => {
    const show: WayfindingPlaceEdit = { edit: 'audience', ref: PLACE_V2.plant, to: 'public' };
    expect(refusals([show])[0]).toMatchObject({
      index: 0,
      code: 'door_hidden',
      message:
        '“Plant Room” stands nearest to a hidden path, so visitors would get no route to it. Move it beside a path visitors may use, or leave it hidden.',
    });
    expect(accepted([show, position(PLACE_V2.plant, [30, 2])]).ok).toBe(true);
    // The edit at fault is the move, when there is one.
    expect(refusals([show, position(PLACE_V2.plant, [21, -15])])[0]).toMatchObject({
      index: 1,
      code: 'door_hidden',
    });
  });

  it('refuses to show a place of a hidden level', () => {
    const map = wayfindingV2Fixture();
    const upstairs = <F extends { properties: { audience: string } }>(feature: F) => {
      feature.properties.audience = 'hidden';
    };
    map.levels.features.filter((f) => f.properties.ref === 'l1').forEach(upstairs);
    for (const layer of [map.areas, map.places, map.paths]) {
      layer.features.filter((f) => f.properties.level === 'l1').forEach(upstairs);
    }
    const from = checkedMap(map);
    expect(refusals([{ edit: 'audience', ref: PLACE_V2.room, to: 'public' }], from)).toEqual([
      {
        index: 0,
        ref: PLACE_V2.room,
        code: 'level_hidden',
        message: '“Room 1.01” is on Level 1, which is hidden, so visitors cannot see it.',
      },
    ]);
  });

  it('refuses to hide every place, as the fault of no one edit', () => {
    const found = refusals(
      base.map.places.features.map(({ properties }) => ({
        edit: 'audience',
        ref: properties.ref,
        to: 'hidden',
      })),
    );
    expect(found).toEqual([
      {
        index: null,
        ref: null,
        code: 'nothing_public',
        message: 'At least one place has to stay public.',
      },
    ]);
  });

  it('says that more were refused than the checker lists', () => {
    const many = Array.from({ length: 120 }, (_, n) =>
      placeV2(`p${String(n)}`, 'g', 'room', `Room ${String(n)}`, [n / 2, 1]),
    );
    const from = checkedMap(
      mapV2({
        levels: [levelV2('g', 0, box(-5, -5, 70, 70))],
        places: many,
        paths: [
          pathV2('g', [
            [0, 0],
            [60, 0],
          ]),
        ],
      }),
    );
    const found = refusals(
      many.map(({ properties }) => position(properties.ref, [10, 40])),
      from,
    );
    expect(found).toHaveLength(101);
    expect(found.filter(({ code }) => code === 'far_from_path')).toHaveLength(100);
    expect(found.at(-1)).toMatchObject({ index: null, code: 'map_refused' });
  });
});

describe('removing a place', () => {
  const remove: WayfindingPlaceEdit = { edit: 'remove', ref: 'RECEPTION' };

  it('takes out just that reference, leaving the opened version intact', () => {
    const { checked } = accepted([remove]);
    const expected = wayfindingV2Fixture();
    expected.places.features = expected.places.features.filter(
      ({ properties }) => properties.ref !== PLACE_V2.reception,
    );
    expect(checked.map).toEqual(checkedMap(expected).map);
    expect(place(base, PLACE_V2.reception)).toBeDefined();
  });

  it('refuses an unknown reference, two removals or a removal and another edit in either order', () => {
    expect(refusals([{ edit: 'remove', ref: 'gone' }])).toMatchObject([
      { index: 0, ref: 'gone', code: 'place_unknown' },
    ]);
    const name: WayfindingPlaceEdit = { edit: 'name', ref: PLACE_V2.reception, to: 'Desk' };
    for (const edits of [
      [remove, remove],
      [remove, name],
      [name, remove],
    ]) {
      expect(refusals(edits)).toMatchObject([
        { index: 1, ref: PLACE_V2.reception, code: 'edited_twice' },
      ]);
    }
  });

  it('protects all three emergency kinds of the opened version, even when hidden', () => {
    for (const kind of ['aed', 'first_aid', 'assembly_point'] as const) {
      const from = accepted([
        { edit: 'kind', ref: PLACE_V2.reception, to: kind },
        { edit: 'audience', ref: PLACE_V2.reception, to: 'hidden' },
      ]).checked;
      expect(refusals([remove], from)).toMatchObject([
        {
          index: 0,
          ref: PLACE_V2.reception,
          message:
            'A defibrillator, a first aid room or an assembly point cannot be removed here. Hide it instead.',
        },
      ]);
    }
  });

  it.each([true, false])('refuses the last public place (hidden place left: %s)', (hidden) => {
    const map = wayfindingV2Fixture();
    map.places.features = map.places.features.filter(
      ({ properties }) =>
        properties.ref === PLACE_V2.reception || (hidden && properties.ref === PLACE_V2.plant),
    );
    expect(refusals([remove], checkedMap(map))).toEqual([
      {
        index: null,
        ref: null,
        code: 'nothing_public',
        message: 'At least one place has to stay public.',
      },
    ]);
  });

  it('names the moved place after the earlier one drops out of the checker’s list', () => {
    const faults = refusals([remove, position(PLACE_V2.groundToilets, [36, -20])]);
    expect(faults).toMatchObject([
      { index: 1, ref: PLACE_V2.groundToilets, code: 'far_from_path' },
    ]);
    expect(faults[0]?.message).toContain('“Toilets”');
  });

  it.each(['own room', 'holds', 'shared', 'hidden_before'] as const)(
    'leaves the same areas as hiding and reports the room (%s)',
    (reason) => {
      const map = wayfindingV2Fixture();
      map.areas.features.push(
        areaV2('desk', 'g', reason === 'shared' ? 'corridor' : 'room', box(8, 1, 12, 5), {
          name: 'Reception',
        }),
      );
      if (reason === 'holds')
        map.places.features.push(placeV2('cash', 'g', 'atm', 'Cash machine', [11, 4]));
      if (reason === 'hidden_before') {
        for (const { properties } of map.places.features) {
          if (properties.ref === PLACE_V2.reception) properties.audience = 'hidden';
        }
      }
      const from = checkedMap(map);
      const hidden = accepted([{ edit: 'audience', ref: remove.ref, to: 'hidden' }], from);
      const { rooms, checked } = accepted([remove], from);
      expect(checked.map.areas).toEqual(hidden.checked.map.areas);
      expect(checked.map.areas.features.at(-1)?.properties.audience).toBe(
        reason === 'own room' ? 'hidden' : 'public',
      );
      expect(place(checked, PLACE_V2.reception)).toBeUndefined();
      expect(rooms).toMatchObject([
        {
          room: { properties: { ref: 'desk' } },
          place: { properties: { ref: PLACE_V2.reception } },
          ...(reason === 'own room' ? { does: 'hidden' } : { does: 'left', why: reason }),
        },
      ]);
    },
  );
});

describe('a place that is added', () => {
  const add = (
    where: Metres,
    to: Partial<WayfindingPlaceAdd['to']> = {},
    ref = 'new-1',
  ): WayfindingPlaceAdd => ({
    edit: 'add',
    ref,
    to: {
      level: 'g',
      position: at(...where),
      kind: 'shop',
      name: 'Koto Sushi',
      code: null,
      hours: null,
      audience: 'public',
      category: null,
      ...to,
    },
  });

  it('stands in the map with what was said of it, and nothing else changes', () => {
    const { checked, rooms } = accepted([
      add([12, 2], { name: ' Koto Sushi ', code: 'G.12', hours: 'Daily', category: 'food' }),
      add([14, 2], { name: 'Store', audience: 'hidden' }, 'new-2'),
    ]);
    const expected = wayfindingV2Fixture();
    expected.places.features.push(
      placeV2('new-1', 'g', 'shop', 'Koto Sushi', [12, 2], {
        code: 'G.12',
        hours: 'Daily',
        category: 'food',
      }),
      placeV2('new-2', 'g', 'shop', 'Store', [14, 2], { audience: 'hidden' }),
    );
    expect(checked.map).toEqual(checkedMap(expected).map);
    expect(rooms).toEqual([]);
    const shown = deriveWayfindingPublicMap(checked).places.features;
    expect(shown.map(({ properties }) => properties.ref)).toContain('new-1');
    expect(shown.map(({ properties }) => properties.ref)).not.toContain('new-2');
  });

  it('never takes a reference the map has, whatever its capitals, nor one place twice', () => {
    const taken = add([12, 2], {}, PLACE_V2.reception.toUpperCase());
    expect(refusals([taken, add([12, 2]), add([13, 2], {}, 'NEW-1')])).toMatchObject([
      { index: 0, code: 'place_exists' },
      { index: 2, code: 'place_exists' },
    ]);
  });

  it('cannot reuse a removed reference and still has its own position checked after a removal', () => {
    const remove: WayfindingPlaceEdit = { edit: 'remove', ref: PLACE_V2.reception };
    expect(refusals([remove, add([12, 2], {}, 'RECEPTION')])).toMatchObject([
      { index: 1, code: 'place_exists' },
    ]);
    expect(refusals([remove, add([38, -20])])).toMatchObject([
      { index: 1, ref: 'new-1', code: 'far_from_path', thing: 'position' },
    ]);
  });

  it('is set whole: no other edit of it, so its kind cannot become an emergency one', () => {
    const found = refusals([add([12, 2]), { edit: 'kind', ref: 'new-1', to: 'aed' }]);
    expect(found).toMatchObject([{ index: 1, code: 'edited_twice' }]);
    const aed = { ...add([12, 2]), to: { ...add([12, 2]).to, kind: 'aed' } };
    expect(refusals([aed as unknown as WayfindingPlaceEdit])).toMatchObject([
      { index: 0, code: 'value_refused', thing: 'kind' },
    ]);
  });

  it('is on a level of the map, inside it and within reach of a path, by the checker’s distance', () => {
    expect(refusals([add([12, 2], { level: 'l9' })])).toMatchObject([
      { index: 0, code: 'level_unknown', thing: 'level' },
    ]);
    expect(refusals([add([10, 27])])).toMatchObject([
      { index: 0, code: 'outside_level', thing: 'position' },
    ]);
    // 15 m indoors: the hall's path runs along north 0 as far as east 40.
    expect(accepted([add([38, -14.9])]).ok).toBe(true);
    const [far] = refusals([add([38, -15.1], { audience: 'hidden' })]);
    expect(far).toMatchObject({ index: 0, ref: 'new-1', code: 'far_from_path', thing: 'position' });
    expect(far?.message).toBe(
      '“Koto Sushi” would be more than 15 m from every path of Ground Floor, so no route could reach it. Move it nearer to a path.',
    );
  });

  it('is not shown on a hidden level, nor beside a hidden path', () => {
    expect(refusals([add([21, -15])])).toMatchObject([
      { index: 0, code: 'door_hidden', thing: 'position' },
    ]);
    expect(accepted([add([21, -15], { audience: 'hidden' })]).ok).toBe(true);

    const map = wayfindingV2Fixture();
    for (const layer of [map.levels, map.areas, map.places, map.paths]) {
      for (const { properties } of layer.features) {
        const level = 'level' in properties ? properties.level : properties.ref;
        if (level === 'l1') properties.audience = 'hidden';
      }
    }
    expect(refusals([add([2, 3], { level: 'l1' })], checkedMap(map))).toMatchObject([
      { index: 0, code: 'level_hidden', thing: 'audience' },
    ]);
  });

  it('is judged where it stands also while it has no name', () => {
    const found = refusals([add([10, 27], { name: ' ' })]);
    expect(found.map(({ code, thing }) => [code, thing])).toEqual([
      ['value_refused', 'name'],
      ['outside_level', 'position'],
    ]);
    expect(found[0]?.message).toBe('A new place on Ground Floor has no name.');
    expect(found[1]?.message).toMatch(/^“New place” would be outside Ground Floor/);
  });

  it('is told apart by its level from another one with no name', () => {
    const nameless = [
      add([12, 2], { name: '' }),
      add([12, 2], { name: ' ', level: 'l1' }, 'new-2'),
      // A level this version has not: nothing to name it by.
      add([12, 2], { name: '', level: 'gone' }, 'new-3'),
      add([12, 2], { name: 'a\u0000b' }, 'new-4'),
    ];
    const said = refusals(nameless).filter(({ thing }) => thing === 'name');
    expect(said.map(({ message }) => message)).toEqual([
      'A new place on Ground Floor has no name.',
      'A new place on Level 1 has no name.',
      'A new place has no name.',
      'Place name must not contain control characters.',
    ]);
  });

  it('T24: publishes no hidden room it stands in, and says so', () => {
    // The plant room's shape is hidden; this map has a public path into it.
    const map = wayfindingV2Fixture();
    for (const { geometry, properties } of map.paths.features) {
      if (properties.level === 'g' && geometry.coordinates.length === 2) {
        properties.audience = 'public';
      }
    }
    const from = checkedMap(map);
    const { rooms, checked } = accepted([add([22, -17])], from);
    expect(rooms).toMatchObject([
      { does: 'left', why: 'place_added', room: { properties: { ref: 'plant' } } },
    ]);
    expect(checked.map.areas).toEqual(from.map.areas);
    // A hidden one shows nothing, so there is nothing to say.
    expect(accepted([add([22, -17], { audience: 'hidden' })], from).rooms).toEqual([]);
  });

  it('T24: keeps the room it stands in on the visitors’ map when that room’s place is hidden', () => {
    const hide: WayfindingPlaceEdit = { edit: 'audience', ref: PLACE_V2.room, to: 'hidden' };
    const { rooms } = accepted([add([2, 7], { level: 'l1' }), hide]);
    expect(rooms).toMatchObject([
      { does: 'left', why: 'holds', other: { properties: { ref: 'new-1' } } },
    ]);
  });

  it('is refused by a map that is full', () => {
    const { maxFeatures } = WAYFINDING_V2_LIMITS;
    const full = checkedMap(
      mapV2({
        levels: [levelV2('g', 0, box(-5, -5, 70, 70))],
        places: Array.from({ length: maxFeatures - 2 }, (_, n) =>
          placeV2(`p${String(n)}`, 'g', 'room', 'Room', [n / 400, 1]),
        ),
        paths: [
          pathV2('g', [
            [0, 0],
            [60, 0],
          ]),
        ],
      }),
    );
    const found = refusals([add([12, 2])], full);
    expect(found).toMatchObject([{ index: null, code: 'map_refused' }]);
    expect(found[0]?.message).toContain('20');
  });
});
