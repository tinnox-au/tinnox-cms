import {
  wayfindingRefKey,
  type WayfindingCoordinate,
  type WayfindingMapV2,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import type { DeepReadonly } from './wayfinding-checked.ts';
import { boundsOf, METRES_PER_DEGREE } from './wayfinding-metres.ts';

// Which area is a place's shop on the phone page, what a tap opens there and where a name stands:
// the phone page asks this to draw its map, and the map editor to say beforehand what an outline
// would change. The screens have a rule of their own (packages/app-render/src/wayfinding-shapes.ts).

/** What is read of a map. The order of both layers counts: of two equals the first wins. */
type Shops = DeepReadonly<Pick<WayfindingMapV2, 'areas' | 'places'>>;

/** A polygon as GeoJSON gives it: the outer ring, then any holes, each `[lon, lat]`. */
export type WayfindingRings = readonly (readonly Readonly<WayfindingCoordinate>[])[];

/**
 * True when `point` is inside the polygon (a point in a hole is outside), by crossings of a ray.
 * `inPolygon` (wayfinding-metres.ts) says the same of every polygon whose holes lie apart and
 * inside it. Of any other, which a file may hold, this one counts all rings alike: so the phone page
 * has always done, and no tap changes.
 */
export function wayfindingPointInPolygon(
  point: Readonly<WayfindingCoordinate>,
  rings: WayfindingRings,
): boolean {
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

/** The distance from `point` to the nearest edge of the polygon, in metres (flat earth about it). */
export function wayfindingDistanceToEdgeM(
  point: Readonly<WayfindingCoordinate>,
  rings: WayfindingRings,
): number {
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

/**
 * Areas that are never a destination's shop on the phone page: what a shop stands in, or beside. The
 * same kinds as `WAYFINDING_SHARED_AREAS` today, and another question: that one says which rooms are
 * hidden with their places. A change of the one is no change of the other.
 */
export const WAYFINDING_NOT_A_SHOP: ReadonlySet<string> = new Set([
  'building',
  'yard',
  'parking',
  'corridor',
  'lobby',
]);

/**
 * How far a place may stand outside its shop and still be the shop's: a shop's place is often its
 * door, on the corridor.
 */
export const WAYFINDING_SHOP_DOOR_M = 3;

type Area = Shops['areas']['features'][number];
type Place = Shops['places']['features'][number];

/**
 * The area of `level` a place at `point` belongs to, leaving out the kinds in `skip`: the one it
 * lies in, the smallest by its box when areas nest (a shop in its building); or, when it lies in
 * none, the nearest whose edge is within `nearM` metres (a shop's place is often its door, on the
 * corridor just outside it). Null when there is none.
 */
export function wayfindingSmallestAreaAt(
  map: Pick<Shops, 'areas'>,
  level: string,
  point: Readonly<WayfindingCoordinate>,
  skip: ReadonlySet<string> = new Set(),
  nearM = 0,
): Area | null {
  const key = wayfindingRefKey(level);
  let best: Area | null = null;
  let bestSize = Infinity;
  let nearest: Area | null = null;
  let nearestM = nearM;
  for (const area of map.areas.features) {
    if (wayfindingRefKey(area.properties.level) !== key || skip.has(area.properties.kind)) continue;
    const rings = area.geometry.coordinates;
    if (wayfindingPointInPolygon(point, rings)) {
      const box = boundsOf(rings[0] ?? []);
      const size = box === null ? 0 : (box[1][0] - box[0][0]) * (box[1][1] - box[0][1]);
      if (size < bestSize) {
        best = area;
        bestSize = size;
      }
    } else if (best === null && nearM > 0) {
      const away = wayfindingDistanceToEdgeM(point, rings);
      if (away <= nearestM) {
        nearest = area;
        nearestM = away;
      }
    }
  }
  return best ?? nearest;
}

/** The middle of a polygon's box: where a shop's label stands. */
export function wayfindingBoxCentre(rings: WayfindingRings): WayfindingCoordinate | null {
  const box = boundsOf(rings[0] ?? []);
  return box === null ? null : [(box[0][0] + box[1][0]) / 2, (box[0][1] + box[1][1]) / 2];
}

/**
 * The kinds of place that the phone page draws as a symbol of their own. They stand where they are,
 * and a tap in the area round one does not open it.
 */
export const WAYFINDING_SYMBOL_KINDS: ReadonlySet<WayfindingPlaceKindV2> = new Set([
  'toilet',
  'accessible_toilet',
  'lift',
  'stairs',
  'escalator',
  'information',
  'atm',
  'aed',
  'first_aid',
  'entrance',
  'assembly_point',
  'parking',
  'accessible_parking',
  'gate',
  'dock',
  'weighbridge',
]);

/** Which place each shop is, on the phone page. */
export interface WayfindingShops {
  /** The shop of each place; null for one drawn as a symbol, and for one in no area. */
  readonly areaOf: ReadonlyMap<Place, Area | null>;
  /** The reference of the place that a tap in an area opens: the first when two share one. */
  readonly placeOf: ReadonlyMap<Area, string>;
  /** The place that a tap on the ground there opens, or undefined for none. */
  readonly tapAt: (level: string, point: Readonly<WayfindingCoordinate>) => string | undefined;
}

export function wayfindingShops(map: Shops): WayfindingShops {
  const areaOf = new Map<Place, Area | null>();
  const placeOf = new Map<Area, string>();
  for (const place of map.places.features) {
    const { ref, kind, level } = place.properties;
    const area = WAYFINDING_SYMBOL_KINDS.has(kind)
      ? null
      : wayfindingSmallestAreaAt(
          map,
          level,
          place.geometry.coordinates,
          WAYFINDING_NOT_A_SHOP,
          WAYFINDING_SHOP_DOOR_M,
        );
    areaOf.set(place, area);
    if (area !== null && !placeOf.has(area)) placeOf.set(area, ref);
  }
  return {
    areaOf,
    placeOf,
    tapAt: (level, point) => {
      const area = wayfindingSmallestAreaAt(map, level, point, WAYFINDING_NOT_A_SHOP);
      return area === null ? undefined : placeOf.get(area);
    },
  };
}
