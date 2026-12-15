import type {
  WayfindingAudience,
  WayfindingConnectorDirection,
  WayfindingConnectorKind,
  WayfindingCoordinate,
  WayfindingModes,
  WayfindingPathOneway,
  WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import { wayfindingRefKey } from '@tinnox/contracts';
import { assertCheckedWayfindingMap, type CheckedWayfindingMap } from './wayfinding-checked.ts';
import {
  coordinateKey,
  distanceM,
  item,
  localFrame,
  toMetres,
  type WayfindingLonLat,
  type Xy,
} from './wayfinding-metres.ts';

// The network of a checked format 2 map as a graph, across levels.
//
// A node is a path end on one level: the checked map guarantees that paths of a level which
// meet end on the identical coordinate, and that a coordinate on one level never joins the same
// coordinate on another (wayfinding-checked.ts, items 4 and 5), so a node is found by its level
// and its exact coordinate, and nothing is snapped here. An edge is one path, kept in its drawn
// direction. A hop is one way through a connector, from one of its points to another: a lift
// that joins three levels gives six hops, so that riding it from the basement to level 1 is
// one wait, not two. A level changes only by a hop.
//
// The graph is the same for every profile, closure and audience: the route finder decides per
// request which edges and hops it may use (wayfinding-route-v2.ts). It holds what that decision
// reads (modes, step_free, oneway, direction, max_height_m, audience) and what a route has to
// say (references, names, geometry), so neither the route finder nor directions (step 1.4) go
// back to the document.
//
// It relies on the guarantees listed in wayfinding-checked.ts and on nothing else; it does not
// check the map again.

/** A level of the map. Its id is its index in the levels layer. */
export interface WayfindingGraphLevelV2 {
  readonly ref: string;
  readonly name: string;
  readonly shortName: string;
  readonly ordinal: number;
  readonly building: string | null;
  readonly outdoor: boolean;
  readonly audience: WayfindingAudience;
  /** The edges on this level, in the paths layer's order. */
  readonly edges: readonly number[];
}

/** A junction or a dead end of one level. Its id is its index in `nodes`. */
export interface WayfindingNodeV2 {
  readonly level: number;
  readonly lon: number;
  readonly lat: number;
  /** In local metres about the graph's origin. */
  readonly xy: Xy;
}

/** One path. Its id is its index in `edges`, which is the path's index in the paths layer. */
export interface WayfindingEdgeV2 {
  readonly ref: string | null;
  readonly name: string | null;
  readonly level: number;
  /** The node the path was drawn from, and the node it was drawn to. */
  readonly from: number;
  readonly to: number;
  readonly modes: WayfindingModes;
  readonly stepFree: boolean;
  readonly oneway: WayfindingPathOneway;
  readonly maxHeightM: number | null;
  readonly audience: WayfindingAudience;
  /** The length along the path's vertices, in metres. */
  readonly lengthM: number;
  /** The path's vertices in the drawn order, `[lon, lat]`. */
  readonly coordinates: readonly (readonly [number, number])[];
  /** The same vertices in local metres. */
  readonly xy: readonly Xy[];
  /** The distance from the path's start to each vertex: 0 first, `lengthM` last. */
  readonly alongM: readonly number[];
}

/** One way through a connector, from its point `fromPoint` to its point `toPoint`. */
export interface WayfindingHopV2 {
  /** The connector's index in the connectors layer. */
  readonly connector: number;
  readonly ref: string;
  readonly kind: WayfindingConnectorKind;
  readonly name: string | null;
  readonly modes: WayfindingModes;
  readonly stepFree: boolean;
  readonly direction: WayfindingConnectorDirection;
  readonly maxHeightM: number | null;
  readonly audience: WayfindingAudience;
  readonly fromPoint: number;
  readonly toPoint: number;
  readonly from: number;
  readonly to: number;
  readonly fromLevel: number;
  readonly toLevel: number;
  /** The difference of the two levels' ordinals: 0 for a door between two buildings' floors. */
  readonly ordinalChange: number;
  /** The straight distance between the two points, on the ground, in metres. */
  readonly horizontalM: number;
}

/** A way out of a node: along an edge (with or against its drawn direction), or through a hop. */
export type WayfindingLinkV2 =
  | { readonly kind: 'path'; readonly edge: number; readonly to: number; readonly forward: boolean }
  | { readonly kind: 'hop'; readonly hop: number; readonly to: number };

/** A place of the map, where a route may start or end. Its id is its index in the places layer. */
export interface WayfindingGraphPlaceV2 {
  readonly ref: string;
  readonly name: string;
  readonly kind: WayfindingPlaceKindV2;
  readonly code: string | null;
  readonly level: number;
  readonly lon: number;
  readonly lat: number;
  readonly xy: Xy;
  readonly audience: WayfindingAudience;
}

/** What a graph holds. */
export interface WayfindingGraphV2Parts {
  /** The centre of the map: the origin of the local metres every distance is measured in. */
  readonly origin: WayfindingLonLat;
  readonly levels: readonly WayfindingGraphLevelV2[];
  readonly nodes: readonly WayfindingNodeV2[];
  readonly edges: readonly WayfindingEdgeV2[];
  readonly hops: readonly WayfindingHopV2[];
  /** For each node, every way out of it, whoever may take it. */
  readonly links: readonly (readonly WayfindingLinkV2[])[];
  readonly places: readonly WayfindingGraphPlaceV2[];
  /** Level and place ids by `wayfindingRefKey` of their reference. */
  readonly levelByKey: ReadonlyMap<string, number>;
  readonly placeByKey: ReadonlyMap<string, number>;
  /** Edge and connector ids by `wayfindingRefKey` of their reference: what closures name. */
  readonly edgeByKey: ReadonlyMap<string, number>;
  readonly connectorByKey: ReadonlyMap<string, number>;
}

/** What the constructor asks for, so that only this module makes a graph. */
const BUILD = Symbol('buildWayfindingGraphV2');

/** The constructor, handed out of the class once. */
let make: (parts: WayfindingGraphV2Parts) => WayfindingGraphV2;

/**
 * The graph of one checked map. Made only by `buildWayfindingGraphV2`, so the route finder,
 * which takes a graph, routes only on a map the checker accepted.
 */
export class WayfindingGraphV2 implements WayfindingGraphV2Parts {
  readonly #built = true;
  readonly origin: WayfindingLonLat;
  readonly levels: readonly WayfindingGraphLevelV2[];
  readonly nodes: readonly WayfindingNodeV2[];
  readonly edges: readonly WayfindingEdgeV2[];
  readonly hops: readonly WayfindingHopV2[];
  readonly links: readonly (readonly WayfindingLinkV2[])[];
  readonly places: readonly WayfindingGraphPlaceV2[];
  readonly levelByKey: ReadonlyMap<string, number>;
  readonly placeByKey: ReadonlyMap<string, number>;
  readonly edgeByKey: ReadonlyMap<string, number>;
  readonly connectorByKey: ReadonlyMap<string, number>;

  private constructor(token: typeof BUILD, parts: WayfindingGraphV2Parts) {
    if (token !== BUILD) throw new TypeError('A wayfinding graph is built from a checked map.');
    this.origin = parts.origin;
    this.levels = parts.levels;
    this.nodes = parts.nodes;
    this.edges = parts.edges;
    this.hops = parts.hops;
    this.links = parts.links;
    this.places = parts.places;
    this.levelByKey = parts.levelByKey;
    this.placeByKey = parts.placeByKey;
    this.edgeByKey = parts.edgeByKey;
    this.connectorByKey = parts.connectorByKey;
    Object.freeze(this);
  }

  /** True only for a graph `buildWayfindingGraphV2` made. */
  static is(value: unknown): value is WayfindingGraphV2 {
    return typeof value === 'object' && value !== null && #built in value && value.#built;
  }

  static {
    make = (parts) => new WayfindingGraphV2(BUILD, parts);
  }
}

/** The centre of the bounding box of every coordinate of the map's levels, paths and places. */
function centreOf(map: CheckedWayfindingMap['map']): WayfindingLonLat {
  let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity];
  const take = (point: Readonly<WayfindingCoordinate>) => {
    if (point[0] < west) west = point[0];
    if (point[0] > east) east = point[0];
    if (point[1] < south) south = point[1];
    if (point[1] > north) north = point[1];
  };
  for (const level of map.levels.features) {
    for (const ring of level.geometry.coordinates) ring.forEach(take);
  }
  for (const path of map.paths.features) path.geometry.coordinates.forEach(take);
  for (const place of map.places.features) take(place.geometry.coordinates);
  for (const connector of map.connectors.features) connector.geometry.coordinates.forEach(take);
  return west > east ? { lon: 0, lat: 0 } : { lon: (west + east) / 2, lat: (south + north) / 2 };
}

/**
 * Builds the graph of a checked map. Throws, before reading anything, for anything that is not
 * one (`assertCheckedWayfindingMap`): a document cast to the type is refused here.
 */
export function buildWayfindingGraphV2(checked: CheckedWayfindingMap): WayfindingGraphV2 {
  assertCheckedWayfindingMap(checked);
  const { map } = checked;
  const origin = centreOf(map);
  const frame = localFrame(origin);
  const metres = (point: Readonly<WayfindingCoordinate>) => toMetres(frame, point[0], point[1]);

  // References inside the document name a level letter for letter (contracts, wayfinding-v2.ts).
  const levelByRef = new Map<string, number>();
  const levelByKey = new Map<string, number>();
  const levelEdges: number[][] = [];
  map.levels.features.forEach(({ properties }, index) => {
    levelByRef.set(properties.ref, index);
    levelByKey.set(wayfindingRefKey(properties.ref), index);
    levelEdges.push([]);
  });
  const levelOf = (ref: string): number => {
    const index = levelByRef.get(ref);
    if (index === undefined) throw new Error(`unreachable: no level ${ref} in a checked map`);
    return index;
  };

  const nodes: WayfindingNodeV2[] = [];
  const links: WayfindingLinkV2[][] = [];
  const nodeByKey = new Map<string, number>();
  const nodeAt = (level: number, point: Readonly<WayfindingCoordinate>): number => {
    const key = `${level}|${coordinateKey(point)}`;
    const known = nodeByKey.get(key);
    if (known !== undefined) return known;
    nodeByKey.set(key, nodes.length);
    nodes.push({ level, lon: point[0], lat: point[1], xy: metres(point) });
    links.push([]);
    return nodes.length - 1;
  };

  const edgeByKey = new Map<string, number>();
  const edges = map.paths.features.map((path, index): WayfindingEdgeV2 => {
    const { properties } = path;
    const coordinates = path.geometry.coordinates;
    const level = levelOf(properties.level);
    const xy = coordinates.map(metres);
    const alongM = [0];
    for (let n = 1; n < xy.length; n += 1) {
      alongM.push(item(alongM, n - 1) + distanceM(item(xy, n - 1), item(xy, n)));
    }
    const from = nodeAt(level, item(coordinates, 0));
    const to = nodeAt(level, item(coordinates, coordinates.length - 1));
    item(links, from).push({ kind: 'path', edge: index, to, forward: true });
    item(links, to).push({ kind: 'path', edge: index, to: from, forward: false });
    item(levelEdges, level).push(index);
    if (properties.ref !== null) edgeByKey.set(wayfindingRefKey(properties.ref), index);
    return {
      ref: properties.ref,
      name: properties.name,
      level,
      from,
      to,
      modes: properties.modes,
      stepFree: properties.step_free,
      oneway: properties.oneway,
      maxHeightM: properties.max_height_m,
      audience: properties.audience,
      lengthM: item(alongM, alongM.length - 1),
      coordinates,
      xy,
      alongM,
    };
  });

  const levels = map.levels.features.map(({ properties }, index): WayfindingGraphLevelV2 => ({
    ref: properties.ref,
    name: properties.name,
    shortName: properties.short_name,
    ordinal: properties.ordinal,
    building: properties.building,
    outdoor: properties.outdoor,
    audience: properties.audience,
    edges: item(levelEdges, index),
  }));

  // Every ordered pair of a connector's points, in either direction: the route finder reads
  // `direction` (forward is from a point to one listed after it), so the graph keeps both.
  const hops: WayfindingHopV2[] = [];
  const connectorByKey = new Map<string, number>();
  map.connectors.features.forEach((connector, index) => {
    const { properties } = connector;
    connectorByKey.set(wayfindingRefKey(properties.ref), index);
    const points = connector.geometry.coordinates;
    const joined = properties.levels.map(levelOf);
    // Item 6: each point is a path end of its level, so `nodeAt` finds the node it already made.
    const at = joined.map((level, n) => nodeAt(level, item(points, n)));
    for (let fromPoint = 0; fromPoint < at.length; fromPoint += 1) {
      for (let toPoint = 0; toPoint < at.length; toPoint += 1) {
        if (fromPoint === toPoint) continue;
        const [from, to] = [item(at, fromPoint), item(at, toPoint)];
        const [fromLevel, toLevel] = [item(joined, fromPoint), item(joined, toPoint)];
        const hop = hops.length;
        hops.push({
          connector: index,
          ref: properties.ref,
          kind: properties.kind,
          name: properties.name,
          modes: properties.modes,
          stepFree: properties.step_free,
          direction: properties.direction,
          maxHeightM: properties.max_height_m,
          audience: properties.audience,
          fromPoint,
          toPoint,
          from,
          to,
          fromLevel,
          toLevel,
          ordinalChange: item(levels, toLevel).ordinal - item(levels, fromLevel).ordinal,
          horizontalM: distanceM(item(nodes, from).xy, item(nodes, to).xy),
        });
        item(links, from).push({ kind: 'hop', hop, to });
      }
    }
  });

  const placeByKey = new Map<string, number>();
  const places = map.places.features.map(({ properties, geometry }, index) => {
    placeByKey.set(wayfindingRefKey(properties.ref), index);
    const [lon, lat] = geometry.coordinates;
    return {
      ref: properties.ref,
      name: properties.name,
      kind: properties.kind,
      code: properties.code,
      level: levelOf(properties.level),
      lon,
      lat,
      xy: metres(geometry.coordinates),
      audience: properties.audience,
    };
  });

  return make({
    origin,
    levels,
    nodes,
    edges,
    hops,
    links,
    places,
    levelByKey,
    placeByKey,
    edgeByKey,
    connectorByKey,
  });
}
