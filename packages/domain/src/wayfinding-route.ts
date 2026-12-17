import type { WayfindingCoordinate, WayfindingPlace } from '@tinnox/contracts';
import type { WayfindingEdge, WayfindingGraph, WayfindingLink } from './wayfinding-graph.ts';
import {
  distanceM,
  interpolate,
  item,
  localFrame,
  nearestOnSegment,
  toMetres,
  type LocalFrame,
  type WayfindingLonLat,
  type Xy,
} from './wayfinding-metres.ts';

// The route finder. It runs on the driver's phone, so the position never leaves it: the graph
// is built once from the map, and each route is worked out locally.
//
// Each end of a route is put on the nearest point of any road. That point becomes a temporary
// node that splits its road in two; both pieces keep the road's one-way direction. The search
// does not rebuild the graph for this: it starts with the costs of the pieces that lead from
// the start to the ends of its road, and finishes with the pieces that lead to the destination.

/** The distances the route finder and the page decide by, in metres. */
export const WAYFINDING_ROUTING = Object.freeze({
  /** A position further than this from every road (or than its own accuracy, if larger) is off the map. */
  offMapM: 30,
  /**
   * The page says "arrived" within this distance of the destination's road point or of the place,
   * when the route by road from the position is no longer than this either.
   */
  arrivedM: 20,
  /**
   * The most a position's own accuracy may widen `offMapM`. The checker refuses a place further
   * than 50 m from every road (`WAYFINDING_CHECKS.placeFaultM`), and the page never routes from
   * a fix rougher than 50 m: a position further than this from every road is not on these roads,
   * whatever accuracy it claims (an accuracy of 1e9 m would otherwise route from another city).
   */
  maxAccuracyAllowanceM: 50,
});

/** Where the phone is. `accuracyM` is the radius the device reports (GeolocationCoordinates.accuracy). */
export interface WayfindingPosition {
  readonly lon: number;
  readonly lat: number;
  readonly accuracyM?: number | undefined;
}

export interface FindRouteOptions {
  /** Instead of `WAYFINDING_ROUTING.offMapM`. */
  readonly offMapM?: number | undefined;
}

export type WayfindingRouteResult =
  | {
      readonly kind: 'route';
      /**
       * `[lon, lat]` from the start's point on the road, along road vertices, to the
       * destination's point on the road. Always at least two; two equal ones when the route has
       * no length.
       */
      readonly coordinates: WayfindingCoordinate[];
      /** The length of `coordinates` along the roads, in metres. */
      readonly lengthM: number;
      /** How far the start is from its point on the road. */
      readonly startOffRoadM: number;
      /** How far the destination is from its point on the road. */
      readonly destinationOffRoadM: number;
      /**
       * The lowest `max_height_m` of the roads the route uses, any part of them; null when none
       * of them has one. Routing does not read it: it is told to the driver.
       */
      readonly lowestClearanceM: number | null;
    }
  /** The roads do not lead from the start to the destination (one-way roads counted). */
  | { readonly kind: 'no_route' }
  /** The position is too far from every road to be on this map. */
  | { readonly kind: 'off_map'; readonly nearestRoadM: number };

/** The point of the road network nearest to somewhere. */
export interface WayfindingRoadPoint {
  readonly lon: number;
  readonly lat: number;
  /** How far the asked point is from this one. */
  readonly distanceM: number;
  /** The edge the point is on, and how far along it from its `from` node. */
  readonly edge: number;
  readonly alongM: number;
  /** The node, when the point is exactly an end of its edge. */
  readonly node: number | null;
}

/** A road point with what the search needs to cut its edge there. */
interface Snap extends WayfindingRoadPoint {
  /** The point lies between vertex `segment` and the next one of its edge. */
  readonly segment: number;
  readonly point: WayfindingCoordinate;
  readonly xy: Xy;
}

/** Tries every segment of every road: at most 5,000, a few microseconds each. */
function snap(graph: WayfindingGraph, frame: LocalFrame, at: WayfindingLonLat): Snap | null {
  const here = toMetres(frame, at.lon, at.lat);
  let best: { edge: number; segment: number; t: number; distance: number } | null = null;
  for (const [edge, { xy }] of graph.edges.entries()) {
    for (let segment = 0; segment + 1 < xy.length; segment += 1) {
      const hit = nearestOnSegment(here, item(xy, segment), item(xy, segment + 1));
      if (best === null || hit.distance < best.distance) {
        best = { edge, segment, t: hit.t, distance: hit.distance };
      }
    }
  }
  if (best === null) return null;
  const { coordinates, xy, alongM, from, to } = item(graph.edges, best.edge);
  const [a, b] = [item(xy, best.segment), item(xy, best.segment + 1)];
  const [startM, endM] = [item(alongM, best.segment), item(alongM, best.segment + 1)];
  const point = interpolate(
    item(coordinates, best.segment),
    item(coordinates, best.segment + 1),
    best.t,
  );
  const atStart = best.segment === 0 && best.t === 0;
  const atEnd = best.segment === xy.length - 2 && best.t === 1;
  return {
    lon: point[0],
    lat: point[1],
    distanceM: best.distance,
    edge: best.edge,
    alongM: best.t === 1 ? endM : startM + best.t * (endM - startM),
    node: atStart ? from : atEnd ? to : null,
    segment: best.segment,
    point,
    xy: { x: a.x + best.t * (b.x - a.x), y: a.y + best.t * (b.y - a.y) },
  };
}

function isFinitePoint(at: WayfindingLonLat): boolean {
  return Number.isFinite(at.lon) && Number.isFinite(at.lat);
}

/**
 * The nearest point on any road, measured in metres; null when the graph has no roads or the
 * point is not a pair of finite numbers.
 */
export function nearestRoadPoint(
  graph: WayfindingGraph,
  at: WayfindingLonLat,
): WayfindingRoadPoint | null {
  if (!isFinitePoint(at)) return null;
  const found = snap(graph, localFrame(graph.origin), at);
  if (found === null) return null;
  const { lon, lat, distanceM: distance, edge, alongM, node } = found;
  return { lon, lat, distanceM: distance, edge, alongM, node };
}

function placeAt(place: WayfindingPlace): WayfindingLonLat {
  return { lon: place.geometry.coordinates[0], lat: place.geometry.coordinates[1] };
}

/** A point on an edge, as the cutting needs it. */
interface Cut {
  readonly segment: number;
  readonly point: WayfindingCoordinate;
}

/** The stretch of an edge from `a` to `b`, in the drawn direction; `a` must not lie after `b`. */
function stretch(edge: WayfindingEdge, a: Cut, b: Cut): WayfindingCoordinate[] {
  return [a.point, ...edge.coordinates.slice(a.segment + 1, b.segment + 1), b.point];
}

function startOf(edge: WayfindingEdge): Cut {
  return { segment: 0, point: item(edge.coordinates, 0) };
}

function endOf(edge: WayfindingEdge): Cut {
  const last = edge.coordinates.length - 1;
  return { segment: last - 1, point: item(edge.coordinates, last) };
}

/** How the search first reached a node. */
type Reached =
  /** The start is this node. */
  | { readonly by: 'start' }
  /** Along the start's own road from the start: forward to its `to` node, or back to its `from` node. */
  | { readonly by: 'start-piece'; readonly forward: boolean }
  | { readonly by: 'link'; readonly from: number; readonly link: WayfindingLink };

/** How the route ends. */
type Ending =
  /** Both ends are on one road and the route stays on it. */
  | { readonly by: 'direct' }
  /** The destination is this node. */
  | { readonly by: 'node'; readonly node: number }
  /** From this node along the destination's road: forward from its `from` node, or back from its `to` node. */
  | { readonly by: 'end-piece'; readonly node: number; readonly forward: boolean };

/**
 * Finds the shortest route by road from `from` (a position or a place) to the place `to`.
 *
 * Each end is put on the nearest point of any road, which splits that road in two pieces that
 * keep its one-way direction. An end that lands exactly on a junction is that junction. When
 * both ends are on the same road: with the destination ahead in the drawn direction, or on a
 * two-way road, the route may stay on the road; on a one-way road with the destination behind,
 * it must leave the road and come round through the network, or there is no route.
 *
 * `off_map` is for a position only: further from every road than
 * `max(min(accuracyM ?? 0, maxAccuracyAllowanceM), options.offMapM ?? 30)` metres, or not a
 * pair of finite numbers. `max_height_m` does not change the route; the lowest one on it is
 * returned as `lowestClearanceM`.
 */
export function findRoute(
  graph: WayfindingGraph,
  from: WayfindingPosition | WayfindingPlace,
  to: WayfindingPlace,
  options: FindRouteOptions = {},
): WayfindingRouteResult {
  const frame = localFrame(graph.origin);
  if (!('type' in from) && !isFinitePoint(from)) {
    return { kind: 'off_map', nearestRoadM: Number.POSITIVE_INFINITY };
  }
  const start = snap(graph, frame, 'type' in from ? placeAt(from) : from);
  const end = snap(graph, frame, placeAt(to));
  if (start === null || end === null) return { kind: 'no_route' };
  if (!('type' in from)) {
    const accuracy = from.accuracyM ?? 0;
    const allowed = Math.max(
      Number.isFinite(accuracy) ? Math.min(accuracy, WAYFINDING_ROUTING.maxAccuracyAllowanceM) : 0,
      options.offMapM ?? WAYFINDING_ROUTING.offMapM,
    );
    if (start.distanceM > allowed) return { kind: 'off_map', nearestRoadM: start.distanceM };
  }
  const startEdge = item(graph.edges, start.edge);
  const endEdge = item(graph.edges, end.edge);

  // Dijkstra over the nodes, by scanning for the nearest unsettled one: at most 1,000 nodes.
  const cost = graph.nodes.map(() => Infinity);
  const reached: (Reached | null)[] = graph.nodes.map(() => null);
  const settled = graph.nodes.map(() => false);
  const offer = (node: number, value: number, how: Reached) => {
    if (value < item(cost, node)) {
      cost[node] = value;
      reached[node] = how;
    }
  };
  if (start.node !== null) offer(start.node, 0, { by: 'start' });
  else {
    offer(startEdge.to, startEdge.lengthM - start.alongM, { by: 'start-piece', forward: true });
    if (!startEdge.oneway)
      offer(startEdge.from, start.alongM, { by: 'start-piece', forward: false });
  }
  for (;;) {
    let nearest = -1;
    for (const [node, value] of cost.entries()) {
      if (!item(settled, node) && value < (cost[nearest] ?? Infinity)) nearest = node;
    }
    if (nearest === -1) break;
    settled[nearest] = true;
    for (const link of item(graph.links, nearest)) {
      const along = item(cost, nearest) + item(graph.edges, link.edge).lengthM;
      offer(link.to, along, { by: 'link', from: nearest, link });
    }
  }

  // The ways the route may end, the one that stays on the road first: it wins a tie.
  const endings: { lengthM: number; how: Ending }[] = [];
  if (start.node === null && end.node === null && start.edge === end.edge) {
    const ahead = end.alongM - start.alongM;
    if (ahead >= 0 || !startEdge.oneway) {
      endings.push({ lengthM: Math.abs(ahead), how: { by: 'direct' } });
    }
  }
  if (end.node !== null) {
    endings.push({ lengthM: item(cost, end.node), how: { by: 'node', node: end.node } });
  } else {
    endings.push({
      lengthM: item(cost, endEdge.from) + end.alongM,
      how: { by: 'end-piece', node: endEdge.from, forward: true },
    });
    if (!endEdge.oneway) {
      endings.push({
        lengthM: item(cost, endEdge.to) + endEdge.lengthM - end.alongM,
        how: { by: 'end-piece', node: endEdge.to, forward: false },
      });
    }
  }
  const best = endings.reduce((a, b) => (b.lengthM < a.lengthM ? b : a));
  if (best.lengthM === Infinity) return { kind: 'no_route' };
  const chosen = best.how;

  // The pieces of the route, gathered from the destination back to the start, and the roads
  // they are on.
  const pieces: WayfindingCoordinate[][] = [];
  const used = new Set<number>();
  if (chosen.by === 'direct') {
    used.add(start.edge);
    pieces.push(
      end.alongM >= start.alongM
        ? stretch(startEdge, start, end)
        : stretch(startEdge, end, start).reverse(),
    );
  } else {
    if (chosen.by === 'end-piece') {
      used.add(end.edge);
      pieces.push(
        chosen.forward
          ? stretch(endEdge, startOf(endEdge), end)
          : stretch(endEdge, end, endOf(endEdge)).reverse(),
      );
    }
    let node = chosen.node;
    for (;;) {
      const how = item(reached, node);
      if (how === null) throw new Error('unreachable: a costed node was never reached');
      if (how.by === 'start') break;
      if (how.by === 'start-piece') {
        used.add(start.edge);
        pieces.push(
          how.forward
            ? stretch(startEdge, start, endOf(startEdge))
            : stretch(startEdge, startOf(startEdge), start).reverse(),
        );
        break;
      }
      used.add(how.link.edge);
      const along = item(graph.edges, how.link.edge).coordinates;
      pieces.push(how.link.forward ? [...along] : [...along].reverse());
      node = how.from;
    }
  }

  const coordinates: WayfindingCoordinate[] = [];
  for (const point of [start.point, ...pieces.reverse().flat(), end.point]) {
    const last = coordinates[coordinates.length - 1];
    if (last === undefined || last[0] !== point[0] || last[1] !== point[1]) {
      coordinates.push([point[0], point[1]]);
    }
  }
  if (coordinates.length === 1) coordinates.push([end.point[0], end.point[1]]);
  let lowestClearanceM: number | null = null;
  for (const edge of used) {
    const height = item(graph.edges, edge).maxHeightM;
    if (height !== null && (lowestClearanceM === null || height < lowestClearanceM)) {
      lowestClearanceM = height;
    }
  }
  return {
    kind: 'route',
    coordinates,
    lengthM: best.lengthM,
    startOffRoadM: start.distanceM,
    destinationOffRoadM: end.distanceM,
    lowestClearanceM,
  };
}

/**
 * For the arrival test: how far `position` is from the destination's point on the road
 * (where the route ends) and from the place itself, in metres. The page says "arrived" when
 * either is within `WAYFINDING_ROUTING.arrivedM`.
 */
export function distanceToDestination(
  graph: WayfindingGraph,
  position: WayfindingLonLat,
  to: WayfindingPlace,
): { roadPointM: number; placeM: number } {
  const frame = localFrame(graph.origin);
  const here = toMetres(frame, position.lon, position.lat);
  const place = placeAt(to);
  const placeM = distanceM(here, toMetres(frame, place.lon, place.lat));
  const road = snap(graph, frame, place);
  return { roadPointM: road === null ? placeM : distanceM(here, road.xy), placeM };
}
