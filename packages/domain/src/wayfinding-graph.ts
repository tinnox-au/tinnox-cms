import type { WayfindingCoordinate, WayfindingMap } from '@tinnox/contracts';
import {
  coordinateKey,
  distanceM,
  item,
  localFrame,
  toMetres,
  type WayfindingLonLat,
  type Xy,
} from './wayfinding-metres.ts';

// The road network of a checked map as a graph: a node for each distinct road end, an edge for
// each road. The checker guarantees that roads which meet end on the identical coordinate, so
// nodes are matched by exact coordinate and nothing is snapped here. It also refuses two roads
// drawn over the same stretch (`overlapping_roads`), so two edges between the same two nodes are
// two different roads (a loop), never a copy that would let a two-way edge undo a one-way one.

export type { WayfindingLonLat, Xy as WayfindingXy } from './wayfinding-metres.ts';

/** A junction or a dead end. Its id is its index in `WayfindingGraph.nodes`. */
export interface WayfindingNode {
  readonly lon: number;
  readonly lat: number;
}

/** One road. Its id is its index in `WayfindingGraph.edges`, which is the road's index in the map. */
export interface WayfindingEdge {
  readonly name: string | null;
  /** The node the road was drawn from, and the node it was drawn to. */
  readonly from: number;
  readonly to: number;
  /** True: travel only from `from` to `to`. False: both ways. */
  readonly oneway: boolean;
  /**
   * The clearance over the road, or null. Routing does not avoid a low road yet (that needs the
   * vehicle's height); `findRoute` returns the lowest on the route for the page to show.
   */
  readonly maxHeightM: number | null;
  /** The length along the road's vertices, in metres. */
  readonly lengthM: number;
  /** The road's vertices in the drawn order, `[lon, lat]`. */
  readonly coordinates: readonly WayfindingCoordinate[];
  /** The same vertices in local metres about `WayfindingGraph.origin`. */
  readonly xy: readonly Xy[];
  /** The distance from the start of the road to each vertex, in metres: 0 first, `lengthM` last. */
  readonly alongM: readonly number[];
}

/** One way out of a node: along `edge` to the node `to`, in the drawn direction or against it. */
export interface WayfindingLink {
  readonly edge: number;
  readonly to: number;
  readonly forward: boolean;
}

export interface WayfindingGraph {
  /** The centre of the map: the origin of the local metres every distance is measured in. */
  readonly origin: WayfindingLonLat;
  readonly nodes: readonly WayfindingNode[];
  readonly edges: readonly WayfindingEdge[];
  /** For each node, the ways out of it. A one-way road is a way out of its `from` node only. */
  readonly links: readonly (readonly WayfindingLink[])[];
}

/** The centre of the bounding box of everything in the map. */
export function wayfindingMapCentre(map: WayfindingMap): WayfindingLonLat {
  let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity];
  const take = (point: WayfindingCoordinate) => {
    west = Math.min(west, point[0]);
    east = Math.max(east, point[0]);
    south = Math.min(south, point[1]);
    north = Math.max(north, point[1]);
  };
  for (const road of map.roads.features) road.geometry.coordinates.forEach(take);
  for (const place of map.places.features) take(place.geometry.coordinates);
  for (const area of map.areas.features) {
    for (const points of area.geometry.coordinates) points.forEach(take);
  }
  return west > east ? { lon: 0, lat: 0 } : { lon: (west + east) / 2, lat: (south + north) / 2 };
}

/**
 * Builds the graph of a map that `checkWayfindingImport` returned. Each road becomes one edge,
 * weighted by its length in metres along its vertices, passable both ways unless `oneway` is
 * true (then only in the drawn direction).
 */
export function buildWayfindingGraph(map: WayfindingMap): WayfindingGraph {
  const origin = wayfindingMapCentre(map);
  const frame = localFrame(origin);
  const nodes: WayfindingNode[] = [];
  const links: WayfindingLink[][] = [];
  const idOf = new Map<string, number>();
  const nodeAt = (point: WayfindingCoordinate): number => {
    const key = coordinateKey(point);
    const known = idOf.get(key);
    if (known !== undefined) return known;
    idOf.set(key, nodes.length);
    nodes.push({ lon: point[0], lat: point[1] });
    links.push([]);
    return nodes.length - 1;
  };

  const edges = map.roads.features.map((road, edge): WayfindingEdge => {
    const coordinates = road.geometry.coordinates;
    const xy = coordinates.map((point) => toMetres(frame, point[0], point[1]));
    const alongM = [0];
    for (let n = 1; n < xy.length; n += 1) {
      alongM.push(item(alongM, n - 1) + distanceM(item(xy, n - 1), item(xy, n)));
    }
    const from = nodeAt(item(coordinates, 0));
    const to = nodeAt(item(coordinates, coordinates.length - 1));
    item(links, from).push({ edge, to, forward: true });
    if (!road.properties.oneway) item(links, to).push({ edge, to: from, forward: false });
    return {
      name: road.properties.name,
      from,
      to,
      oneway: road.properties.oneway,
      maxHeightM: road.properties.max_height_m,
      lengthM: item(alongM, alongM.length - 1),
      coordinates,
      xy,
      alongM,
    };
  });
  return { origin, nodes, edges, links };
}
