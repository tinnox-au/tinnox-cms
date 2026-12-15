import {
  wayfindingRefKey,
  type WayfindingConnectorKind,
  type WayfindingCoordinate,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import {
  WayfindingGraphV2,
  type WayfindingEdgeV2,
  type WayfindingHopV2,
  type WayfindingLinkV2,
} from './wayfinding-graph-v2.ts';
import {
  distanceM,
  interpolate,
  item,
  localFrame,
  nearestOnSegment,
  toMetres,
  type Xy,
} from './wayfinding-metres.ts';

// The format 2 route finder: across levels, for a person on foot, a person who needs a
// step-free way, or a vehicle of a given height, around closed paths and connectors.
//
// A wrong route is a safety fault (plan threat T28): a truck under a low bridge, a wheelchair
// sent to stairs, a visitor sent in through an exit. So every rule of whom a path or connector
// admits is one function each below (`pathAdmits`, `pathAdmitsBackward`, `hopAdmits`), read by
// the search and by nothing else, and the tests compare every route with a separate reference.
//
// The search is Dijkstra's algorithm with an A* estimate (the straight distance to the
// destination at the profile's pace, which no path and no connector can beat, so the first route
// found is the quickest), over the graph's nodes plus two of its own: the start and the
// destination. Each of those is a point on a path, which it splits in two as stage 1A did; the
// pieces keep the path's direction rules. Costs are seconds (`WAYFINDING_V2_COSTS`).
//
// Deterministic: the same graph and request give the same route. Of two ways that cost exactly
// the same, the one the search reached first is kept, and the search reaches nodes in the order
// of the map's layers, so a tie goes the same way every time.

/** Paces and connector times, in seconds: what a route costs. Chosen for phase 1 (plan 5.4). */
export const WAYFINDING_V2_COSTS = Object.freeze({
  /** Walking pace on paths, metres per second, for both walking profiles. */
  walkMps: 1.2,
  /** A slow site speed for vehicles: 15 km/h. */
  vehicleMps: 15 / 3.6,
  /** A lift: the wait for the car, then each level it travels. One wait however far it goes. */
  liftWaitS: 30,
  liftPerLevelS: 6,
  /** Stairs and an escalator, per level climbed or descended. */
  stairsPerLevelS: 15,
  escalatorPerLevelS: 20,
  /** A travelator between levels, per level. */
  travelatorPerLevelS: 20,
  /** A ramp per level: on foot, and in a vehicle. */
  rampWalkPerLevelS: 30,
  rampVehiclePerLevelS: 15,
  /** An entrance: a door between two buildings' levels, or a building and the ground. */
  entranceS: 5,
});

/** The distances snapping decides by, in metres and degrees. */
export const WAYFINDING_V2_ROUTING = Object.freeze({
  /** A position further than this from every path it may use (or its own accuracy) is off the map. */
  offMapM: 30,
  /** The most a position's own accuracy may widen `offMapM` (as stage 1A). */
  maxAccuracyAllowanceM: 50,
  /**
   * A place is put on the nearest path of its level that the profile may use, when one is
   * within this distance; otherwise the profile cannot reach it.
   */
  placeSnapM: 50,
  /**
   * A moving position is put on the nearest path within reach that may be travelled within this
   * many degrees of its heading, before the nearest path of all: two one-way lanes 6 m apart
   * then keep a driver in their own lane.
   */
  headingToleranceDeg: 45,
});

/** Who the route is for. A vehicle's height is required: a route for a vehicle of unknown height is not given. */
export type WayfindingProfileV2 =
  | { readonly kind: 'walk' }
  | { readonly kind: 'step_free' }
  | { readonly kind: 'vehicle'; readonly heightM: number };

/**
 * An end of a route: a place by its reference (compared by `wayfindingRefKey`), or a position
 * on a level. A position may say which way it is moving (`headingDeg`, clockwise from north, as
 * GeolocationCoordinates.heading) or the path it was on (`onPath`, the index a route's piece
 * gave); either keeps a moving position on its own path rather than the nearest one.
 */
export type WayfindingEndV2 =
  | { readonly kind: 'place'; readonly ref: string }
  | {
      readonly kind: 'position';
      readonly level: string;
      readonly lon: number;
      readonly lat: number;
      readonly accuracyM?: number | null | undefined;
      readonly headingDeg?: number | null | undefined;
      readonly onPath?: number | null | undefined;
    };

/** What is closed now, by reference. A reference the map does not have closes nothing. */
export interface WayfindingClosuresV2 {
  readonly paths?: Iterable<string> | undefined;
  readonly connectors?: Iterable<string> | undefined;
}

export interface WayfindingRouteRequestV2 {
  readonly from: WayfindingEndV2;
  readonly to: WayfindingEndV2;
  readonly profile: WayfindingProfileV2;
  readonly closed?: WayfindingClosuresV2 | undefined;
  /**
   * `public` (the default): hidden levels, places, paths and connectors do not exist for the
   * route, as in the public document. `all`: the organisation's own view, hidden features too.
   */
  readonly audience?: 'public' | 'all' | undefined;
  /** Instead of `WAYFINDING_V2_ROUTING.offMapM`. */
  readonly offMapM?: number | undefined;
}

/** A level as a route names it. */
export interface WayfindingRouteLevelV2 {
  /** The level's index in the levels layer. */
  readonly index: number;
  readonly ref: string;
  readonly name: string;
  readonly shortName: string;
  readonly ordinal: number;
}

/** One stretch of one path, in the order travelled. */
export interface WayfindingRoutePieceV2 {
  /** The path's index in the paths layer: what `onPath` takes. */
  readonly path: number;
  readonly ref: string | null;
  readonly name: string | null;
  /** True when travelled in the path's drawn direction. */
  readonly forward: boolean;
  readonly lengthM: number;
  readonly timeS: number;
  /** From where the piece starts to where it ends, `[lon, lat]`; at least two. */
  readonly coordinates: readonly WayfindingCoordinate[];
}

/** The part of a route on one level, between two changes of level (or an end). */
export interface WayfindingRouteLegV2 {
  readonly level: WayfindingRouteLevelV2;
  /** None when the leg has no length (a change of level straight after another). */
  readonly pieces: readonly WayfindingRoutePieceV2[];
  /** The leg's line: its pieces joined, with no point twice in a row; at least two. */
  readonly coordinates: readonly WayfindingCoordinate[];
  readonly lengthM: number;
  readonly timeS: number;
}

/** A change of level, through one connector. */
export interface WayfindingRouteChangeV2 {
  /** The connector's index in the connectors layer. */
  readonly connector: number;
  readonly ref: string;
  readonly kind: WayfindingConnectorKind;
  readonly name: string | null;
  readonly from: WayfindingRouteLevelV2;
  readonly to: WayfindingRouteLevelV2;
  /** Where it is entered and where it is left. */
  readonly fromPoint: WayfindingCoordinate;
  readonly toPoint: WayfindingCoordinate;
  /** The ordinal of `to` less that of `from`: positive is up. */
  readonly ordinalChange: number;
  /** The straight distance between its two points on the ground, counted in the route's length. */
  readonly lengthM: number;
  readonly timeS: number;
}

/** Where a route starts or ends. */
export interface WayfindingRouteEndInfoV2 {
  readonly level: WayfindingRouteLevelV2;
  /** The point on the path the route starts or ends at. */
  readonly point: WayfindingCoordinate;
  /** How far the asked point (the place or the position) is from `point`. */
  readonly offPathM: number;
  /** The place, when the end was one. */
  readonly place: {
    readonly ref: string;
    readonly name: string;
    readonly kind: WayfindingPlaceKindV2;
    readonly code: string | null;
  } | null;
}

export interface WayfindingRouteV2 {
  readonly kind: 'route';
  readonly profile: WayfindingProfileV2['kind'];
  readonly start: WayfindingRouteEndInfoV2;
  readonly end: WayfindingRouteEndInfoV2;
  /** One more than `changes`: leg n, then change n, then leg n + 1. */
  readonly legs: readonly WayfindingRouteLegV2[];
  readonly changes: readonly WayfindingRouteChangeV2[];
  /** The legs' lengths and the changes' lengths, in metres. */
  readonly lengthM: number;
  /** The legs' and the changes' times, in seconds: what the route was chosen by. */
  readonly timeS: number;
  /**
   * For a vehicle, the lowest `max_height_m` of the paths and connectors it uses, or null when
   * none has one; never lower than the vehicle's height. Null for the walking profiles.
   */
  readonly lowestClearanceM: number | null;
}

/** Why there is no route: a closed list. */
export const WAYFINDING_V2_NO_ROUTE_REASONS = [
  /** A position is not a pair of finite numbers. */
  'invalid_position',
  /** A vehicle's height is not a finite number above 0. */
  'invalid_vehicle_height',
  /** No place has this reference (or it is hidden and the route is public). */
  'unknown_place',
  /** No level has this reference (or it is hidden and the route is public). */
  'unknown_level',
  /** A position is too far from every path of its level that the profile may use. */
  'off_map',
  /** The paths and connectors the profile may use, less those closed, do not join the two ends. */
  'no_route',
] as const;
export type WayfindingNoRouteReasonV2 = (typeof WAYFINDING_V2_NO_ROUTE_REASONS)[number];

export interface WayfindingNoRouteV2 {
  readonly kind: 'none';
  readonly reason: WayfindingNoRouteReasonV2;
  /** Which end the reason is about, when it is about one. */
  readonly end: 'from' | 'to' | null;
  /** For `off_map`, and a place no usable path is near: how far the nearest usable path is. */
  readonly nearestPathM: number | null;
}

export type WayfindingRouteResultV2 = WayfindingRouteV2 | WayfindingNoRouteV2;

/** The time one hop of a connector costs a profile, in seconds. */
export function wayfindingConnectorSecondsV2(
  kind: WayfindingConnectorKind,
  ordinalChange: number,
  horizontalM: number,
  vehicle: boolean,
): number {
  const c = WAYFINDING_V2_COSTS;
  const levels = Math.max(1, Math.abs(ordinalChange));
  const across = horizontalM / (vehicle ? c.vehicleMps : c.walkMps);
  switch (kind) {
    case 'lift':
      return c.liftWaitS + c.liftPerLevelS * levels + across;
    case 'stairs':
      return c.stairsPerLevelS * levels + across;
    case 'escalator':
      return c.escalatorPerLevelS * levels + across;
    case 'travelator':
      return c.travelatorPerLevelS * levels + across;
    case 'ramp':
      return (vehicle ? c.rampVehiclePerLevelS : c.rampWalkPerLevelS) * levels + across;
    case 'entrance':
      return c.entranceS + across;
  }
}

// ---------------------------------------------------------------------------------------------
// Who may use what. Each rule of the contract (wayfinding-v2.ts) is here and only here.

interface Rules {
  readonly profile: WayfindingProfileV2;
  readonly publicOnly: boolean;
  readonly closedEdges: ReadonlySet<number>;
  readonly closedConnectors: ReadonlySet<number>;
  readonly graph: WayfindingGraphV2;
}

/** Whether `modes` admits the profile: a vehicle needs vehicle or both, anyone else walk or both. */
function modesAdmit(modes: WayfindingEdgeV2['modes'], profile: WayfindingProfileV2): boolean {
  return profile.kind === 'vehicle' ? modes !== 'walk' : modes !== 'vehicle';
}

/** A clearance binds vehicles alone, and a vehicle passes under one no lower than itself. */
function clearanceAdmits(maxHeightM: number | null, profile: WayfindingProfileV2): boolean {
  return profile.kind !== 'vehicle' || maxHeightM === null || maxHeightM >= profile.heightM;
}

/** Whether the profile may use a path at all, in its drawn direction. */
function pathAdmits(rules: Rules, edge: number): boolean {
  const path = item(rules.graph.edges, edge);
  return (
    !rules.closedEdges.has(edge) &&
    !(rules.publicOnly && path.audience === 'hidden') &&
    modesAdmit(path.modes, rules.profile) &&
    (rules.profile.kind !== 'step_free' || path.stepFree) &&
    clearanceAdmits(path.maxHeightM, rules.profile)
  );
}

/** Whether the profile may also travel a path it may use against its drawn direction. */
function pathAdmitsBackward(rules: Rules, edge: number): boolean {
  const { oneway } = item(rules.graph.edges, edge);
  if (oneway === 'all') return false;
  return !(oneway === 'vehicles' && rules.profile.kind === 'vehicle');
}

/** Whether the profile may take a hop: the connector's rules, and `direction` for everyone. */
function hopAdmits(rules: Rules, hopId: number): boolean {
  const hop: WayfindingHopV2 = item(rules.graph.hops, hopId);
  const levels = rules.graph.levels;
  const directionOk =
    hop.direction === 'both' ||
    (hop.direction === 'forward' ? hop.toPoint > hop.fromPoint : hop.toPoint < hop.fromPoint);
  return (
    directionOk &&
    !rules.closedConnectors.has(hop.connector) &&
    !(
      rules.publicOnly &&
      (hop.audience === 'hidden' ||
        item(levels, hop.fromLevel).audience === 'hidden' ||
        item(levels, hop.toLevel).audience === 'hidden')
    ) &&
    modesAdmit(hop.modes, rules.profile) &&
    (rules.profile.kind !== 'step_free' || hop.stepFree) &&
    clearanceAdmits(hop.maxHeightM, rules.profile)
  );
}

function paceOf(profile: WayfindingProfileV2): number {
  return profile.kind === 'vehicle' ? WAYFINDING_V2_COSTS.vehicleMps : WAYFINDING_V2_COSTS.walkMps;
}

// ---------------------------------------------------------------------------------------------
// Putting an end on a path.

/** A point on an edge. */
interface Cut {
  /** The point lies between vertex `segment` and the next one. */
  readonly segment: number;
  readonly point: WayfindingCoordinate;
  readonly alongM: number;
}

interface Anchor extends Cut {
  readonly edge: number;
  readonly level: number;
  readonly xy: Xy;
  readonly offPathM: number;
  /** The node, when the point is exactly an end of its edge. */
  readonly node: number | null;
  readonly place: WayfindingRouteEndInfoV2['place'];
}

/** The compass bearing of the step from `a` to `b`, in degrees. */
function bearing(a: Xy, b: Xy): number {
  return ((Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI + 360) % 360;
}

function angleBetween(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

interface Hit {
  readonly edge: number;
  readonly segment: number;
  readonly t: number;
  readonly distance: number;
}

/**
 * The point to start or end at, on a path of `level` the profile may use, within `limitM` of
 * `here`: on `onPath` when that is one of them and within reach; else on the nearest one that may
 * be travelled within `headingToleranceDeg` of `headingDeg`; else on the nearest. Paths are
 * tried in the layer's order and a nearer one replaces a found one only when strictly nearer.
 */
function anchorOn(
  rules: Rules,
  level: number,
  here: Xy,
  limitM: number,
  heading: number | null,
  onPath: number | null,
): { anchor: Omit<Anchor, 'place'> } | { nearestM: number | null } {
  const { graph } = rules;
  let nearest: Hit | null = null;
  let headed: Hit | null = null;
  let own: Hit | null = null;
  for (const edge of item(graph.levels, level).edges) {
    if (!pathAdmits(rules, edge)) continue;
    const { xy } = item(graph.edges, edge);
    const backward = pathAdmitsBackward(rules, edge);
    for (let segment = 0; segment + 1 < xy.length; segment += 1) {
      const [a, b] = [item(xy, segment), item(xy, segment + 1)];
      const { t, distance } = nearestOnSegment(here, a, b);
      const hit = { edge, segment, t, distance };
      if (nearest === null || distance < nearest.distance) nearest = hit;
      if (distance > limitM) continue;
      if (edge === onPath && (own === null || distance < own.distance)) own = hit;
      if (heading !== null) {
        const forwardBearing = bearing(a, b);
        const off = Math.min(
          angleBetween(heading, forwardBearing),
          backward ? angleBetween(heading, forwardBearing + 180) : 180,
        );
        if (
          off <= WAYFINDING_V2_ROUTING.headingToleranceDeg &&
          (headed === null || distance < headed.distance)
        ) {
          headed = hit;
        }
      }
    }
  }
  const chosen = own ?? headed ?? nearest;
  if (chosen === null || chosen.distance > limitM) return { nearestM: nearest?.distance ?? null };
  const path = item(graph.edges, chosen.edge);
  const { coordinates, xy, alongM } = path;
  const [a, b] = [item(xy, chosen.segment), item(xy, chosen.segment + 1)];
  const [startM, endM] = [item(alongM, chosen.segment), item(alongM, chosen.segment + 1)];
  const point = interpolate(
    item(coordinates, chosen.segment),
    item(coordinates, chosen.segment + 1),
    chosen.t,
  );
  const atStart = chosen.segment === 0 && chosen.t === 0;
  const atEnd = chosen.segment === xy.length - 2 && chosen.t === 1;
  return {
    anchor: {
      edge: chosen.edge,
      level,
      segment: chosen.segment,
      point,
      alongM: chosen.t === 1 ? endM : startM + chosen.t * (endM - startM),
      xy: { x: a.x + chosen.t * (b.x - a.x), y: a.y + chosen.t * (b.y - a.y) },
      offPathM: chosen.distance,
      node: atStart ? path.from : atEnd ? path.to : null,
    },
  };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** An end of the request as an anchor, or why it has none. */
function resolveEnd(
  rules: Rules,
  end: WayfindingEndV2,
  side: 'from' | 'to',
  offMapM: number,
): Anchor | WayfindingNoRouteV2 {
  const { graph } = rules;
  const none = (reason: WayfindingNoRouteReasonV2, nearestPathM: number | null = null) =>
    ({ kind: 'none', reason, end: side, nearestPathM }) as const;
  const frame = localFrame(graph.origin);
  if (end.kind === 'place') {
    const index =
      typeof end.ref === 'string' ? graph.placeByKey.get(wayfindingRefKey(end.ref)) : undefined;
    const place = index === undefined ? undefined : item(graph.places, index);
    if (place === undefined || (rules.publicOnly && place.audience === 'hidden')) {
      return none('unknown_place');
    }
    const found = anchorOn(
      rules,
      place.level,
      place.xy,
      WAYFINDING_V2_ROUTING.placeSnapM,
      null,
      null,
    );
    if (!('anchor' in found)) return none('no_route', found.nearestM);
    const { ref, name, kind, code } = place;
    return { ...found.anchor, place: { ref, name, kind, code } };
  }
  const levelIndex =
    typeof end.level === 'string' ? graph.levelByKey.get(wayfindingRefKey(end.level)) : undefined;
  if (
    levelIndex === undefined ||
    (rules.publicOnly && item(graph.levels, levelIndex).audience === 'hidden')
  ) {
    return none('unknown_level');
  }
  if (!isFiniteNumber(end.lon) || !isFiniteNumber(end.lat)) return none('invalid_position');
  const accuracy = isFiniteNumber(end.accuracyM) && end.accuracyM > 0 ? end.accuracyM : 0;
  const limitM = Math.max(Math.min(accuracy, WAYFINDING_V2_ROUTING.maxAccuracyAllowanceM), offMapM);
  const heading = side === 'from' && isFiniteNumber(end.headingDeg) ? end.headingDeg % 360 : null;
  const onPath = side === 'from' && isFiniteNumber(end.onPath) ? end.onPath : null;
  const found = anchorOn(
    rules,
    levelIndex,
    toMetres(frame, end.lon, end.lat),
    limitM,
    heading === null ? null : (heading + 360) % 360,
    onPath,
  );
  if (!('anchor' in found)) return none('off_map', found.nearestM);
  return { ...found.anchor, place: null };
}

// ---------------------------------------------------------------------------------------------
// The search.

/** How the search first reached a node at its lowest cost. */
type Reached =
  | { readonly by: 'start-node' }
  /** Along the start's own path from the start, to its `to` node (forward) or `from` node. */
  | { readonly by: 'start-piece'; readonly forward: boolean }
  | { readonly by: 'link'; readonly from: number; readonly link: WayfindingLinkV2 }
  /** For the destination: both ends on one path, and the route stays on it. */
  | { readonly by: 'direct'; readonly forward: boolean }
  /** For the destination: it is this node. */
  | { readonly by: 'end-node'; readonly node: number }
  /** For the destination: from this node along the destination's path. */
  | { readonly by: 'end-piece'; readonly node: number; readonly forward: boolean };

/** A binary heap of `[priority, node]`, lowest first; equal priorities by the lower node. */
class Heap {
  readonly #items: [number, number][] = [];
  get size(): number {
    return this.#items.length;
  }
  #less(a: number, b: number): boolean {
    const [x, y] = [item(this.#items, a), item(this.#items, b)];
    return x[0] < y[0] || (x[0] === y[0] && x[1] < y[1]);
  }
  #swap(a: number, b: number): void {
    const items = this.#items;
    [items[a], items[b]] = [item(items, b), item(items, a)];
  }
  push(priority: number, node: number): void {
    this.#items.push([priority, node]);
    let at = this.#items.length - 1;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (!this.#less(at, parent)) break;
      this.#swap(at, parent);
      at = parent;
    }
  }
  pop(): [number, number] | undefined {
    const items = this.#items;
    const top = items[0];
    const last = items.pop();
    if (top === undefined || last === undefined || items.length === 0) return top;
    items[0] = last;
    let at = 0;
    for (;;) {
      const [l, r] = [2 * at + 1, 2 * at + 2];
      let least = at;
      if (l < items.length && this.#less(l, least)) least = l;
      if (r < items.length && this.#less(r, least)) least = r;
      if (least === at) return top;
      this.#swap(at, least);
      at = least;
    }
  }
}

function startOf(edge: WayfindingEdgeV2): Cut {
  return { segment: 0, point: [...item(edge.coordinates, 0)], alongM: 0 };
}

function endOf(edge: WayfindingEdgeV2): Cut {
  const last = edge.coordinates.length - 1;
  return { segment: last - 1, point: [...item(edge.coordinates, last)], alongM: edge.lengthM };
}

/** Appends `point` unless it repeats the last one. */
function append(line: WayfindingCoordinate[], point: Readonly<WayfindingCoordinate>): void {
  const last = line[line.length - 1];
  if (last === undefined || last[0] !== point[0] || last[1] !== point[1]) {
    line.push([point[0], point[1]]);
  }
}

/** The line along `edge` from cut `a` to cut `b`, in whichever direction that is; at least two. */
function lineBetween(edge: WayfindingEdgeV2, a: Cut, b: Cut): WayfindingCoordinate[] {
  const [first, second] = a.alongM <= b.alongM ? [a, b] : [b, a];
  const line: WayfindingCoordinate[] = [];
  append(line, first.point);
  for (const point of edge.coordinates.slice(first.segment + 1, second.segment + 1)) {
    append(line, point);
  }
  append(line, second.point);
  if (a.alongM > b.alongM) line.reverse();
  if (line.length === 1) line.push([...item(line, 0)]);
  return line;
}

type Move =
  | { readonly kind: 'path'; readonly edge: number; readonly from: Cut; readonly to: Cut }
  | { readonly kind: 'hop'; readonly hop: number };

/**
 * The quickest route from `request.from` to `request.to` for `request.profile`, on `graph`,
 * around what `request.closed` names; or why there is none (`WAYFINDING_V2_NO_ROUTE_REASONS`).
 *
 * Throws for a graph `buildWayfindingGraphV2` did not make.
 */
export function findWayfindingRouteV2(
  graph: WayfindingGraphV2,
  request: WayfindingRouteRequestV2,
): WayfindingRouteResultV2 {
  if (!WayfindingGraphV2.is(graph)) {
    throw new TypeError('Not a wayfinding graph: a route is found only on a built graph.');
  }
  const { profile } = request;
  if (profile.kind === 'vehicle' && !(isFiniteNumber(profile.heightM) && profile.heightM > 0)) {
    return { kind: 'none', reason: 'invalid_vehicle_height', end: null, nearestPathM: null };
  }
  const closedEdges = new Set<number>();
  const closedConnectors = new Set<number>();
  for (const ref of request.closed?.paths ?? []) {
    const edge = typeof ref === 'string' ? graph.edgeByKey.get(wayfindingRefKey(ref)) : undefined;
    if (edge !== undefined) closedEdges.add(edge);
  }
  for (const ref of request.closed?.connectors ?? []) {
    const connector =
      typeof ref === 'string' ? graph.connectorByKey.get(wayfindingRefKey(ref)) : undefined;
    if (connector !== undefined) closedConnectors.add(connector);
  }
  const rules: Rules = {
    profile,
    publicOnly: request.audience !== 'all',
    closedEdges,
    closedConnectors,
    graph,
  };
  const offMapM = isFiniteNumber(request.offMapM) ? request.offMapM : WAYFINDING_V2_ROUTING.offMapM;
  const start = resolveEnd(rules, request.from, 'from', offMapM);
  if ('kind' in start) return start;
  const end = resolveEnd(rules, request.to, 'to', offMapM);
  if ('kind' in end) return end;

  const pace = paceOf(profile);
  const vehicle = profile.kind === 'vehicle';
  const startEdge = item(graph.edges, start.edge);
  const endEdge = item(graph.edges, end.edge);
  const count = graph.nodes.length;
  // The destination is node `count`; the start is never a node of the search, only its offers.
  const target = count;
  const cost = new Float64Array(count + 1).fill(Infinity);
  const reached: (Reached | null)[] = new Array<Reached | null>(count + 1).fill(null);
  const settled = new Uint8Array(count + 1);
  // The estimate: the straight distance to the destination at the profile's pace. A path is at
  // least as long as its chord and a connector costs at least its points' distance at that
  // pace, so no way is quicker; shaved by a millionth so rounding cannot make it overshoot.
  const estimate = (node: number) =>
    node === target ? 0 : (distanceM(item(graph.nodes, node).xy, end.xy) / pace) * (1 - 1e-6);
  const heap = new Heap();
  // A settled node keeps the way it was settled by: a later offer a rounding error cheaper
  // must not change it, or the way back from the destination could run in a circle.
  const offer = (node: number, value: number, how: Reached) => {
    if (settled[node] !== 1 && value < (cost[node] ?? Infinity)) {
      cost[node] = value;
      reached[node] = how;
      heap.push(value + estimate(node), node);
    }
  };

  // Out of the start.
  if (start.node !== null) offer(start.node, 0, { by: 'start-node' });
  else {
    offer(startEdge.to, (startEdge.lengthM - start.alongM) / pace, {
      by: 'start-piece',
      forward: true,
    });
    if (pathAdmitsBackward(rules, start.edge)) {
      offer(startEdge.from, start.alongM / pace, { by: 'start-piece', forward: false });
    }
  }
  if (start.edge === end.edge) {
    const ahead = end.alongM - start.alongM;
    if (ahead >= 0) offer(target, ahead / pace, { by: 'direct', forward: true });
    else if (pathAdmitsBackward(rules, start.edge)) {
      offer(target, -ahead / pace, { by: 'direct', forward: false });
    }
  }
  // Into the destination, from the nodes that lead to it.
  const entries = new Map<number, { seconds: number; how: Reached }[]>();
  const entry = (node: number, seconds: number, how: Reached) => {
    entries.set(node, [...(entries.get(node) ?? []), { seconds, how }]);
  };
  if (end.node !== null) entry(end.node, 0, { by: 'end-node', node: end.node });
  else {
    entry(endEdge.from, end.alongM / pace, { by: 'end-piece', node: endEdge.from, forward: true });
    if (pathAdmitsBackward(rules, end.edge)) {
      entry(endEdge.to, (endEdge.lengthM - end.alongM) / pace, {
        by: 'end-piece',
        node: endEdge.to,
        forward: false,
      });
    }
  }

  for (let next = heap.pop(); next !== undefined; next = heap.pop()) {
    const node = next[1];
    if (settled[node] === 1) continue;
    settled[node] = 1;
    if (node === target) break;
    const here = cost[node] ?? Infinity;
    for (const link of item(graph.links, node)) {
      if (link.kind === 'path') {
        if (!pathAdmits(rules, link.edge)) continue;
        if (!link.forward && !pathAdmitsBackward(rules, link.edge)) continue;
        offer(link.to, here + item(graph.edges, link.edge).lengthM / pace, {
          by: 'link',
          from: node,
          link,
        });
      } else {
        if (!hopAdmits(rules, link.hop)) continue;
        const hop = item(graph.hops, link.hop);
        const seconds = wayfindingConnectorSecondsV2(
          hop.kind,
          hop.ordinalChange,
          hop.horizontalM,
          vehicle,
        );
        offer(link.to, here + seconds, { by: 'link', from: node, link });
      }
    }
    for (const { seconds, how } of entries.get(node) ?? []) offer(target, here + seconds, how);
  }
  const finish = reached[target];
  if (finish === null || finish === undefined) {
    return { kind: 'none', reason: 'no_route', end: null, nearestPathM: null };
  }

  // The moves, gathered from the destination back to the start.
  const moves: Move[] = [];
  let node: number | null = null;
  if (finish.by === 'direct') {
    moves.push({ kind: 'path', edge: start.edge, from: start, to: end });
  } else if (finish.by === 'end-piece') {
    moves.push({
      kind: 'path',
      edge: end.edge,
      from: finish.forward ? startOf(endEdge) : endOf(endEdge),
      to: end,
    });
    node = finish.node;
  } else if (finish.by === 'end-node') node = finish.node;
  while (node !== null) {
    const how: Reached | null = reached[node] ?? null;
    if (how === null) throw new Error('unreachable: a costed node was never reached');
    if (how.by === 'start-node') break;
    if (how.by === 'start-piece') {
      moves.push({
        kind: 'path',
        edge: start.edge,
        from: start,
        to: how.forward ? endOf(startEdge) : startOf(startEdge),
      });
      break;
    }
    if (how.by !== 'link') throw new Error('unreachable: an ending inside the route');
    const { link } = how;
    if (link.kind === 'hop') moves.push({ kind: 'hop', hop: link.hop });
    else {
      const edge = item(graph.edges, link.edge);
      moves.push({
        kind: 'path',
        edge: link.edge,
        from: link.forward ? startOf(edge) : endOf(edge),
        to: link.forward ? endOf(edge) : startOf(edge),
      });
    }
    node = how.from;
  }
  moves.reverse();

  return assemble(graph, rules, start, end, moves);
}

function levelInfo(graph: WayfindingGraphV2, index: number): WayfindingRouteLevelV2 {
  const { ref, name, shortName, ordinal } = item(graph.levels, index);
  return { index, ref, name, shortName, ordinal };
}

/** The route as step 1.4 reads it: legs per level, the changes between them, and the totals. */
function assemble(
  graph: WayfindingGraphV2,
  rules: Rules,
  start: Anchor,
  end: Anchor,
  moves: readonly Move[],
): WayfindingRouteV2 {
  const { profile } = rules;
  const pace = paceOf(profile);
  const vehicle = profile.kind === 'vehicle';
  const legs: WayfindingRouteLegV2[] = [];
  const changes: WayfindingRouteChangeV2[] = [];
  let lowest: number | null = null;
  const clearance = (height: number | null) => {
    if (vehicle && height !== null && (lowest === null || height < lowest)) lowest = height;
  };

  let level = start.level;
  let pieces: WayfindingRoutePieceV2[] = [];
  let line: WayfindingCoordinate[] = [[start.point[0], start.point[1]]];
  const closeLeg = () => {
    if (line.length === 1) line.push([...item(line, 0)]);
    const lengthM = pieces.reduce((sum, piece) => sum + piece.lengthM, 0);
    const timeS = pieces.reduce((sum, piece) => sum + piece.timeS, 0);
    legs.push({ level: levelInfo(graph, level), pieces, coordinates: line, lengthM, timeS });
  };
  for (const move of moves) {
    if (move.kind === 'path') {
      const edge = item(graph.edges, move.edge);
      clearance(edge.maxHeightM);
      const lengthM = Math.abs(move.to.alongM - move.from.alongM);
      const coordinates = lineBetween(edge, move.from, move.to);
      pieces.push({
        path: move.edge,
        ref: edge.ref,
        name: edge.name,
        forward: move.to.alongM >= move.from.alongM,
        lengthM,
        timeS: lengthM / pace,
        coordinates,
      });
      for (const point of coordinates) append(line, point);
    } else {
      const hop = item(graph.hops, move.hop);
      clearance(hop.maxHeightM);
      const [from, to] = [item(graph.nodes, hop.from), item(graph.nodes, hop.to)];
      closeLeg();
      changes.push({
        connector: hop.connector,
        ref: hop.ref,
        kind: hop.kind,
        name: hop.name,
        from: levelInfo(graph, hop.fromLevel),
        to: levelInfo(graph, hop.toLevel),
        fromPoint: [from.lon, from.lat],
        toPoint: [to.lon, to.lat],
        ordinalChange: hop.ordinalChange,
        lengthM: hop.horizontalM,
        timeS: wayfindingConnectorSecondsV2(hop.kind, hop.ordinalChange, hop.horizontalM, vehicle),
      });
      level = hop.toLevel;
      pieces = [];
      line = [[to.lon, to.lat]];
    }
  }
  closeLeg();
  const endInfo = (anchor: Anchor): WayfindingRouteEndInfoV2 => ({
    level: levelInfo(graph, anchor.level),
    point: [anchor.point[0], anchor.point[1]],
    offPathM: anchor.offPathM,
    place: anchor.place,
  });
  const sum = (values: readonly { lengthM: number; timeS: number }[], key: 'lengthM' | 'timeS') =>
    values.reduce((total, value) => total + value[key], 0);
  return {
    kind: 'route',
    profile: profile.kind,
    start: endInfo(start),
    end: endInfo(end),
    legs,
    changes,
    lengthM: sum(legs, 'lengthM') + sum(changes, 'lengthM'),
    timeS: sum(legs, 'timeS') + sum(changes, 'timeS'),
    lowestClearanceM: lowest,
  };
}
