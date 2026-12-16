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
