import type {
  WayfindingAreaChange,
  WayfindingAreaKindV2,
  WayfindingAreaV2,
  WayfindingCoordinate,
  WayfindingDrawingEdit,
  WayfindingMapV2,
  WayfindingPlaceEdit,
} from '@tinnox/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkWayfindingMapV2 } from './wayfinding-check-v2.ts';
import type { CheckedWayfindingMap } from './wayfinding-checked.ts';
import {
  wallsMeeting,
  wayfindingAreaKey,
  wayfindingRoomFixed,
} from './wayfinding-drawing-edits.ts';
import { applyWayfindingPlaceEdits, wayfindingRoomsAfter } from './wayfinding-place-edits.ts';
import { deriveWayfindingPublicMap } from './wayfinding-public.ts';
import {
  areaV2,
  box,
  levelV2,
  PLACE_V2,
  placeV2,
  wayfindingV2Fixture,
} from './wayfinding-v2.test-support.ts';
import { at } from './wayfinding.test-support.ts';

// The seam is `applyWayfindingPlaceEdits`: a checked map and a draft in, the new map or the
// refusals out. The site is the invented building. Reception stands in the hidden room 'desk',
// the toilets of the ground floor in the public room 'wc'.

const SECRET = 'Zq7 key cupboard';

function site(change: (map: WayfindingMapV2) => void = () => undefined): CheckedWayfindingMap {
  const map = wayfindingV2Fixture();
  map.areas.features.push(
    areaV2('desk', 'g', 'room', box(8, 1, 12, 5), {
      name: SECRET,
      audience: 'hidden',
      category: 'services',
    }),
    areaV2('wc', 'g', 'toilet', box(28, -5, 32, -1), { name: 'Toilets' }),
  );
  change(map);
  const result = checkWayfindingMapV2(map);
  if (!result.ok) throw new Error(JSON.stringify(result.faults));
  return result.checked;
}
const base = site();
const areaOf = ({ areas }: Pick<CheckedWayfindingMap['map'], 'areas'>, ref: string) =>
  areas.features.find(({ properties }) => properties.ref === ref)!;

const more = { despite: [], undoneWith: null };
const name = (ref: string, to: string | null, on = base): WayfindingAreaChange => ({
  edit: 'area_name',
  ref,
  to,
  was: wayfindingAreaKey(areaOf(on.map, ref)),
  ...more,
});
const seen = (ref: string, to: 'public' | 'hidden', on = base): WayfindingAreaChange => ({
  edit: 'area_audience',
  ref,
  to,
  was: wayfindingAreaKey(areaOf(on.map, ref)),
  ...more,
});
const place = (ref: string, to: 'public' | 'hidden'): WayfindingPlaceEdit => ({
  edit: 'audience',
  ref,
  to,
});

function accepted(edits: readonly WayfindingDrawingEdit[], from = base) {
  const result = applyWayfindingPlaceEdits(from, edits);
  if (!result.ok) throw new Error(JSON.stringify(result.refusals));
  return result;
}
function refused(edits: readonly WayfindingDrawingEdit[], from = base) {
  const result = applyWayfindingPlaceEdits(from, edits);
  if (result.ok) throw new Error('the edits were accepted');
  return result.refusals.map(({ index, code }) => [index, code]);
}
const publicText = (checked: CheckedWayfindingMap) =>
  JSON.stringify(deriveWayfindingPublicMap(checked));

describe('an edit of a room', () => {
  it('sets its name and who sees it, and leaves the rest of the map as it was', () => {
    const { checked, changes, rooms } = accepted([name('desk', ' Finch '), seen('desk', 'public')]);
    const expected = structuredClone(base.map) as WayfindingMapV2;
    const desk = expected.areas.features.find(({ properties }) => properties.ref === 'desk')!;
    Object.assign(desk.properties, { name: 'Finch', audience: 'public' });
    expect(checked.map).toEqual(expected);
    expect(rooms).toEqual([]);
    expect(changes).toEqual([
      {
        room: areaOf(base.map, 'desk'),
        now: areaOf(checked.map, 'desk'),
        despite: null,
        outlineOnly: false,
      },
    ]);
    // The map given is unchanged.
    expect(areaOf(base.map, 'desk').properties).toMatchObject({ name: SECRET, audience: 'hidden' });
  });

  it('hides and renames at once, and visitors get neither name nor outline', () => {
    const { checked } = accepted([name('wc', SECRET), seen('wc', 'hidden')]);
    expect(areaOf(checked.map, 'wc').properties).toMatchObject({
      name: SECRET,
      audience: 'hidden',
    });
    expect(publicText(checked)).not.toContain(SECRET);
    expect(areaOf(deriveWayfindingPublicMap(checked), 'wc')).toBeUndefined();
  });

  it('takes the five kinds, and no other', () => {
    const taken: string[] = [];
    for (const kind of [
      ...(['room', 'shop', 'corridor', 'lobby', 'toilet', 'stairs', 'lift', 'escalator'] as const),
      ...(['building', 'yard', 'parking', 'other'] as const),
    ] satisfies WayfindingAreaKindV2[]) {
      const on = site(({ areas }) => {
        areas.features.find(({ properties }) => properties.ref === 'wc')!.properties.kind = kind;
      });
      const result = applyWayfindingPlaceEdits(on, [name('wc', 'Finch', on)]);
      if (result.ok) taken.push(kind);
      else expect(result.refusals.map(({ code }) => code)).toEqual(['area_fixed']);
      expect(
        areaOf(wayfindingRoomsAfter(on, [name('wc', 'Finch', on)]), 'wc').properties.name,
      ).toBe(result.ok ? 'Finch' : 'Toilets');
    }
    expect(taken).toEqual(['room', 'shop', 'corridor', 'lobby', 'toilet']);
  });

  it('takes no room with a hole or an outline that crosses itself', () => {
    const ring = (...corners: (readonly [number, number])[]) =>
      [...corners, corners[0]!].map(([x, y]) => at(x, y));
    const drawn = (coordinates: WayfindingCoordinate[][]) =>
      site(({ areas }) => {
        const wc = areas.features.find(({ properties }) => properties.ref === 'wc')!;
        wc.geometry.coordinates = coordinates;
      });
    const outer = ring([28, -5], [32, -5], [32, -1], [28, -1]);
    const holed = drawn([outer, ring([29, -4], [31, -4], [31, -2], [29, -2])]);
    const crossed = drawn([ring([28, -5], [32, -1], [32, -5], [28, -1])]);
    expect(wayfindingRoomFixed(areaOf(holed.map, 'wc'))).toMatch(/hole/);
    expect(wayfindingRoomFixed(areaOf(crossed.map, 'wc'))).toMatch(/crosses or touches/);
    for (const on of [holed, crossed]) {
      expect(refused([seen('wc', 'hidden', on)], on)).toEqual([[0, 'area_fixed']]);
    }
  });

  it('is refused by itself where it cannot be done, in the order given', () => {
    const on = site(({ levels, areas }) => {
      levels.features.push(levelV2('attic', 9, box(-2, -25, 45, 25), { audience: 'hidden' }));
      areas.features.push(areaV2('loft', 'attic', 'room', box(0, 0, 5, 5), { audience: 'hidden' }));
    });
    const long = name('wc', 'x'.repeat(500), on);
    expect(
      refused(
        [
          { ...name('wc', 'Finch', on), ref: 'nowhere' },
          seen('loft', 'public', on),
          long,
          { ...name('wc', 'Finch', on), was: wayfindingAreaKey(areaOf(on.map, 'desk')) },
          seen('wc', 'hidden', on),
          { ...seen('wc', 'public', on), ref: 'WC' },
          { edit: 'area_name', ref: 'wc' } as unknown as WayfindingAreaChange,
        ],
        on,
      ),
    ).toEqual([
      [0, 'area_unknown'],
      [1, 'level_hidden'],
      [2, 'value_refused'],
      [3, 'area_changed'],
      [5, 'edited_twice'],
      [6, 'value_refused'],
    ]);
  });

  it('is not done on a room that differs in anything from the one it was made on', () => {
    const edit = name('wc', 'Finch');
    const changes: ((area: WayfindingAreaV2) => void)[] = [
      ({ properties }) => (properties.name = 'Wash room'),
      ({ properties }) => (properties.audience = 'hidden'),
      ({ properties }) => (properties.kind = 'room'),
      ({ properties }) => (properties.category = 'services'),
      ({ properties }) => (properties.level = 'l1'),
      ({ geometry }) => (geometry.coordinates[0]![1] = at(33, -5)),
    ];
    for (const change of changes) {
      const theirs = site(({ areas }) => {
        change(areas.features.find(({ properties }) => properties.ref === 'wc')!);
      });
      expect(refused([edit], theirs), String(change)).toEqual([[0, 'area_changed']]);
      expect(areaOf(wayfindingRoomsAfter(theirs, [edit]), 'wc')).toEqual(areaOf(theirs.map, 'wc'));
    }
    // Another room of theirs is no reason.
    const other = site(({ areas }) => {
      areas.features.find(({ properties }) => properties.ref === 'desk')!.properties.name = 'B';
    });
    expect(accepted([edit], other).changes).toHaveLength(1);
  });

  it('names a room, never the place that has the same reference', () => {
    const on = site(({ areas }) => {
      areas.features.find(({ properties }) => properties.ref === 'wc')!.properties.ref =
        PLACE_V2.reception;
    });
    const { checked } = accepted([name(PLACE_V2.reception, 'Finch', on)], on);
    expect(checked.map.places).toEqual(on.map.places);
    expect(areaOf(checked.map, PLACE_V2.reception).properties.name).toBe('Finch');
  });
});

describe('a room that also follows its place', () => {
  const show = place(PLACE_V2.reception, 'public');
  /** The same site with Reception hidden, so that showing it brings 'desk' back. */
  const closed = site(({ places }) => {
    places.features.find(
      ({ properties }) => properties.ref === PLACE_V2.reception,
    )!.properties //
    .audience = 'hidden';
  });

  it('T24: is shown with its name cleared, and no public byte has the old one', () => {
    const both = accepted([show], closed);
    expect(publicText(both.checked)).toContain(SECRET);
    const { checked, rooms } = accepted([show, name('desk', null, closed)], closed);
    expect(areaOf(checked.map, 'desk').properties).toMatchObject({
      name: null,
      audience: 'public',
    });
    expect(publicText(checked)).not.toContain(SECRET);
    // That it comes back with its name is no longer true, and is not said.
    expect(both.rooms.map(({ does }) => does)).toEqual(['shown']);
    expect(rooms).toEqual([]);
  });

  it('T24: stays hidden when the member says so, though its place is shown', () => {
    for (const edits of [
      [show, seen('desk', 'hidden', closed)],
      [seen('desk', 'hidden', closed), show],
    ]) {
      const { checked, rooms } = accepted(edits, closed);
      expect(areaOf(checked.map, 'desk').properties.audience).toBe('hidden');
      expect(publicText(checked)).not.toContain(SECRET);
      expect(rooms).toEqual([]);
    }
  });

  it('keeps the name the member gave it when its place is renamed or hidden', () => {
    const renamed: WayfindingPlaceEdit = { edit: 'name', ref: PLACE_V2.groundToilets, to: 'WC' };
    const { checked } = accepted([name('wc', 'Finch'), renamed]);
    expect(areaOf(checked.map, 'wc').properties.name).toBe('Finch');
    const hid = accepted([name('wc', 'Finch'), place(PLACE_V2.groundToilets, 'hidden')]);
    expect(areaOf(hid.checked.map, 'wc').properties).toMatchObject({
      name: 'Finch',
      audience: 'hidden',
    });
    expect(hid.rooms.map(({ does }) => does)).toEqual(['hidden']);
  });

  describe('T24: and would stay on the visitors’ map without it', () => {
    const hide = place(PLACE_V2.groundToilets, 'hidden');
    const remove: WayfindingPlaceEdit = { edit: 'remove', ref: PLACE_V2.groundToilets };
    const stays = (edits: readonly WayfindingDrawingEdit[], on = base) =>
      areaOf(wayfindingRoomsAfter(on, edits), 'wc').properties.audience;
    /** The room hidden before, while its place was public. */
    const apart = site(({ areas }) => {
      areas.features.find(({ properties }) => properties.ref === 'wc')!.properties.audience =
        'hidden';
    });

    it('stays hidden, and the draft waits for a choice, whichever came first', () => {
      for (const gone of [hide, remove]) {
        for (const edits of [
          [gone, seen('wc', 'public')],
          [seen('wc', 'public'), gone],
        ]) {
          expect(refused(edits)).toEqual([[edits.indexOf(gone) === 0 ? 1 : 0, 'area_disagrees']]);
          expect(stays(edits)).toBe('hidden');
        }
        // Following looks at the room as it was: nothing hides one that only the draft shows.
        const shown = [seen('wc', 'public', apart), gone];
        expect(refused(shown, apart)).toEqual([[0, 'area_disagrees']]);
        expect(stays(shown, apart)).toBe('hidden');
      }
    });

    it('stays hidden too when only its name kept it from following', () => {
      // Another room of the level gets the name of a place that is then hidden.
      const [key, wc] = [name('lobby', 'Toilets'), hide];
      expect(refused([key, wc])).toEqual([[0, 'area_disagrees']]);
      expect(areaOf(wayfindingRoomsAfter(base, [key, wc]), 'lobby').properties.audience).toBe(
        'hidden',
      );
    });

    it('stays hidden with the old name of a place that is renamed and hidden at once', () => {
      const renamed: WayfindingPlaceEdit = { edit: 'name', ref: PLACE_V2.groundToilets, to: 'WC' };
      const edits = [name('lobby', 'Toilets'), renamed, hide];
      expect(refused(edits)).toEqual([[0, 'area_disagrees']]);
      expect(areaOf(wayfindingRoomsAfter(base, edits), 'lobby').properties.audience).toBe('hidden');
    });

    it('is not said to stay public where the member hides it', () => {
      const two = site(({ places }) => {
        places.features.push(placeV2('locker', 'g', 'room', 'Lockers', [31, -2]));
      });
      expect(accepted([hide], two).rooms.map(({ does }) => does)).toEqual(['left']);
      const own = accepted([hide, seen('wc', 'hidden', two)], two);
      expect(own.rooms).toEqual([]);
      expect(areaOf(own.checked.map, 'wc').properties.audience).toBe('hidden');
    });

    it('is shown once the member chose so for that very place, and says which', () => {
      const chosen = { ...seen('wc', 'public'), despite: [PLACE_V2.groundToilets.toUpperCase()] };
      const { checked, changes, rooms } = accepted([hide, chosen]);
      expect(areaOf(checked.map, 'wc').properties.audience).toBe('public');
      expect(changes.map(({ despite }) => despite?.properties.ref)).toEqual([
        PLACE_V2.groundToilets,
      ]);
      // It did not follow, so that it is hidden with its place is not said.
      expect(rooms).toEqual([]);
      const two = site(({ places }) => {
        places.features.push(placeV2('locker', 'g', 'room', 'Lockers', [31, -2]));
      });
      const both = [hide, place('locker', 'hidden'), { ...chosen, was: name('wc', '', two).was }];
      expect(refused(both, two)).toEqual([[2, 'area_disagrees']]);
      expect(stays(both, two)).toBe('hidden');
    });

    it('is not asked about a place that an earlier version hid', () => {
      const before = site(({ places }) => {
        places.features.find(
          ({ properties }) => properties.ref === PLACE_V2.groundToilets,
        )!.properties.audience = 'hidden';
      });
      expect(accepted([name('wc', 'Finch', before)], before).changes[0]?.despite).toBeNull();
    });
  });
});

const isPlainRing = (ring: WayfindingCoordinate[]) => wallsMeeting(ring) === null;

describe('a plain ring', () => {
  const ring = (...corners: (readonly [number, number])[]): WayfindingCoordinate[] =>
    [...corners, corners[0]!].map(([x, y]) => [135 + x / 1e5, -30 + y / 1e5]);

  it('takes an outline of any shape, walls in one line included, in either direction', () => {
    for (const corners of [
      [
        [0, 0],
        [4, 0],
        [0, 4],
      ],
      [
        [0, 0],
        [2, 0],
        [4, 0],
        [4, 4],
        [2, 1],
        [0, 4],
      ],
    ] as const) {
      expect(isPlainRing(ring(...corners))).toBe(true);
      expect(isPlainRing(ring(...corners.toReversed()))).toBe(true);
    }
  });

  it('refuses one that crosses, touches or doubles back, has no width or a corner twice', () => {
    for (const [why, corners] of Object.entries({
      crosses: [
        [0, 0],
        [4, 4],
        [4, 0],
        [0, 4],
      ],
      'touches a wall with a corner': [
        [0, 0],
        [4, 0],
        [4, 4],
        [2, 0],
        [0, 4],
      ],
      'touches a corner': [
        [0, 0],
        [2, 2],
        [4, 0],
        [4, 4],
        [2, 2],
        [0, 4],
      ],
      'doubles back': [
        [0, 0],
        [4, 0],
        [4, 4],
        [4, 8],
        [4, 4],
        [0, 4],
      ],
      'doubles back at its first corner': [
        [4, 8],
        [4, 4],
        [0, 4],
        [0, 0],
        [4, 0],
      ],
      'no width': [
        [0, 0],
        [2, 0],
        [4, 0],
      ],
      'a corner twice': [
        [0, 0],
        [0, 0],
        [4, 0],
        [4, 4],
      ],
      'runs along itself': [
        [0, 0],
        [8, 0],
        [8, 4],
        [6, 4],
        [6, 0],
        [2, 0],
        [2, 4],
        [0, 4],
      ],
    } as const)) {
      expect(isPlainRing(ring(...corners)), why).toBe(false);
      expect(isPlainRing(ring(...corners.toReversed())), why).toBe(false);
    }
  });

  it('says the same wherever the ring starts and whichever way it runs, over random rings', () => {
    const corner = fc.tuple(fc.integer({ min: 0, max: 5 }), fc.integer({ min: 0, max: 5 }));
    fc.assert(
      fc.property(
        fc.array(corner, { minLength: 3, maxLength: 7 }),
        fc.nat({ max: 6 }),
        (corners, by) => {
          const turned = [...corners.slice(by), ...corners.slice(0, by)];
          const mirrored = corners.map(([x, y]) => [5 - x, y] as const);
          const plain = isPlainRing(ring(...corners));
          expect(isPlainRing(ring(...turned))).toBe(plain);
          expect(isPlainRing(ring(...corners.toReversed()))).toBe(plain);
          expect(isPlainRing(ring(...mirrored))).toBe(plain);
        },
      ),
    );
  });

  it('answers at once for the longest outline the format takes', () => {
    const corners = Array.from({ length: 99_999 }, (_, n): [number, number] => {
      const turn = (2 * Math.PI * n) / 99_999;
      return [Math.cos(turn) * 9000, Math.sin(turn) * 9000];
    });
    expect(isPlainRing(ring(...corners))).toBe(true);
  }, 5_000);
});
