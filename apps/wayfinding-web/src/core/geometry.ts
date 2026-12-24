import { wayfindingRefKey, type WayfindingCoordinate } from '@tinnox/contracts';
import type { CheckedWayfindingMap } from '@tinnox/domain';

// Small sums for drawing: the box a map or a route fits in, and the accuracy circle as a polygon.
// Distances near a site a few kilometres across, so a flat earth about the point is exact enough.

/** Metres in one degree of latitude (the mean earth radius, 6 371 008.8 m). */
const METRES_PER_DEGREE = (6_371_008.8 * Math.PI) / 180;

/** West-south and east-north corners, `[lon, lat]`. */
export type Bounds = readonly [WayfindingCoordinate, WayfindingCoordinate];

/** The box around `points`, or null when there are none. */
export function boundsOf(points: Iterable<Readonly<WayfindingCoordinate>>): Bounds | null {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of points) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return west > east
    ? null
    : [
        [west, south],
        [east, north],
      ];
}

/** Straight-line metres between two coordinates near each other, on a flat earth about the pair. */
export function distanceBetweenM(
  a: Readonly<WayfindingCoordinate>,
  b: Readonly<WayfindingCoordinate>,
): number {
  const latitude = (((a[1] + b[1]) / 2) * Math.PI) / 180;
  return Math.hypot(
    (a[0] - b[0]) * METRES_PER_DEGREE * Math.cos(latitude),
    (a[1] - b[1]) * METRES_PER_DEGREE,
  );
}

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

/** A polygon as GeoJSON gives it: the outer ring, then any holes, each `[lon, lat]`. */
export type Rings = readonly (readonly Readonly<WayfindingCoordinate>[])[];

/** True when `point` is inside the polygon (a point in a hole is outside), by crossings of a ray. */
export function pointInPolygon(point: Readonly<WayfindingCoordinate>, rings: Rings): boolean {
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
export function distanceToEdgeM(point: Readonly<WayfindingCoordinate>, rings: Rings): number {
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

type PublicArea = PublicMap['areas']['features'][number];

/**
 * The area of `level` a place at `point` belongs to, leaving out the kinds in `skip`: the one it
 * lies in, the smallest by its box when areas nest (a shop in its building); or, when it lies in
 * none, the nearest whose edge is within `nearM` metres (a shop's place is often its door, on the
 * corridor just outside it). Null when there is none.
 */
export function smallestAreaAt(
  map: PublicMap,
  level: string,
  point: Readonly<WayfindingCoordinate>,
  skip: ReadonlySet<string> = new Set(),
  nearM = 0,
): PublicArea | null {
  const key = wayfindingRefKey(level);
  let best: PublicArea | null = null;
  let bestSize = Infinity;
  let nearest: PublicArea | null = null;
  let nearestM = nearM;
  for (const area of map.areas.features) {
    if (wayfindingRefKey(area.properties.level) !== key || skip.has(area.properties.kind)) continue;
    const rings = area.geometry.coordinates;
    if (pointInPolygon(point, rings)) {
      const box = boundsOf(rings[0] ?? []);
      const size = box === null ? 0 : (box[1][0] - box[0][0]) * (box[1][1] - box[0][1]);
      if (size < bestSize) {
        best = area;
        bestSize = size;
      }
    } else if (best === null && nearM > 0) {
      const away = distanceToEdgeM(point, rings);
      if (away <= nearestM) {
        nearest = area;
        nearestM = away;
      }
    }
  }
  return best ?? nearest;
}

/** The middle of a polygon's box: where a shop's label stands. */
export function boxCentre(rings: Rings): WayfindingCoordinate | null {
  const box = boundsOf(rings[0] ?? []);
  return box === null ? null : [(box[0][0] + box[1][0]) / 2, (box[0][1] + box[1][1]) / 2];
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
