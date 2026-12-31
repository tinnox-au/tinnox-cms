import { WAYFINDING_LIMITS, type WayfindingCoordinate } from '@tinnox/contracts';

// Local metres for wayfinding. A degree of longitude is shorter than a degree of latitude
// everywhere but the equator (at latitude 34 it is 83% of one), so a distance, a nearest point
// or a threshold worked out in raw degrees is wrong. Every coordinate is converted once with an
// equirectangular projection about the map's centre, and all distance work is done on the
// result.
//
// The projection is exact north to south, and east to west along the centre's latitude only.
// Elsewhere an east-west distance is scaled by cos(lat) / cos(lat0), the error growing with the
// distance from the centre and with the latitude. On a site at the 20 km limit, a 19 km road
// along its northern edge measures about 19 m (0.1%) short at latitude 34, about 40 m (0.2%)
// long at 55 and about 78 m (0.4%) long at 70. The checker's thresholds shift by the same ratio
// there: its 2 m becomes 1.99 to 2.01 m and its 50 m 49.8 to 50.1 m. That is far smaller than a
// GPS fix's error, and it is far larger than the 1 cm the coordinates are kept to: a length is
// good to that ratio, not to the centimetre.
//
// The phone and the landmark search share bounds and straight-line distances about each pair.

/** Mean radius of the Earth in metres (IUGG). */
const EARTH_RADIUS_M = 6_371_008.8;
const RADIANS = Math.PI / 180;

/** Metres in one degree of latitude (the mean earth radius, 6 371 008.8 m). */
export const METRES_PER_DEGREE = (EARTH_RADIUS_M * Math.PI) / 180;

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

/** A point in degrees. */
export interface WayfindingLonLat {
  readonly lon: number;
  readonly lat: number;
}

/** A point in metres east (`x`) and north (`y`) of a frame's origin. */
export interface Xy {
  readonly x: number;
  readonly y: number;
}

/** The projection about one origin: metres per degree of longitude and of latitude there. */
export interface LocalFrame {
  readonly origin: WayfindingLonLat;
  readonly metresPerLon: number;
  readonly metresPerLat: number;
}

/** x = R · Δlon · cos(lat0), y = R · Δlat, with the angles in radians. */
export function localFrame(origin: WayfindingLonLat): LocalFrame {
  return {
    origin,
    metresPerLon: EARTH_RADIUS_M * RADIANS * Math.cos(origin.lat * RADIANS),
    metresPerLat: EARTH_RADIUS_M * RADIANS,
  };
}

export function toMetres(frame: LocalFrame, lon: number, lat: number): Xy {
  return {
    x: (lon - frame.origin.lon) * frame.metresPerLon,
    y: (lat - frame.origin.lat) * frame.metresPerLat,
  };
}

export function distanceM(a: Xy, b: Xy): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** A coordinate as the map stores it: rounded to 7 decimals, and never minus zero. */
export function roundCoordinate(value: number): number {
  const scale = 10 ** WAYFINDING_LIMITS.coordinateDecimals;
  return Math.round(value * scale) / scale + 0;
}

/**
 * Up to this far apart two walls, lines or places are at the same spot: the rounding of their stored
 * positions. What a publish calls moved, and what the map editor calls touching, is further.
 */
export const WAYFINDING_SAME_M = 0.02;

/** Two coordinates are the same point exactly when their keys are equal. */
export function coordinateKey(point: Readonly<WayfindingCoordinate>): string {
  return `${point[0]},${point[1]}`;
}

/** An entry that must exist: an index the caller has just taken from the same list's length. */
export function item<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) throw new Error(`unreachable: no entry ${index}`);
  return value;
}

/** The point of segment `a`-`b` nearest to `p`: how far along (0 at `a`, 1 at `b`) and how far away. */
export function nearestOnSegment(p: Xy, a: Xy, b: Xy): { t: number; distance: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const squared = dx * dx + dy * dy;
  const along = squared === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / squared;
  const t = along <= 0 ? 0 : along >= 1 ? 1 : along;
  return { t, distance: Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)) };
}

function inRing(
  point: Readonly<WayfindingCoordinate>,
  ring: readonly Readonly<WayfindingCoordinate>[],
): boolean {
  let inside = false;
  for (let n = 0, m = ring.length - 1; n < ring.length; m = n, n += 1) {
    const [a, b] = [ring[n], ring[m]];
    if (a === undefined || b === undefined) continue;
    if (
      a[1] > point[1] !== b[1] > point[1] &&
      point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/** True when the point is inside the outer ring and in no hole. */
export function inPolygon(
  point: Readonly<WayfindingCoordinate>,
  rings: readonly (readonly Readonly<WayfindingCoordinate>[])[],
): boolean {
  const [outer, ...holes] = rings;
  return outer !== undefined && inRing(point, outer) && !holes.some((hole) => inRing(point, hole));
}

/**
 * The part of the segment `a`-`b` within `WAYFINDING_SAME_M` of the segment `c`-`d`, from 0 at `a` to 1 at
 * `b`, or null. What lies within a distance of a segment is convex, so it is one stretch: the
 * hull of what lies in the disc about either end and in the strip between them.
 */
export function stretchBeside(a: Xy, b: Xy, c: Xy, d: Xy): [number, number] | null {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length = Math.hypot(dx, dy);
  let [from, to] = [Infinity, -Infinity];
  const add = (low: number, high: number) => {
    const [start, end] = [Math.max(0, low), Math.min(1, high)];
    if (start <= end) [from, to] = [Math.min(from, start), Math.max(to, end)];
  };
  for (const centre of [c, d]) {
    const [x, y] = [centre.x - a.x, centre.y - a.y];
    if (length === 0) {
      if (Math.hypot(x, y) <= WAYFINDING_SAME_M) add(0, 1);
      continue;
    }
    const along = (x * dx + y * dy) / length;
    const half = WAYFINDING_SAME_M ** 2 - ((x * dy - y * dx) / length) ** 2;
    if (half >= 0) add((along - Math.sqrt(half)) / length, (along + Math.sqrt(half)) / length);
  }
  const [ex, ey] = [d.x - c.x, d.y - c.y];
  const other = Math.hypot(ex, ey);
  if (other > 0) {
    // Between the ends (0 to `other` along c-d) and beside the line, each a range of t.
    let [low, high] = [0, 1];
    const within = (at: number, step: number, least: number, most: number) => {
      if (step === 0) {
        if (at < least || at > most) high = -1;
        return;
      }
      const [one, two] = [(least - at) / step, (most - at) / step];
      low = Math.max(low, Math.min(one, two));
      high = Math.min(high, Math.max(one, two));
    };
    const [x, y] = [a.x - c.x, a.y - c.y];
    within((x * ex + y * ey) / other, (dx * ex + dy * ey) / other, 0, other);
    within(
      (x * ey - y * ex) / other,
      (dx * ey - dy * ex) / other,
      -WAYFINDING_SAME_M,
      WAYFINDING_SAME_M,
    );
    if (low <= high) add(low, high);
  }
  return from <= to ? [from, to] : null;
}

/** The point `t` of the way from `a` to `b`. The projection is linear, so this is the same point in metres. */
export function interpolate(
  a: Readonly<WayfindingCoordinate>,
  b: Readonly<WayfindingCoordinate>,
  t: number,
): WayfindingCoordinate {
  if (t <= 0) return [a[0], a[1]];
  if (t >= 1) return [b[0], b[1]];
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}

/**
 * A uniform grid over local metres, for "what is within a few metres of this point" without
 * comparing every pair. Points go into their own cell. A segment goes into the cell of each of
 * its samples, taken no further apart than one cell.
 *
 * Reach, in cells each way, for a search radius of at most one cell: 1 finds every point, and 2
 * finds every segment (the nearest point of a segment is within half a cell of a sample, so
 * that sample's cell is at most two from the query's).
 */
export interface MetreGrid {
  addPoint(at: Xy, id: number): void;
  addSegment(a: Xy, b: Xy, id: number): void;
  /** Calls `visit` with each id stored within `reach` cells of `at`; a segment may come twice. */
  near(at: Xy, reach: number, visit: (id: number) => void): void;
}

/** Cells per axis the key keeps apart: 2^22, far more than 20 km in 2 m cells. */
const KEY_STRIDE = 4_194_304;

export function createMetreGrid(cellM: number): MetreGrid {
  const cells = new Map<number, number[]>();
  const cellOf = (value: number) => Math.floor(value / cellM);
  const put = (ix: number, iy: number, id: number) => {
    const key = ix * KEY_STRIDE + iy;
    const cell = cells.get(key);
    if (cell === undefined) cells.set(key, [id]);
    else if (cell[cell.length - 1] !== id) cell.push(id);
  };
  return {
    addPoint(at, id) {
      put(cellOf(at.x), cellOf(at.y), id);
    },
    addSegment(a, b, id) {
      const steps = Math.max(1, Math.ceil(distanceM(a, b) / cellM));
      for (let step = 0; step <= steps; step += 1) {
        const t = step / steps;
        put(cellOf(a.x + t * (b.x - a.x)), cellOf(a.y + t * (b.y - a.y)), id);
      }
    },
    near(at, reach, visit) {
      const cx = cellOf(at.x);
      const cy = cellOf(at.y);
      for (let ix = cx - reach; ix <= cx + reach; ix += 1) {
        for (let iy = cy - reach; iy <= cy + reach; iy += 1) {
          const cell = cells.get(ix * KEY_STRIDE + iy);
          if (cell !== undefined) for (const id of cell) visit(id);
        }
      }
    },
  };
}
