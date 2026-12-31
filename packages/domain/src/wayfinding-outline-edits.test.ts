import type {
  WayfindingAreaAdd,
  WayfindingAreaChange,
  WayfindingCoordinate,
  WayfindingDrawingEdit,
  WayfindingMapV2,
  WayfindingRoomKind,
} from '@tinnox/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkWayfindingMapV2 } from './wayfinding-check-v2.ts';
import type { CheckedWayfindingMap } from './wayfinding-checked.ts';
import { rectangleRing } from './wayfinding-drawing-geometry.ts';
import {
  newWayfindingArea,
  wayfindingAreaKey,
  wayfindingOutlineFixed,
  wayfindingOverlaps,
} from './wayfinding-drawing-edits.ts';
import { applyWayfindingPlaceEdits, wayfindingRoomsAfter } from './wayfinding-place-edits.ts';
import { deriveWayfindingPublicMap } from './wayfinding-public.ts';
import {
  areaV2,
  box,
  placeV2,
  wayfindingV2Fixture,
  type Metres,
} from './wayfinding-v2.test-support.ts';
import { at } from './wayfinding.test-support.ts';

// New rooms and new outlines, through `applyWayfindingPlaceEdits`. On the ground floor, (-2,-25) to
// (45,25), stand the shops Finch and Kite side by side; a stairwell is cut out of the floor.

type Loose = WayfindingMapV2;
const ring = (corners: readonly Metres[]): WayfindingCoordinate[] =>
  [...corners, corners[0]!].map(([east, north]) => at(east, north));
const rect = (west: number, south: number, east: number, north: number) =>
  rectangleRing(at(west, south), at(east, north));

function site(change: (map: Loose) => void = () => undefined): CheckedWayfindingMap {
  const map = wayfindingV2Fixture();
  map.areas.features.push(
    areaV2('finch', 'g', 'shop', box(0, 8, 8, 16), { name: 'Finch' }),
    areaV2('kite', 'g', 'shop', box(8, 8, 16, 16), { name: 'Kite' }),
  );
  map.levels.features
    .find(({ properties }) => properties.ref === 'g')!
    .geometry.coordinates.push(ring(box(35, 10, 38, 14)));
  change(map);
  const result = checkWayfindingMapV2(map);
  if (!result.ok) throw new Error(JSON.stringify(result.faults));
  return result.checked;
}
const base = site();
const areaOf = ({ areas }: Pick<CheckedWayfindingMap['map'], 'areas'>, ref: string) =>
  areas.features.find(({ properties }) => properties.ref === ref)!;

const loose = (map: Loose, ref: string) =>
  map.areas.features.find(({ properties }) => properties.ref === ref)!;

const add = (
  ref: string,
  outline: WayfindingCoordinate[],
  kind: WayfindingRoomKind = 'shop',
  level = 'g',
): WayfindingAreaAdd => ({ edit: 'area_add', ref, to: { level, kind, outline } });
const change = <Edit extends WayfindingAreaChange['edit']>(
  edit: Edit,
  ref: string,
  to: Extract<WayfindingAreaChange, { edit: Edit }>['to'],
  on = base,
) =>
  ({
    edit,
    ref,
    to,
    was: wayfindingAreaKey(areaOf(on.map, ref)),
    despite: [],
    undoneWith: null,
  }) as WayfindingAreaChange;
/** A change of a room that the draft adds. */
const ofNew = (edit: WayfindingAreaChange['edit'], to: string | null, from: WayfindingAreaAdd) =>
  ({
    edit,
    ref: from.ref,
    to,
    was: wayfindingAreaKey(newWayfindingArea(from)),
    despite: [],
    undoneWith: null,
  }) as WayfindingAreaChange;

const accepted = (edits: readonly WayfindingDrawingEdit[], from = base) => {
  const result = applyWayfindingPlaceEdits(from, edits);
  if (!result.ok) throw new Error(JSON.stringify(result.refusals));
  return result;
};
const refusals = (edits: readonly WayfindingDrawingEdit[], from = base) => {
  const result = applyWayfindingPlaceEdits(from, edits);
  return result.ok ? [] : result.refusals.map(({ index, code, message }) => [index, code, message]);
};
const codes = (edits: readonly WayfindingDrawingEdit[], from = base) =>
  refusals(edits, from).map(([index, code]) => [index, code]);

const plum = add('area-plum', rect(16, 8, 24, 16));

describe('a new room', () => {
  it('stands beside another by a shared wall, hidden and with no name, and changes nothing else', () => {
    const { checked, changes, rooms } = accepted([plum]);
    const { features } = checked.map.areas;
    expect(features.slice(0, -1)).toEqual(base.map.areas.features);
    expect(features.at(-1)).toEqual({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [plum.to.outline] },
      properties: { ref: 'area-plum', level: 'g', kind: 'shop', name: null, audience: 'hidden' },
    });
    expect({ ...checked.map, areas: null }).toEqual({ ...base.map, areas: null });
    expect(changes.map(({ now }) => now)).toEqual([features.at(-1)]);
    expect(rooms).toEqual([]);
  });

  it('T24: leaves no trace in what visitors get, whatever its reference, outline and name', () => {
    const before = JSON.stringify(deriveWayfindingPublicMap(base));
    for (const [ref, outline, name] of [
      ['area-1', rect(16, 8, 24, 16), 'Zq7 key cupboard'],
      ['area-zz', rect(-2, 17, 45, 25), 'Finch'],
      ['area-1', rect(1, 9, 3, 11), null],
    ] as const) {
      const drawn = add(ref, outline);
      const { checked } = accepted([drawn, ofNew('area_name', name, drawn)]);
      expect(areaOf(checked.map, ref).properties).toMatchObject({ name, audience: 'hidden' });
      expect(JSON.stringify(deriveWayfindingPublicMap(checked))).toBe(before);
    }
  });

  it('takes a name and is shown by edits of their own, in any order', () => {
    const its = [plum, ofNew('area_name', 'Plum', plum), ofNew('area_audience', 'public', plum)];
    for (const edits of [its, its.toReversed()]) {
      const { checked, changes } = accepted(edits);
      expect(areaOf(checked.map, 'area-plum').properties).toMatchObject({
        name: 'Plum',
        audience: 'public',
      });
      // As every room that was hidden before the draft.
      expect(changes.map(({ room }) => room.properties.audience)).toEqual(['hidden']);
    }
    // They were made of a room with another outline.
    const other = add('area-plum', rect(16, 8, 25, 16));
    expect(codes([other, ...its.slice(1)])).toEqual([
      [1, 'area_changed'],
      [2, 'area_changed'],
    ]);
  });

  it('T24: does not come up with a place in it that the same draft shows', () => {
    const show: WayfindingDrawingEdit = { edit: 'audience', ref: 'till', to: 'public' };
    const on = site(({ places }) => {
      places.features.push(placeV2('till', 'g', 'shop', 'Till', [20, 9], { audience: 'hidden' }));
    });
    const drawn = add('area-till', rect(17, 8, 23, 12));
    const after = wayfindingRoomsAfter(on, [show, drawn]);
    expect(areaOf(after, 'area-till').properties.audience).toBe('hidden');
    expect(after.rooms).toEqual([]);
    // Once it is saved it follows, as any room does.
    const saved = accepted([drawn], on).checked;
    const next = wayfindingRoomsAfter(saved, [show]);
    expect(areaOf(next, 'area-till').properties.audience).toBe('public');
    expect(next.rooms.map(({ does }) => does)).toEqual(['shown']);
  });

  it('needs a level that is there and a reference that is not', () => {
    expect(codes([add('area-1', rect(0, 0, 3, 3), 'room', 'attic')])).toEqual([
      [0, 'level_unknown'],
    ]);
    expect(codes([add('FINCH', plum.to.outline)])).toEqual([[0, 'area_exists']]);
    expect(codes([plum, { ...plum, ref: 'AREA-PLUM' }])).toEqual([[1, 'area_exists']]);
  });

  it('is told when the map has no room for it, once and before the checker', () => {
    // Tiny rooms in rows outdoors, up to the limit of features.
    const full = wayfindingV2Fixture();
    const { features } = full.areas;
    const count = () =>
      [full.levels, full.buildings, full.areas, full.places, full.paths, full.connectors].reduce(
        (sum, layer) => sum + layer.features.length,
        0,
      );
    for (let n = 0, all = 19_999 - count(); n < all; n += 1) {
      const [x, y] = [-110 + (n % 200) * 0.2, -55 + Math.floor(n / 200) * 0.2];
      features.push({
        ...areaV2(`t${String(n)}`, 'ground', 'room', box(0, 0, 1, 1)),
        geometry: { type: 'Polygon', coordinates: [rect(x, y, x + 0.2, y + 0.2)] },
      });
    }
    const result = checkWayfindingMapV2(full);
    if (!result.ok) throw new Error(JSON.stringify(result.faults));
    const second = add('area-2', rect(24, 8, 30, 16));
    // The last one that it can hold.
    expect(codes([plum], result.checked)).toEqual([]);
    expect(refusals([plum, second], result.checked)).toEqual([
      [
        null,
        'map_full',
        'With these changes the map would hold 20,001 places, rooms, walks and the like. It can hold 20,000. Undo adding some of them.',
      ],
    ]);
  }, 30_000);
});

describe('the outline of a room', () => {
  const wide = change('area_outline', 'kite', rect(8, 8, 20, 16));

  it('is changed alone, also of a room that TINNOX drew', () => {
    const { checked, changes } = accepted([wide]);
    expect(areaOf(checked.map, 'kite')).toEqual({
      ...areaOf(base.map, 'kite'),
      geometry: { type: 'Polygon', coordinates: [rect(8, 8, 20, 16)] },
    });
    expect(changes.map(({ room }) => room.properties.ref)).toEqual(['kite']);
    expect(accepted([wide, change('area_name', 'kite', 'Plum')]).changes).toHaveLength(1);
  });

  it('is not changed on a room that is another now, twice, or where it is no rectangle', () => {
    const theirs = site((map) => {
      loose(map, 'kite').geometry.coordinates = [rect(8, 8, 15, 16)];
    });
    expect(codes([wide], theirs)).toEqual([[0, 'area_changed']]);
    expect(codes([wide, wide])).toEqual([[1, 'edited_twice']]);
    expect(codes([plum, { ...wide, ref: plum.ref }])).toEqual([[1, 'edited_twice']]);
    const leaning = site((map) => {
      loose(map, 'kite').geometry.coordinates = [
        ring([
          [8, 8],
          [16, 9],
          [16, 16],
          [8, 16],
        ]),
      ];
    });
    expect(codes([change('area_outline', 'kite', rect(8, 8, 20, 16), leaning)], leaning)).toEqual([
      [0, 'area_fixed'],
    ]);
    expect(wayfindingOutlineFixed(areaOf(leaning.map, 'kite'))).toMatch(/no rectangle/);
    expect(wayfindingOutlineFixed(areaOf(base.map, 'kite'))).toBeNull();
    // Its name can be.
    expect(codes([change('area_name', 'kite', 'Plum', leaning)], leaning)).toEqual([]);
  });

  it('leaves places where they are, and a room follows by the outline it had', () => {
    const on = site(({ places }) => {
      places.features.push(placeV2('kite', 'g', 'shop', 'Kite', [9, 9]));
    });
    const away = change('area_outline', 'kite', rect(11, 8, 16, 16), on);
    const hide: WayfindingDrawingEdit = { edit: 'audience', ref: 'kite', to: 'hidden' };
    const { checked, rooms } = accepted([away, hide], on);
    expect(rooms.map(({ does }) => does)).toEqual(['hidden']);
    expect(areaOf(checked.map, 'kite').properties.audience).toBe('hidden');
    const moved = accepted([away], on).checked;
    expect(moved.map.places).toEqual(on.map.places);
  });
});

describe('T24: a room drawn round a place that the same draft hides', () => {
  const hide: WayfindingDrawingEdit = { edit: 'audience', ref: 'kite', to: 'hidden' };
  const door = site(({ places }) => {
    places.features.push(placeV2('kite', 'g', 'shop', 'Vault', [12, 7]));
  });
  const round = change('area_outline', 'kite', rect(8, 6, 16, 16), door);

  it('waits for a choice, since it would stay public where the next save would hide it', () => {
    for (const gone of [hide, { edit: 'remove', ref: 'kite' } as const]) {
      for (const edits of [
        [round, gone],
        [gone, round],
      ]) {
        expect(codes(edits, door)).toEqual([[edits.indexOf(round), 'area_disagrees']]);
        const { areas } = wayfindingRoomsAfter(door, edits);
        expect(areaOf({ areas }, 'kite').properties.audience).toBe('hidden');
      }
    }
    // Away from it, the room is none of its business.
    const away = change('area_outline', 'kite', rect(8, 8, 16, 18), door);
    expect(codes([away, hide], door)).toEqual([]);
  });

  it('stays public once the member chose so for that place', () => {
    const chosen = { ...round, despite: ['KITE'] };
    const { checked, changes } = accepted([chosen, hide], door);
    expect(areaOf(checked.map, 'kite').properties.audience).toBe('public');
    expect(changes.map(({ despite }) => despite?.properties.ref)).toEqual(['kite']);
  });

  it('stays without a question while another place that visitors see is in it', () => {
    const two = site(({ places }) => {
      places.features.push(
        placeV2('kite', 'g', 'shop', 'Vault', [12, 7]),
        placeV2('till', 'g', 'shop', 'Till', [10, 12]),
      );
    });
    expect(codes([change('area_outline', 'kite', rect(8, 6, 16, 16), two), hide], two)).toEqual([]);
  });
});

describe('an outline that cannot be', () => {
  it.each<[string, WayfindingCoordinate[], RegExp]>([
    ['no width', rect(17, 8, 17, 16), /at least 0\.1 m wide and deep/],
    ['no depth', rect(17, 8, 20, 8), /at least 0\.1 m wide and deep/],
    ['5 cm of width', rect(17, 8, 17.05, 16), /at least 0\.1 m wide and deep/],
    [
      'a wall that leans',
      ring([
        [17, 8],
        [20, 9],
        [20, 16],
        [17, 16],
      ]),
      /rectangle/,
    ],
    [
      'a bow tie',
      ring([
        [17, 8],
        [20, 16],
        [20, 8],
        [17, 16],
      ]),
      /rectangle/,
    ],
    [
      'three corners',
      ring([
        [17, 8],
        [20, 8],
        [20, 16],
      ]),
      /rectangle/,
    ],
    ['no corner', [], /rectangle/],
    ['no closing corner', rect(17, 8, 20, 16).slice(0, 4), /rectangle/],
  ])('is refused with %s', (_, outline, message) => {
    for (const edit of [add('area-1', outline), change('area_outline', 'kite', outline)]) {
      expect(refusals([edit])).toEqual([[0, 'outline_refused', expect.stringMatching(message)]]);
    }
  });

  it('is said once to be wrong, not again for what else the draft says of the room', () => {
    const flat = add('area-flat', rect(16, 8, 16, 16));
    expect(codes([flat, ofNew('area_name', 'Flat', flat)])).toEqual([[0, 'outline_refused']]);
  });

  it('takes a side of 0.1 m, however it was rounded', () => {
    for (let n = 0; n < 40; n += 1) {
      const west = 17 + n * 0.1;
      expect(codes([add('area-1', rect(west, 17, west + 0.1, 17.1))]), String(n)).toEqual([]);
    }
  });

  it.each<[string, WayfindingCoordinate[], string]>([
    [
      'one wall outside',
      rect(30, 17, 46, 24),
      'A new shop would leave Ground Floor: its north, east and south walls do. Keep all of it inside.',
    ],
    [
      'all of it outside',
      rect(50, 30, 55, 35),
      'A new shop would leave Ground Floor: its north, east, south and west walls do. Keep all of it inside.',
    ],
    [
      'a wall through a cut-out',
      rect(32, 11, 36, 13),
      'A new shop would leave Ground Floor: its north, east and south walls do. Keep all of it inside.',
    ],
    [
      'a whole cut-out inside',
      rect(33, 8, 40, 16),
      'A part that is cut out of Ground Floor would be inside a new shop. Leave it outside.',
    ],
    [
      'exactly the cut-out',
      rect(35, 10, 38, 14),
      'A part that is cut out of Ground Floor would be inside a new shop. Leave it outside.',
    ],
  ])('is refused with %s', (_, outline, message) => {
    expect(refusals([add('area-1', outline)])).toEqual([[0, 'outside_level', message]]);
  });

  it('may have its wall on the edge of the level and of a cut-out', () => {
    for (const outline of [rect(35, 14, 38, 25), rect(38, 10, 45, 14), rect(38.01, 9, 45.01, 14)]) {
      expect(codes([add('area-1', outline)])).toEqual([]);
    }
  });

  it('says which wall of a room that TINNOX drew leaves the level, only once it is changed', () => {
    const out = site((map) => {
      loose(map, 'finch').geometry.coordinates = [rect(-3, 8, 8, 16)];
    });
    expect(codes([plum], out)).toEqual([]);
    expect(codes([change('area_name', 'finch', 'Plum', out)], out)).toEqual([]);
    expect(refusals([change('area_outline', 'finch', rect(-3, 8, 8, 17), out)], out)).toEqual([
      [
        0,
        'outside_level',
        'The shop “Finch” would leave Ground Floor: its north, south and west walls do. Keep all of it inside.',
      ],
    ]);
    expect(codes([change('area_outline', 'finch', rect(0, 8, 8, 17), out)], out)).toEqual([]);
  });
});

describe('two outlines on one level', () => {
  const cross = (code: string, message: string) => [[0, code, message]];

  it('may not cut across each other or be the same, hidden or not', () => {
    expect(refusals([add('area-1', rect(12, 8, 24, 16))])).toEqual(
      cross(
        'areas_cross',
        'The shop “Kite” and a new shop would cut across each other on Ground Floor. Let them only touch, or put one wholly inside the other.',
      ),
    );
    expect(refusals([add('area-1', rect(8, 8, 16, 16), 'toilet')])).toEqual(
      cross(
        'areas_cross',
        'The shop “Kite” and a new toilet would have the same outline on Ground Floor. Change one of them.',
      ),
    );
    // 'plant' is hidden, has no name and is at (15,-25) to (30,-15).
    expect(codes([add('area-1', rect(14, -20, 20, -10), 'room')])).toEqual([[0, 'areas_cross']]);
    // The basement is another level.
    expect(codes([add('area-1', rect(12, 8, 24, 16), 'shop', 'l1')])).toEqual([]);
  });

  it('may lie one inside the other: a cafe in a store, or a store drawn round it', () => {
    expect(codes([add('area-1', rect(9, 9, 11, 11))])).toEqual([]);
    expect(codes([add('area-1', rect(8, 8, 11, 11))])).toEqual([]);
    expect(codes([add('area-1', rect(-1, 7, 17, 17))])).toEqual([]);
  });

  it('may cross where one of them is shared ground', () => {
    // The lobby is (-2,-5) to (45,5).
    expect(codes([add('area-1', rect(3, 3, 7, 7))])).toEqual([]);
    expect(codes([add('area-1', rect(4, 6, 12, 18), 'corridor')])).toEqual([]);
  });

  it('are left as they were while neither is changed', () => {
    const crossed = site((map) => {
      loose(map, 'kite').geometry.coordinates = [rect(6, 8, 16, 16)];
    });
    expect(codes([plum, change('area_name', 'kite', 'Plum', crossed)], crossed)).toEqual([]);
    expect(codes([change('area_outline', 'kite', rect(6, 8, 16, 17), crossed)], crossed)).toEqual([
      [0, 'areas_cross'],
    ]);
    // Either of the two can be put right.
    expect(codes([change('area_outline', 'finch', rect(0, 8, 6, 16), crossed)], crossed)).toEqual(
      [],
    );
  });

  it('are judged as the whole draft leaves them, each pair once', () => {
    // Both walls between the two shops move: neither is right without the other.
    const kite = change('area_outline', 'kite', rect(5, 8, 16, 16));
    const finch = change('area_outline', 'finch', rect(0, 8, 5, 16));
    expect(codes([kite, finch])).toEqual([]);
    expect(codes([finch, kite])).toEqual([]);
    expect(codes([kite])).toEqual([[0, 'areas_cross']]);
    const [a, b] = [add('area-a', rect(20, 8, 26, 12)), add('area-b', rect(24, 8, 30, 12))];
    expect(refusals([a, b])).toHaveLength(1);
  });

  it('are said to overlap, and how, with everything on their level', () => {
    const cafe = add('area-1', rect(9, 3, 11, 10));
    const after = wayfindingRoomsAfter(base, [cafe]);
    const said = wayfindingOverlaps({ ...base.map, areas: after.areas }, 'AREA-1');
    expect(said.map(({ area, how, refused }) => [area.properties.ref, how, refused])).toEqual([
      ['lobby', 'cuts', false],
      ['kite', 'cuts', true],
    ]);
    expect(wayfindingOverlaps(base.map, 'nowhere')).toEqual([]);
  });

  it('get the same answer whatever the order of the edits, and undoing one is judged anew', () => {
    const number = fc.integer({ min: 0, max: 8 }).map((n) => n * 4);
    const outline = fc
      .tuple(number, number, fc.integer({ min: 1, max: 4 }), fc.integer({ min: 1, max: 3 }))
      .map(([x, y, w, h]) => rect(x, y - 24, x + w * 4, y - 24 + h * 4));
    const draft = fc
      .record({
        kite: fc.option(outline),
        finch: fc.option(outline),
        added: fc.array(
          fc.record({ to: outline, kind: fc.constantFrom('shop' as const, 'toilet' as const) }),
          { maxLength: 4 },
        ),
      })
      .chain(({ kite, finch, added }) => {
        const edits: WayfindingDrawingEdit[] = [
          ...(kite === null ? [] : [change('area_outline', 'kite', kite)]),
          ...(finch === null ? [] : [change('area_outline', 'finch', finch)]),
          ...added.map(({ to, kind }, n) => add(`area-${String(n)}`, to, kind)),
        ];
        return fc.tuple(
          fc.constant(edits),
          fc.shuffledSubarray(edits, { minLength: edits.length, maxLength: edits.length }),
        );
      });
    let refused = 0;
    fc.assert(
      fc.property(draft, ([edits, shuffled]) => {
        const messages = (list: readonly WayfindingDrawingEdit[]) =>
          wayfindingRoomsAfter(base, list)
            .refusals.map(({ message }) => message)
            .sort();
        const said = messages(edits);
        expect(messages(shuffled)).toEqual(said);
        refused += Number(said.length > 0);
      }),
      { numRuns: 400 },
    );
    expect(refused).toBeGreaterThan(100);
  });
});
