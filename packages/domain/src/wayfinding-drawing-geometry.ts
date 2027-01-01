import type { WayfindingCoordinate } from '@tinnox/contracts';
import type { DeepReadonly } from './wayfinding-checked.ts';
import {
  distanceBetweenM,
  inPolygon,
  item,
  stretchBeside,
  toMetres,
  WAYFINDING_SAME_M,
  type LocalFrame,
  type Xy,
} from './wayfinding-metres.ts';

// How the outlines that a member draws lie to one another and to their level
// (docs/wayfinding-map-drawing-design.md, "Rooms and shops"). Of any outline, with holes or
// without. Two walls up to `WAYFINDING_SAME_M` apart touch: neither is inside the other's room.

type Ring = DeepReadonly<WayfindingCoordinate[]>;

interface DrawnWall {
  readonly from: Xy;
  readonly to: Xy;
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

/** A hair further than the rounding, so that the line along a wall does not touch it. */
const JUST_CLEAR_M = WAYFINDING_SAME_M + 1e-6;

/** An outline in metres, once as points and once as `inPolygon` reads it, with its bounds. */
export interface DrawnShape {
  readonly rings: readonly (readonly Xy[])[];
  readonly polygon: readonly (readonly WayfindingCoordinate[])[];
  /** The walls of all its rings, each with its bounds. */
  readonly walls: readonly DrawnWall[];
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

export function drawnShape(frame: LocalFrame, coordinates: readonly Ring[]): DrawnShape {
  const rings = coordinates.map((ring) => ring.map(([lon, lat]) => toMetres(frame, lon, lat)));
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of item(rings, 0)) {
    west = Math.min(west, x);
    south = Math.min(south, y);
    east = Math.max(east, x);
    north = Math.max(north, y);
  }
  const polygon = rings.map((ring) => ring.map(({ x, y }): WayfindingCoordinate => [x, y]));
  const walls = rings.flatMap((ring) =>
    ring.slice(1).map((to, n): DrawnWall => {
      const from = item(ring, n);
      return {
        from,
        to,
        west: Math.min(from.x, to.x),
        south: Math.min(from.y, to.y),
        east: Math.max(from.x, to.x),
        north: Math.max(from.y, to.y),
      };
    }),
  );
  return { rings, polygon, walls, west, south, east, north };
}

type Box = Pick<DrawnWall, 'west' | 'south' | 'east' | 'north'>;

/** Whether two boxes are further apart than the rounding. */
const isBeyond = (one: Box, other: Box): boolean =>
  one.west - other.east > WAYFINDING_SAME_M ||
  other.west - one.east > WAYFINDING_SAME_M ||
  one.south - other.north > WAYFINDING_SAME_M ||
  other.south - one.north > WAYFINDING_SAME_M;

const holdsPoint = (shape: DrawnShape, { x, y }: Xy): boolean =>
  x >= shape.west &&
  x <= shape.east &&
  y >= shape.south &&
  y <= shape.north &&
  inPolygon([x, y], shape.polygon);

/** The middle of each stretch of the wall from `a` to `b` that is on no wall of `shape`. */
function clearOf(a: Xy, b: Xy, { walls }: DrawnShape): Xy[] {
  const box = {
    west: Math.min(a.x, b.x),
    south: Math.min(a.y, b.y),
    east: Math.max(a.x, b.x),
    north: Math.max(a.y, b.y),
  };
  const near: [number, number][] = [];
  for (const wall of walls) {
    if (isBeyond(box, wall)) continue;
    const stretch = stretchBeside(a, b, wall.from, wall.to);
    if (stretch !== null) near.push(stretch);
  }
  near.sort(([from], [to]) => from - to);
  near.push([1, 1]);
  const middles: Xy[] = [];
  let done = 0;
  for (const [from, to] of near) {
    if (from > done + 1e-9) {
      const t = (done + from) / 2;
      middles.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
    }
    done = Math.max(done, to);
  }
  return middles;
}

/**
 * Where a wall goes further than the rounding: 1 into `shape`, 2 out of it, 3 both, 0 neither. The
 * stretches on a wall of the shape are left out, so each that is left lies wholly inside or wholly
 * outside, and its middle says which.
 */
function sidesOf(wall: DrawnWall, shape: DrawnShape): number {
  if (isBeyond(wall, shape)) return 2;
  return clearOf(wall.from, wall.to, shape).reduce(
    (sides, middle) => sides | (holdsPoint(shape, middle) ? 1 : 2),
    0,
  );
}

/** The same of all the walls of `one`. */
function strays(one: DrawnShape, other: DrawnShape) {
  let sides = 0;
  for (const wall of one.walls) {
    sides |= sidesOf(wall, other);
    if (sides === 3) break;
  }
  return { inside: (sides & 1) !== 0, outside: (sides & 2) !== 0 };
}

/** The points of a shape's ground and of what is round it that `depthsOf` answers. */
interface Depths {
  readonly inside: readonly Xy[];
  readonly outside: readonly Xy[];
}
const depths = new WeakMap<DrawnShape, Depths>();

/**
 * At least one point of every wide part of a shape, just further than the rounding from all its
 * walls, and the same of the ground round it with its holes. A neck, a strip or a slit that is
 * narrower than two roundings is no part, and what it joins are parts of their own. Each part has
 * walls or corners round it at that distance, so a line along both sides of every wall, and a point
 * on both sides of every corner, meets them all.
 */
function depthsOf(shape: DrawnShape): Depths {
  const known = depths.get(shape);
  if (known !== undefined) return known;
  const [inside, outside]: [Xy[], Xy[]] = [[], []];
  const beside = (a: Xy, b: Xy, x: number, y: number) => {
    for (const off of [JUST_CLEAR_M, -JUST_CLEAR_M]) {
      const by = ({ x: east, y: north }: Xy) => ({ x: east + x * off, y: north + y * off });
      for (const point of clearOf(by(a), by(b), shape)) {
        (holdsPoint(shape, point) ? inside : outside).push(point);
      }
    }
  };
  for (const ring of shape.rings) {
    const walls = ring.slice(1).flatMap((to, n) => {
      const from = item(ring, n);
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      return length === 0
        ? []
        : [{ from, to, x: (from.y - to.y) / length, y: (to.x - from.x) / length }];
    });
    walls.forEach((wall, n) => {
      beside(wall.from, wall.to, wall.x, wall.y);
      const next = item(walls, (n + 1) % walls.length);
      const [x, y] = [wall.x + next.x, wall.y + next.y];
      const length = Math.hypot(x, y);
      if (length > 0) beside(wall.to, wall.to, x / length, y / length);
    });
  }
  const answer = { inside, outside };
  depths.set(shape, answer);
  return answer;
}

/** How two outlines lie to one another. */
export interface WayfindingParts {
  /** Ground that is in both. */
  readonly shared: boolean;
  /** Ground of the first that is not in the second, and of the second that is not in the first. */
  readonly alone: boolean;
  readonly rest: boolean;
}

/**
 * How `one` lies to `other`. Ground counts by its depth: they share some when a point of each lies
 * further than the rounding inside the other, and one has some of its own when a point of it is
 * further than that from the other, and one further than that inside it is not in the other. So
 * what is narrower than two roundings counts as a wall, and never for ground.
 *
 * They cut across each other with all three parts, one is inside the other with two, and with
 * `shared` alone they are the same. The answer is the same from any corner the rings begin at, and
 * either way round.
 */
export function partsOf(one: DrawnShape, other: DrawnShape): WayfindingParts {
  const [mine, theirs] = [strays(one, other), strays(other, one)];
  // Where no wall of the other goes through a wide part, one point of it answers for all of it.
  const deep = (through: boolean, shape: DrawnShape, by: DrawnShape, inside: boolean) =>
    through || depthsOf(shape).inside.some((point) => holdsPoint(by, point) === inside);
  return {
    shared: deep(theirs.inside, one, other, true) && deep(mine.inside, other, one, true),
    alone: goesOut(mine.outside, one, other) && deep(theirs.inside, one, other, false),
    rest: goesOut(theirs.outside, other, one) && deep(mine.inside, other, one, false),
  };
}

/** Whether a point of `one` is further than the rounding from `other`: by a wall, or all round. */
const goesOut = (byWall: boolean, one: DrawnShape, other: DrawnShape): boolean =>
  byWall || depthsOf(other).outside.some((point) => holdsPoint(one, point));

/**
 * What of `one` leaves `floor`, or null when it stays on it: the walls that do, by their number (0
 * ends at the second corner), or none where a part cut out of the floor is inside it. However narrow
 * it is, unlike between two rooms.
 */
export function wallsLeaving(one: DrawnShape, floor: DrawnShape): readonly number[] | null {
  const walls = one.walls.flatMap((wall, n) => (sidesOf(wall, floor) > 1 ? [n] : []));
  return goesOut(walls.length > 0, one, floor) ? walls : null;
}

/** A rectangle with walls to the north, east, south and west, in degrees. */
export interface WayfindingRectangle {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

/** The closed ring of the rectangle with these two opposite corners, from its south-west one. */
export function rectangleRing(
  one: DeepReadonly<WayfindingCoordinate>,
  other: DeepReadonly<WayfindingCoordinate>,
): WayfindingCoordinate[] {
  const [west, east] = [Math.min(one[0], other[0]), Math.max(one[0], other[0])];
  const [south, north] = [Math.min(one[1], other[1]), Math.max(one[1], other[1])];
  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
}

/**
 * The rectangle a closed ring is, or null: four corners, each at one of the box round them and the
 * next at the one beside it, from any corner and either way round.
 */
export function rectangleOf(ring: Ring): WayfindingRectangle | null {
  if (ring.length !== 5) return null;
  const its = ring.slice(0, 4);
  const [lons, lats] = [its.map(([lon]) => lon), its.map(([, lat]) => lat)];
  const [west, east] = [Math.min(...lons), Math.max(...lons)];
  const [south, north] = [Math.min(...lats), Math.max(...lats)];
  const corners = rectangleRing([west, south], [east, north]).slice(0, 4);
  const taken = its.map((corner) =>
    corners.findIndex((at) => distanceBetweenM(corner, at) <= WAYFINDING_SAME_M),
  );
  const round = [1, 3].some((step) =>
    taken.every((at, n) => at !== -1 && item(taken, (n + 1) % 4) === (at + step) % 4),
  );
  return round ? { west, south, east, north } : null;
}
