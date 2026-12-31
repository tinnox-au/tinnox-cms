import { describe, expect, it } from 'vitest';
import type { WayfindingMapV2, WayfindingPathV2 } from '@tinnox/contracts';
import { buildWayfindingGraphV2, type WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { localFrame } from './wayfinding-metres.ts';
import {
  findWayfindingRouteV2,
  wayfindingDoorsV2,
  wayfindingReachV2,
  WAYFINDING_V2_ROUTING,
  type WayfindingEndV2,
  type WayfindingProfileV2,
  type WayfindingRouteRequestV2,
  type WayfindingRouteResultV2,
  type WayfindingRouteV2,
} from './wayfinding-route-v2.ts';
import {
  box,
  checkedForTest,
  levelV2,
  mapV2,
  pathV2,
  placeV2,
  type Metres,
} from './wayfinding-v2.test-support.ts';
import { at, metresBetween } from './wayfinding.test-support.ts';

// Where a route starts and ends: a place at its door, a position by its heading and its path,
// and what a request may and may not hold.

const WALK: WayfindingProfileV2 = { kind: 'walk' };
const STEP_FREE: WayfindingProfileV2 = { kind: 'step_free' };
const car = (heightM: number): WayfindingProfileV2 => ({ kind: 'vehicle', heightM });
const place = (ref: string): WayfindingEndV2 => ({ kind: 'place', ref });
type Position = Extract<WayfindingEndV2, { kind: 'position' }>;
function position(level: string, where: Metres, more: Partial<Position> = {}): Position {
  const [lon, lat] = at(...where);
  return { kind: 'position', level, lon, lat, ...more };
}

function routeOf(result: WayfindingRouteResultV2): WayfindingRouteV2 {
  if (result.kind !== 'route') throw new Error(`expected a route, got ${result.reason}`);
  return result;
}

/** A map of one level "g", 600 m across, of these paths and places. */
function oneLevel(
  paths: WayfindingPathV2[],
  places: [ref: string, where: Metres][],
): WayfindingGraphV2 {
  const map: WayfindingMapV2 = mapV2({
    levels: [levelV2('g', 0, box(-200, -200, 400, 400))],
    places: places.map(([ref, where]) => placeV2(ref, 'g', 'room', ref, where)),
    paths,
  });
  return buildWayfindingGraphV2(checkedForTest(map));
}

const line = (from: Metres, to: Metres, more: Partial<WayfindingPathV2['properties']> = {}) =>
  pathV2('g', [from, to], more);

it('puts a place on the nearest of all the segments of a long path, where its stretches meet too', () => {
  // 199 segments that wind, so that no two next to each other are in line.
  const winding = Array.from({ length: 200 }, (_, n): Metres => [n - 100, 3 * Math.sin(n)]);
  const beside = winding.slice(1).flatMap(([east, north], n): Metres[] => [
    [(east + winding[n]![0]) / 2, (north + winding[n]![1]) / 2 + 0.2],
    [east, north + 0.2],
  ]);
  const graph = oneLevel(
    [pathV2('g', winding)],
    beside.map((where, n) => [`p${String(n)}`, where]),
  );
  const { xy } = graph.edges[0]!;
  const nearest = graph.places.map(({ xy: { x, y } }) =>
    Math.min(
      ...xy.slice(1).map((b, n) => {
        const a = xy[n]!;
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const along = ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy);
        const t = Math.max(0, Math.min(1, along));
        return Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
      }),
    ),
  );
  const { paths } = wayfindingDoorsV2(graph)!;
  expect(paths).toHaveLength(398);
  paths.forEach((hits, n) => {
    expect(hits).toHaveLength(1);
    expect(hits[0]!.distance).toBeCloseTo(nearest[n]!, 9);
  });
});

describe('a place is put on the path at its door, whoever asks', () => {
  // The Library is 1 m from a corridor with steps; a step-free corridor runs 41 m behind it,
  // joined to the stepped one only by stairs at the west end.
  const library = oneLevel(
    [
      line([0, 0], [100, 0], { step_free: false, ref: 'steps' }),
      line([0, -40], [100, -40]),
      line([0, -40], [0, 0], { step_free: false }),
    ],
    [
      ['a', [0, -40]],
      ['lib', [50, 1]],
    ],
  );
  const go = (request: Partial<WayfindingRouteRequestV2>) =>
    findWayfindingRouteV2(library, {
      from: place('a'),
      to: place('lib'),
      profile: WALK,
      ...request,
    });

  it('walks to the Library along its own corridor', () => {
    const route = routeOf(go({}));
    expect(route.end.offPathM).toBeCloseTo(1, 2);
    expect(route.end.place?.ref).toBe('lib');
  });

  it('has no step-free route to it, rather than one that ends 41 m away behind a wall', () => {
    expect(go({ profile: STEP_FREE })).toMatchObject({
      kind: 'none',
      reason: 'no_route',
      end: 'to',
    });
    const result = go({ profile: STEP_FREE });
    if (result.kind === 'none') expect(result.nearestPathM).toBeCloseTo(41, 1);
    // As a start too.
    expect(go({ profile: STEP_FREE, from: place('lib'), to: place('a') })).toMatchObject({
      reason: 'no_route',
      end: 'from',
    });
  });

  it('has no route to it while its corridor is closed', () => {
    expect(go({ closed: { paths: ['steps'] } })).toMatchObject({ reason: 'no_route', end: 'to' });
  });

  it('keeps a truck taller than the dock road out, rather than stopping it 47 m away', () => {
    const graph = oneLevel(
      [
        line([0, 0], [100, 0], { modes: 'vehicle', max_height_m: 3 }),
        line([0, -45], [100, -45], { modes: 'vehicle' }),
        line([0, -45], [0, 0], { modes: 'vehicle', max_height_m: 3 }),
      ],
      [
        ['gate', [0, -45]],
        ['dock', [50, 2]],
      ],
    );
    const truck = (heightM: number) =>
      findWayfindingRouteV2(graph, {
        from: place('gate'),
        to: place('dock'),
        profile: car(heightM),
      });
    expect(truck(4)).toMatchObject({ kind: 'none', reason: 'no_route', end: 'to' });
    expect(truck(3)).toMatchObject({ kind: 'none', reason: 'no_route', end: 'to' });
    expect(routeOf(truck(2.9)).end.offPathM).toBeCloseTo(2, 2);
  });

  it('does not route the public to a public place whose door is on a hidden path', () => {
    const graph = oneLevel(
      [
        line([0, 0], [100, 0], { audience: 'hidden' }),
        line([0, -45], [100, -45]),
        line([0, -45], [0, 0], { audience: 'hidden' }),
      ],
      [
        ['a', [0, -45]],
        ['office', [50, 1]],
      ],
    );
    const go = (audience?: 'all') =>
      findWayfindingRouteV2(graph, {
        from: place('a'),
        to: place('office'),
        profile: WALK,
        audience,
      });
    expect(go()).toMatchObject({ kind: 'none', reason: 'no_route', end: 'to' });
    expect(routeOf(go('all')).end.offPathM).toBeCloseTo(1, 2);
  });

  it('lets a path no more than 3 m further than the door stand in for it', () => {
    // A stepped corridor 1 m from the room, and a step-free one beside it.
    const beside = (north: number) =>
      oneLevel(
        [line([0, 0], [100, 0], { step_free: false }), line([0, north], [100, north])],
        [['room', [50, 1]]],
      );
    const reach = (north: number) =>
      findWayfindingRouteV2(beside(north), {
        from: position('g', [10, north]),
        to: place('room'),
        profile: STEP_FREE,
      });
    expect(WAYFINDING_V2_ROUTING.standInM).toBe(3);
    expect(routeOf(reach(3.9)).end.offPathM).toBeCloseTo(2.9, 2);
    expect(routeOf(reach(-2.95)).end.offPathM).toBeCloseTo(3.95, 2);
    expect(reach(-3.05)).toMatchObject({ kind: 'none', reason: 'no_route', end: 'to' });
  });

  it('settles ties at the 3 m by every path of the level, not only by those within it', () => {
    // Four step-free paths, each under a micrometre from the next, 3 m further than the stepped
    // one at the door. As near as d, the nearest of the four, is only c, by 0.8 micrometres, and
    // the reference decides: c before d. So c is chosen, and is too far. Were c, which is further
    // than the 3 m, left out, d would be chosen; were a tie measured from one path to the next
    // and not from the nearest, a would be.
    const perLat = localFrame({ lon: 135, lat: -30 }).metresPerLat;
    const north = (metres: number, path: WayfindingPathV2): WayfindingPathV2 => {
      for (const coordinate of path.geometry.coordinates) coordinate[1] = -30 + metres / perLat;
      return path;
    };
    const across = (ref: string) => line([0, 0], [100, 0], { ref });
    const graph = oneLevel(
      [
        north(1, line([0, 0], [100, 0], { step_free: false })),
        north(4 + 1.5e-6, across('b')),
        north(4 + 2.3e-6, across('a')),
        north(4 + 0.6e-6, across('c')),
        north(4 - 0.2e-6, across('d')),
      ],
      [['room', [50, 0]]],
    );
    const [from, to] = [place('room'), place('room')];
    expect(findWayfindingRouteV2(graph, { from, to, profile: STEP_FREE })).toMatchObject({
      kind: 'none',
      reason: 'no_route',
      end: 'from',
    });
    expect(wayfindingReachV2(graph, { from: ['room'], profile: STEP_FREE })).toEqual([new Set()]);
  });

  it('trusts the checker that a place is near a path: no distance limit is judged again', () => {
    for (const north of [49.99, 50, 60]) {
      const graph = oneLevel(
        [line([0, 0], [300, 0])],
        [
          ['a', [0, 0]],
          ['far', [300, north]],
        ],
      );
      expect(
        findWayfindingRouteV2(graph, { from: place('a'), to: place('far'), profile: WALK }).kind,
      ).toBe('route');
    }
  });

  it('says which place each end is, and where it was asked from', () => {
    const route = routeOf(go({}));
    expect(route.start.place?.ref).toBe('a');
    expect(route.end.place?.ref).toBe('lib');
    expect(metresBetween(route.end.asked, at(50, 1))).toBeLessThan(0.01);
    expect(metresBetween(route.end.point, at(50, 0))).toBeLessThan(0.01);
    const fromHere = routeOf(go({ from: position('g', [30, -42]) }));
    expect(fromHere.start.place).toBeNull();
    expect(fromHere.start.asked).toEqual(at(30, -42));
    expect(fromHere.start.offPathM).toBeCloseTo(2, 2);
  });
});

describe('a moving start', () => {
  // A walkway north to south at x = 0, an east-west one 25 m north joined to it far away.
  const walks = oneLevel(
    [
      line([0, -50], [0, 0]),
      line([0, 0], [0, 100]),
      line([10, 25], [100, 25]),
      line([100, 25], [100, 100]),
      line([100, 100], [0, 100]),
    ],
    [['d', [0, -50]]],
  );
  const from = (where: Metres, more: Partial<Position> = {}) =>
    findWayfindingRouteV2(walks, {
      from: position('g', where, more),
      to: place('d'),
      profile: WALK,
    });

  it('is never dragged off the path it stands on by its heading', () => {
    // Heading east 11 m from the east-west walkway's end, and 30 m from it.
    expect(routeOf(from([0, 20], { headingDeg: 90 })).lengthM).toBeCloseTo(70, 1);
    expect(routeOf(from([0, -3], { headingDeg: 90 })).lengthM).toBeCloseTo(47, 1);
  });

  it('nor by the path it was on, when that is further than the nearest by more than the window', () => {
    expect(routeOf(from([0, -3], { onPath: 2 })).lengthM).toBeCloseTo(47, 1);
    expect(routeOf(from([0, -20], { onPath: 2, accuracyM: 20 })).lengthM).toBeCloseTo(30, 1);
  });

  it("widens the window to the fix's accuracy", () => {
    // Standing on the north-south walkway at (0, 10), heading east: the east-west one is
    // 18 m away at its west end. Beyond 10 m; within an accuracy of 20 m.
    const heading = (accuracyM?: number) =>
      routeOf(from([0, 10], { headingDeg: 60, accuracyM })).start.point;
    expect(metresBetween(heading(), at(0, 10))).toBeLessThan(0.01);
    expect(metresBetween(heading(20), at(10, 25))).toBeLessThan(0.01);
  });

  // Two one-way vehicle lanes 6 m apart: eastbound at y = 0, westbound at y = 6; the dock
  // 100 m beyond the east end. A car in the eastbound lane, its fix 4 m north.
  const lanes = oneLevel(
    [
      line([0, 0], [200, 0], { modes: 'vehicle', oneway: 'vehicles' }),
      line([200, 6], [0, 6], { modes: 'vehicle', oneway: 'vehicles' }),
      line([200, 0], [200, 6], { modes: 'vehicle' }),
      line([0, 6], [0, 0], { modes: 'vehicle' }),
      line([200, 0], [300, 0], { modes: 'vehicle' }),
    ],
    [['dock', [300, 0]]],
  );
  const drive = (where: Metres, more: Partial<Position> = {}) =>
    routeOf(
      findWayfindingRouteV2(lanes, {
        from: position('g', where, more),
        to: place('dock'),
        profile: car(2),
      }),
    ).lengthM;

  it('keeps a driver in their own lane by heading, within 45 degrees of it', () => {
    expect(drive([100, 4])).toBeCloseTo(406, 0);
    expect(drive([100, 4], { headingDeg: 90 })).toBeCloseTo(200, 0);
    expect(drive([100, 4], { headingDeg: 90 - 40 })).toBeCloseTo(200, 0);
    expect(drive([100, 4], { headingDeg: 90 + 40 })).toBeCloseTo(200, 0);
    expect(drive([100, 4], { headingDeg: 90 - 50 })).toBeCloseTo(406, 0);
    expect(drive([100, 4], { headingDeg: 90 + 50 })).toBeCloseTo(406, 0);
    expect(drive([100, 4], { headingDeg: -270 })).toBeCloseTo(200, 0);
  });

  it('chooses by heading within 10 m of the nearest path, and never beyond the reach', () => {
    // On the westbound lane, heading east: the eastbound lane 6 m away is within the window.
    expect(drive([100, 6], { headingDeg: 90 })).toBeCloseTo(200, 0);
    // 25 m south of the eastbound lane, heading west: the westbound lane is 31 m away, within
    // 25 + 10 m but beyond the 30 m reach, so the nearest lane it is.
    expect(drive([100, -25], { headingDeg: 270 })).toBeCloseTo(200, 0);
  });

  it('drops the path it was on when its heading cannot be driven there', () => {
    expect(drive([100, 4], { onPath: 0 })).toBeCloseTo(200, 0);
    // A stale lane: it was on the westbound lane, and now drives east on the eastbound one.
    expect(drive([100, 0], { headingDeg: 90, onPath: 1 })).toBeCloseTo(200, 0);
  });

  it('takes no heading and no path for the destination', () => {
    // Ending beside both lanes, 1 m nearer the westbound one: put on it whatever is asked.
    const end = (more: Partial<Position>) =>
      routeOf(
        findWayfindingRouteV2(lanes, {
          from: position('g', [10, 0], { headingDeg: 90 }),
          to: position('g', [150, 3.5], more),
          profile: car(2),
        }),
      ).end.point;
    const nearest = end({});
    expect(metresBetween(nearest, at(150, 6))).toBeLessThan(0.01);
    expect(end({ headingDeg: 90 })).toEqual(nearest);
    expect(end({ onPath: 0 })).toEqual(nearest);
  });

  it('ignores an onPath that is not a whole number of a path of this graph', () => {
    for (const onPath of [0.5, -1, 99, Number.NaN, '0' as unknown as number]) {
      expect(drive([100, 4], { onPath })).toBeCloseTo(406, 0);
    }
  });
});

describe('what a request may hold', () => {
  const graph = oneLevel(
    [line([0, 0], [100, 0], { ref: 'main' }), line([100, 0], [100, 50])],
    [
      ['a', [0, 0]],
      ['b', [100, 50]],
    ],
  );
  const go = (request: Partial<WayfindingRouteRequestV2>) =>
    findWayfindingRouteV2(graph, { from: place('a'), to: place('b'), profile: WALK, ...request });

  it('refuses a position that is not a longitude and a latitude', () => {
    for (const [lon, lat] of [
      [1e308, -30],
      [135, 1e308],
      [-1e308, 1e308],
      [180.5, -30],
      [135, -90.5],
      [Number.NaN, -30],
    ]) {
      expect(go({ from: { kind: 'position', level: 'g', lon: lon ?? 0, lat: lat ?? 0 } })).toEqual({
        kind: 'none',
        reason: 'invalid_position',
        end: 'from',
        nearestPathM: null,
      });
    }
  });

  it('takes another reach for a position, up to a ceiling', () => {
    // West of the path's west end, `away` metres off.
    const off = (away: number, offMapM?: number) =>
      go({ from: position('g', [-away, 0]), offMapM }).kind;
    expect(off(35)).toBe('none');
    expect(off(35, 40)).toBe('route');
    expect(off(15, 10)).toBe('none');
    expect(WAYFINDING_V2_ROUTING.maxOffMapM).toBe(100);
    expect(off(95, 1e308)).toBe('route');
    expect(off(105, 1e308)).toBe('none');
    expect(off(105, 120)).toBe('none');
    // Not a number, or below 0: the default.
    expect(off(25, -1)).toBe('route');
    expect(off(35, Number.NaN)).toBe('none');
  });

  it('refuses closures that are not lists of references, and reads a set as one', () => {
    for (const closed of [
      { paths: 'main' },
      { paths: 5 },
      { paths: [null] },
      { connectors: [{}] },
      null,
    ]) {
      expect(() => go({ closed: closed as never })).toThrow(TypeError);
    }
    expect(go({ closed: { paths: new Set(['MAIN']) } })).toMatchObject({ reason: 'no_route' });
    function* refs() {
      yield 'main';
    }
    // @ts-expect-error A generator is not a list: the type refuses it, as the code does.
    expect(() => go({ closed: { paths: refs() } })).toThrow(TypeError);
  });

  it('puts an end a centimetre from a junction on the junction', () => {
    const [lon, lat] = at(100, 0);
    const route = routeOf(go({ from: { kind: 'position', level: 'g', lon: lon - 1e-9, lat } }));
    expect(route.start.point).toEqual([lon, lat]);
    expect(route.legs[0]?.pieces.map((piece) => piece.lengthM)).toEqual([expect.closeTo(50, 1)]);
    expect(route.start.offPathM).toBeLessThan(0.01);
  });

  it('gives a route whose start is its end no piece at all', () => {
    const route = routeOf(go({ from: position('g', [40, 0]), to: position('g', [40, 0]) }));
    expect(route.legs).toHaveLength(1);
    expect(route.legs[0]?.pieces).toEqual([]);
    expect(route.legs[0]?.lengthM).toBe(0);
    expect(route.legs[0]?.coordinates).toHaveLength(2);
    expect(route.lengthM).toBe(0);
  });

  it('puts a position on the nearer of two paths, and of two as near on the first by reference', () => {
    const twin = (order: 'ab' | 'ba') => {
      const paths = [
        line([0, 3], [100, 3], { ref: 'b-north' }),
        line([0, -3], [100, -3], { ref: 'a-south' }),
      ];
      return oneLevel(order === 'ab' ? paths : paths.reverse(), [['x', [0, 3]]]);
    };
    for (const order of ['ab', 'ba'] as const) {
      const route = routeOf(
        findWayfindingRouteV2(twin(order), {
          from: position('g', [50, 0]),
          to: position('g', [60, 0]),
          profile: WALK,
        }),
      );
      expect(route.legs[0]?.pieces.map((piece) => piece.ref)).toEqual(['a-south']);
    }
  });
});

// The examples of stage 1A's route finder, which was removed when nothing had used it since
// format 2 (plan record 14.47). The property tests hold these rules over random maps; these are
// the cases by hand that only its own tests had, on format 2.
describe('ends on junctions, dead ends and one-way paths: the examples of stage 1A', () => {
  const none = { kind: 'none', reason: 'no_route', end: null, nearestPathM: null };
  const walk = (graph: WayfindingGraphV2, from: WayfindingEndV2, to: WayfindingEndV2) =>
    findWayfindingRouteV2(graph, { from, to, profile: WALK });

  it('finds no route out of a one-way dead end, nor back along a one-way path with no way round', () => {
    const graph = oneLevel(
      [line([0, 0], [100, 0]), line([100, 0], [100, 60], { oneway: 'all' })],
      [
        ['yard', [0, 0]],
        ['pit', [100, 60]],
      ],
    );
    expect(routeOf(walk(graph, place('yard'), place('pit'))).lengthM).toBeCloseTo(160, 1);
    expect(walk(graph, place('pit'), place('yard'))).toEqual(none);
    // Both ends on the one-way path itself: on with it, never back.
    const [near, far] = [position('g', [100, 20]), position('g', [100, 50])];
    expect(routeOf(walk(graph, near, far)).lengthM).toBeCloseTo(30, 1);
    expect(walk(graph, far, near)).toEqual(none);
  });

  it('keeps the bends between two ends on one path, in the order travelled', () => {
    const bends: Metres[] = [
      [0, 0],
      [40, 6],
      [80, 0],
      [120, 6],
    ];
    const graph = oneLevel([pathV2('g', bends)], [['x', [0, 0]]]);
    // From the last stretch back to the first: against the way the path was drawn.
    const route = routeOf(walk(graph, position('g', [100, 3]), position('g', [20, 3])));
    const [leg] = route.legs;
    expect(leg?.pieces.map((piece) => piece.forward)).toEqual([false]);
    expect(leg?.coordinates.slice(1, -1)).toEqual([at(80, 0), at(40, 6)]);
    expect(route.lengthM).toBeCloseTo(2 * Math.hypot(20, 3) + Math.hypot(40, 6), 1);
  });

  it('does not hold a start on a junction to the one-way path that ends there', () => {
    // The one-way path runs into B from the west; from B every other path is open.
    const graph = oneLevel(
      [
        line([0, 0], [100, 0], { oneway: 'all' }),
        line([100, 0], [100, 50]),
        line([100, 0], [200, 0]),
      ],
      [
        ['north', [100, 50]],
        ['east', [200, 0]],
        ['west', [0, 0]],
      ],
    );
    const atB = position('g', [100, 0]);
    expect(routeOf(walk(graph, atB, place('north'))).lengthM).toBeCloseTo(50, 1);
    expect(routeOf(walk(graph, atB, place('east'))).lengthM).toBeCloseTo(100, 1);
    expect(walk(graph, atB, place('west'))).toEqual(none);
    // And B is reached along it.
    expect(routeOf(walk(graph, place('west'), atB)).lengthM).toBeCloseTo(100, 1);
  });

  it('ends at a junction where only one-way paths end, by whichever of them is shorter', () => {
    // Both one-way paths run into X: one from the north, one from the start.
    const graph = oneLevel(
      [
        line([100, 100], [100, 0], { oneway: 'all' }),
        line([0, 0], [100, 0], { oneway: 'all' }),
        line([0, 0], [100, 100]),
      ],
      [
        ['start', [0, 0]],
        ['x', [100, 0]],
      ],
    );
    const route = routeOf(walk(graph, place('start'), place('x')));
    expect(route.legs[0]?.coordinates).toEqual([at(0, 0), at(100, 0)]);
    expect(route.lengthM).toBeCloseTo(100, 1);
  });

  it('puts a position past a dead end on the dead end', () => {
    const graph = oneLevel([line([0, 0], [100, 0])], [['x', [0, 0]]]);
    const route = routeOf(walk(graph, position('g', [115, 15]), place('x')));
    expect(route.start.point).toEqual(at(100, 0));
    expect(route.start.offPathM).toBeCloseTo(Math.hypot(15, 15), 1);
    expect(route.lengthM).toBeCloseTo(100, 1);
  });

  it('measures in metres: on a diagonal path at latitude -34 the nearest point is not the nearest in degrees', () => {
    // The path runs 0.001 degrees east and 0.001 degrees south: 92.2 m by 111.2 m.
    const [lon, lat] = [135, -34];
    const map = mapV2({
      levels: [levelV2('g', 0, box(0, 0, 1, 1))],
      places: [placeV2('dock', 'g', 'dock', 'Dock', [0, 0])],
      paths: [
        pathV2('g', [
          [0, 0],
          [1, 1],
        ]),
      ],
    });
    const [level] = map.levels.features;
    const [dock] = map.places.features;
    const [path] = map.paths.features;
    if (level === undefined || dock === undefined || path === undefined) throw new Error('made');
    // The level's outline is the path's own box, so the map's centre is the path's.
    level.geometry.coordinates = [
      [
        [lon, lat - 0.001],
        [lon + 0.001, lat - 0.001],
        [lon + 0.001, lat],
        [lon, lat],
        [lon, lat - 0.001],
      ],
    ];
    dock.geometry.coordinates = [lon, lat];
    path.geometry.coordinates = [
      [lon, lat],
      [lon + 0.001, lat - 0.001],
    ];
    const graph = buildWayfindingGraphV2(checkedForTest(map));
    // Due east of the path's start, level with it: 71 m from the path.
    const route = routeOf(
      findWayfindingRouteV2(graph, {
        from: { kind: 'position', level: 'g', lon: lon + 0.001, lat },
        to: place('dock'),
        profile: WALK,
        offMapM: 100,
      }),
    );
    // In degrees the path is a perfect diagonal, so the nearest point would be half way along.
    // In metres the eastward leg is the shorter one: t = east² / (east² + south²).
    const east = 0.001 * 111_194.93 * Math.cos((34.0005 * Math.PI) / 180);
    const south = 0.001 * 111_194.93;
    const inMetres = east ** 2 / (east ** 2 + south ** 2);
    expect(inMetres).toBeCloseTo(0.4074, 3);
    const along = (route.start.point[0] - lon) / 0.001;
    expect(along).toBeCloseTo(inMetres, 5);
    expect(route.start.point[1]).toBeCloseTo(lat - 0.001 * inMetres, 8);
    // The two answers are 13 m apart along the path.
    expect(Math.abs(along - 0.5) * Math.hypot(east, south)).toBeGreaterThan(13);
    expect(route.lengthM).toBeCloseTo(inMetres * Math.hypot(east, south), 1);
    expect(route.start.offPathM).toBeCloseTo((east * south) / Math.hypot(east, south), 1);
  });
});
