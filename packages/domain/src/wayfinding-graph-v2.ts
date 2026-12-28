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
import {
  assertCheckedWayfindingMap,
  wayfindingMapCentre,
  type CheckedWayfindingMap,
} from './wayfinding-checked.ts';
import {
  coordinateKey,
  distanceM,
  item,
  localFrame,
  toMetres,
  type WayfindingLonLat,
  type Xy,
} from './wayfinding-metres.ts';
import { wayfindingOutlines, type WayfindingOutlineAudience } from './wayfinding-outlines.ts';

// The network of a checked format 2 map as a graph, across levels.
//
// A node is a path end on one level: the checked map guarantees that paths of a level which
// meet end on the identical coordinate, and that a coordinate on one level never joins the same
// coordinate on another (wayfinding-checked.ts, items 4 and 5), so a node is found by its level
// and its exact coordinate, and nothing is snapped here. An edge is one path, kept in its drawn
// direction. A connector is kept once, with the node of each of its points; the route finder
// works out a ride from one point to another when the search reaches it, so a lift over thirty
// levels costs thirty links, not the 870 rides between them. A level changes only by a ride.
//
// The graph is the same for every profile, closure and audience: the route finder decides per
// request which edges and rides it may use (wayfinding-route-v2.ts). It holds what that decision
// reads (modes, step_free, oneway, direction, max_height_m, audience) and what a route has to
// say (references, names, geometry), so neither the route finder nor directions (step 1.4) go
// back to the document. The rooms are not part of it: directions ask for the outlines of a place
// they are about to name (`roomOutlines`), and it is worked out then.
//
// Order. Nothing the route finder decides may depend on the order of a layer: a map exported
// and imported again lists its features in another order, and must give the same route. So the
// nodes are numbered by level reference and coordinate, the ways out of each node are sorted by
// the key of the path or connector they take, and each path has a key (`WayfindingEdgeV2.key`)
// for the route finder to break a tie on. Edges keep the index of their path in the layer: that
// is what a route names.
//
// The graph is frozen at every depth when it is made, and its lookups are methods over private
// maps: what it answers cannot be changed after it was built.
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
  /** The building's name, when it has one; null for the ground of the site. */
  readonly buildingName: string | null;
  /** The building's audience; null for the ground of the site. */
  readonly buildingAudience: WayfindingAudience | null;
  readonly outdoor: boolean;
  readonly audience: WayfindingAudience;
  /** The edges on this level, in the paths layer's order. */
  readonly edges: readonly number[];
}

/** A junction or a dead end of one level. Its id is its index in `nodes`: by level, then place. */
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
  /**
   * What a tie between two paths is broken on: the reference's key for a path that has one
   * (these come first), else the level's reference and the path's first, second and last
   * coordinates, which no two paths of a level share (wayfinding-checked.ts, item 5).
   */
  readonly key: string;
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

/** One point of a connector: the level it serves there, and the node it stands on. */
export interface WayfindingConnectorPointV2 {
  readonly level: number;
  readonly node: number;
}

/** A connector. Its id is its index in the connectors layer. */
export interface WayfindingGraphConnectorV2 {
  readonly ref: string;
  readonly kind: WayfindingConnectorKind;
  readonly name: string | null;
  readonly modes: WayfindingModes;
  readonly stepFree: boolean;
  /** Read against the order of `points`, which is the order of the connector's `levels`. */
  readonly direction: WayfindingConnectorDirection;
  readonly maxHeightM: number | null;
  readonly audience: WayfindingAudience;
  readonly points: readonly WayfindingConnectorPointV2[];
}

/**
 * A way out of a node: along an edge (with or against its drawn direction), or into a
 * connector that stands on the node at its point `point`, to ride to any of its other points.
 */
export type WayfindingLinkV2 =
  | { readonly kind: 'path'; readonly edge: number; readonly to: number; readonly forward: boolean }
  | { readonly kind: 'connector'; readonly connector: number; readonly point: number };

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

/** What a graph holds, beside its lookups. */
export interface WayfindingGraphV2Parts {
  /** The centre of the map: the origin of the local metres every distance is measured in. */
  readonly origin: WayfindingLonLat;
  readonly levels: readonly WayfindingGraphLevelV2[];
  readonly nodes: readonly WayfindingNodeV2[];
  readonly edges: readonly WayfindingEdgeV2[];
  readonly connectors: readonly WayfindingGraphConnectorV2[];
  /** For each node, every way out of it, whoever may take it, sorted by the key of what it takes. */
  readonly links: readonly (readonly WayfindingLinkV2[])[];
  readonly places: readonly WayfindingGraphPlaceV2[];
}

interface Lookups {
  readonly level: ReadonlyMap<string, number>;
  readonly place: ReadonlyMap<string, number>;
  readonly edge: ReadonlyMap<string, number>;
  readonly connector: ReadonlyMap<string, number>;
  readonly outlines: ReturnType<typeof wayfindingOutlines>;
}

/** What the constructor asks for, so that only this module makes a graph. */
const BUILD = Symbol('buildWayfindingGraphV2');

/** The constructor, handed out of the class once. */
let make: (parts: WayfindingGraphV2Parts, lookups: Lookups) => WayfindingGraphV2;

/** Freezes `value` and everything in it, without recursion. */
function deepFreeze(value: object): void {
  const pending: object[] = [value];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (Object.isFrozen(next) && next !== value) continue;
    Object.freeze(next);
    for (const member of Object.values(next) as unknown[]) {
      if (typeof member === 'object' && member !== null && !Object.isFrozen(member)) {
        pending.push(member);
      }
    }
  }
}

/** The id of a reference, by `wayfindingRefKey`, or undefined for anything but a string. */
function lookUp(map: ReadonlyMap<string, number>, ref: unknown): number | undefined {
  return typeof ref === 'string' ? map.get(wayfindingRefKey(ref)) : undefined;
}

/**
 * The graph of one checked map. Made only by `buildWayfindingGraphV2`, so the route finder,
 * which takes a graph, routes only on a map the checker accepted.
 */
export class WayfindingGraphV2 implements WayfindingGraphV2Parts {
  readonly #built = true;
  readonly #lookups: Lookups;
  readonly origin: WayfindingLonLat;
  readonly levels: readonly WayfindingGraphLevelV2[];
  readonly nodes: readonly WayfindingNodeV2[];
  readonly edges: readonly WayfindingEdgeV2[];
  readonly connectors: readonly WayfindingGraphConnectorV2[];
  readonly links: readonly (readonly WayfindingLinkV2[])[];
  readonly places: readonly WayfindingGraphPlaceV2[];

  private constructor(token: typeof BUILD, parts: WayfindingGraphV2Parts, lookups: Lookups) {
    if (token !== BUILD) throw new TypeError('A wayfinding graph is built from a checked map.');
    deepFreeze(parts);
    this.#lookups = lookups;
    this.origin = parts.origin;
    this.levels = parts.levels;
    this.nodes = parts.nodes;
    this.edges = parts.edges;
    this.connectors = parts.connectors;
    this.links = parts.links;
    this.places = parts.places;
    Object.freeze(this);
  }

  /** The level with this reference, compared by `wayfindingRefKey`. */
  levelIndex(ref: unknown): number | undefined {
    return lookUp(this.#lookups.level, ref);
  }

  /** The place with this reference. */
  placeIndex(ref: unknown): number | undefined {
    return lookUp(this.#lookups.place, ref);
  }

  /** The edge (the path) with this reference: what a closure names. */
  edgeIndex(ref: unknown): number | undefined {
    return lookUp(this.#lookups.edge, ref);
  }

  /** The connector with this reference. */
  connectorIndex(ref: unknown): number | undefined {
    return lookUp(this.#lookups.connector, ref);
  }

  /**
   * The outlines of the rooms this place could be, as this audience sees them, their corners in
   * local metres: the room that is its own, and every one of its name within `withinM` of `near`
   * (wayfinding-outlines.ts). None where no room could be, and null where there are too many to
   * say. Never routed by.
   */
  roomOutlines(
    place: number,
    audience: WayfindingOutlineAudience,
    near: Xy,
    withinM: number,
  ): readonly (readonly Xy[])[] | null {
    return this.#lookups.outlines(place, audience, near, withinM);
  }

  /** True only for a graph `buildWayfindingGraphV2` made. */
  static is(value: unknown): value is WayfindingGraphV2 {
    return typeof value === 'object' && value !== null && #built in value && value.#built;
  }

  static {
    make = (parts, lookups) => new WayfindingGraphV2(BUILD, parts, lookups);
    // Nobody may replace a lookup or the check after the fact: a closure looked up by a method
    // someone swapped for one that finds nothing would close nothing.
    Object.freeze(this.prototype);
    Object.freeze(this);
  }
}

/** -1, 0 or 1, as `a` sorts before, with or after `b`. */
function compare(a: string | number, b: string | number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Builds the graph of a checked map. Throws, before reading anything, for anything that is not
 * one (`assertCheckedWayfindingMap`): a document cast to the type is refused here.
 */
export function buildWayfindingGraphV2(checked: CheckedWayfindingMap): WayfindingGraphV2 {
  assertCheckedWayfindingMap(checked);
  const { map } = checked;
  // The checker's own centre (wayfinding-checked.ts): every distance here is the one it measured.
  const origin: WayfindingLonLat = wayfindingMapCentre(map);
  const frame = localFrame(origin);
  const metres = (point: Readonly<WayfindingCoordinate>) => toMetres(frame, point[0], point[1]);

  // References inside the document name a level letter for letter (contracts, wayfinding-v2.ts).
  const levelByRef = new Map<string, number>();
  const levelByKey = new Map<string, number>();
  map.levels.features.forEach(({ properties }, index) => {
    levelByRef.set(properties.ref, index);
    levelByKey.set(wayfindingRefKey(properties.ref), index);
  });
  const levelOf = (ref: string): number => {
    const index = levelByRef.get(ref);
    if (index === undefined) throw new Error(`unreachable: no level ${ref} in a checked map`);
    return index;
  };
  const levelKey = (level: number) =>
    wayfindingRefKey(item(map.levels.features, level).properties.ref);

  // The nodes first, numbered by level reference and coordinate: never by a layer's order.
  // Item 6: each connector point is a path end of its level, so paths make every node.
  const spots = new Map<string, { level: number; point: Readonly<WayfindingCoordinate> }>();
  const spotKey = (level: number, point: Readonly<WayfindingCoordinate>) =>
    `${level}|${coordinateKey(point)}`;
  const spot = (level: number, point: Readonly<WayfindingCoordinate>) => {
    const key = spotKey(level, point);
    if (!spots.has(key)) spots.set(key, { level, point });
  };
  for (const path of map.paths.features) {
    const level = levelOf(path.properties.level);
    const points = path.geometry.coordinates;
    spot(level, item(points, 0));
    spot(level, item(points, points.length - 1));
  }
  map.connectors.features.forEach((connector) => {
    connector.properties.levels.forEach((ref, n) => {
      spot(levelOf(ref), item(connector.geometry.coordinates, n));
    });
  });
  const ordered = [...spots.entries()].sort(
    ([, a], [, b]) =>
      compare(levelKey(a.level), levelKey(b.level)) ||
      compare(a.point[0], b.point[0]) ||
      compare(a.point[1], b.point[1]),
  );
  const nodeByKey = new Map<string, number>();
  const nodes = ordered.map(([key, { level, point }], index): WayfindingNodeV2 => {
    nodeByKey.set(key, index);
    return { level, lon: point[0], lat: point[1], xy: metres(point) };
  });
  const nodeAt = (level: number, point: Readonly<WayfindingCoordinate>): number => {
    const node = nodeByKey.get(spotKey(level, point));
    if (node === undefined) throw new Error('unreachable: a path end that is not a node');
    return node;
  };

  const links: WayfindingLinkV2[][] = nodes.map(() => []);
  const levelEdges: number[][] = map.levels.features.map(() => []);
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
    const refKey = properties.ref === null ? null : wayfindingRefKey(properties.ref);
    if (refKey !== null) edgeByKey.set(refKey, index);
    const shape = [0, 1, coordinates.length - 1]
      .map((n) => coordinateKey(item(coordinates, n)))
      .join(';');
    return {
      ref: properties.ref,
      key: refKey === null ? `1|${levelKey(level)}|${shape}` : `0|${refKey}`,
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

  // A level names its building letter for letter (contracts, wayfinding-v2.ts).
  const buildingByRef = new Map(
    map.buildings.features.map(({ properties }) => [properties.ref, properties] as const),
  );
  const levels = map.levels.features.map(({ properties }, index): WayfindingGraphLevelV2 => ({
    ref: properties.ref,
    name: properties.name,
    shortName: properties.short_name,
    ordinal: properties.ordinal,
    building: properties.building,
    buildingName:
      properties.building === null ? null : (buildingByRef.get(properties.building)?.name ?? null),
    buildingAudience:
      properties.building === null
        ? null
        : (buildingByRef.get(properties.building)?.audience ?? null),
    outdoor: properties.outdoor,
    audience: properties.audience,
    edges: item(levelEdges, index),
  }));

  const connectorByKey = new Map<string, number>();
  const connectors = map.connectors.features.map((connector, index): WayfindingGraphConnectorV2 => {
    const { properties } = connector;
    connectorByKey.set(wayfindingRefKey(properties.ref), index);
    const points = properties.levels.map((ref, n) => {
      const level = levelOf(ref);
      const node = nodeAt(level, item(connector.geometry.coordinates, n));
      item(links, node).push({ kind: 'connector', connector: index, point: n });
      return { level, node };
    });
    return {
      ref: properties.ref,
      kind: properties.kind,
      name: properties.name,
      modes: properties.modes,
      stepFree: properties.step_free,
      direction: properties.direction,
      maxHeightM: properties.max_height_m,
      audience: properties.audience,
      points,
    };
  });

  // Each node's ways out, by the key of what they take: never by a layer's order.
  const linkKey = (link: WayfindingLinkV2): string =>
    link.kind === 'path'
      ? `p|${item(edges, link.edge).key}|${link.forward ? 0 : 1}`
      : `c|${wayfindingRefKey(item(connectors, link.connector).ref)}|${link.point}`;
  for (const out of links) out.sort((a, b) => compare(linkKey(a), linkKey(b)));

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

  return make(
    { origin, levels, nodes, edges, connectors, links, places },
    {
      level: levelByKey,
      place: placeByKey,
      edge: edgeByKey,
      connector: connectorByKey,
      outlines: wayfindingOutlines(map, metres),
    },
  );
}
