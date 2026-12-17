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

/**
 * What Recentre fits: the route, or the whole map when there is none, and the position dot with
 * either, so that the dot comes into view off the map too. Null when there is nothing to fit.
 */
export function recentreBounds(
  route: readonly Readonly<WayfindingCoordinate>[] | null,
  dot: Readonly<WayfindingCoordinate> | null,
  whole: Bounds | null,
): Bounds | null {
  const base = route === null ? whole : (boundsOf(route) ?? whole);
  return boundsOf([...(base ?? []), ...(dot === null ? [] : [dot])]);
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
