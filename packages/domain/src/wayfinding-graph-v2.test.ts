import { describe, expect, it } from 'vitest';
import type { CheckedWayfindingMap } from './wayfinding-checked.ts';
import { buildWayfindingGraphV2, WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { findWayfindingRouteV2 } from './wayfinding-route-v2.ts';
import {
  checkedForTest,
  CONNECTOR_V2,
  PATH_V2,
  PLACE_V2,
  wayfindingV2Fixture,
} from './wayfinding-v2.test-support.ts';
import { at, lengthOf } from './wayfinding.test-support.ts';

describe('buildWayfindingGraphV2: only a checked map', () => {
  it('throws for a document cast to the type, before reading it', () => {
    const forged = { map: wayfindingV2Fixture() } as unknown as CheckedWayfindingMap;
    expect(() => buildWayfindingGraphV2(forged)).toThrow(/Not a checked wayfinding map/);
    // Nothing is read from it: a getter that would throw is never reached.
    const trap = {
      get map(): never {
        throw new Error('read');
      },
    } as unknown as CheckedWayfindingMap;
    expect(() => buildWayfindingGraphV2(trap)).toThrow(/Not a checked wayfinding map/);
  });

  it('throws for a copy of a checked map', () => {
    const checked = checkedForTest(wayfindingV2Fixture());
    const copy = JSON.parse(JSON.stringify(checked)) as CheckedWayfindingMap;
    expect(() => buildWayfindingGraphV2(copy)).toThrow(/Not a checked wayfinding map/);
    expect(() => buildWayfindingGraphV2({ ...checked } as CheckedWayfindingMap)).toThrow();
  });

  it('is the one way to make a graph: the route finder refuses anything else', () => {
    const graph = buildWayfindingGraphV2(checkedForTest(wayfindingV2Fixture()));
    expect(WayfindingGraphV2.is(graph)).toBe(true);
    const copy = { ...graph } as unknown as WayfindingGraphV2;
    expect(WayfindingGraphV2.is(copy)).toBe(false);
    const request = {
      from: { kind: 'place', ref: PLACE_V2.reception },
      to: { kind: 'place', ref: PLACE_V2.room },
      profile: { kind: 'walk' },
    } as const;
    expect(() => findWayfindingRouteV2(copy, request)).toThrow(/Not a wayfinding graph/);
    expect(findWayfindingRouteV2(graph, request).kind).toBe('route');
    expect(Object.isFrozen(graph)).toBe(true);
  });
});

describe('buildWayfindingGraphV2 on the building fixture', () => {
  const map = wayfindingV2Fixture();
  const graph = buildWayfindingGraphV2(checkedForTest(map));
  const level = (ref: string) => graph.levels.findIndex((entry) => entry.ref === ref);
  const nodeAt = (ref: string, east: number, north: number) => {
    const [lon, lat] = at(east, north);
    return graph.nodes.findIndex(
      (node) => node.level === level(ref) && node.lon === lon && node.lat === lat,
    );
  };

  it('makes a node for each path end of each level: one coordinate on two levels is two nodes', () => {
    // ground: P, Q, D, R, W; g: D, H, L, S, X, W; l1: L, H, S, D; b1: R, K, L.
    expect(graph.nodes).toHaveLength(5 + 6 + 4 + 3);
    const doors = ['ground', 'g', 'l1'].map((ref) => nodeAt(ref, 0, 0));
    expect(new Set(doors).size).toBe(3);
    expect(doors.every((node) => node !== -1)).toBe(true);
  });

  it('keeps each path as one edge on its level, with its rules, length and geometry', () => {
    expect(graph.edges).toHaveLength(map.paths.features.length);
    for (const [n, edge] of graph.edges.entries()) {
      const path = map.paths.features[n];
      if (path === undefined) throw new Error('unreachable');
      expect(edge.level).toBe(level(path.properties.level));
      expect(edge.coordinates).toEqual(path.geometry.coordinates);
      expect(edge.lengthM).toBeCloseTo(lengthOf(path.geometry.coordinates), 2);
      expect([edge.modes, edge.stepFree, edge.oneway, edge.maxHeightM, edge.audience]).toEqual([
        path.properties.modes,
        path.properties.step_free,
        path.properties.oneway,
        path.properties.max_height_m,
        path.properties.audience,
      ]);
      expect(graph.levels[edge.level]?.edges).toContain(n);
    }
    const bays = graph.edges[PATH_V2.basementRampToBays];
    expect(bays?.from).toBe(nodeAt('b1', -20, -30));
    expect(bays?.to).toBe(nodeAt('b1', 30, -10));
  });

  it('gives every ordered pair of a connector its own hop: one lift ride is one hop', () => {
    const lift = graph.connectorByKey.get(CONNECTOR_V2.lift);
    const hops = graph.hops.filter((hop) => hop.connector === lift);
    // Three levels: six hops, including basement to level 1 directly.
    expect(hops).toHaveLength(6);
    const down = hops.find((hop) => hop.fromLevel === level('l1') && hop.toLevel === level('b1'));
    expect(down).toMatchObject({ kind: 'lift', fromPoint: 2, toPoint: 0, ordinalChange: -2 });
    expect(down?.horizontalM).toBe(0);
    expect(down?.from).toBe(nodeAt('l1', 40, 0));
    expect(down?.to).toBe(nodeAt('b1', 40, 0));
    // Two points: two hops each. 6 + 2 + 2 + 2 + 2.
    expect(graph.hops).toHaveLength(14);
    for (const hop of graph.hops) {
      expect(graph.links[hop.from]).toContainEqual({
        kind: 'hop',
        hop: graph.hops.indexOf(hop),
        to: hop.to,
      });
    }
  });

  it('lets every path be left from both ends: the route finder decides who may', () => {
    const road = PATH_V2.road;
    const edge = graph.edges[road];
    if (edge === undefined) throw new Error('unreachable');
    expect(graph.links[edge.from]).toContainEqual({
      kind: 'path',
      edge: road,
      to: edge.to,
      forward: true,
    });
    expect(graph.links[edge.to]).toContainEqual({
      kind: 'path',
      edge: road,
      to: edge.from,
      forward: false,
    });
  });

  it('finds levels, places and connectors by reference whatever their capitals', () => {
    expect(graph.levelByKey.get('l1')).toBe(level('l1'));
    expect(graph.placeByKey.get(PLACE_V2.room)).toBe(
      map.places.features.findIndex((place) => place.properties.ref === PLACE_V2.room),
    );
    expect(graph.connectorByKey.get('lift-a')).toBe(1);
  });
});
