import { describe, expect, it } from 'vitest';
import { buildWayfindingGraph, wayfindingMapCentre } from './wayfinding-graph.ts';
import {
  at,
  DOCK_ROAD_M,
  EAST_ROAD_M,
  lengthOf,
  mapOf,
  place,
  road,
  ROAD,
  wayfindingFixture,
} from './wayfinding.test-support.ts';

describe('buildWayfindingGraph', () => {
  const map = wayfindingFixture();
  const graph = buildWayfindingGraph(map);
  const nodeAt = (east: number, north: number) => {
    const [lon, lat] = at(east, north);
    return graph.nodes.findIndex((node) => node.lon === lon && node.lat === lat);
  };

  it('makes one node for each distinct road end and one edge for each road', () => {
    // G, A, B, C, D, E, F, H and J: a bend of a road is not a node.
    expect(graph.nodes).toHaveLength(9);
    expect(graph.edges).toHaveLength(map.roads.features.length);
    expect(nodeAt(110, 50)).toBe(-1);
    for (const [n, edge] of graph.edges.entries()) {
      const points = map.roads.features[n]?.geometry.coordinates ?? [];
      expect(edge.coordinates).toEqual(points);
      expect(graph.nodes[edge.from]).toEqual({ lon: points[0]?.[0], lat: points[0]?.[1] });
      expect(graph.nodes[edge.to]).toEqual({ lon: points.at(-1)?.[0], lat: points.at(-1)?.[1] });
    }
  });

  it('joins the roads that end on the same coordinate', () => {
    const b = nodeAt(0, 0);
    expect(graph.edges[ROAD.southWest]?.to).toBe(b);
    expect(graph.edges[ROAD.southEast]?.from).toBe(b);
    expect(graph.edges[ROAD.middle]?.from).toBe(b);
    expect(graph.links[b]?.map((link) => link.edge).sort()).toEqual(
      [ROAD.southWest, ROAD.southEast, ROAD.middle].sort(),
    );
  });

  it('weighs an edge by its length in metres along its vertices', () => {
    const lengths = graph.edges.map((edge) => edge.lengthM);
    expect(lengths[ROAD.gate]).toBeCloseTo(50, 1);
    expect(lengths[ROAD.southWest]).toBeCloseTo(100, 1);
    expect(lengths[ROAD.east]).toBeCloseTo(EAST_ROAD_M, 1);
    expect(lengths[ROAD.dock]).toBeCloseTo(DOCK_ROAD_M, 1);
    for (const edge of graph.edges) {
      expect(edge.lengthM).toBeCloseTo(lengthOf(edge.coordinates), 2);
      expect(edge.alongM[0]).toBe(0);
      expect(edge.alongM.at(-1)).toBe(edge.lengthM);
      expect(edge.alongM).toHaveLength(edge.coordinates.length);
      expect(edge.xy).toHaveLength(edge.coordinates.length);
    }
    // The straight line from one end of the bent road to the other is shorter than the road.
    expect(lengths[ROAD.east]).toBeGreaterThan(101);
  });

  it('lets a two-way road be left from both ends and a one-way road from its start only', () => {
    const [d, e] = [nodeAt(100, 100), nodeAt(0, 100)];
    expect(graph.edges[ROAD.northOneWay]).toMatchObject({ from: d, to: e, oneway: true });
    expect(graph.links[d]).toContainEqual({ edge: ROAD.northOneWay, to: e, forward: true });
    expect(graph.links[e]?.some((link) => link.edge === ROAD.northOneWay)).toBe(false);
    expect(graph.links[e]).toContainEqual({
      edge: ROAD.northWest,
      to: nodeAt(-100, 100),
      forward: true,
    });
    expect(graph.links[nodeAt(-100, 100)]).toContainEqual({
      edge: ROAD.northWest,
      to: e,
      forward: false,
    });
    expect(graph.links.flat()).toHaveLength(2 * graph.edges.length - 1);
  });

  it('carries the name and the height limit of each road', () => {
    expect(graph.edges[ROAD.middle]).toMatchObject({ name: 'Middle Road', maxHeightM: 4.2 });
    expect(graph.edges[ROAD.dock]).toMatchObject({ name: null, maxHeightM: null });
  });

  it('measures from the centre of the map', () => {
    expect(graph.origin).toEqual(wayfindingMapCentre(map));
    const [west, south] = at(-160, -95);
    const [east, north] = at(165, 145);
    expect(graph.origin.lon).toBeCloseTo((west + east) / 2, 9);
    expect(graph.origin.lat).toBeCloseTo((south + north) / 2, 9);
  });

  it('keeps two roads between the same two junctions as two edges', () => {
    const twice = buildWayfindingGraph(
      mapOf(
        [road([at(0, 0), at(50, 0)]), road([at(0, 0), at(25, 20), at(50, 0)], { oneway: true })],
        [place('Dock', 'dock', at(0, 0))],
      ),
    );
    expect(twice.nodes).toHaveLength(2);
    expect(twice.edges).toHaveLength(2);
    expect(twice.links.map((links) => links.length)).toEqual([2, 1]);
  });
});
