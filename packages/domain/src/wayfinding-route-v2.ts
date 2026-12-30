import {
  type WayfindingConnectorKind,
  type WayfindingCoordinate,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import { WAYFINDING_PLACE_STAND_IN_M } from './wayfinding-checked.ts';
import {
  WayfindingGraphV2,
  type WayfindingEdgeV2,
  type WayfindingGraphConnectorV2,
  type WayfindingGraphPlaceV2,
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
// A wrong route is a safety fault (plan threat T29): a truck under a low bridge, a wheelchair
// sent to stairs, a visitor sent in through an exit, a route that "arrives" somewhere else. So:
// - every rule of whom a path or connector admits is one function each below (`pathAdmits`,
//   `pathAdmitsBackward`, `rideAdmits`), read by the search and by nothing else;
// - a place is put on the path at its door, whoever asks (`placeAnchor`): when the profile may
//   not use that path, a path no more than `standInM` further may stand in for it, and
//   otherwise there is no route to the place, never one that ends somewhere near it;
// - a position (a phone's fix) is put on the nearest path the profile may use, and a heading or
//   the path it was on may only choose among paths about as near (`positionAnchor`);
// - anything in the request that is not what its type says is refused, never read as walking.
//
// The search is Dijkstra's algorithm with an A* estimate (the straight distance to the
// destination at the profile's pace, which no path and no connector can beat, so the first route
// found is the quickest), over the graph's nodes plus the destination as a node of its own; the
// start is a set of first offers. Each end is a point on a path, which it splits in two; the
// pieces keep the path's direction rules. Costs are seconds (`WAYFINDING_V2_COSTS`). For many
// destinations from one start, the same search runs once with none (`wayfindingWaysFromV2`).
//
// Deterministic, and blind to the order of the map's layers: nodes are numbered and their ways
// out sorted by keys (wayfinding-graph-v2.ts), the heap breaks ties on the node, and a tie
// between two paths to snap to is broken on the paths' keys. Of two ways that cost the same to
// within `tieS`, the one with fewer connector rides wins, so one staircase over three levels is
// one change, not two that rounding made a hair cheaper.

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
  /** Two ways whose times differ by no more than this are a tie: the one with fewer rides wins. */
  tieS: 1e-6,
});

/** The distances putting an end on a path decides by, in metres and degrees. */
export const WAYFINDING_V2_ROUTING = Object.freeze({
  /** A position further than this from every path it may use (or its own accuracy) is off the map. */
  offMapM: 30,
  /** The largest `offMapM` a request may ask for instead. */
  maxOffMapM: 100,
  /** The most a position's own accuracy may widen `offMapM`. */
  maxAccuracyAllowanceM: 50,
  /**
   * How much further than the path at a place's door another path may be and still stand in
   * for it, when the profile may not use the one at the door (steps, a low roof, a closure).
   */
  standInM: WAYFINDING_PLACE_STAND_IN_M,
  /**
   * A heading or the path a position was on may choose a path no further than the nearest one
   * it may use plus this much, or the fix's accuracy if that is more (up to
   * `maxAccuracyAllowanceM`): it keeps a driver in their own lane, and never drags a start
   * across to a path tens of metres away.
   */
  headingWindowM: 10,
  /** A path may be chosen by a heading when it may be travelled within this many degrees of it. */
  headingToleranceDeg: 45,
  /** An end this close to a path's end is put on that end (the junction), never a hair before it. */
  nodeSnapM: 0.01,
});

/** The profiles, a closed list. */
export const WAYFINDING_V2_PROFILES = ['walk', 'step_free', 'vehicle'] as const;

/** Who the route is for. A vehicle's height is required: a route for a vehicle of unknown height is not given. */
export type WayfindingProfileV2 =
  | { readonly kind: 'walk' }
  | { readonly kind: 'step_free' }
  | { readonly kind: 'vehicle'; readonly heightM: number };

/** The connector kinds the step-free profile never takes, whatever their `step_free` says (plan 5.4). */
const NOT_STEP_FREE_KINDS: readonly WayfindingConnectorKind[] = ['stairs', 'escalator'];

/**
 * An end of a route: a place by its reference (compared by `wayfindingRefKey`), or a position
 * on a level. A start position may say which way it is moving (`headingDeg`, clockwise from
 * north, as GeolocationCoordinates.heading) or the path it was on (`onPath`: the `path` of a
 * piece of an earlier route, valid only for the graph that route came from); either keeps a
 * moving start on its own path rather than a nearer one beside it. Both are ignored for the
 * destination.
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

/**
 * What is closed now, by reference: each a list (an array or a set) of strings, or a TypeError.
 * A reference the map does not have closes nothing.
 */
export interface WayfindingClosuresV2 {
  readonly paths?: readonly string[] | ReadonlySet<string> | undefined;
  readonly connectors?: readonly string[] | ReadonlySet<string> | undefined;
}

export interface WayfindingRouteRequestV2 {
  readonly from: WayfindingEndV2;
  readonly to: WayfindingEndV2;
  readonly profile: WayfindingProfileV2;
  readonly closed?: WayfindingClosuresV2 | undefined;
  /**
   * `public` (the default, and what anything but `all` means): hidden levels, places, paths and
   * connectors do not exist for the route, as in the public document. `all`: the organisation's
   * own view, hidden features too.
   *
   * Everything that routes for the public routes on the derived public map
   * (`deriveWayfindingPublicMap`, checked and built into a graph of its own), never on the
   * whole map with the public audience: a phone and a kiosk hold only the public map, and a
   * portal preview of what the public gets derives it first. The two documents are measured
   * from different centres, so at exactly `standInM` a route found on the whole map for the
   * public can differ from the one the public is given (wayfinding-checked.ts, guarantee 10).
   * `public` on a whole map is a second guard, not the way to ask what the public gets.
   */
  readonly audience?: 'public' | 'all' | undefined;
  /** Instead of `WAYFINDING_V2_ROUTING.offMapM`, up to `maxOffMapM`. */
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
  /** The building the level belongs to, or null for the ground of the site. */
  readonly building: string | null;
  /**
   * The building's name ("Main Building"), or null when it has none, for the ground of the
   * site, and for a hidden building on a public route.
   */
  readonly buildingName: string | null;
  readonly outdoor: boolean;
}

/** One stretch of one path, in the order travelled. Never of no length. */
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
  /**
   * None when the leg has no length: a change of level straight after another, or a route
   * whose start is its end.
   */
  readonly pieces: readonly WayfindingRoutePieceV2[];
  /** The leg's line: its pieces joined, with no point twice in a row; at least two (two equal ones for no length). */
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
  /** What was asked for: the place's own point, or the position. */
  readonly asked: WayfindingCoordinate;
  /** The point on the path the route starts or ends at. */
  readonly point: WayfindingCoordinate;
  /** How far `asked` is from `point`. */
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
  /** The vehicle's height the route was found for; null for the walking profiles. */
  readonly vehicleHeightM: number | null;
  /** Whose view of the map the route was found on. */
  readonly audience: 'public' | 'all';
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
   * none has one; always above the vehicle's height. Null for the walking profiles.
   */
  readonly lowestClearanceM: number | null;
}

/** Why there is no route: a closed list. */
export const WAYFINDING_V2_NO_ROUTE_REASONS = [
  /** The profile is not one of `WAYFINDING_V2_PROFILES`. */
  'invalid_profile',
  /** A vehicle's height is not a finite number above 0. */
  'invalid_vehicle_height',
  /** A position is not a longitude and a latitude: finite numbers within ±180 and ±90. */
  'invalid_position',
  /** No place has this reference (or it is hidden and the route is public). */
  'unknown_place',
  /** No level has this reference (or it is hidden and the route is public). */
  'unknown_level',
  /** A position is too far from every path of its level that the profile may use. */
  'off_map',
  /**
   * The profile may not use the path at a place's door, or any within `standInM` of it (`end`
   * says which place); or the paths and connectors the profile may use, less those closed, do
   * not join the two ends (`end` is null).
   */
  'no_route',
] as const;
export type WayfindingNoRouteReasonV2 = (typeof WAYFINDING_V2_NO_ROUTE_REASONS)[number];

export interface WayfindingNoRouteV2 {
  readonly kind: 'none';
  readonly reason: WayfindingNoRouteReasonV2;
  /** Which end the reason is about, when it is about one. */
  readonly end: 'from' | 'to' | null;
  /** For `off_map`, and a place the profile cannot reach from its door: the nearest path it may use. */
  readonly nearestPathM: number | null;
}

export type WayfindingRouteResultV2 = WayfindingRouteV2 | WayfindingNoRouteV2;

/** The time one ride on a connector costs a profile, in seconds. */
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
// Who may use what. Each rule of the contract (wayfinding-v2.ts) and of plan 5.4 is here and
// only here.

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

/** A clearance binds vehicles alone, and a vehicle passes only under one above its height. */
function clearanceAdmits(maxHeightM: number | null, profile: WayfindingProfileV2): boolean {
  return profile.kind !== 'vehicle' || maxHeightM === null || maxHeightM > profile.heightM;
}

/** Whether the audience may see a path: everything for `all`, public paths for the public. */
function pathVisible(rules: Rules, edge: number): boolean {
  return !(rules.publicOnly && item(rules.graph.edges, edge).audience === 'hidden');
}

/** Whether the profile may use a path at all, in its drawn direction. */
function pathAdmits(rules: Rules, edge: number): boolean {
  const path = item(rules.graph.edges, edge);
  return (
    pathVisible(rules, edge) &&
    !rules.closedEdges.has(edge) &&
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

/**
 * Whether the profile may ride a connector from its point `from` to its point `to`: its
 * `direction` for everyone, closures, the audience of the connector and of both levels, modes,
 * step-free (the flag, and never stairs or an escalator) and clearance.
 */
function rideAdmits(rules: Rules, connectorId: number, from: number, to: number): boolean {
  const connector: WayfindingGraphConnectorV2 = item(rules.graph.connectors, connectorId);
  const { levels } = rules.graph;
  const directionOk =
    connector.direction === 'both' || (connector.direction === 'forward' ? to > from : to < from);
  const level = (point: number) => item(levels, item(connector.points, point).level);
  return (
    directionOk &&
    !rules.closedConnectors.has(connectorId) &&
    !(
      rules.publicOnly &&
      (connector.audience === 'hidden' ||
        level(from).audience === 'hidden' ||
        level(to).audience === 'hidden')
    ) &&
    modesAdmit(connector.modes, rules.profile) &&
    (rules.profile.kind !== 'step_free' ||
      (connector.stepFree && !NOT_STEP_FREE_KINDS.includes(connector.kind))) &&
    clearanceAdmits(connector.maxHeightM, rules.profile)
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
  readonly asked: WayfindingCoordinate;
  readonly offPathM: number;
  /** The node, when the point is an end of its edge (or within `nodeSnapM` of one). */
  readonly node: number | null;
  readonly place: WayfindingRouteEndInfoV2['place'];
}

/** The nearest point of one segment to the asked point. */
interface Hit {
  readonly edge: number;
  readonly segment: number;
  readonly t: number;
  readonly distance: number;
}

/** Distances within this are equal: float noise never picks a path or a point of one. */
const SAME_DISTANCE_M = 1e-6;

/** Which segments of a path count, by their ends: all of them, or those a heading fits. */
type Fits = (edge: number, a: Xy, b: Xy) => boolean;
const everySegment: Fits = () => true;

/** How far `here` is from stretch `n` by the segments that fit; Infinity when none does. */
function distanceToStretch(
  graph: WayfindingGraphV2,
  { edges, first, end }: Stretches,
  n: number,
  here: Xy,
  fits: Fits,
): number {
  const edge = item(edges, n);
  const { xy } = item(graph.edges, edge);
  let least = Infinity;
  for (let segment = item(first, n); segment < item(end, n); segment += 1) {
    const [a, b] = [item(xy, segment), item(xy, segment + 1)];
    if (fits(edge, a, b)) least = Math.min(least, nearestOnSegment(here, a, b).distance);
  }
  return least;
}

/**
 * The point of a path at `distance`, how far the path is: on the first segment as near, among
 * its stretches `near`. It keeps the path's distance, not the segment's, which may be a tie
 * further: two paths are compared by how far each is.
 */
function hitAt(
  graph: WayfindingGraphV2,
  { edges, first, end }: Stretches,
  near: readonly number[],
  here: Xy,
  distance: number,
  fits: Fits,
): Hit {
  const edge = item(edges, item(near, 0));
  const { xy } = item(graph.edges, edge);
  for (const n of near) {
    for (let segment = item(first, n); segment < item(end, n); segment += 1) {
      const [a, b] = [item(xy, segment), item(xy, segment + 1)];
      if (!fits(edge, a, b)) continue;
      const nearest = nearestOnSegment(here, a, b);
      if (nearest.distance > distance + SAME_DISTANCE_M) continue;
      return { edge, segment, t: nearest.t, distance };
    }
  }
  throw new Error('no segment is as near as its path');
}

/** How many more points of paths may be measured: the fence of `wayfindingDoorsV2`. */
interface Work {
  left: number;
}

/**
 * The nearest point of each path of `level` that `take` admits and that is no more than `within`
 * metres further from `here` than the nearest of them. One for each path, however many points it
 * has: a path drawn in centimetres has thousands beside one place.
 */
function pathsNear(
  graph: WayfindingGraphV2,
  level: number,
  here: Xy,
  within: number,
  take: (edge: number) => boolean,
  fits: Fits = everySegment,
  work?: Work,
): Hit[] {
  const stretches = item(stretchesOf(graph), level);
  const { edges, end, first, boxes } = stretches;
  // Past the ties: no rounding leaves out a path that is as near, or its first segment as near.
  const window = within + 3 * SAME_DISTANCE_M;
  // No path is further than the far corner of a box round part of it. Known before any point is
  // measured, so the order a map lists its paths in does not decide how many are.
  let least = Infinity;
  if (fits === everySegment) {
    for (let n = 0; n < edges.length; n += 1) {
      const box = n * 4;
      const x = Math.max(here.x - (boxes[box] ?? 0), (boxes[box + 1] ?? 0) - here.x);
      const y = Math.max(here.y - (boxes[box + 2] ?? 0), (boxes[box + 3] ?? 0) - here.y);
      // The cheap question first: most boxes are further than the nearest so far.
      if (x < least && y < least && take(item(edges, n))) {
        least = Math.min(least, Math.hypot(x, y));
      }
    }
  }
  const near: { distance: number; readonly of: number[]; readonly edge: number }[] = [];
  for (let n = 0; n < edges.length; n += 1) {
    const far = least + window;
    const box = n * 4;
    if ((boxes[box] ?? 0) - here.x > far || here.x - (boxes[box + 1] ?? 0) > far) continue;
    if ((boxes[box + 2] ?? 0) - here.y > far || here.y - (boxes[box + 3] ?? 0) > far) continue;
    const edge = item(edges, n);
    if (!take(edge)) continue;
    if (work !== undefined) work.left -= item(end, n) - item(first, n) + 1;
    const distance = distanceToStretch(graph, stretches, n, here, fits);
    if (distance === Infinity || distance > far) continue;
    least = Math.min(least, distance);
    const last = near.at(-1);
    if (last?.edge === edge) {
      last.distance = Math.min(last.distance, distance);
      last.of.push(n);
    } else near.push({ edge, distance, of: [n] });
  }
  return near
    .filter(({ distance }) => distance <= least + window)
    .map(({ distance, of }) => hitAt(graph, stretches, of, here, distance, fits));
}

/**
 * The nearest of `hits` whose path `take` admits. Of the paths no more than `SAME_DISTANCE_M`
 * further than that, the first by key: measured from the nearest of all, never from one path to
 * the next, so the order the layer lists them in decides nothing.
 */
function nearestOf(
  graph: WayfindingGraphV2,
  hits: readonly Hit[],
  take: (edge: number) => boolean,
): Hit | null {
  let least = Infinity;
  for (const { edge, distance } of hits) if (distance < least && take(edge)) least = distance;
  const key = ({ edge }: Hit) => item(graph.edges, edge).key;
  let first: Hit | null = null;
  for (const hit of hits) {
    if (hit.distance > least + SAME_DISTANCE_M || !take(hit.edge)) continue;
    if (first === null || key(hit) < key(first)) first = hit;
  }
  return first;
}

const everyPath = () => true;

/** The path of `level` nearest to `here` among those `take` admits, at its nearest point. */
function nearestPath(
  graph: WayfindingGraphV2,
  level: number,
  here: Xy,
  take: (edge: number) => boolean,
  fits: Fits = everySegment,
): Hit | null {
  return nearestOf(graph, pathsNear(graph, level, here, 0, take, fits), everyPath);
}

/** The most segments of a path in one stretch: a path may have 100,000 points. */
const STRETCH = 64;

/** The paths of one level, in its order, each cut into stretches of its segments. */
interface Stretches {
  /** The path of each stretch, its first segment, and the one after its last. */
  readonly edges: readonly number[];
  readonly first: readonly number[];
  readonly end: readonly number[];
  /** A box round each, as four numbers: the least and the most x, the least and the most y. */
  readonly boxes: Float64Array;
}

/**
 * The stretches of a graph's paths, level by level. One whose box is too far need not be
 * measured, which is what makes a large map quick. The one thing kept of a graph from one
 * question to the next, and it is of the map alone: a touch kiosk asks for one visitor after
 * another on one graph, and nothing a visitor chose may stay (docs/wayfinding-kiosk-design.md 10).
 */
const stretchesKept = new WeakMap<WayfindingGraphV2, readonly Stretches[]>();

function stretchesOf(graph: WayfindingGraphV2): readonly Stretches[] {
  const kept = stretchesKept.get(graph);
  if (kept !== undefined) return kept;
  const levels = graph.levels.map((level): Stretches => {
    const [edges, first, end, boxes] = [[], [], [], []] as [number[], number[], number[], number[]];
    for (const edge of level.edges) {
      const { xy } = item(graph.edges, edge);
      for (let from = 0; from + 1 < xy.length; from += STRETCH) {
        const to = Math.min(from + STRETCH, xy.length - 1);
        let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
        for (let point = from; point <= to; point += 1) {
          const { x, y } = item(xy, point);
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
        edges.push(edge);
        first.push(from);
        end.push(to);
        boxes.push(minX, maxX, minY, maxY);
      }
    }
    return { edges, first, end, boxes: Float64Array.from(boxes) };
  });
  stretchesKept.set(graph, levels);
  return levels;
}

/** The compass bearing of the step from `a` to `b`, in degrees. */
function bearing(a: Xy, b: Xy): number {
  return ((Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI + 360) % 360;
}

function angleBetween(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** The anchor at `hit`, or at the path's end when it is within `nodeSnapM` of one. */
function anchorAt(
  graph: WayfindingGraphV2,
  hit: Hit,
  level: number,
  here: Xy,
  asked: WayfindingCoordinate,
  place: Anchor['place'],
): Anchor {
  const path = item(graph.edges, hit.edge);
  const { coordinates, xy, alongM } = path;
  const last = coordinates.length - 1;
  const [a, b] = [item(xy, hit.segment), item(xy, hit.segment + 1)];
  const [startM, endM] = [item(alongM, hit.segment), item(alongM, hit.segment + 1)];
  const along = hit.t === 1 ? endM : startM + hit.t * (endM - startM);
  const common = { edge: hit.edge, level, asked, place };
  const snap = WAYFINDING_V2_ROUTING.nodeSnapM;
  if (along <= snap || path.lengthM - along <= snap) {
    const atStart = along <= snap;
    const vertex = atStart ? 0 : last;
    const at = item(xy, vertex);
    return {
      ...common,
      segment: atStart ? 0 : last - 1,
      point: [...item(coordinates, vertex)],
      alongM: atStart ? 0 : path.lengthM,
      xy: at,
      offPathM: distanceM(here, at),
      node: atStart ? path.from : path.to,
    };
  }
  return {
    ...common,
    segment: hit.segment,
    point: interpolate(item(coordinates, hit.segment), item(coordinates, hit.segment + 1), hit.t),
    alongM: along,
    xy: { x: a.x + hit.t * (b.x - a.x), y: a.y + hit.t * (b.y - a.y) },
    offPathM: hit.distance,
    node: null,
  };
}

type EndResult = Anchor | WayfindingNoRouteV2;

/**
 * A place is put on the path at its door: the nearest path of its level, whoever asks, whatever
 * is closed, and whatever its audience. The checked map promises one is near
 * (wayfinding-checked.ts, item 7), so no distance limit is judged again here. When the profile
 * may not use that path (its modes, steps, clearance, a closure, or a hidden path on a public
 * route), the nearest path it may use stands in only if it is no more than `standInM` further
 * away; otherwise (null) the place cannot be reached by this profile now. A public place whose
 * door is on a hidden path is not reached in public by a path that only passes 40 m from it.
 */
function placeAnchor(
  rules: Rules,
  index: number,
  near: readonly Hit[] = pathsAtDoor(rules.graph, index),
): Anchor | null {
  const { graph } = rules;
  const place = item(graph.places, index);
  const door = nearestOf(graph, near, everyPath);
  const chosen = nearestOf(graph, near, (edge) => pathAdmits(rules, edge));
  if (
    door === null ||
    chosen === null ||
    !(chosen.distance <= door.distance + WAYFINDING_V2_ROUTING.standInM)
  ) {
    return null;
  }
  const { ref, name, kind, code } = place;
  return anchorAt(graph, chosen, place.level, place.xy, [place.lon, place.lat], {
    ref,
    name,
    kind,
    code,
  });
}

/** The paths a place's door may be on: its nearest, and those near enough to stand in for it. */
function pathsAtDoor(graph: WayfindingGraphV2, index: number, work?: Work): Hit[] {
  const { level, xy } = item(graph.places, index);
  return pathsNear(graph, level, xy, WAYFINDING_V2_ROUTING.standInM, everyPath, everySegment, work);
}

/**
 * A position is put on the nearest path the profile may use, within its reach (`offMapM`,
 * widened by its accuracy). For a start, the path it was on (`onPath`), then a heading, may
 * choose instead among the paths no further than the nearest plus `headingWindowM` (or the
 * accuracy, if more): `onPath` when it may be travelled along the heading (or there is none),
 * else the nearest path that may be.
 */
function positionAnchor(
  rules: Rules,
  level: number,
  end: Extract<WayfindingEndV2, { kind: 'position' }>,
  side: 'from' | 'to',
  offMapM: number,
): EndResult {
  const { graph } = rules;
  const allowance = WAYFINDING_V2_ROUTING.maxAccuracyAllowanceM;
  const accuracy = isFiniteNumber(end.accuracyM) && end.accuracyM > 0 ? end.accuracyM : 0;
  const reach = Math.max(Math.min(accuracy, allowance), offMapM);
  const heading =
    side === 'from' && isFiniteNumber(end.headingDeg) ? ((end.headingDeg % 360) + 360) % 360 : null;
  const onPath =
    side === 'from' &&
    Number.isInteger(end.onPath) &&
    typeof end.onPath === 'number' &&
    end.onPath >= 0 &&
    end.onPath < graph.edges.length
      ? end.onPath
      : null;
  const here = toMetres(localFrame(graph.origin), end.lon, end.lat);

  // First the nearest, which bounds the window the others are chosen in.
  const admits = (edge: number) => pathAdmits(rules, edge);
  const found = nearestPath(graph, level, here, admits);
  if (found === null || !(found.distance <= reach)) {
    return { kind: 'none', reason: 'off_map', end: side, nearestPathM: found?.distance ?? null };
  }
  let chosen: Hit = found;
  if (heading !== null || onPath !== null) {
    const window = Math.min(
      found.distance +
        Math.min(Math.max(WAYFINDING_V2_ROUTING.headingWindowM, accuracy), allowance),
      reach,
    );
    const along: Fits = (edge, a, b) => {
      if (heading === null) return true;
      const forward = bearing(a, b);
      const off = Math.min(
        angleBetween(heading, forward),
        pathAdmitsBackward(rules, edge) ? angleBetween(heading, forward + 180) : 180,
      );
      return off <= WAYFINDING_V2_ROUTING.headingToleranceDeg;
    };
    const own =
      onPath === null ? null : nearestPath(graph, level, here, (e) => e === onPath && admits(e));
    const headed = heading === null ? null : nearestPath(graph, level, here, admits, along);
    const fitsAt = ({ edge, segment }: Hit) => {
      const { xy } = item(graph.edges, edge);
      return along(edge, item(xy, segment), item(xy, segment + 1));
    };
    const inWindow = (hit: Hit | null) => (hit !== null && hit.distance <= window ? hit : null);
    chosen = inWindow(own !== null && fitsAt(own) ? own : null) ?? inWindow(headed) ?? found;
  }
  return anchorAt(graph, chosen, level, here, [end.lon, end.lat], null);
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
  doors?: WayfindingDoorsV2,
): EndResult {
  const { graph } = rules;
  const none = (reason: WayfindingNoRouteReasonV2) =>
    ({ kind: 'none', reason, end: side, nearestPathM: null }) as const;
  if (typeof end !== 'object' || end === null) return none('unknown_place');
  if (end.kind === 'place') {
    const index = graph.placeIndex(end.ref);
    if (index === undefined) return none('unknown_place');
    const place = item(graph.places, index);
    if (rules.publicOnly && place.audience === 'hidden') return none('unknown_place');
    const anchor = placeAnchor(rules, index, doors?.paths[index]);
    if (anchor !== null) return anchor;
    if (doors !== undefined) return none('no_route');
    const nearest = nearestPath(graph, place.level, place.xy, (edge) => pathAdmits(rules, edge));
    return { ...none('no_route'), nearestPathM: nearest?.distance ?? null };
  }
  if (end.kind !== 'position') return none('unknown_place');
  const level = graph.levelIndex(end.level);
  if (
    level === undefined ||
    (rules.publicOnly && item(graph.levels, level).audience === 'hidden')
  ) {
    return none('unknown_level');
  }
  if (
    !isFiniteNumber(end.lon) ||
    !isFiniteNumber(end.lat) ||
    Math.abs(end.lon) > 180 ||
    Math.abs(end.lat) > 90
  ) {
    return none('invalid_position');
  }
  return positionAnchor(rules, level, end, side, offMapM);
}

/** The ids a list of closures names; a TypeError for anything but a list of strings. */
function closedIds(
  list: unknown,
  what: 'paths' | 'connectors',
  find: (ref: string) => number | undefined,
): Set<number> {
  const ids = new Set<number>();
  if (list === undefined) return ids;
  if (!Array.isArray(list) && !(list instanceof Set)) {
    throw new TypeError(`closed.${what} must be a list of references`);
  }
  for (const ref of list as Iterable<unknown>) {
    if (typeof ref !== 'string') throw new TypeError(`closed.${what} must hold only references`);
    const id = find(ref);
    if (id !== undefined) ids.add(id);
  }
  return ids;
}

// ---------------------------------------------------------------------------------------------
// The search.

/** How the search reached a node at its lowest cost. */
type Reached =
  | { readonly by: 'start-node' }
  /** Along the start's own path from the start, to its `to` node (forward) or `from` node. */
  | { readonly by: 'start-piece'; readonly forward: boolean }
  | { readonly by: 'path'; readonly from: number; readonly edge: number; readonly forward: boolean }
  | {
      readonly by: 'ride';
      readonly from: number;
      readonly connector: number;
      readonly fromPoint: number;
      readonly toPoint: number;
    }
  /** For the destination: both ends on one path, and the route stays on it. */
  | { readonly by: 'direct' }
  /** For the destination: it is this node. */
  | { readonly by: 'end-node'; readonly node: number }
  /** For the destination: from this node along the destination's path. */
  | { readonly by: 'end-piece'; readonly node: number; readonly forward: boolean };

/** A binary heap of `[priority, node]`, lowest first; equal priorities by the lower node. */
class Heap {
  readonly #items: [number, number][] = [];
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
  | {
      readonly kind: 'ride';
      readonly connector: number;
      readonly fromPoint: number;
      readonly toPoint: number;
    };

/** A ride's time and the facts it is worked out from. */
function ride(
  graph: WayfindingGraphV2,
  connectorId: number,
  fromPoint: number,
  toPoint: number,
  vehicle: boolean,
) {
  const connector = item(graph.connectors, connectorId);
  const [a, b] = [item(connector.points, fromPoint), item(connector.points, toPoint)];
  const ordinalChange = item(graph.levels, b.level).ordinal - item(graph.levels, a.level).ordinal;
  const horizontalM = distanceM(item(graph.nodes, a.node).xy, item(graph.nodes, b.node).xy);
  return {
    connector,
    from: a,
    to: b,
    ordinalChange,
    horizontalM,
    seconds: wayfindingConnectorSecondsV2(connector.kind, ordinalChange, horizontalM, vehicle),
  };
}

/**
 * The quickest route from `request.from` to `request.to` for `request.profile`, on `graph`,
 * around what `request.closed` names; or why there is none (`WAYFINDING_V2_NO_ROUTE_REASONS`).
 *
 * Throws a TypeError for a graph `buildWayfindingGraphV2` did not make, and for closures that
 * are not lists of references.
 */
export function findWayfindingRouteV2(
  graph: WayfindingGraphV2,
  request: WayfindingRouteRequestV2,
): WayfindingRouteResultV2 {
  const from = setOut(graph, request);
  if ('kind' in from) return from;
  const { rules, start, offMapM } = from;
  const end = resolveEnd(rules, request.to, 'to', offMapM);
  if ('kind' in end) return end;
  const { reached } = search(rules, start, end);
  const finish = reached[graph.nodes.length] ?? null;
  if (finish === null) return { kind: 'none', reason: 'no_route', end: null, nearestPathM: null };
  return assemble(rules, start, end, movesBack(rules, reached, finish, start, end));
}

/** What `wayfindingWaysFromV2` is asked: `findWayfindingRouteV2`'s question, less its end. */
export interface WayfindingWaysRequestV2 extends Omit<WayfindingRouteRequestV2, 'to'> {
  /**
   * This graph's `wayfindingDoorsV2`, when many places are asked about: no path is then measured
   * for one again, and for a place with no path to stand on `nearestPathM` is null.
   */
  readonly doors?: WayfindingDoorsV2 | undefined;
}

/**
 * A way to one end: how long it takes, and the route itself. That is put together only when it
 * is asked for: on a large map it is most of the work, and to find the nearest place the time
 * is enough.
 */
export interface WayfindingWayV2 {
  readonly kind: 'route';
  readonly timeS: number;
  readonly start: Pick<WayfindingRouteEndInfoV2, 'offPathM'>;
  readonly route: () => WayfindingRouteV2;
}

/**
 * `findWayfindingRouteV2` for many ends of one start: the network is walked once, here, and each
 * end asked is then answered from that walk, with a way as quick or the same reason why there is
 * none. Of ways as quick as each other the two may give different ones.
 *
 * What is given back keeps the walk, which is of the start alone, and nothing of what it was
 * asked: a touch kiosk holds it from one visitor to the next, and nothing a visitor chose may
 * stay (docs/wayfinding-kiosk-design.md 10).
 *
 * Throws as `findWayfindingRouteV2` does.
 */
export function wayfindingWaysFromV2(
  graph: WayfindingGraphV2,
  request: WayfindingWaysRequestV2,
): (to: WayfindingEndV2) => WayfindingWayV2 | WayfindingNoRouteV2 {
  if (request.doors !== undefined && request.doors.graph !== graph) {
    throw new TypeError('the doors are those of another graph');
  }
  const from = setOut(graph, request);
  if ('kind' in from) return () => from;
  const { rules, start, offMapM } = from;
  const { cost, rides, reached } = search(rules, start, null);
  return (to) => {
    const end = resolveEnd(rules, to, 'to', offMapM, request.doors);
    if ('kind' in end) return end;
    let best = { seconds: Infinity, rides: 0 };
    let finish: Reached | null = null;
    for (const { node, seconds, how } of entriesInto(rules, start, end)) {
      const way =
        node === null
          ? { seconds, rides: 0 }
          : { seconds: (cost[node] ?? Infinity) + seconds, rides: rides[node] ?? 0 };
      if (isBetter(way, best)) [best, finish] = [way, how];
    }
    if (finish === null) return { kind: 'none', reason: 'no_route', end: null, nearestPathM: null };
    const last = finish;
    return {
      kind: 'route',
      timeS: best.seconds,
      start: { offPathM: start.offPathM },
      route: () => assemble(rules, start, end, movesBack(rules, reached, last, start, end)),
    };
  };
}

/** What every question begins with: its rules and its start on a path, or why there is none. */
function setOut(
  graph: WayfindingGraphV2,
  request: WayfindingWaysRequestV2,
):
  | { readonly rules: Rules; readonly start: Anchor; readonly offMapM: number }
  | WayfindingNoRouteV2 {
  if (!WayfindingGraphV2.is(graph)) {
    throw new TypeError('Not a wayfinding graph: a route is found only on a built graph.');
  }
  const rules = rulesOf(graph, request);
  if ('kind' in rules) return rules;
  const offMapM =
    isFiniteNumber(request.offMapM) && request.offMapM >= 0
      ? Math.min(request.offMapM, WAYFINDING_V2_ROUTING.maxOffMapM)
      : WAYFINDING_V2_ROUTING.offMapM;
  const start = resolveEnd(rules, request.from, 'from', offMapM, request.doors);
  return 'kind' in start ? start : { rules, start, offMapM };
}

/**
 * The rules of one request: its profile, its audience and what is closed; or why the profile is
 * none. Throws a TypeError for closures that are not lists of references.
 */
function rulesOf(
  graph: WayfindingGraphV2,
  request: WayfindingWaysRequestV2,
): Rules | WayfindingNoRouteV2 {
  const profile: unknown = request.profile;
  const kind: unknown =
    typeof profile === 'object' && profile !== null && 'kind' in profile ? profile.kind : null;
  if (!WAYFINDING_V2_PROFILES.some((known) => known === kind)) {
    return { kind: 'none', reason: 'invalid_profile', end: null, nearestPathM: null };
  }
  const checkedProfile = request.profile;
  if (
    checkedProfile.kind === 'vehicle' &&
    !(isFiniteNumber(checkedProfile.heightM) && checkedProfile.heightM > 0)
  ) {
    return { kind: 'none', reason: 'invalid_vehicle_height', end: null, nearestPathM: null };
  }
  const closed = wayfindingClosedV2(graph, request.closed === undefined ? {} : request.closed);
  return {
    profile: checkedProfile,
    publicOnly: request.audience !== 'all',
    closedEdges: closed.paths,
    closedConnectors: closed.connectors,
    graph,
  };
}

/**
 * What `closed` names on this map, by the numbers a route gives its paths and connectors. Throws
 * a TypeError for anything but an object of lists of references.
 */
export function wayfindingClosedV2(
  graph: WayfindingGraphV2,
  closed: unknown,
): { readonly paths: ReadonlySet<number>; readonly connectors: ReadonlySet<number> } {
  if (typeof closed !== 'object' || closed === null) {
    throw new TypeError('closed must be an object of lists of references');
  }
  const listed = (what: 'paths' | 'connectors'): unknown =>
    what in closed ? (closed as Record<string, unknown>)[what] : undefined;
  return {
    paths: closedIds(listed('paths'), 'paths', (ref) => graph.edgeIndex(ref)),
    connectors: closedIds(listed('connectors'), 'connectors', (ref) => graph.connectorIndex(ref)),
  };
}

interface Cost {
  readonly seconds: number;
  readonly rides: number;
}

/** A cheaper way wins; one as cheap to within `tieS` wins only with fewer rides. */
function isBetter(way: Cost, than: Cost): boolean {
  const tie = WAYFINDING_V2_COSTS.tieS;
  return (
    way.seconds < than.seconds - tie ||
    (way.seconds <= than.seconds + tie && way.rides < than.rides)
  );
}

/** The last piece of a way into a destination: from a node, or from the start itself (null). */
interface Entry {
  readonly node: number | null;
  readonly seconds: number;
  readonly how: Reached;
}

function entriesInto(rules: Rules, start: Anchor, end: Anchor): Entry[] {
  const pace = paceOf(rules.profile);
  const edge = item(rules.graph.edges, end.edge);
  const back = pathAdmitsBackward(rules, end.edge);
  if (end.node !== null) {
    return [{ node: end.node, seconds: 0, how: { by: 'end-node', node: end.node } }];
  }
  const entries: Entry[] = [];
  const ahead = end.alongM - start.alongM;
  if (start.edge === end.edge && start.node === null && (ahead >= 0 || back)) {
    entries.push({ node: null, seconds: Math.abs(ahead) / pace, how: { by: 'direct' } });
  }
  entries.push({
    node: edge.from,
    seconds: end.alongM / pace,
    how: { by: 'end-piece', node: edge.from, forward: true },
  });
  if (back) {
    entries.push({
      node: edge.to,
      seconds: (edge.lengthM - end.alongM) / pace,
      how: { by: 'end-piece', node: edge.to, forward: false },
    });
  }
  return entries;
}

/**
 * The search: for each node (the destination is the last, one past the graph's own), its lowest
 * cost, and how it was reached at that, or null when it was not. With no destination it goes on
 * to every node there is a way to.
 */
function search(rules: Rules, start: Anchor, end: Anchor | null) {
  const { graph } = rules;
  const pace = paceOf(rules.profile);
  const vehicle = rules.profile.kind === 'vehicle';
  const startEdge = item(graph.edges, start.edge);
  const count = graph.nodes.length;
  // The destination is node `count`; the start is never a node of the search, only its offers.
  const target = count;
  const cost = new Float64Array(count + 1).fill(Infinity);
  const rides = new Uint32Array(count + 1);
  const reached: (Reached | null)[] = new Array<Reached | null>(count + 1).fill(null);
  const settled = new Uint8Array(count + 1);
  // The estimate: the straight distance to the destination at the profile's pace. A path is at
  // least as long as its chord and a connector costs at least its points' distance at that
  // pace, so no way is quicker; shaved by a millionth so rounding cannot make it overshoot.
  const estimate = (node: number) =>
    end === null || node === target
      ? 0
      : (distanceM(item(graph.nodes, node).xy, end.xy) / pace) * (1 - 1e-6);
  const heap = new Heap();
  // A settled node keeps the way it was settled by, so the way back from the destination is
  // never a circle.
  const offer = (node: number, value: number, rideCount: number, how: Reached) => {
    if (settled[node] === 1) return;
    const current = { seconds: cost[node] ?? Infinity, rides: rides[node] ?? 0 };
    if (!isBetter({ seconds: value, rides: rideCount }, current)) return;
    cost[node] = value;
    rides[node] = rideCount;
    reached[node] = how;
    heap.push(value + estimate(node), node);
  };

  // Out of the start.
  if (start.node !== null) offer(start.node, 0, 0, { by: 'start-node' });
  else {
    offer(startEdge.to, (startEdge.lengthM - start.alongM) / pace, 0, {
      by: 'start-piece',
      forward: true,
    });
    if (pathAdmitsBackward(rules, start.edge)) {
      offer(startEdge.from, start.alongM / pace, 0, { by: 'start-piece', forward: false });
    }
  }
  // Into the destination.
  const entries = end === null ? [] : entriesInto(rules, start, end);
  for (const { node, seconds, how } of entries) if (node === null) offer(target, seconds, 0, how);

  for (let next = heap.pop(); next !== undefined; next = heap.pop()) {
    const node = next[1];
    if (settled[node] === 1) continue;
    settled[node] = 1;
    if (node === target) break;
    const here = cost[node] ?? Infinity;
    const hereRides = rides[node] ?? 0;
    for (const link of item(graph.links, node)) {
      if (link.kind === 'path') {
        if (!pathAdmits(rules, link.edge)) continue;
        if (!link.forward && !pathAdmitsBackward(rules, link.edge)) continue;
        offer(link.to, here + item(graph.edges, link.edge).lengthM / pace, hereRides, {
          by: 'path',
          from: node,
          edge: link.edge,
          forward: link.forward,
        });
        continue;
      }
      const { points } = item(graph.connectors, link.connector);
      for (let toPoint = 0; toPoint < points.length; toPoint += 1) {
        if (toPoint === link.point || !rideAdmits(rules, link.connector, link.point, toPoint)) {
          continue;
        }
        const taken = ride(graph, link.connector, link.point, toPoint, vehicle);
        offer(taken.to.node, here + taken.seconds, hereRides + 1, {
          by: 'ride',
          from: node,
          connector: link.connector,
          fromPoint: link.point,
          toPoint,
        });
      }
    }
    for (const entry of entries) {
      if (entry.node === node) offer(target, here + entry.seconds, hereRides, entry.how);
    }
  }
  return { cost, rides, reached };
}

/** The moves of the route, from the start to the destination, which `finish` came to. */
function movesBack(
  rules: Rules,
  reached: readonly (Reached | null)[],
  finish: Reached,
  start: Anchor,
  end: Anchor,
): Move[] {
  const { graph } = rules;
  const [startEdge, endEdge] = [item(graph.edges, start.edge), item(graph.edges, end.edge)];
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
    if (how.by === 'ride') {
      const { connector, fromPoint, toPoint } = how;
      moves.push({ kind: 'ride', connector, fromPoint, toPoint });
    } else if (how.by === 'path') {
      const edge = item(graph.edges, how.edge);
      moves.push({
        kind: 'path',
        edge: how.edge,
        from: how.forward ? startOf(edge) : endOf(edge),
        to: how.forward ? endOf(edge) : startOf(edge),
      });
    } else throw new Error('unreachable: an ending inside the route');
    node = how.from;
  }
  moves.reverse();
  return moves;
}

function levelInfo(rules: Rules, index: number): WayfindingRouteLevelV2 {
  const level = item(rules.graph.levels, index);
  const { ref, name, shortName, ordinal, building, outdoor } = level;
  const named = !(rules.publicOnly && level.buildingAudience === 'hidden');
  return {
    index,
    ref,
    name,
    shortName,
    ordinal,
    building,
    buildingName: named ? level.buildingName : null,
    outdoor,
  };
}

/** The route as step 1.4 reads it: legs per level, the changes between them, and the totals. */
function assemble(
  rules: Rules,
  start: Anchor,
  end: Anchor,
  moves: readonly Move[],
): WayfindingRouteV2 {
  const { graph, profile } = rules;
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
    legs.push({ level: levelInfo(rules, level), pieces, coordinates: line, lengthM, timeS });
  };
  for (const move of moves) {
    if (move.kind === 'path') {
      const lengthM = Math.abs(move.to.alongM - move.from.alongM);
      // A piece of no length (a route whose start is its end) is no piece.
      if (lengthM === 0) continue;
      const edge = item(graph.edges, move.edge);
      clearance(edge.maxHeightM);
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
      const taken = ride(graph, move.connector, move.fromPoint, move.toPoint, vehicle);
      clearance(taken.connector.maxHeightM);
      const [from, to] = [item(graph.nodes, taken.from.node), item(graph.nodes, taken.to.node)];
      closeLeg();
      changes.push({
        connector: move.connector,
        ref: taken.connector.ref,
        kind: taken.connector.kind,
        name: taken.connector.name,
        from: levelInfo(rules, taken.from.level),
        to: levelInfo(rules, taken.to.level),
        fromPoint: [from.lon, from.lat],
        toPoint: [to.lon, to.lat],
        ordinalChange: taken.ordinalChange,
        lengthM: taken.horizontalM,
        timeS: taken.seconds,
      });
      level = taken.to.level;
      pieces = [];
      line = [[to.lon, to.lat]];
    }
  }
  closeLeg();
  const endInfo = (anchor: Anchor): WayfindingRouteEndInfoV2 => ({
    level: levelInfo(rules, anchor.level),
    asked: [anchor.asked[0], anchor.asked[1]],
    point: [anchor.point[0], anchor.point[1]],
    offPathM: anchor.offPathM,
    place: anchor.place,
  });
  const sum = (values: readonly { lengthM: number; timeS: number }[], key: 'lengthM' | 'timeS') =>
    values.reduce((total, value) => total + value[key], 0);
  return {
    kind: 'route',
    profile: profile.kind,
    vehicleHeightM: profile.kind === 'vehicle' ? profile.heightM : null,
    audience: rules.publicOnly ? 'public' : 'all',
    start: endInfo(start),
    end: endInfo(end),
    legs,
    changes,
    lengthM: sum(legs, 'lengthM') + sum(changes, 'lengthM'),
    timeS: sum(legs, 'timeS') + sum(changes, 'timeS'),
    lowestClearanceM: lowest,
  };
}

/** For each place of `graph`, by index, the paths its door may be on. */
export interface WayfindingDoorsV2 {
  readonly graph: WayfindingGraphV2;
  readonly paths: readonly (readonly Hit[])[];
  /** How many paths that is: `wayfindingReachV2` looks through them all for each question. */
  readonly kept: number;
}

/** The most points of paths measured, and the most paths kept, to find the doors of a map. */
const DOORS_WORK = { points: 60_000_000, kept: 1_000_000 };

/**
 * The paths beside every place of a map, for asking `wayfindingReachV2` many times: they depend
 * on neither the profile nor the closures, and finding them is most of its work. Null when the
 * map is so crowded, thousands of places each beside thousands of paths or points of a path,
 * that this would take seconds or much of a worker's memory.
 */
export function wayfindingDoorsV2(graph: WayfindingGraphV2): WayfindingDoorsV2 | null {
  const work: Work = { left: DOORS_WORK.points };
  let kept = 0;
  const paths: (readonly Hit[])[] = [];
  for (const index of graph.places.keys()) {
    const near = pathsAtDoor(graph, index, work);
    kept += near.length;
    if (work.left < 0 || kept > DOORS_WORK.kept) return null;
    paths.push(near);
  }
  return { graph, paths, kept };
}

/** What `wayfindingReachV2` is asked: `findWayfindingRouteV2`'s question, for many places at once. */
export interface WayfindingReachRequestV2 {
  /**
   * The places to start from, by reference; one the public map lacks reaches nothing. A list
   * among them is one start: whatever any of its places reaches, found with one walk.
   */
  readonly from: readonly (string | readonly string[])[];
  readonly profile: WayfindingProfileV2;
  readonly closed?: WayfindingClosuresV2 | undefined;
  /** True: asks for the ways back instead, the places that have a route TO each of `from`. */
  readonly towards?: boolean | undefined;
  /** This graph's `wayfindingDoorsV2`, when more than one question is asked of it. */
  readonly doors?: WayfindingDoorsV2 | undefined;
}

/**
 * For each start of `request.from`, in order, every public place the route finder gives a route
 * to, as indexes into `graph.places`: exactly the places `findWayfindingRouteV2` answers with a
 * route for the same profile and closures under the public audience (`towards`: every place it
 * answers with a route from, to that start), found with one walk of the
 * network for each start instead of one search for each pair. The rules of whom a path or a
 * connector admits, and of a place's door, are the route finder's own functions; a property test
 * holds the two to the same answer.
 *
 * Throws a TypeError for a graph `buildWayfindingGraphV2` did not make, for a profile that is
 * not one of the three, for a vehicle with no height, for closures that are not lists of
 * references, and for the doors of another graph.
 */
export function wayfindingReachV2(
  graph: WayfindingGraphV2,
  request: WayfindingReachRequestV2,
): ReadonlySet<number>[] {
  const { towards = false, doors } = request;
  const walk = walker(reachRules(graph, request), doors);
  return request.from.map((refs) =>
    walk(
      (typeof refs === 'string' ? [refs] : refs).flatMap((ref) => graph.placeIndex(ref) ?? []),
      towards,
    ),
  );
}

/** The rules of `wayfindingReachV2` and `wayfindingLargestGroupV2`, or the TypeError both throw. */
function reachRules(
  graph: WayfindingGraphV2,
  request: Pick<WayfindingReachRequestV2, 'profile' | 'closed' | 'doors'>,
): Rules {
  if (!WayfindingGraphV2.is(graph)) {
    throw new TypeError('Not a wayfinding graph: a route is found only on a built graph.');
  }
  const { profile, closed, doors } = request;
  if (doors !== undefined && doors.graph !== graph) {
    throw new TypeError('the doors are those of another graph');
  }
  // Anything else would pass the rules below as a walker, stairs and all.
  if (!WAYFINDING_V2_PROFILES.some((known) => known === profile.kind)) {
    throw new TypeError('a profile is walk, step_free or vehicle');
  }
  if (profile.kind === 'vehicle' && !(isFiniteNumber(profile.heightM) && profile.heightM > 0)) {
    throw new TypeError('a vehicle needs a height');
  }
  return {
    profile,
    publicOnly: true,
    closedEdges: closedIds(closed?.paths, 'paths', (ref) => graph.edgeIndex(ref)),
    closedConnectors: closedIds(closed?.connectors, 'connectors', (ref) =>
      graph.connectorIndex(ref),
    ),
    graph,
  };
}

/** What is asked of `wayfindingLargestGroupV2`. */
export interface WayfindingGroupRequestV2 extends Omit<
  WayfindingReachRequestV2,
  'from' | 'towards'
> {
  /** Whether a place counts in the size of a group, and is given back. */
  readonly counts: (place: WayfindingGraphPlaceV2) => boolean;
}

/**
 * The public places that count and lie in the largest group of them that all reach one another,
 * by reference; of groups as large as each other, all of them, so that no order of a layer
 * decides. Of a place no route reaches there is no group. Throws as `wayfindingReachV2` does.
 */
export function wayfindingLargestGroupV2(
  graph: WayfindingGraphV2,
  request: WayfindingGroupRequestV2,
): readonly string[] {
  const { ends, onward } = network(reachRules(graph, request), request.doors);
  const groupOf = nodeGroups(graph.nodes.length, onward);
  const groups = new Map<string, string[]>();
  graph.places.forEach((place, index) => {
    const end = ends[index] ?? null;
    if (end === null || !request.counts(place)) return;
    const { from, to } = item(graph.edges, end.edge);
    // Midway on a one-way path with no way back to its start, a place is in a group with those
    // at the same point alone.
    const key =
      end.node === null && groupOf[from] !== groupOf[to]
        ? `${String(end.edge)} ${String(end.alongM)}`
        : String(groupOf[end.node ?? from]);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [place.ref]);
    else group.push(place.ref);
  });
  let size = 0;
  for (const { length } of groups.values()) size = Math.max(size, length);
  return [...groups.values()].filter(({ length }) => length === size).flat();
}

/** Tells `visit` each node one step on from `node` (`towards`: one step back). */
type Onward = (node: number, towards: boolean, visit: (to: number) => void) => void;

/**
 * For each node the number of its group: the nodes that all have a way to one another share one.
 * Two passes over the network, however many groups there are (Kosaraju): first the nodes by when
 * every way on from them has been followed, then from the last of those back along the ways in.
 */
function nodeGroups(count: number, onward: Onward): Int32Array {
  const [seen, left]: [Uint8Array, number[]] = [new Uint8Array(count), []];
  for (let root = 0; root < count; root += 1) {
    const open = [root];
    for (let node = open.pop(); node !== undefined; node = open.pop()) {
      // Below 0: a node seen before, which all that lies beyond it has now been followed from.
      if (node < 0) left.push(~node);
      else if (seen[node] === 0) {
        seen[node] = 1;
        open.push(~node);
        onward(node, false, (to) => {
          if (seen[to] === 0) open.push(to);
        });
      }
    }
  }
  const groupOf = new Int32Array(count).fill(-1);
  for (const root of left.reverse()) {
    if (groupOf[root] !== -1) continue;
    groupOf[root] = root;
    const open = [root];
    for (let node = open.pop(); node !== undefined; node = open.pop()) {
      onward(node, true, (to) => {
        if (groupOf[to] !== -1) return;
        groupOf[to] = root;
        open.push(to);
      });
    }
  }
  return groupOf;
}

/** Where the places stand under `rules`, by index, and which nodes are a step apart. */
function network(rules: Rules, doors: WayfindingDoorsV2 | undefined) {
  const { graph } = rules;
  // A place's door depends on the profile and the closures alone, so it is found once.
  const ends = graph.places.map((place, index): Anchor | null => {
    if (place.audience === 'hidden') return null;
    return placeAnchor(rules, index, doors?.paths[index]);
  });
  const onward: Onward = (node, towards, visit) => {
    for (const link of item(graph.links, node)) {
      if (link.kind === 'path') {
        if (!pathAdmits(rules, link.edge)) continue;
        if (link.forward !== towards || pathAdmitsBackward(rules, link.edge)) visit(link.to);
        continue;
      }
      item(graph.connectors, link.connector).points.forEach((point, toPoint) => {
        if (toPoint === link.point) return;
        const [on, off] = towards ? [toPoint, link.point] : [link.point, toPoint];
        if (rideAdmits(rules, link.connector, on, off)) visit(point.node);
      });
    }
  };
  return { ends, onward };
}

/**
 * One walk of the network after another under the same rules: the places reached from any of
 * `starts` (`towards`: those that reach any of them), as indexes.
 */
function walker(
  rules: Rules,
  doors: WayfindingDoorsV2 | undefined,
): (starts: readonly number[], towards: boolean) => Set<number> {
  const { graph } = rules;
  const { ends, onward } = network(rules, doors);
  // The places standing on each node, or midway on a path that ends there: a walk then looks at
  // the places it passes alone, and a map in thousands of pieces is walked piece by piece.
  const beside = new Map<number, number[]>();
  const put = (node: number, place: number) => {
    const list = beside.get(node);
    if (list === undefined) beside.set(node, [place]);
    else list.push(place);
  };
  ends.forEach((end, place) => {
    if (end === null) return;
    if (end.node !== null) return put(end.node, place);
    const { from, to } = item(graph.edges, end.edge);
    put(from, place);
    if (to !== from) put(to, place);
  });
  /** The walk each node was last seen in, by its number. */
  const seenIn = new Uint32Array(graph.nodes.length);
  let walks = 0;
  return (starts, towards) => {
    const reached = new Set<number>();
    walks += 1;
    const seen = (node: number) => seenIn[node] === walks;
    const open: number[] = [];
    const passed: number[] = [];
    const visit = (node: number) => {
      if (seen(node)) return;
      seenIn[node] = walks;
      open.push(node);
      passed.push(node);
    };
    /** For a path some start stands midway on, how far along the first is (towards: the last). */
    const midway = new Map<number, number>();
    for (const index of starts) {
      const start = ends[index] ?? null;
      if (start === null) continue;
      if (start.node !== null) {
        visit(start.node);
        continue;
      }
      const other = midway.get(start.edge) ?? start.alongM;
      midway.set(start.edge, (towards ? Math.max : Math.min)(other, start.alongM));
      // Off along the path as it is drawn; towards a start, in along it, so the ends change over.
      const { from, to } = item(graph.edges, start.edge);
      visit(towards ? from : to);
      if (pathAdmitsBackward(rules, start.edge)) visit(towards ? to : from);
    }
    for (let node = open.pop(); node !== undefined; node = open.pop()) onward(node, towards, visit);
    const arrive = (place: number) => {
      const end = ends[place] ?? null;
      if (end === null || reached.has(place)) return;
      const back = pathAdmitsBackward(rules, end.edge);
      const { from, to } = item(graph.edges, end.edge);
      const arrives =
        end.node !== null
          ? seen(end.node)
          : seen(towards ? to : from) || (back && seen(towards ? from : to));
      const start = end.node === null ? midway.get(end.edge) : undefined;
      const alongOnePath =
        start !== undefined && ((towards ? start >= end.alongM : end.alongM >= start) || back);
      if (arrives || alongOnePath) reached.add(place);
    };
    for (const node of passed) beside.get(node)?.forEach(arrive);
    // Off a one-way path only its far end is passed, and that one lists every place on it too.
    return reached;
  };
}
