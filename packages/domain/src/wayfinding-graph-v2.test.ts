import { describe, expect, it } from 'vitest';
import type { CheckedWayfindingMap } from './wayfinding-checked.ts';
import { buildWayfindingGraphV2, WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { findWayfindingRouteV2 } from './wayfinding-route-v2.ts';
import {
  box,
  checkedForTest,
  CONNECTOR_V2,
  connectorV2,
  levelV2,
  mapV2,
  pathV2,
  placeV2,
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

  it('keeps each connector once, with the node of each point: one link per point', () => {
    const lift = graph.connectorIndex(CONNECTOR_V2.lift);
    if (lift === undefined) throw new Error('unreachable');
    const connector = graph.connectors[lift];
    expect(connector).toMatchObject({ kind: 'lift', ref: 'lift-a', direction: 'both' });
    expect(connector?.points).toEqual([
      { level: level('b1'), node: nodeAt('b1', 40, 0) },
      { level: level('g'), node: nodeAt('g', 40, 0) },
      { level: level('l1'), node: nodeAt('l1', 40, 0) },
    ]);
    // Rides are worked out by the route finder: the graph holds one link per point, 3 + 2 * 4.
    const rides = graph.links.flat().filter((link) => link.kind === 'connector');
    expect(rides).toHaveLength(11);
    for (const [index, { points }] of graph.connectors.entries()) {
      for (const [point, { node }] of points.entries()) {
        expect(graph.links[node]).toContainEqual({ kind: 'connector', connector: index, point });
      }
    }
  });

  it('stays near the size of the map with 200 connectors over 30 levels', () => {
    const levels = Array.from({ length: 30 }, (_, n) =>
      levelV2(`l${n}`, n, box(-10, -10, 410, 10)),
    );
    const big = buildWayfindingGraphV2(
      checkedForTest(
        mapV2({
          levels,
          places: [placeV2('a', 'l0', 'room', 'A', [0, 0])],
          // 100 short paths a level, whose 200 ends are where the 200 lifts stand.
          paths: levels.flatMap((_, n) =>
            Array.from({ length: 100 }, (_, k) =>
              pathV2(`l${n}`, [
                [k * 4, 0],
                [k * 4 + 2, 0],
              ]),
            ),
          ),
          connectors: Array.from({ length: 200 }, (_, k) =>
            connectorV2(
              `lift-${k}`,
              'lift',
              levels.map((_, n) => [`l${n}`, [k * 2, 0]] as const),
            ),
          ),
        }),
      ),
    );
    // One link per point, 6,000; the 174,000 rides between them are never stored.
    expect(big.links.flat().filter((link) => link.kind === 'connector')).toHaveLength(6_000);
    expect(big.connectors).toHaveLength(200);
  });

  it('measures from the centre of everything in the map', () => {
    // The ground level's outline is the widest thing drawn: 120 m west to 60 m east, 60 m each way.
    const [west, south] = at(-120, -60);
    const [east, north] = at(60, 60);
    expect(graph.origin.lon).toBeCloseTo((west + east) / 2, 9);
    expect(graph.origin.lat).toBeCloseTo((south + north) / 2, 9);
  });

  it('keeps two paths between the same two junctions as two edges', () => {
    const twice = buildWayfindingGraphV2(
      checkedForTest(
        mapV2({
          levels: [levelV2('g', 0, box(-10, -10, 60, 30))],
          places: [placeV2('dock', 'g', 'dock', 'Dock', [0, 0])],
          paths: [
            pathV2('g', [
              [0, 0],
              [50, 0],
            ]),
            pathV2('g', [
              [0, 0],
              [25, 20],
              [50, 0],
            ]),
          ],
        }),
      ),
    );
    expect(twice.nodes).toHaveLength(2);
    expect(twice.edges).toHaveLength(2);
    expect(twice.links.map((links) => links.length)).toEqual([2, 2]);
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

  it('finds levels, places, paths and connectors by reference whatever their capitals', () => {
    expect(graph.levelIndex('L1')).toBe(level('l1'));
    expect(graph.placeIndex(PLACE_V2.room)).toBe(
      map.places.features.findIndex((place) => place.properties.ref === PLACE_V2.room),
    );
    expect(graph.connectorIndex('LIFT-A')).toBe(1);
    expect(graph.edgeIndex('nothing')).toBeUndefined();
    expect(graph.levelIndex(7)).toBeUndefined();
  });

  it('has a class nobody can change: a lookup or the check replaced, a closed lift opened', () => {
    const write = (change: () => void) => expect(change).toThrow(TypeError);
    const loose = WayfindingGraphV2 as unknown as Record<string, unknown> & {
      prototype: Record<string, unknown>;
    };
    write(() => {
      loose.prototype['connectorIndex'] = () => undefined;
    });
    write(() => {
      loose['is'] = () => true;
    });
    write(() => {
      Object.defineProperty(loose.prototype, 'edgeIndex', { value: () => undefined });
    });
    const stepFree = findWayfindingRouteV2(graph, {
      from: { kind: 'place', ref: PLACE_V2.reception },
      to: { kind: 'place', ref: PLACE_V2.room },
      profile: { kind: 'step_free' },
      closed: { connectors: [CONNECTOR_V2.lift] },
    });
    expect(stepFree).toMatchObject({ kind: 'none', reason: 'no_route' });
    expect(WayfindingGraphV2.is({})).toBe(false);
  });

  it('names the building of each level, or none', () => {
    expect(graph.levels[level('g')]).toMatchObject({
      building: 'main',
      buildingName: 'Main Building',
      buildingAudience: 'public',
    });
    expect(graph.levels[level('ground')]).toMatchObject({
      building: null,
      buildingName: null,
      buildingAudience: null,
    });
  });

  it('cannot be changed once built, at any depth, and its lookups are not reachable', () => {
    const write = (change: () => void) => expect(change).toThrow(TypeError);
    const loose = graph as unknown as Record<string, unknown[]>;
    write(() => {
      (graph.edges[PATH_V2.groundHallToPlant] as { audience: string }).audience = 'public';
    });
    write(() => {
      (graph.places[0] as { audience: string }).audience = 'hidden';
    });
    write(() => {
      (graph.connectors[0] as { direction: string }).direction = 'both';
    });
    write(() => {
      (graph.connectors[0]?.points as unknown[]).push({});
    });
    write(() => {
      (graph.links[0] as unknown[]).push({});
    });
    write(() => {
      (graph.levels[0] as { audience: string }).audience = 'hidden';
    });
    write(() => {
      (graph.edges[0]?.xy[0] as { x: number }).x = 1;
    });
    write(() => {
      loose['edges']?.pop();
    });
    expect(Object.keys(graph)).not.toContain('levelByKey');
    expect(Object.values(graph).some((value) => value instanceof Map)).toBe(false);
  });
});
