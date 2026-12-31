import { wayfindingRefKey, type WayfindingCoordinate } from '@tinnox/contracts';
import {
  WAYFINDING_METRES_PER_DEGREE as METRES_PER_DEGREE,
  wayfindingBoundsOf as boundsOf,
  wayfindingBoxCentre as boxCentre,
  wayfindingDistanceBetweenM as distanceBetweenM,
  wayfindingDistanceToEdgeM as distanceToEdgeM,
  wayfindingPointInPolygon as pointInPolygon,
  wayfindingSmallestAreaAt as smallestAreaAt,
  type CheckedWayfindingMap,
  type WayfindingBounds as Bounds,
  type WayfindingRings as Rings,
} from '@tinnox/domain';

// Small sums for drawing: the box a map or a route fits in, and the accuracy circle as a polygon.
// Distances near a site a few kilometres across, so a flat earth about the point is exact enough.

export {
  boundsOf,
  boxCentre,
  distanceBetweenM,
  distanceToEdgeM,
  pointInPolygon,
  smallestAreaAt,
  type Bounds,
  type Rings,
};

type PublicMap = CheckedWayfindingMap['map'];

function* levelPoints(map: PublicMap, level: string): Generator<Readonly<WayfindingCoordinate>> {
  const key = wayfindingRefKey(level);
  for (const path of map.paths.features) {
    if (wayfindingRefKey(path.properties.level) === key) yield* path.geometry.coordinates;
  }
  for (const place of map.places.features) {
    if (wayfindingRefKey(place.properties.level) === key) yield place.geometry.coordinates;
  }
  for (const area of map.areas.features) {
    if (wayfindingRefKey(area.properties.level) !== key) continue;
    for (const ring of area.geometry.coordinates) yield* ring;
  }
}

/**
 * The box around what one level holds (its paths, places and areas, not its outline, which may
 * reach far past them). Null for a level with nothing on it.
 */
export function levelBounds(map: PublicMap, level: string): Bounds | null {
  return boundsOf(levelPoints(map, level));
}

/** The box around every path and place of the map, on every level. */
export function mapBounds(map: PublicMap): Bounds | null {
  return boundsOf(
    (function* () {
      for (const path of map.paths.features) yield* path.geometry.coordinates;
      for (const place of map.places.features) yield place.geometry.coordinates;
    })(),
  );
}

/** The dot is fitted with the rest only while the fit grows to no more than this many times its size. */
const DOT_FIT_GROWTH = 10;
/** What a route of a few metres counts as, for that: a dot a street away still comes into view. */
const DOT_FIT_FLOOR_M = 50;

const diagonalM = (box: Bounds): number => distanceBetweenM(box[0], box[1]);

const inBox = ([lon, lat]: Readonly<WayfindingCoordinate>, [low, high]: Bounds): boolean =>
  lon >= low[0] && lon <= high[0] && lat >= low[1] && lat <= high[1];

/**
 * What Recentre fits: the route, or `whole` when there is none (the level on screen, or the
 * map), and the position dot with either, so that the dot comes into view off the map too. A dot
 * so far off that the fit would grow past DOT_FIT_GROWTH times its size is left out: a visitor
 * who opens the link in another suburb would shrink the site to a speck on an empty map. A dot
 * on the site itself (inside `site`, the box of the whole map) is always fitted, however short
 * the route: on a campus the visitor may be a long way from a route between two other places.
 * Null when there is nothing to fit.
 */
export function recentreBounds(
  route: readonly Readonly<WayfindingCoordinate>[] | null,
  dot: Readonly<WayfindingCoordinate> | null,
  whole: Bounds | null,
  site: Bounds | null = null,
): Bounds | null {
  const base = route === null ? whole : (boundsOf(route) ?? whole);
  const withDot = boundsOf([...(base ?? []), ...(dot === null ? [] : [dot])]);
  if (base === null || withDot === null || dot === null) return withDot;
  if (site !== null && inBox(dot, site)) return withDot;
  const most = DOT_FIT_GROWTH * Math.max(diagonalM(base), DOT_FIT_FLOOR_M);
  return diagonalM(withDot) > most ? base : withDot;
}

/** True when the circle of `radiusM` about `point` touches the polygon: inside it, or reaching an edge. */
export function circleTouchesPolygon(
  point: Readonly<WayfindingCoordinate>,
  radiusM: number,
  rings: Rings,
): boolean {
  return pointInPolygon(point, rings) || distanceToEdgeM(point, rings) <= radiusM;
}

/**
 * A closed ring of `steps` points (plus the first again) `radiusM` metres around a point, for
 * the accuracy circle. A radius that is not a positive number gives a ring of one repeated point.
 */
export function circleRing(
  centre: WayfindingCoordinate,
  radiusM: number,
  steps = 48,
): WayfindingCoordinate[] {
  const [lon, lat] = centre;
  const radius = Number.isFinite(radiusM) && radiusM > 0 ? radiusM : 0;
  const dLat = radius / METRES_PER_DEGREE;
  const dLon = radius / (METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180));
  const ring: WayfindingCoordinate[] = [];
  for (let step = 0; step < steps; step += 1) {
    const angle = (2 * Math.PI * step) / steps;
    ring.push([lon + dLon * Math.sin(angle), lat + dLat * Math.cos(angle)]);
  }
  const first = ring[0] ?? [lon, lat];
  ring.push([first[0], first[1]]);
  return ring;
}

/** The width of a polygon east to west, in metres, across the middle of its box. */
export function widthEastWestM(rings: Rings): number {
  const box = boundsOf(rings[0] ?? []);
  if (box === null) return 0;
  const middle = (box[0][1] + box[1][1]) / 2;
  return distanceBetweenM([box[0][0], middle], [box[1][0], middle]);
}

/**
 * The box around a level's outline: what the map fits when the level comes on screen. Null for a
 * level the map does not have.
 */
export function levelOutlineBounds(map: PublicMap, level: string): Bounds | null {
  const key = wayfindingRefKey(level);
  const found = map.levels.features.find(
    ({ properties }) => wayfindingRefKey(properties.ref) === key,
  );
  return found === undefined ? null : boundsOf(found.geometry.coordinates[0] ?? []);
}

/** The height of a polygon south to north, in metres. */
export function heightNorthSouthM(rings: Rings): number {
  const box = boundsOf(rings[0] ?? []);
  if (box === null) return 0;
  return distanceBetweenM([box[0][0], box[0][1]], [box[0][0], box[1][1]]);
}
