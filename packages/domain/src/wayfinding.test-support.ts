// The origin every wayfinding test fixture is drawn about, and the fixture's own way from metres
// to coordinates.
//
// The site is INVENTED: around longitude 135.0, latitude -30.0, with made-up names. No real map
// may enter the repository.
//
// A fixture is written in metres east and north of its origin and converted here with its own
// constants, not with the code under test.
import type { WayfindingCoordinate } from '@tinnox/contracts';

export const FIXTURE_ORIGIN = { lon: 135, lat: -30 } as const;
/** Metres in one degree of latitude, and in one degree of longitude at the fixture's latitude. */
export const METRES_PER_LAT = 111_194.93;
export const METRES_PER_LON = METRES_PER_LAT * Math.cos((30 * Math.PI) / 180);

/** The coordinate `east` and `north` metres from the fixture's origin, to 7 decimals (about 1 cm). */
export function at(east: number, north: number): WayfindingCoordinate {
  const round = (value: number) => Math.round(value * 1e7) / 1e7;
  return [
    round(FIXTURE_ORIGIN.lon + east / METRES_PER_LON),
    round(FIXTURE_ORIGIN.lat + north / METRES_PER_LAT),
  ];
}

/** Metres between two coordinates near the fixture, by the fixture's own constants. */
export function metresBetween(a: WayfindingCoordinate, b: WayfindingCoordinate): number {
  return Math.hypot((a[0] - b[0]) * METRES_PER_LON, (a[1] - b[1]) * METRES_PER_LAT);
}

/** The length of a run of coordinates near the fixture, in metres. */
export function lengthOf(points: readonly WayfindingCoordinate[]): number {
  return points
    .slice(1)
    .reduce((sum, point, n) => sum + metresBetween(points[n] ?? point, point), 0);
}
