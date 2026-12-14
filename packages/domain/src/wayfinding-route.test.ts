import { describe, expect, it } from 'vitest';
import type { WayfindingCoordinate, WayfindingPlace } from '@tinnox/contracts';
import { buildWayfindingGraph } from './wayfinding-graph.ts';
import { checkWayfindingImport } from './wayfinding-import.ts';
import {
  distanceToDestination,
  findRoute,
  nearestRoadPoint,
  WAYFINDING_ROUTING,
  type WayfindingPosition,
  type WayfindingRouteResult,
} from './wayfinding-route.ts';
import {
  at,
  DOCK_ROAD_M,
  EAST_ROAD_M,
  lengthOf,
  mapOf,
  metresBetween,
  PLACE,
  place,
  road,
  ROAD,
  wayfindingFixture,
} from './wayfinding.test-support.ts';

const map = wayfindingFixture();
const graph = buildWayfindingGraph(map);

/** A place of the fixture by its index. */
function placeOf(index: number): WayfindingPlace {
  const found = map.places.features[index];
  if (found === undefined) throw new Error(`the fixture has no place ${index}`);
  return found;
}

/** A destination made for one test, `east` and `north` metres from the origin. */
const target = (east: number, north: number) => place('Target', 'dock', at(east, north));

function here(east: number, north: number, accuracyM?: number): WayfindingPosition {
  const [lon, lat] = at(east, north);
  return { lon, lat, accuracyM };
}

type Route = Extract<WayfindingRouteResult, { kind: 'route' }>;

function routeOf(result: WayfindingRouteResult): Route {
  if (result.kind !== 'route') throw new Error(`expected a route, got ${result.kind}`);
  return result;
}

/** The route's coordinates are these points in metres from the origin, to the centimetre. */
function expectPath(route: Route, points: (readonly [number, number])[]): void {
  expect(route.coordinates).toHaveLength(points.length);
  route.coordinates.forEach((coordinate, n) => {
    const [east, north] = points[n] ?? [Number.NaN, Number.NaN];
    expect(metresBetween(coordinate, at(east, north)), `coordinate ${n}`).toBeLessThan(0.02);
  });
}

describe('findRoute on the fixture', () => {
  it('goes from one place to another along the roads', () => {
    const route = routeOf(findRoute(graph, placeOf(PLACE.gate), placeOf(PLACE.dock)));
    expect(route.lengthM).toBeCloseTo(250 + DOCK_ROAD_M, 1);
    expect(route.coordinates).toEqual([
      at(-150, 0),
      at(-100, 0),
      at(0, 0),
      at(100, 0),
      at(104, -40),
      at(100, -80),
    ]);
    expect(route.startOffRoadM).toBeCloseTo(6, 1);
    expect(route.destinationOffRoadM).toBeCloseTo(Math.hypot(6, 4), 1);
  });

  it('starts from a position, at its nearest point on a road', () => {
    const route = routeOf(findRoute(graph, here(-50, 3, 5), placeOf(PLACE.weighbridge)));
    expectPath(route, [
      [-50, 0],
      [0, 0],
      [50, 0],
    ]);
    expect(route.lengthM).toBeCloseTo(100, 1);
    expect(route.startOffRoadM).toBeCloseTo(3, 1);
    expect(route.destinationOffRoadM).toBeCloseTo(6, 1);
  });

  it('takes the shorter way round a loop', () => {
    // From the west side to the truck parking: up the West Road, not round by the Middle Road.
    const route = routeOf(findRoute(graph, here(-100, 40), placeOf(PLACE.parking)));
    expectPath(route, [
      [-100, 40],
      [-100, 100],
      [-50, 100],
    ]);
    expect(route.lengthM).toBeCloseTo(110, 1);
  });

  it('follows the bends of a road', () => {
    const route = routeOf(findRoute(graph, here(100, 0), placeOf(PLACE.office)));
    expectPath(route, [
      [100, 0],
      [110, 50],
      [100, 100],
      [130, 110],
      [150, 130],
    ]);
    expect(route.lengthM).toBeCloseTo(EAST_ROAD_M + Math.hypot(30, 10) + Math.hypot(20, 20), 1);
  });

  it('does not avoid a low road yet, but says how low the lowest on the route is', () => {
    const route = routeOf(findRoute(graph, here(0, 20), target(0, 80)));
    expect(graph.edges[ROAD.middle]?.maxHeightM).toBe(4.2);
    expect(route.lengthM).toBeCloseTo(60, 1);
    expect(route.lowestClearanceM).toBe(4.2);
    // Under the covered way for only a part of the route, start and end pieces included.
    expect(routeOf(findRoute(graph, here(-10, 0), target(-10, 100))).lowestClearanceM).toBe(4.2);
    expect(routeOf(findRoute(graph, here(-5, 99), target(-50, 100))).lowestClearanceM).toBeNull();
    // Nowhere near it.
    expect(
      routeOf(findRoute(graph, placeOf(PLACE.gate), placeOf(PLACE.dock))).lowestClearanceM,
    ).toBeNull();
  });

  it('takes the lowest of several low roads', () => {
    const low = wayfindingFixture();
    const gateRoad = low.roads.features[ROAD.gate];
    if (gateRoad === undefined) throw new Error('unreachable');
    gateRoad.properties.max_height_m = 3.9;
    const route = routeOf(findRoute(buildWayfindingGraph(low), here(-140, 0), target(0, 80)));
    expect(route.lowestClearanceM).toBe(3.9);
  });
});

describe('findRoute and one-way roads', () => {
  it('drives a one-way road in its drawn direction', () => {
    // The North Road east of the Middle Road is drawn, and driven, westwards.
    // The start is put on the upper half of the bent East Road, 3/13 of the way along it.
    const route = routeOf(findRoute(graph, here(100, 60), placeOf(PLACE.parking)));
    expectPath(route, [
      [110 - 30 / 13, 50 + 150 / 13],
      [100, 100],
      [0, 100],
      [-50, 100],
    ]);
  });

  it('goes round rather than against it', () => {
    // From the west end of the one-way road to its east end: back down the Middle Road.
    const route = routeOf(findRoute(graph, here(-10, 100), placeOf(PLACE.office)));
    expectPath(route, [
      [-10, 100],
      [0, 100],
      [0, 0],
      [100, 0],
      [110, 50],
      [100, 100],
      [130, 110],
      [150, 130],
    ]);
    expect(route.lengthM).toBeCloseTo(
      210 + EAST_ROAD_M + Math.hypot(30, 10) + Math.hypot(20, 20),
      1,
    );
  });

  it('finds no route out of a one-way dead end', () => {
    const lane = mapOf(
      [road([at(0, 0), at(100, 0)]), road([at(100, 0), at(100, 60)], { oneway: true })],
      [place('Yard', 'parking', at(0, 0)), place('Pit', 'dock', at(100, 60))],
    );
    expect(checkWayfindingImport(lane).faults).toEqual([]);
    const [yard, pit] = lane.places.features;
    if (yard === undefined || pit === undefined) throw new Error('unreachable');
    const oneWay = buildWayfindingGraph(lane);
    expect(routeOf(findRoute(oneWay, yard, pit)).lengthM).toBeCloseTo(160, 1);
    expect(findRoute(oneWay, pit, yard)).toEqual({ kind: 'no_route' });
  });
});

describe('findRoute with both ends on the same road', () => {
  it('two-way, destination ahead in the drawn direction: stays on the road', () => {
    const route = routeOf(findRoute(graph, here(-80, 2), target(-20, -3)));
    expectPath(route, [
      [-80, 0],
      [-20, 0],
    ]);
    expect(route.lengthM).toBeCloseTo(60, 1);
  });

  it('two-way, destination behind: stays on the road, driven the other way', () => {
    const route = routeOf(findRoute(graph, here(-20, 2), target(-80, -3)));
    expectPath(route, [
      [-20, 0],
      [-80, 0],
    ]);
    expect(route.lengthM).toBeCloseTo(60, 1);
  });

  it('two-way with bends between the ends: keeps the bends, in the order driven', () => {
    const route = routeOf(findRoute(graph, here(101, -70), target(101, -10)));
    expectPath(route, [
      [101, -70],
      [104, -40],
      [101, -10],
    ]);
    expect(route.lengthM).toBeCloseTo((DOCK_ROAD_M * 60) / 80, 1);
  });

  it('one-way, destination ahead: stays on the road', () => {
    const route = routeOf(findRoute(graph, here(80, 101), target(30, 98)));
    expectPath(route, [
      [80, 100],
      [30, 100],
    ]);
    expect(route.lengthM).toBeCloseTo(50, 1);
  });

  it('one-way, destination behind: leaves the road and comes round through the network', () => {
    const route = routeOf(findRoute(graph, here(30, 101), target(80, 98)));
    expectPath(route, [
      [30, 100],
      [0, 100],
      [0, 0],
      [100, 0],
      [110, 50],
      [100, 100],
      [80, 100],
    ]);
    expect(route.lengthM).toBeCloseTo(30 + 100 + 100 + EAST_ROAD_M + 20, 1);
  });

  it('one-way, destination behind, no way round: no route', () => {
    const lane = buildWayfindingGraph(
      mapOf([road([at(0, 0), at(100, 0)], { oneway: true })], [place('Dock', 'dock', at(0, 0))]),
    );
    expect(routeOf(findRoute(lane, here(20, 0), target(70, 0))).lengthM).toBeCloseTo(50, 1);
    expect(findRoute(lane, here(70, 0), target(20, 0))).toEqual({ kind: 'no_route' });
  });

  it('the same point at both ends: a route of no length, with two coordinates', () => {
    const route = routeOf(findRoute(graph, here(-50, 4), target(-50, -4)));
    expect(route.lengthM).toBe(0);
    expectPath(route, [
      [-50, 0],
      [-50, 0],
    ]);
  });
});

describe('findRoute with an end exactly on a junction', () => {
  it('ends at the junction', () => {
    const route = routeOf(findRoute(graph, placeOf(PLACE.gate), target(0, 0)));
    expect(route.coordinates).toEqual([at(-150, 0), at(-100, 0), at(0, 0)]);
    expect(route.lengthM).toBeCloseTo(150, 1);
    expect(route.destinationOffRoadM).toBe(0);
  });

  it('starts at the junction and leaves by any of its roads', () => {
    // The junction D: the East Road ends there, and the one-way North Road starts there.
    const route = routeOf(findRoute(graph, here(100, 100), placeOf(PLACE.parking)));
    expect(route.coordinates.slice(0, 2)).toEqual([at(100, 100), at(0, 100)]);
    expect(route.lengthM).toBeCloseTo(150, 1);
    expect(route.startOffRoadM).toBe(0);
  });

  it('is not held to the one-way road that ends at the junction', () => {
    // The junction E is the far end of the one-way road: from there every other road is open.
    const west = routeOf(findRoute(graph, here(0, 100), placeOf(PLACE.parking)));
    expect(west.lengthM).toBeCloseTo(50, 1);
    const south = routeOf(findRoute(graph, here(0, 100), placeOf(PLACE.weighbridge)));
    expectPath(south, [
      [0, 100],
      [0, 0],
      [50, 0],
    ]);
  });

  it('reaches a junction that is the start of a one-way road from the other roads', () => {
    const route = routeOf(findRoute(graph, here(-10, 100), target(100, 100)));
    expect(route.coordinates.at(-1)).toEqual(at(100, 100));
    expect(route.lengthM).toBeCloseTo(210 + EAST_ROAD_M, 1);
  });

  it('ends at a junction where only one-way roads end, by whichever of them is shorter', () => {
    // Road 1 runs one-way into X from the north-east corner; road 2 one-way into X from the start.
    // X is the end of road 1, the first road in the file, so the destination is put on road 1.
    const corners = mapOf(
      [
        road([at(100, 100), at(100, 0)], { oneway: true }),
        road([at(0, 0), at(100, 0)], { oneway: true }),
        road([at(0, 0), at(100, 100)]),
      ],
      [place('Start', 'gate', at(0, 0)), place('X', 'dock', at(100, 0))],
    );
    const [start, finish] = corners.places.features;
    if (start === undefined || finish === undefined) throw new Error('unreachable');
    const cornersGraph = buildWayfindingGraph(corners);
    expect(
      nearestRoadPoint(cornersGraph, { lon: at(100, 0)[0], lat: at(100, 0)[1] }),
    ).toMatchObject({ edge: 0, node: cornersGraph.edges[0]?.to });
    const route = routeOf(findRoute(cornersGraph, start, finish));
    expect(route.coordinates).toEqual([at(0, 0), at(100, 0)]);
    expect(route.lengthM).toBeCloseTo(100, 1);
  });

  it('a junction at both ends: a route of no length', () => {
    const route = routeOf(findRoute(graph, here(0, 0), target(0, 0)));
    expect(route).toMatchObject({ lengthM: 0, coordinates: [at(0, 0), at(0, 0)] });
  });

  it('a position past a dead end is put on the dead end', () => {
    const route = routeOf(findRoute(graph, here(165, 145), placeOf(PLACE.office)));
    expect(route.coordinates).toEqual([at(150, 130), at(150, 130)]);
    expect(route.startOffRoadM).toBeCloseTo(Math.hypot(15, 15), 1);
  });
});

describe('snapping to the nearest road', () => {
  it('takes the nearest point of any segment of any road', () => {
    const [lon, lat] = at(3, 50);
    const point = nearestRoadPoint(graph, { lon, lat });
    expect(point).toMatchObject({ edge: ROAD.middle, node: null });
    expect(point?.distanceM).toBeCloseTo(3, 1);
    expect(point?.alongM).toBeCloseTo(50, 1);
    expect(metresBetween([point?.lon ?? 0, point?.lat ?? 0], at(0, 50))).toBeLessThan(0.02);
  });

  it('says which junction a point is, when it is one', () => {
    const [lon, lat] = at(-150, 0);
    const point = nearestRoadPoint(graph, { lon, lat });
    expect(point).toMatchObject({ edge: ROAD.gate, alongM: 0, distanceM: 0 });
    expect(graph.nodes[point?.node ?? -1]).toEqual({ lon, lat });
  });

  it('measures in metres: on a diagonal road at latitude -34 the nearest point is not the nearest in degrees', () => {
    // The road runs 0.001 degrees east and 0.001 degrees south: 92.2 m by 111.2 m.
    const start: WayfindingCoordinate = [135, -34];
    const end: WayfindingCoordinate = [135.001, -34.001];
    const diagonal = buildWayfindingGraph(
      mapOf([road([start, end])], [place('Dock', 'dock', start)]),
    );
    // Due east of the start, level with it.
    const point = nearestRoadPoint(diagonal, { lon: 135.001, lat: -34 });
    if (point === null) throw new Error('unreachable');

    // In degrees the road is a perfect diagonal, so the nearest point would be half way along.
    const inDegrees = 0.5;
    // In metres the eastward leg is the shorter one: t = east² / (east² + south²).
    const east = 0.001 * 111_194.93 * Math.cos((34.0005 * Math.PI) / 180);
    const south = 0.001 * 111_194.93;
    const inMetres = east ** 2 / (east ** 2 + south ** 2);
    expect(inMetres).toBeCloseTo(0.4074, 3);

    const along = (point.lon - 135) / 0.001;
    expect(along).toBeCloseTo(inMetres, 5);
    expect(point.lat).toBeCloseTo(-34 - 0.001 * inMetres, 8);
    // The two answers are 13 m apart along the road.
    expect(Math.abs(along - inDegrees) * Math.hypot(east, south)).toBeGreaterThan(13);
    expect(point.alongM).toBeCloseTo(inMetres * Math.hypot(east, south), 1);
    expect(point.distanceM).toBeCloseTo((east * south) / Math.hypot(east, south), 1);
  });
});

describe('findRoute off the map', () => {
  it('answers off_map for a position more than 30 m from every road', () => {
    // The middle of the warehouse: 50 m from the roads on every side but the bent East Road.
    const result = findRoute(graph, here(50, 50), placeOf(PLACE.dock));
    expect(result.kind).toBe('off_map');
    if (result.kind !== 'off_map') throw new Error('unreachable');
    expect(result.nearestRoadM).toBeCloseTo(50, 1);
  });

  it.each([
    [29, undefined, 'route'],
    [31, undefined, 'off_map'],
    [31, 10, 'off_map'],
    [31, 35, 'route'],
    [45, 60, 'route'],
    [45, Number.NaN, 'off_map'],
    // The accuracy widens the allowance to 50 m at most.
    [49.9, 1e9, 'route'],
    [51, 60, 'off_map'],
    [51, 1e9, 'off_map'],
  ])('%d m from the road with accuracy %j: %s', (metres, accuracyM, kind) => {
    expect(findRoute(graph, here(50, -metres, accuracyM), placeOf(PLACE.dock)).kind).toBe(kind);
  });

  it('answers off_map from 5 km away whatever accuracy the position claims', () => {
    expect(findRoute(graph, here(5_000, 0, 1e9), placeOf(PLACE.dock)).kind).toBe('off_map');
    expect(WAYFINDING_ROUTING.maxAccuracyAllowanceM).toBe(50);
  });

  it.each([
    [Number.NaN, -30],
    [135, Number.NaN],
    [Number.POSITIVE_INFINITY, -30],
  ])('answers off_map for a position that is not a number (%d, %d)', (lon, lat) => {
    expect(findRoute(graph, { lon, lat, accuracyM: 5 }, placeOf(PLACE.dock))).toEqual({
      kind: 'off_map',
      nearestRoadM: Number.POSITIVE_INFINITY,
    });
    expect(nearestRoadPoint(graph, { lon, lat })).toBeNull();
  });

  it('takes another distance from the options', () => {
    expect(findRoute(graph, here(50, -12), placeOf(PLACE.dock), { offMapM: 10 }).kind).toBe(
      'off_map',
    );
    expect(findRoute(graph, here(50, -45), placeOf(PLACE.dock), { offMapM: 50 }).kind).toBe(
      'route',
    );
    expect(WAYFINDING_ROUTING.offMapM).toBe(30);
  });

  it('never answers off_map for a place, which may be up to 50 m from its road', () => {
    const route = routeOf(findRoute(graph, target(50, -45), placeOf(PLACE.weighbridge)));
    expect(route.startOffRoadM).toBeCloseTo(45, 1);
    expect(route.lengthM).toBe(0);
  });
});

describe('findRoute with no route', () => {
  const island = wayfindingFixture();
  island.roads.features.push(road([at(200, 0), at(250, 0)], { name: 'Island Road' }));
  island.places.features.push(place('Island Dock', 'dock', at(225, 5)));
  const islandGraph = buildWayfindingGraph(island);
  const dock = island.places.features.at(-1);

  it('answers no_route between two pieces of a network that do not join', () => {
    if (dock === undefined) throw new Error('unreachable');
    const checked = checkWayfindingImport(island);
    expect(checked.faults).toEqual([]);
    expect(checked.warnings.map((warning) => warning.code)).toEqual(['network_in_pieces']);
    expect(findRoute(islandGraph, placeOf(PLACE.gate), dock)).toEqual({ kind: 'no_route' });
    expect(findRoute(islandGraph, dock, placeOf(PLACE.gate))).toEqual({ kind: 'no_route' });
    expect(routeOf(findRoute(islandGraph, here(205, 0), dock)).lengthM).toBeCloseTo(20, 1);
  });

  it('answers no_route on a graph with no roads', () => {
    const empty = { origin: { lon: 135, lat: -30 }, nodes: [], edges: [], links: [] };
    expect(findRoute(empty, here(0, 0), placeOf(PLACE.gate))).toEqual({ kind: 'no_route' });
    expect(nearestRoadPoint(empty, { lon: 135, lat: -30 })).toBeNull();
  });
});

describe('the geometry of a route', () => {
  const ends = map.places.features.flatMap((from) =>
    map.places.features.filter((to) => to !== from).map((to) => ({ from, to })),
  );

  /** How far `point` is from the nearest road of the fixture, by the fixture's own constants. */
  function offRoad(point: WayfindingCoordinate): number {
    const here = at(0, 0);
    const metres = (p: WayfindingCoordinate) => ({
      x: metresBetween([p[0], here[1]], here) * Math.sign(p[0] - here[0]),
      y: metresBetween([here[0], p[1]], here) * Math.sign(p[1] - here[1]),
    });
    const p = metres(point);
    let nearest = Infinity;
    for (const feature of map.roads.features) {
      const line = feature.geometry.coordinates.map(metres);
      line.slice(1).forEach((b, n) => {
        const a = line[n] ?? b;
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const t = Math.max(
          0,
          Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)),
        );
        nearest = Math.min(nearest, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
      });
    }
    return nearest;
  }

  it.each(ends)(
    'from $from.properties.name to $to.properties.name: starts and ends on the road points, is continuous, and is as long as its pieces',
    ({ from, to }) => {
      const route = routeOf(findRoute(graph, from, to));
      const [start, end] = [
        nearestRoadPoint(graph, {
          lon: from.geometry.coordinates[0],
          lat: from.geometry.coordinates[1],
        }),
        nearestRoadPoint(graph, {
          lon: to.geometry.coordinates[0],
          lat: to.geometry.coordinates[1],
        }),
      ];
      expect(route.coordinates[0]).toEqual([start?.lon, start?.lat]);
      expect(route.coordinates.at(-1)).toEqual([end?.lon, end?.lat]);
      expect(route.startOffRoadM).toBe(start?.distanceM);
      expect(route.destinationOffRoadM).toBe(end?.distanceM);
      expect(route.coordinates.length).toBeGreaterThanOrEqual(2);

      // The length is the sum of the pieces between consecutive coordinates.
      expect(route.lengthM).toBeCloseTo(lengthOf(route.coordinates), 1);
      route.coordinates.slice(1).forEach((point, n) => {
        const before = route.coordinates[n] ?? point;
        // No coordinate twice in a row, and every piece lies on a road from end to end.
        expect(metresBetween(before, point)).toBeGreaterThan(0);
        const middle: WayfindingCoordinate = [
          (before[0] + point[0]) / 2,
          (before[1] + point[1]) / 2,
        ];
        expect(offRoad(point)).toBeLessThan(0.02);
        expect(offRoad(middle)).toBeLessThan(0.02);
      });
    },
  );

  it('is as long both ways where no one-way road is in the way', () => {
    const out = routeOf(findRoute(graph, placeOf(PLACE.gate), placeOf(PLACE.dock)));
    const back = routeOf(findRoute(graph, placeOf(PLACE.dock), placeOf(PLACE.gate)));
    expect(back.lengthM).toBeCloseTo(out.lengthM, 6);
    expect(back.coordinates).toEqual([...out.coordinates].reverse());
  });
});

describe('distanceToDestination', () => {
  it('measures to the place and to its point on the road', () => {
    // Dock 1 is 6 m east and 4 m south of the dead end J of its road.
    const [lon, lat] = at(100, -70);
    const distance = distanceToDestination(graph, { lon, lat }, placeOf(PLACE.dock));
    expect(distance.roadPointM).toBeCloseTo(10, 1);
    expect(distance.placeM).toBeCloseTo(Math.hypot(6, 14), 1);
  });

  it('lets the page say arrived within 20 m of either', () => {
    const arrived = (east: number, north: number) => {
      const [lon, lat] = at(east, north);
      const { roadPointM, placeM } = distanceToDestination(
        graph,
        { lon, lat },
        placeOf(PLACE.dock),
      );
      return Math.min(roadPointM, placeM) <= WAYFINDING_ROUTING.arrivedM;
    };
    expect(arrived(100, -61)).toBe(true);
    expect(arrived(102, -55)).toBe(false);
    // Past the place, away from the road: near the place though not near the road point.
    expect(arrived(124, -84)).toBe(true);
    expect(arrived(130, -84)).toBe(false);
  });
});
