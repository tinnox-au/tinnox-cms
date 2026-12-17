import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  WayfindingMapSchema,
  type WayfindingCoordinate,
  type WayfindingMap,
} from '@tinnox/contracts';
import { buildWayfindingGraph, type WayfindingGraph } from './wayfinding-graph.ts';
import { checkWayfindingImport } from './wayfinding-import.ts';
import { item } from './wayfinding-metres.ts';
import { findRoute } from './wayfinding-route.ts';
import {
  at,
  lengthOf,
  mapOf,
  metresBetween,
  METRES_PER_LAT,
  METRES_PER_LON,
  place,
  road,
} from './wayfinding.test-support.ts';

// Every run draws a fresh seed (D11), and a failure prints the seed and the shrunk
// counterexample. A counterexample is committed below as a plain example test with its fix,
// never as a seed or path.
//
// The generator: three to six junctions on a circle of radius 100 m around the fixture's origin,
// so no road passes through a junction that is not one of its ends, and one to nine roads
// between them, any of them one-way, two of them between the same junctions if it so falls.
// Each road bends once, at the middle of its chord, pushed aside by an amount of its own (road n
// by 3.5 m times n - 4), so that two roads between the same junctions keep apart and no two
// bends come within the snap distance. Each end of the route is a junction or a point part of
// the way along a road. The self-check below holds the generator to maps the checker accepts.
//
// The reference takes each end of the route from the generator (the junction, or the fraction
// of its road's length), never from the code under test.

/** An end of a route: `fraction` of the way along road `road` (0 and 1 are its junctions). */
interface RouteEnd {
  readonly road: number;
  readonly fraction: number;
}

interface RouteCase {
  readonly junctions: number;
  readonly roads: readonly { from: number; to: number; oneway: boolean }[];
  readonly start: RouteEnd;
  readonly finish: RouteEnd;
}

const routeCaseArb: fc.Arbitrary<RouteCase> = fc.integer({ min: 3, max: 6 }).chain((junctions) => {
  const roadArb = fc
    .record({
      from: fc.nat({ max: junctions - 1 }),
      to: fc.nat({ max: junctions - 1 }),
      oneway: fc.boolean(),
    })
    .filter(({ from, to }) => from !== to);
  return fc.array(roadArb, { minLength: 1, maxLength: 9 }).chain((roads) => {
    const endArb = fc.record({
      road: fc.nat({ max: roads.length - 1 }),
      fraction: fc.oneof(
        fc.constant(0),
        fc.constant(1),
        fc.double({ min: 0.05, max: 0.95, noNaN: true }),
      ),
    });
    return fc.record({
      junctions: fc.constant(junctions),
      roads: fc.constant(roads),
      start: endArb,
      finish: endArb,
    });
  });
});

/** Junction `n` in metres east and north of the fixture's origin. */
function junctionXy(c: RouteCase, n: number): readonly [number, number] {
  const angle = (2 * Math.PI * n) / c.junctions;
  return [100 * Math.cos(angle), 100 * Math.sin(angle)];
}

function junctionAt(c: RouteCase, n: number): WayfindingCoordinate {
  return at(...junctionXy(c, n));
}

/** The vertices of road `n` in metres, in its drawn order: a junction, the bend, a junction. */
function roadXy(c: RouteCase, n: number): (readonly [number, number])[] {
  const along = c.roads[n];
  if (along === undefined) throw new Error('unreachable');
  // The bend is pushed aside the same way for both directions of a pair of junctions.
  const [low, high] = [Math.min(along.from, along.to), Math.max(along.from, along.to)];
  const [a, b] = [junctionXy(c, low), junctionXy(c, high)];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const aside = 3.5 * ((n % 9) - 4);
  const bend = [
    (a[0] + b[0]) / 2 - ((b[1] - a[1]) / length) * aside,
    (a[1] + b[1]) / 2 + ((b[0] - a[0]) / length) * aside,
  ] as const;
  return [junctionXy(c, along.from), bend, junctionXy(c, along.to)];
}

function roadAt(c: RouteCase, n: number): WayfindingCoordinate[] {
  return roadXy(c, n).map(([x, y]) => at(x, y));
}

/** The point `fraction` of the way along road `end.road`, by length, to 7 decimals. */
function endAt(c: RouteCase, end: RouteEnd): WayfindingCoordinate {
  const points = roadAt(c, end.road);
  if (end.fraction === 0) return item(points, 0);
  if (end.fraction === 1) return item(points, points.length - 1);
  let left = end.fraction * lengthOf(points);
  for (const [n, b] of points.slice(1).entries()) {
    const a = item(points, n);
    const step = metresBetween(a, b);
    if (left <= step) {
      const t = left / step;
      const round = (value: number) => Math.round(value * 1e7) / 1e7;
      return [round(a[0] + t * (b[0] - a[0])), round(a[1] + t * (b[1] - a[1]))];
    }
    left -= step;
  }
  return item(points, points.length - 1);
}

function mapFor(c: RouteCase): WayfindingMap {
  return mapOf(
    c.roads.map(({ oneway }, n) => road(roadAt(c, n), { oneway })),
    [place('Start', 'gate', endAt(c, c.start)), place('Finish', 'dock', endAt(c, c.finish))],
  );
}

/** An end of a route as the reference uses it: a node of the graph, or a cut along an edge. */
type Cut =
  | { readonly node: number }
  | { readonly node: null; readonly edge: number; readonly alongM: number };

/**
 * The generator's end as a cut: its junction's node, or how far along its own road the point
 * lies once rounded to 7 decimals (by the fixture's constants, then in the graph's metres), so
 * that two ends a hair apart keep the order they have on the map.
 */
function cutOf(c: RouteCase, graph: WayfindingGraph, end: RouteEnd): Cut {
  const along = c.roads[end.road];
  if (along === undefined) throw new Error('unreachable');
  if (end.fraction === 0 || end.fraction === 1) {
    const [lon, lat] = junctionAt(c, end.fraction === 0 ? along.from : along.to);
    const node = graph.nodes.findIndex((n) => n.lon === lon && n.lat === lat);
    if (node === -1) throw new Error('a junction is not a node');
    return { node };
  }
  const points = roadAt(c, end.road);
  const here = metres(endAt(c, end));
  let best = { distance: Infinity, alongM: 0 };
  let before = 0;
  for (const [n, b] of points.slice(1).entries()) {
    const [p, q] = [metres(item(points, n)), metres(b)];
    const step = Math.hypot(q.x - p.x, q.y - p.y);
    const t = Math.min(
      1,
      Math.max(0, ((here.x - p.x) * (q.x - p.x) + (here.y - p.y) * (q.y - p.y)) / step ** 2),
    );
    const distance = Math.hypot(here.x - p.x - t * (q.x - p.x), here.y - p.y - t * (q.y - p.y));
    if (distance < best.distance) best = { distance, alongM: before + t * step };
    before += step;
  }
  const edge = item(graph.edges, end.road);
  return { node: null, edge: end.road, alongM: (best.alongM / before) * edge.lengthM };
}

/**
 * The shortest distance from the start to the finish, worked out the long way: the graph is
 * rebuilt with each end as a real node that splits its road into pieces, which keep the road's
 * direction, and every pair of nodes is compared (Floyd-Warshall). Infinity when there is no way.
 */
function shortestByBruteForce(graph: WayfindingGraph, start: Cut, finish: Cut): number {
  const size = graph.nodes.length + 2;
  const startId = start.node ?? size - 2;
  const finishId = finish.node ?? size - 1;
  const best = Array.from({ length: size }, (_, a) =>
    Array.from({ length: size }, (_, b) => (a === b ? 0 : Infinity)),
  );
  const join = (a: number, b: number, metres: number) => {
    const row = best[a];
    if (row !== undefined) row[b] = Math.min(row[b] ?? Infinity, metres);
  };
  graph.edges.forEach((edge, n) => {
    const cuts = [
      { id: startId, cut: start },
      { id: finishId, cut: finish },
    ]
      .flatMap(({ id, cut }) =>
        cut.node === null && cut.edge === n ? [{ id, alongM: cut.alongM }] : [],
      )
      .sort((a, b) => a.alongM - b.alongM);
    const chain = [{ id: edge.from, alongM: 0 }, ...cuts, { id: edge.to, alongM: edge.lengthM }];
    chain.slice(1).forEach((b, i) => {
      const a = chain[i] ?? b;
      join(a.id, b.id, b.alongM - a.alongM);
      if (!edge.oneway) join(b.id, a.id, b.alongM - a.alongM);
    });
  });
  for (let via = 0; via < size; via += 1) {
    for (let a = 0; a < size; a += 1) {
      for (let b = 0; b < size; b += 1) {
        const through = (best[a]?.[via] ?? Infinity) + (best[via]?.[b] ?? Infinity);
        if (through < (best[a]?.[b] ?? Infinity)) join(a, b, through);
      }
    }
  }
  return best[startId]?.[finishId] ?? Infinity;
}

const metres = (point: WayfindingCoordinate) => ({
  x: (point[0] - 135) * METRES_PER_LON,
  y: (point[1] + 30) * METRES_PER_LAT,
});

/** True when the step from `p` to `q` lies on the straight segment `a`-`b` and, if `oneway`, runs from `a` towards `b`. */
function stepAllowed(
  p: WayfindingCoordinate,
  q: WayfindingCoordinate,
  a: WayfindingCoordinate,
  b: WayfindingCoordinate,
  oneway: boolean,
): boolean {
  const [from, to, here, there] = [metres(a), metres(b), metres(p), metres(q)];
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const [ux, uy] = [(to.x - from.x) / length, (to.y - from.y) / length];
  const onRoad = (point: { x: number; y: number }) => {
    const along = (point.x - from.x) * ux + (point.y - from.y) * uy;
    const across = (point.x - from.x) * uy - (point.y - from.y) * ux;
    return Math.abs(across) < 0.02 && along > -0.02 && along < length + 0.02;
  };
  const forward = (there.x - here.x) * ux + (there.y - here.y) * uy > 0;
  return onRoad(here) && onRoad(there) && (forward || !oneway);
}

describe('findRoute: properties', () => {
  it('self-check: the generator draws maps the contract and the checker accept', () => {
    fc.assert(
      fc.property(routeCaseArb, (c) => {
        const map = mapFor(c);
        expect(WayfindingMapSchema.safeParse(map).success).toBe(true);
        const checked = checkWayfindingImport(map);
        expect(checked.faults).toEqual([]);
        expect(checked.map).toEqual(map);
      }),
    );
  });

  it('the route is as long as the shortest way found by brute force, or there is none', () => {
    fc.assert(
      fc.property(routeCaseArb, fc.boolean(), (c, fromPosition) => {
        const map = mapFor(c);
        const graph = buildWayfindingGraph(map);
        const [startPlace, finishPlace] = map.places.features;
        if (startPlace === undefined || finishPlace === undefined) throw new Error('unreachable');
        const [lon, lat] = startPlace.geometry.coordinates;
        const expected = shortestByBruteForce(
          graph,
          cutOf(c, graph, c.start),
          cutOf(c, graph, c.finish),
        );
        const result = findRoute(graph, fromPosition ? { lon, lat } : startPlace, finishPlace);
        if (expected === Infinity) expect(result).toEqual({ kind: 'no_route' });
        else {
          expect(result.kind).toBe('route');
          if (result.kind !== 'route') return;
          // The reference places the ends by the fixture's constants: a few millimetres apart.
          expect(Math.abs(result.lengthM - expected)).toBeLessThan(0.02);
        }
      }),
    );
  });

  it('every step of a route follows a road, and a one-way road in its direction', () => {
    fc.assert(
      fc.property(routeCaseArb, (c) => {
        const map = mapFor(c);
        const [startPlace, finishPlace] = map.places.features;
        if (startPlace === undefined || finishPlace === undefined) throw new Error('unreachable');
        const result = findRoute(buildWayfindingGraph(map), startPlace, finishPlace);
        if (result.kind !== 'route') return;
        let walked = 0;
        result.coordinates.slice(1).forEach((q, n) => {
          const p = result.coordinates[n] ?? q;
          const step = Math.hypot(metres(q).x - metres(p).x, metres(q).y - metres(p).y);
          walked += step;
          // A route of no length repeats its one coordinate; any other step must be on a road.
          if (step === 0) return;
          const allowed = c.roads.some(({ oneway }, road) => {
            const points = roadAt(c, road);
            return points.slice(1).some((b, n) => stepAllowed(p, q, item(points, n), b, oneway));
          });
          expect(allowed, `the step from ${p.join()} to ${q.join()}`).toBe(true);
        });
        expect(Math.abs(walked - result.lengthM)).toBeLessThan(0.05);
      }),
    );
  });
});
