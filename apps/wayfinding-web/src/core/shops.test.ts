import {
  WAYFINDING_V2_AREA_KINDS,
  WAYFINDING_V2_PLACE_KINDS,
  wayfindingRefKey,
  type WayfindingAreaV2,
  type WayfindingCoordinate,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import { WAYFINDING_SYMBOL_KINDS, wayfindingShops } from '@tinnox/domain';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { boxCentre } from './geometry.ts';
import { amenitySymbol } from './map-symbols.ts';

// Which shop a tap opens and where its name stands is shared with the map editor
// (packages/domain/src/wayfinding-shops.ts). What follows is the rule as this page had it by itself
// until 1 January 2027, letter for letter but for the types: the shared one has to say the same.

type Rings = readonly (readonly Readonly<WayfindingCoordinate>[])[];
interface Map2 {
  areas: { features: WayfindingAreaV2[] };
  places: { features: WayfindingPlaceV2[] };
}
const METRES_PER_DEGREE = (6_371_008.8 * Math.PI) / 180;
const NOT_A_SHOP: ReadonlySet<string> = new Set([
  'building',
  'yard',
  'parking',
  'corridor',
  'lobby',
]);

function boundsBefore(points: Iterable<Readonly<WayfindingCoordinate>>) {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of points) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return west > east
    ? null
    : ([
        [west, south],
        [east, north],
      ] as const);
}

function insideBefore(point: Readonly<WayfindingCoordinate>, rings: Rings): boolean {
  const [x, y] = point;
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [xi, yi] = ring[i] ?? point;
      const [xj, yj] = ring[j] ?? point;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

function edgeBefore(point: Readonly<WayfindingCoordinate>, rings: Rings): number {
  const perLon = METRES_PER_DEGREE * Math.cos((point[1] * Math.PI) / 180);
  const xy = (p: Readonly<WayfindingCoordinate>): [number, number] => [
    (p[0] - point[0]) * perLon,
    (p[1] - point[1]) * METRES_PER_DEGREE,
  ];
  let best = Number.POSITIVE_INFINITY;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i += 1) {
      const [ax, ay] = xy(ring[i - 1] ?? point);
      const [bx, by] = xy(ring[i] ?? point);
      const [dx, dy] = [bx - ax, by - ay];
      const length2 = dx * dx + dy * dy;
      const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

function areaBefore(
  map: Map2,
  level: string,
  point: Readonly<WayfindingCoordinate>,
  skip: ReadonlySet<string>,
  nearM = 0,
): WayfindingAreaV2 | null {
  const key = wayfindingRefKey(level);
  let best: WayfindingAreaV2 | null = null;
  let bestSize = Infinity;
  let nearest: WayfindingAreaV2 | null = null;
  let nearestM = nearM;
  for (const area of map.areas.features) {
    if (wayfindingRefKey(area.properties.level) !== key || skip.has(area.properties.kind)) continue;
    const rings = area.geometry.coordinates;
    if (insideBefore(point, rings)) {
      const box = boundsBefore(rings[0] ?? []);
      const size = box === null ? 0 : (box[1][0] - box[0][0]) * (box[1][1] - box[0][1]);
      if (size < bestSize) {
        best = area;
        bestSize = size;
      }
    } else if (best === null && nearM > 0) {
      const away = edgeBefore(point, rings);
      if (away <= nearestM) {
        nearest = area;
        nearestM = away;
      }
    }
  }
  return best ?? nearest;
}

/** What `createMapView` did with it. */
function shopsBefore(map: Map2) {
  const placeOfArea = new Map<unknown, string>();
  const areas = map.places.features.map((place) => {
    const area =
      amenitySymbol(place.properties.kind) !== null
        ? null
        : areaBefore(map, place.properties.level, place.geometry.coordinates, NOT_A_SHOP, 3);
    if (area !== null && !placeOfArea.has(area)) placeOfArea.set(area, place.properties.ref);
    return area;
  });
  const tapAt = (level: string, point: WayfindingCoordinate) => {
    const area = areaBefore(map, level, point, NOT_A_SHOP);
    return area === null ? undefined : placeOfArea.get(area);
  };
  return { areas, placeOfArea, tapAt };
}

describe('which shop a place is, on this page and in the map editor', () => {
  it('draws the same kinds of place as a symbol', () => {
    expect(
      WAYFINDING_V2_PLACE_KINDS.filter((kind) => WAYFINDING_SYMBOL_KINDS.has(kind)).sort(),
    ).toEqual(WAYFINDING_V2_PLACE_KINDS.filter((kind) => amenitySymbol(kind) !== null).sort());
  });

  it('is as it was, on any map: the shop, its place, the tap and where the name stands', () => {
    // Steps of 1 m, so that corners, walls, doors 3 m off and shapes of one size often fall together.
    const step = 1 / METRES_PER_DEGREE;
    const point = fc
      .tuple(fc.integer({ min: 0, max: 24 }), fc.integer({ min: 0, max: 24 }))
      .map(([x, y]): WayfindingCoordinate => [151.2 + x * step, -33.8 + y * step]);
    const level = fc.constantFrom('g', 'G', 'l1');
    const box = fc.tuple(point, point).map(([a, b]) => [a, [b[0], a[1]], b, [a[0], b[1]], a]);
    const free = fc.array(point, { minLength: 3, maxLength: 7 }).map((its) => [...its, its[0]!]);
    const area = fc.record({
      type: fc.constant('Feature'),
      geometry: fc.record({
        type: fc.constant('Polygon'),
        coordinates: fc.oneof(
          { weight: 4, arbitrary: box.map((ring) => [ring]) },
          free.map((ring) => [ring]),
          fc.tuple(box, box).map((rings) => [...rings]),
        ),
      }),
      properties: fc.record({
        ref: fc.uuid(),
        level,
        kind: fc.constantFrom('shop', 'shop', 'room', ...WAYFINDING_V2_AREA_KINDS),
      }),
    });
    const place = fc.record({
      type: fc.constant('Feature'),
      geometry: fc.record({ type: fc.constant('Point'), coordinates: point }),
      properties: fc.record({
        ref: fc.uuid(),
        level,
        kind: fc.constantFrom('shop', 'cafe', 'room', ...WAYFINDING_V2_PLACE_KINDS),
      }),
    });
    let opened = 0;
    fc.assert(
      fc.property(
        fc.array(area, { maxLength: 9 }),
        fc.array(place, { maxLength: 7 }),
        fc.array(fc.tuple(level, point), { minLength: 6, maxLength: 6 }),
        (areas, places, taps) => {
          const map = {
            areas: { features: areas },
            places: { features: places },
          } as unknown as Map2;
          const [before, now] = [shopsBefore(map), wayfindingShops(map as never)];
          expect(map.places.features.map((one) => now.areaOf.get(one))).toEqual(before.areas);
          expect([...now.placeOf]).toEqual([...before.placeOfArea]);
          for (const { geometry } of map.areas.features) {
            const outer = boundsBefore(geometry.coordinates[0]!)!;
            expect(boxCentre(geometry.coordinates)).toEqual([
              (outer[0][0] + outer[1][0]) / 2,
              (outer[0][1] + outer[1][1]) / 2,
            ]);
          }
          for (const [on, at] of [
            ...taps,
            ...map.places.features.map((one) => ['g', one.geometry.coordinates] as const),
          ]) {
            const ref = before.tapAt(on, at);
            expect(now.tapAt(on, at)).toBe(ref);
            opened += Number(ref !== undefined);
          }
        },
      ),
      { numRuns: 3_000 },
    );
    expect(opened).toBeGreaterThan(1_000);
  });
});
