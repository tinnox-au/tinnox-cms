import type { WayfindingMapV2 } from '@tinnox/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkWayfindingMapV2 } from './wayfinding-check-v2.ts';
import { rectangleRing } from './wayfinding-drawing-geometry.ts';
import { wayfindingOutlineFacts } from './wayfinding-outline-facts.ts';
import { applyWayfindingPlaceEdits } from './wayfinding-place-edits.ts';
import { wayfindingRoomsFollowing } from './wayfinding-rooms.ts';
import {
  WAYFINDING_NOT_A_SHOP,
  wayfindingBoxCentre,
  wayfindingDistanceToEdgeM,
  wayfindingPointInPolygon,
  wayfindingShops,
  wayfindingSmallestAreaAt,
} from './wayfinding-shops.ts';
import { areaV2, box, placeV2, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';
import { at } from './wayfinding.test-support.ts';

// What the panel says of an outline before it is taken. North of the lobby of the ground floor stand
// the shops Finch, (0,8) to (8,16), and Kite, (8,8) to (16,16); Kite's place is its door, just south.

type Map2 = WayfindingMapV2;
const rect = (west: number, south: number, east: number, north: number) => [
  rectangleRing(at(west, south), at(east, north)),
];
/** An L: the box from (x, y), `w` by `h`, without what is east of `a` and north of `b` in it. */
const ell = (x: number, y: number, w: number, h: number, a: number, b: number) => [
  (
    [
      [0, 0],
      [w, 0],
      [w, b],
      [a, b],
      [a, h],
      [0, h],
      [0, 0],
    ] as const
  ).map(([east, north]) => at(x + east, y + north)),
];
/** Boxes and, where there is room for a corner, Ls, in whole metres. */
const shapeOf = (x: number, y: number, w: number, h: number, cut: number) => {
  const [a, b] = [1 + (cut % 5), 1 + (cut % 3)];
  return cut > 0 && a < w && b < h ? ell(x, y, w, h, a, b) : rect(x, y, x + w, y + h);
};
function site(change: (map: Map2) => void = () => undefined): Map2 {
  const map = wayfindingV2Fixture();
  map.areas.features.push(
    areaV2('finch', 'g', 'shop', box(0, 8, 8, 16), { name: 'Finch' }),
    areaV2('kite', 'g', 'shop', box(8, 8, 16, 16), { name: 'Kite' }),
  );
  map.places.features.push(
    placeV2('finch', 'g', 'shop', 'Finch', [4, 9]),
    placeV2('kite', 'g', 'shop', 'Kite', [12, 7.5]),
    placeV2('plum', 'g', 'shop', 'Plum', [18, 9]),
  );
  change(map);
  return map;
}
const drawn = (map: Map2, ref: string, outline: ReturnType<typeof rect>): Map2 => ({
  ...map,
  areas: {
    ...map.areas,
    features: map.areas.features.map((area) =>
      area.properties.ref === ref
        ? { ...area, geometry: { type: 'Polygon', coordinates: outline } }
        : area,
    ),
  },
});
const added = (map: Map2, ref: string, outline: ReturnType<typeof rect>, kind = 'shop'): Map2 => {
  const area = areaV2(ref, 'g', kind as 'shop', box(0, 0, 1, 1), { audience: 'hidden' });
  area.properties.name = null;
  return {
    ...map,
    areas: {
      ...map.areas,
      features: [
        ...map.areas.features,
        { ...area, geometry: { ...area.geometry, coordinates: outline } },
      ],
    },
  };
};
const facts = (before: Map2, after: Map2, ref: string) => {
  const said = wayfindingOutlineFacts(before, after, ref)!;
  const refs = (list: readonly { readonly properties: { readonly ref: string } }[]) =>
    list.map(({ properties }) => properties.ref);
  return {
    overlaps: said.overlaps.map(({ area, how }) => `${area.properties.ref} ${how}`),
    gained: refs(said.gained),
    lost: refs(said.lost),
    hides: refs(said.hides),
    hidesNoMore: refs(said.hidesNoMore),
    opens: said.opens?.properties.ref ?? null,
    noPlace: said.noPlace,
    names: said.names.map(
      ({ place, area, on }) =>
        `${place.properties.ref} in ${area.properties.ref}` +
        (on === area ? '' : `, on ${on?.properties.ref ?? 'none'}`),
    ),
    cue: said.cue,
    taps: said.taps.map(
      ({ area, before: was, after: is }) =>
        `${area.properties.ref}: ${was?.properties.ref ?? 'none'} > ${is?.properties.ref ?? 'none'}`,
    ),
  };
};

describe('what an outline changes', () => {
  it('T24: says that hiding a neighbour would hide the room, once its place stands in it', () => {
    const map = site();
    const after = drawn(map, 'kite', rect(8, 8, 20, 16));
    expect(facts(map, after, 'kite')).toEqual({
      overlaps: [],
      gained: ['plum'],
      lost: [],
      hides: ['plum'],
      hidesNoMore: ['kite'],
      // The place that comes first in the map.
      opens: 'kite',
      noPlace: false,
      names: ['kite in kite', 'plum in kite'],
      cue: true,
      taps: [],
    });
    // And that is what the next save does.
    const result = checkWayfindingMapV2(after);
    if (!result.ok) throw new Error(JSON.stringify(result.faults));
    const hide = (ref: string) => {
      const next = applyWayfindingPlaceEdits(result.checked, [
        { edit: 'audience', ref, to: 'hidden' },
      ]);
      return next.rooms.flatMap(({ does, room }) =>
        does === 'hidden' ? [room.properties.ref] : [],
      );
    };
    expect(hide('plum')).toEqual(['kite']);
    expect(hide('kite')).toEqual([]);
    // With Kite's own place in the room it stays.
    const inside = site(({ places }) => {
      places.features.find(({ properties }) => properties.ref === 'kite')!.geometry.coordinates =
        at(12, 9);
    });
    expect(facts(inside, drawn(inside, 'kite', rect(8, 8, 20, 16)), 'kite').hides).toEqual([]);
  });

  it.each<[string, readonly [number, number], 'shop' | 'atm', 'public' | 'hidden', boolean]>([
    ['nothing', [40, 14], 'shop', 'public', true],
    ['a hidden place', [18, 14], 'shop', 'hidden', true],
    ['a symbol of its own on the phone', [18, 14], 'atm', 'public', false],
    ['a symbol at its door', [22.9, 14], 'atm', 'public', false],
    ['one further off than a door', [23.1, 14], 'atm', 'public', true],
    // Not at this one's door: in the shop next to it.
    ['a place in the next shop', [15, 14], 'shop', 'public', true],
  ])('says that no place is there only when none is: %s', (_, [x, y], kind, audience, noPlace) => {
    const map = site(({ places }) => {
      places.features = [placeV2('its', 'g', kind, 'Its', [x, y], { audience })];
    });
    const after = added(map, 'area-1', rect(16, 12, 20, 16));
    expect(facts(map, after, 'area-1')).toMatchObject({ opens: null, noPlace });
  });

  it('holds what a hidden room will change against what visitors see today', () => {
    // It stands round the place, which is at the door of another room; then it is drawn elsewhere.
    const map = site(({ areas, places }) => {
      areas.features = [
        areaV2('hall', 'g', 'room', box(16, 12, 20, 16), { name: 'Hall', audience: 'hidden' }),
        areaV2('next', 'g', 'shop', box(21, 12, 25, 16), { name: 'Next' }),
      ];
      places.features = [placeV2('its', 'g', 'shop', 'Its', [19.5, 14])];
    });
    const after = drawn(map, 'hall', rect(16, 30, 20, 34));
    // A tap in the other room opens the place today, and goes on doing so.
    expect(facts(map, after, 'hall')).toMatchObject({ opens: null, taps: [] });
    // Where it stays round the place, that ends once visitors see it.
    const wider = drawn(map, 'hall', rect(15, 12, 20, 16));
    expect(facts(map, wider, 'hall')).toMatchObject({ opens: 'its', taps: ['next: its > none'] });
  });

  it('says what a tap opens in a cafe inside a store, and on the rest of the store', () => {
    const map = site(({ places }) => {
      places.features.push(placeV2('cafe', 'g', 'cafe', 'Cafe', [2, 14]));
    });
    expect(facts(map, added(map, 'area-1', rect(0, 12, 4, 16)), 'area-1')).toMatchObject({
      overlaps: ['finch inside'],
      gained: ['cafe'],
      opens: 'cafe',
      names: ['cafe in area-1'],
      taps: ['finch: finch > finch'],
    });
    // Drawn over the middle of the store, whose name stands there.
    const middle = facts(map, added(map, 'area-1', rect(2, 11, 6, 13)), 'area-1');
    expect(middle).toMatchObject({
      opens: null,
      names: ['finch in finch, on area-1', 'cafe in finch, on area-1'],
    });
  });

  it('T24: says where the name of an L really stands: outside it, in the room beside it or in none', () => {
    const map = site();
    // Round Kite, and then with nothing in its corner.
    const round = drawn(map, 'finch', ell(6, 2, 20, 20, 2, 2));
    expect(facts(map, round, 'finch').names).toEqual(['finch in finch, on kite']);
    const far = drawn(map, 'finch', ell(-30, 30, 20, 20, 2, 2));
    far.places.features.find(({ properties }) => properties.ref === 'finch')!.geometry.coordinates =
      at(-29, 40);
    expect(facts(map, far, 'finch').names).toEqual(['finch in finch, on none']);
  });

  it('says that the words for setting off may change only where a place could be of the room', () => {
    const map = site(({ places }) => {
      places.features = [placeV2('its', 'g', 'shop', 'Its', [18, 14])];
    });
    expect(facts(map, added(map, 'area-1', rect(16, 12, 20, 16)), 'area-1').cue).toBe(true);
    expect(facts(map, added(map, 'area-1', rect(30, 12, 34, 16)), 'area-1').cue).toBe(false);
    // At its door, and where the place stood in it until now.
    const door = added(map, 'area-1', rect(20, 12, 24, 16));
    expect(facts(map, door, 'area-1').cue).toBe(true);
    const round = added(map, 'area-1', rect(16, 12, 20, 16));
    expect(facts(round, drawn(round, 'area-1', rect(30, 12, 34, 16)), 'area-1').cue).toBe(true);
    expect(facts(map, added(map, 'area-1', rect(16, 12, 20, 16), 'corridor'), 'area-1').cue).toBe(
      false,
    );
  });

  it('says which place a neighbour loses to it, and of a corridor nothing but the places', () => {
    const map = site();
    // Round the door of Kite.
    expect(facts(map, added(map, 'area-1', rect(9, 5, 15, 8)), 'area-1')).toMatchObject({
      gained: ['kite'],
      opens: 'kite',
      // Plum stands 2 m from the walls of Kite, and nearer places come no more.
      taps: ['kite: kite > plum'],
    });
    expect(
      facts(map, added(map, 'area-1', rect(-2, 5, 40, 8), 'corridor'), 'area-1'),
    ).toMatchObject({
      gained: ['kite'],
      hides: [],
      opens: null,
      taps: [],
    });
    expect(wayfindingOutlineFacts(map, map, 'nowhere')).toBeNull();
  });

  it('T24: judges by what visitors see: neither hidden rooms nor hidden places', () => {
    const map = site(({ places, areas }) => {
      for (const { properties } of [...places.features, ...areas.features]) {
        if (['plum', 'finch'].includes(properties.ref)) properties.audience = 'hidden';
      }
    });
    const said = facts(map, added(map, 'area-1', rect(16, 8, 24, 16)), 'area-1');
    expect(said).toMatchObject({ gained: ['plum'], hides: [], opens: null, names: [] });
    expect(facts(map, added(map, 'area-1', rect(1, 9, 3, 11)), 'area-1').taps).toEqual([]);
  });

  it('T24: tells of the next hide what the next save does with the whole map', () => {
    const number = (max: number) => fc.integer({ min: 0, max });
    const shape = fc
      .tuple(number(8), number(8), number(8), number(8), number(9))
      .map(([x, y, w, h, cut]) => shapeOf(x, y, 2 + w, 2 + h, cut));
    const name = fc.constantFrom('Kite', 'Finch', 'Plum');
    const audience = fc.constantFrom('public' as const, 'public' as const, 'hidden' as const);
    let hides = 0;
    fc.assert(
      fc.property(
        fc.array(fc.record({ shape, name, audience }), { minLength: 1, maxLength: 4 }),
        fc.array(fc.record({ x: number(18), y: number(18), name, audience }), { maxLength: 5 }),
        shape,
        (rooms, places, to) => {
          const map = wayfindingV2Fixture();
          map.areas.features = rooms.map((one, n) => ({
            ...areaV2(`r${String(n)}`, 'g', 'shop', box(0, 0, 1, 1), one),
            geometry: { type: 'Polygon', coordinates: one.shape },
          }));
          map.places.features = places.map(({ x, y, name: its, audience: who }, n) =>
            placeV2(`p${String(n)}`, 'g', 'shop', its, [x, y], { audience: who }),
          );
          const public1 = (one: Map2): Map2 => ({
            ...one,
            areas: {
              ...one.areas,
              features: one.areas.features.map((area) =>
                area.properties.ref === 'r0'
                  ? { ...area, properties: { ...area.properties, audience: 'public' } }
                  : area,
              ),
            },
          });
          const hiddenBy = (one: Map2) =>
            map.places.features.filter((place) => {
              if (place.properties.audience === 'hidden') return false;
              const after = structuredClone(one);
              after.places.features.find(
                ({ properties }) => properties.ref === place.properties.ref,
              )!.properties.audience = 'hidden';
              return wayfindingRoomsFollowing(one, after).rooms.some(
                ({ does, room }) => does === 'hidden' && room.properties.ref === 'r0',
              );
            });
          const after = drawn(map, 'r0', to);
          const [was, is] = [hiddenBy(public1(map)), hiddenBy(public1(after))];
          const said = wayfindingOutlineFacts(map, after, 'r0')!;
          expect(said.hides).toEqual(is.filter((place) => !was.includes(place)));
          expect(said.hidesNoMore).toEqual(was.filter((place) => !is.includes(place)));
          hides += said.hides.length;
        },
      ),
      { numRuns: 3_000 },
    );
    expect(hides).toBeGreaterThan(200);
  }, 30_000);

  it('is the same as the phone page’s rule on the whole map, though it asks only what is near', () => {
    const number = (max: number) => fc.integer({ min: 0, max });
    const shape = fc
      .tuple(
        number(44),
        number(44),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 12 }),
        number(9),
      )
      .map(([x, y, w, h, cut]) => shapeOf(x - 2, y - 25, w, h, cut));
    const audience = fc.constantFrom('public', 'public', 'public', 'hidden');
    const rooms = fc.array(
      fc.record({ shape, audience, kind: fc.constantFrom('shop', 'shop', 'room', 'corridor') }),
      { minLength: 6, maxLength: 14 },
    );
    const stands = fc.array(
      fc.record({
        x: number(46),
        y: number(46),
        audience,
        kind: fc.constantFrom('shop', 'cafe', 'atm'),
      }),
      { minLength: 6, maxLength: 14 },
    );
    let [changed, opened, outside] = [0, 0, 0];
    fc.assert(
      fc.property(
        rooms,
        stands,
        shape,
        fc.option(shape),
        audience,
        (areas, places, to, from, whose) => {
          const map = wayfindingV2Fixture();
          map.areas.features = areas.map(({ shape: coordinates, audience: who, kind }, n) => ({
            ...areaV2(`r${String(n)}`, 'g', kind, box(0, 0, 1, 1), {
              audience: who as 'public',
            }),
            geometry: { type: 'Polygon', coordinates },
          }));
          map.places.features = places.map(({ x, y, audience: who, kind }, n) =>
            placeV2(`p${String(n)}`, 'g', kind, `P${String(n)}`, [x - 2, y - 25], {
              audience: who as 'public',
            }),
          );
          // Two drafts replayed: no room of the one is the same object in the other.
          const first = from === null ? map : added(map, 'new', from);
          const features = first.areas.features.map((area) => ({ ...area }));
          // Visitors may see it by now, with the outline it had.
          if (from !== null) {
            const its = features.at(-1)!;
            features[features.length - 1] = {
              ...its,
              properties: { ...its.properties, audience: whose },
            };
          }
          const before = { ...first, areas: { ...first.areas, features } };
          const after = added(map, 'new', to);
          const said = wayfindingOutlineFacts(before, after, 'new')!;
          const shownAs = (one: Map2, shown: string | null) => ({
            areas: {
              ...one.areas,
              features: one.areas.features.filter(
                ({ properties }) => properties.ref === shown || properties.audience === 'public',
              ),
            },
            places: {
              ...one.places,
              features: one.places.features.filter(
                ({ properties }) => properties.audience === 'public',
              ),
            },
          });
          const whole = (one: Map2, shown: string | null) => wayfindingShops(shownAs(one, shown));
          const [was, is] = [whole(before, null), whole(after, 'new')];
          const byRef = ({ placeOf }: typeof was) =>
            new Map([...placeOf].map(([area, place]) => [area.properties.ref, place]));
          const [did, does] = [byRef(was), byRef(is)];
          const now = after.areas.features.at(-1)!;
          expect(said.opens?.properties.ref).toBe(is.placeOf.get(now));
          opened += Number(said.opens !== null);
          const middles = [...is.areaOf].filter(([, area]) => {
            if (area === null || area === now) return area === now;
            const middle = wayfindingBoxCentre(area.geometry.coordinates)!;
            // On its edge either answer will do.
            if (wayfindingDistanceToEdgeM(middle, to) < 0.02) return false;
            return wayfindingPointInPolygon(middle, to);
          });
          for (const [place, area] of middles) {
            const found = said.names.find((one) => one.place === place);
            expect(found?.area).toBe(area);
            const middle = wayfindingBoxCentre(area!.geometry.coordinates)!;
            if (area !== now || wayfindingDistanceToEdgeM(middle, to) < 0.02) continue;
            // Its own name stands in it, or outside it where the whole map has another room.
            expect(found!.on === now).toBe(wayfindingPointInPolygon(middle, to));
            if (found!.on === now) continue;
            outside += 1;
            expect(found!.on).toBe(
              wayfindingSmallestAreaAt(shownAs(after, 'new'), 'g', middle, WAYFINDING_NOT_A_SHOP),
            );
          }
          for (const area of map.areas.features) {
            const { ref, kind, audience: who } = area.properties;
            const [one, other] = [did.get(ref), does.get(ref)];
            const tap = said.taps.find((it) => it.area === area);
            if (one !== other) changed += 1;
            // Each it shares ground with is said, also one that is no place's.
            const shares =
              who === 'public' &&
              !WAYFINDING_NOT_A_SHOP.has(kind) &&
              said.overlaps.some((it) => it.area === area);
            expect(tap !== undefined).toBe(one !== other || shares);
            if (tap === undefined) continue;
            expect(WAYFINDING_NOT_A_SHOP.has(area.properties.kind)).toBe(false);
            expect([tap.before?.properties.ref, tap.after?.properties.ref]).toEqual([one, other]);
          }
        },
      ),
      { numRuns: 8_000 },
    );
    expect(changed).toBeGreaterThan(200);
    expect(opened).toBeGreaterThan(200);
    expect(outside).toBeGreaterThan(50);
  }, 30_000);
});
