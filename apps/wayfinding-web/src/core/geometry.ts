import type { WayfindingCoordinate, WayfindingMap } from '@tinnox/contracts';

// Small sums for drawing: the box a map or a route fits in, and the accuracy circle as a polygon.
// Distances near a site a few kilometres across, so a flat earth about the point is exact enough.

/** Metres in one degree of latitude (the mean earth radius, 6 371 008.8 m). */
const METRES_PER_DEGREE = (6_371_008.8 * Math.PI) / 180;

/** West-south and east-north corners, `[lon, lat]`. */
export type Bounds = readonly [WayfindingCoordinate, WayfindingCoordinate];

/** The box around `points`, or null when there are none. */
export function boundsOf(points: Iterable<WayfindingCoordinate>): Bounds | null {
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

function* mapPoints(map: WayfindingMap): Generator<WayfindingCoordinate> {
  for (const road of map.roads.features) yield* road.geometry.coordinates;
  for (const place of map.places.features) yield place.geometry.coordinates;
  for (const area of map.areas.features) {
    for (const ring of area.geometry.coordinates) yield* ring;
  }
}

/** The box around everything in the map. A checked map has roads, so it is never empty. */
export function mapBounds(map: WayfindingMap): Bounds | null {
  return boundsOf(mapPoints(map));
}

/**
 * What Recentre fits: the route, or the whole map when there is none, and the position dot with
 * either, so that the dot comes into view off the map too. Null when there is nothing to fit.
 */
export function recentreBounds(
  route: readonly WayfindingCoordinate[] | null,
  dot: WayfindingCoordinate | null,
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
