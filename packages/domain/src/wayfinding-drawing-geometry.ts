import type { WayfindingCoordinate } from '@tinnox/contracts';
import type { DeepReadonly } from './wayfinding-checked.ts';
import {
  distanceBetweenM,
  inPolygon,
  item,
  nearestOnSegment,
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

/** An outline in metres, once as points and once as `inPolygon` reads it, with its bounds. */
export interface DrawnShape {
  readonly rings: readonly (readonly Xy[])[];
  readonly polygon: readonly (readonly WayfindingCoordinate[])[];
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
  return { rings, polygon, west, south, east, north };
}

const holdsPoint = ({ polygon }: DrawnShape, { x, y }: Xy): boolean => inPolygon([x, y], polygon);

/**
 * The walls of `one` that go further than the rounding into `other`, and those that go further than
 * that out of it. The stretches near a wall of `other` are left out, so each that is left lies
 * wholly inside or wholly outside, and its middle says which.
 */
function strays(one: DrawnShape, other: DrawnShape) {
  const [inside, outside] = [new Set<number>(), new Set<number>()];
  let wall = -1;
  for (const ring of one.rings) {
    for (let n = 0; n + 1 < ring.length; n += 1) {
      wall += 1;
      const [a, b] = [item(ring, n), item(ring, n + 1)];
      const near: [number, number][] = [];
      for (const its of other.rings) {
        for (let m = 0; m + 1 < its.length; m += 1) {
          const [c, d] = [item(its, m), item(its, m + 1)];
          if (
            Math.min(a.x, b.x) - Math.max(c.x, d.x) > WAYFINDING_SAME_M ||
            Math.min(c.x, d.x) - Math.max(a.x, b.x) > WAYFINDING_SAME_M ||
            Math.min(a.y, b.y) - Math.max(c.y, d.y) > WAYFINDING_SAME_M ||
            Math.min(c.y, d.y) - Math.max(a.y, b.y) > WAYFINDING_SAME_M
          ) {
            continue;
          }
          const stretch = stretchBeside(a, b, c, d);
          if (stretch !== null) near.push(stretch);
        }
      }
      near.sort(([from], [to]) => from - to);
      near.push([1, 1]);
      let done = 0;
      for (const [from, to] of near) {
        if (from > done + 1e-9) {
          const t = (done + from) / 2;
          const middle = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
          (holdsPoint(other, middle) ? inside : outside).add(wall);
        }
        done = Math.max(done, to);
      }
    }
  }
  return { inside, outside };
}

/** A point inside the outline that is on none of its walls, or null where it is that thin. */
function innerPoint(shape: DrawnShape): Xy | null {
  for (const ring of shape.rings) {
    for (let n = 0; n + 1 < ring.length; n += 1) {
      const [a, b] = [item(ring, n), item(ring, n + 1)];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length === 0) continue;
      for (const off of [2 * WAYFINDING_SAME_M, -2 * WAYFINDING_SAME_M]) {
        const point = {
          x: (a.x + b.x) / 2 - ((b.y - a.y) / length) * off,
          y: (a.y + b.y) / 2 + ((b.x - a.x) / length) * off,
        };
        const clear = shape.rings.every((its) =>
          its.every(
            (corner, m) =>
              m === 0 ||
              nearestOnSegment(point, item(its, m - 1), corner).distance > WAYFINDING_SAME_M,
          ),
        );
        if (clear && holdsPoint(shape, point)) return point;
      }
    }
  }
  return null;
}

/** Whether a point well inside `one` is outside `other`. */
function isApart(one: DrawnShape, other: DrawnShape): boolean {
  const point = innerPoint(one);
  return point !== null && !holdsPoint(other, point);
}

/** What two outlines have together and apart, each more than the rounding deep. */
export interface WayfindingParts {
  /** Ground that is in both. */
  readonly shared: boolean;
  /** Ground of the first that is not in the second, and of the second that is not in the first. */
  readonly alone: boolean;
  readonly rest: boolean;
  /** The walls of the first that leave the second, by their number: 0 ends at its second corner. */
  readonly walls: readonly number[];
}

/**
 * How `one` lies to `other`. They cut across each other with all three parts, one is inside the
 * other with two, and with `shared` alone they are the same. The answer is the same from any corner
 * the rings begin at, and either way round.
 */
export function partsOf(one: DrawnShape, other: DrawnShape): WayfindingParts {
  const [mine, theirs] = [strays(one, other), strays(other, one)];
  // A wall inside the other outline has ground of both on one side, and of that one on both.
  let shared = mine.inside.size > 0 || theirs.inside.size > 0;
  let alone = mine.outside.size > 0 || theirs.inside.size > 0;
  if (!shared) {
    // No wall parts either of them, so any point of the first says where all of it is.
    const point = innerPoint(one);
    shared = point !== null && holdsPoint(other, point);
    alone ||= !shared;
  }
  let rest = theirs.outside.size > 0 || mine.inside.size > 0 || !shared;
  // All its walls may be near those of a hole of the other: then it lies over the hole.
  alone ||= isApart(one, other);
  rest ||= isApart(other, one);
  return { shared, alone, rest, walls: [...mine.outside] };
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
