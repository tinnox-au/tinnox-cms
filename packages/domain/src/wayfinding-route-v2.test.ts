import { describe, expect, it } from 'vitest';
import type { WayfindingMapV2, WayfindingPathV2 } from '@tinnox/contracts';
import { buildWayfindingGraphV2, type WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import {
  findWayfindingRouteV2,
  wayfindingDoorsV2,
  wayfindingReachV2,
  wayfindingWaysFromV2,
  WAYFINDING_V2_COSTS,
  WAYFINDING_V2_NO_ROUTE_REASONS,
  WAYFINDING_V2_ROUTING,
  type WayfindingEndV2,
  type WayfindingProfileV2,
  type WayfindingRouteRequestV2,
  type WayfindingRouteResultV2,
  type WayfindingRouteV2,
} from './wayfinding-route-v2.ts';
import {
  box,
  buildingV2,
  checkedForTest,
  connectorV2,
  CONNECTOR_V2,
  levelV2,
  mapV2,
  PATH_V2,
  pathV2,
  PLACE_V2,
  placeV2,
  wayfindingV2Fixture,
  type Metres,
} from './wayfinding-v2.test-support.ts';
import { at, metresBetween } from './wayfinding.test-support.ts';

const WALK: WayfindingProfileV2 = { kind: 'walk' };
const STEP_FREE: WayfindingProfileV2 = { kind: 'step_free' };
const car = (heightM: number): WayfindingProfileV2 => ({ kind: 'vehicle', heightM });
const place = (ref: string): WayfindingEndV2 => ({ kind: 'place', ref });
function position(
  level: string,
  where: Metres,
  more: Partial<Extract<WayfindingEndV2, { kind: 'position' }>> = {},
): WayfindingEndV2 {
  const [lon, lat] = at(...where);
  return { kind: 'position', level, lon, lat, ...more };
}

const graphOf = (map: WayfindingMapV2): WayfindingGraphV2 =>
  buildWayfindingGraphV2(checkedForTest(map));

function routeOf(result: WayfindingRouteResultV2): WayfindingRouteV2 {
  if (result.kind !== 'route') throw new Error(`expected a route, got ${result.reason}`);
  return result;
}

/** The paths a route travels, by index, in order. */
const pathsOf = (route: WayfindingRouteV2) =>
  route.legs.flatMap((leg) => leg.pieces.map((piece) => piece.path));

/** The kinds and references of the connectors a route takes, in order. */
const changesOf = (route: WayfindingRouteV2) =>
  route.changes.map((change) => `${change.kind}:${change.ref}:${change.from.ref}>${change.to.ref}`);

const fixture = graphOf(wayfindingV2Fixture());
const onFixture = (request: WayfindingRouteRequestV2) => findWayfindingRouteV2(fixture, request);

describe('findWayfindingRouteV2 on the building fixture', () => {
  it('drives a car down the ramp to the basement, and says the lowest clearance', () => {
    const route = routeOf(
      onFixture({
        from: place(PLACE_V2.gate),
        to: place(PLACE_V2.basementParking),
        profile: car(2),
      }),
    );
    expect(pathsOf(route)).toEqual([PATH_V2.road, PATH_V2.roadToRamp, PATH_V2.basementRampToBays]);
    expect(changesOf(route)).toEqual(['ramp:car-ramp:ground>b1']);
    expect(route.legs.map((leg) => leg.level.ref)).toEqual(['ground', 'b1']);
    expect(route.legs[0]?.pieces.map((piece) => piece.name)).toEqual(['Entry Road', 'Ramp Road']);
    expect(route.changes[0]).toMatchObject({ name: 'Car Park Ramp', ordinalChange: -1 });
    expect(route.lowestClearanceM).toBe(2.1);
    expect(route.profile).toBe('vehicle');
  });

  it('never sends a vehicle taller than the ramp down it', () => {
    // 2.1 m over the ramp and the aisle: the only way down. A 2.2 m van has no route.
    const result = onFixture({
      from: place(PLACE_V2.gate),
      to: place(PLACE_V2.basementParking),
      profile: car(2.2),
    });
    expect(result).toMatchObject({ kind: 'none', reason: 'no_route' });
    // The clearance must be above the vehicle (plan 5.4): 2.1 m does not take a 2.1 m van, and
    // takes a 2.09 m one.
    const go = (heightM: number) =>
      onFixture({
        from: place(PLACE_V2.gate),
        to: place(PLACE_V2.basementParking),
        profile: car(heightM),
      }).kind;
    expect(go(2.1)).toBe('none');
    expect(go(2.09)).toBe('route');
  });

  it('walks out through the one-way side exit, and never in through it', () => {
    const out = (closed?: string[]) =>
      onFixture({
        from: place(PLACE_V2.reception),
        to: place(PLACE_V2.parking),
        profile: WALK,
        closed: { connectors: closed },
      });
    expect(changesOf(routeOf(out()))).toEqual(['entrance:front-door:g>ground']);
    expect(changesOf(routeOf(out([CONNECTOR_V2.frontDoor])))).toEqual([
      'entrance:side-exit:g>ground',
    ]);
    const back = (closed?: string[]) =>
      onFixture({
        from: place(PLACE_V2.parking),
        to: place(PLACE_V2.reception),
        profile: WALK,
        closed: { connectors: closed },
      });
    expect(changesOf(routeOf(back()))).toEqual(['entrance:front-door:ground>g']);
    expect(back([CONNECTOR_V2.frontDoor])).toMatchObject({ kind: 'none', reason: 'no_route' });
  });

  it('takes the stairs on foot, the lift step-free, and nothing step-free when the lift is closed', () => {
    const go = (profile: WayfindingProfileV2, closed?: string[]) =>
      onFixture({
        from: place(PLACE_V2.reception),
        to: place(PLACE_V2.room),
        profile,
        closed: { connectors: closed },
      });
    expect(changesOf(routeOf(go(WALK)))).toEqual(['stairs:stairs-a:g>l1']);
    expect(changesOf(routeOf(go(STEP_FREE)))).toEqual(['lift:lift-a:g>l1']);
    expect(go(STEP_FREE, [CONNECTOR_V2.lift])).toMatchObject({ kind: 'none', reason: 'no_route' });
    // On foot, with the stairs closed, the lift.
    expect(changesOf(routeOf(go(WALK, [CONNECTOR_V2.stairs])))).toEqual(['lift:lift-a:g>l1']);
  });

  it('keeps the hidden plant room out of a public route, and routes to it for the organisation', () => {
    const request = {
      from: place(PLACE_V2.reception),
      to: place(PLACE_V2.plant),
      profile: WALK,
    } as const;
    expect(onFixture(request)).toEqual({
      kind: 'none',
      reason: 'unknown_place',
      end: 'to',
      nearestPathM: null,
    });
    // Asked for by any capitals, it is still unknown, as a reference never issued.
    expect(onFixture({ ...request, to: place('PLANT-ROOM') })).toMatchObject({
      reason: 'unknown_place',
    });
    expect(onFixture({ ...request, to: place('no-such-place') })).toMatchObject({
      reason: 'unknown_place',
    });
    const inside = routeOf(onFixture({ ...request, audience: 'all' }));
    expect(pathsOf(inside)).toEqual([PATH_V2.groundDoorToHall, PATH_V2.groundHallToPlant]);
  });

  it('takes a lift from the basement to level 1 as one ride: one wait', () => {
    const route = routeOf(
      onFixture({ from: place(PLACE_V2.basementParking), to: place(PLACE_V2.room), profile: WALK }),
    );
    expect(changesOf(route)).toEqual(['lift:lift-a:b1>l1']);
    const c = WAYFINDING_V2_COSTS;
    expect(route.changes[0]?.timeS).toBe(c.liftWaitS + 2 * c.liftPerLevelS);
  });

  it('adds up: legs around changes, lengths and times, from the start point to the end point', () => {
    const route = routeOf(
      onFixture({
        from: place(PLACE_V2.gate),
        to: place(PLACE_V2.basementParking),
        profile: car(2),
      }),
    );
    expect(route.legs).toHaveLength(route.changes.length + 1);
    expect(route.legs[0]?.coordinates[0]).toEqual(route.start.point);
    expect(route.legs.at(-1)?.coordinates.at(-1)).toEqual(route.end.point);
    let length = 0;
    let time = 0;
    for (const [n, leg] of route.legs.entries()) {
      expect(leg.lengthM).toBeCloseTo(
        leg.pieces.reduce((sum, piece) => sum + piece.lengthM, 0),
        9,
      );
      for (const piece of leg.pieces) {
        expect(piece.timeS).toBeCloseTo(piece.lengthM / WAYFINDING_V2_COSTS.vehicleMps, 9);
      }
      length += leg.lengthM;
      time += leg.timeS;
      const change = route.changes[n];
      if (change !== undefined) {
        expect(leg.coordinates.at(-1)).toEqual(change.fromPoint);
        expect(route.legs[n + 1]?.coordinates[0]).toEqual(change.toPoint);
        length += change.lengthM;
        time += change.timeS;
      }
    }
    expect(route.lengthM).toBeCloseTo(length, 9);
    expect(route.timeS).toBeCloseTo(time, 9);
    // The gate is 5 m north of the road's end; the bays 80 + 30 + about 51 m along.
    expect(route.start).toMatchObject({ level: { ref: 'ground' }, place: { ref: 'main-gate' } });
    expect(route.start.offPathM).toBeCloseTo(5, 1);
    expect(route.lengthM).toBeGreaterThan(160);
    expect(route.lengthM).toBeLessThan(165);
  });

  it('gives the same route for the same request', () => {
    const request = { from: place(PLACE_V2.gate), to: place(PLACE_V2.room), profile: WALK };
    expect(onFixture(request)).toEqual(onFixture(request));
  });
});

// ---------------------------------------------------------------------------------------------
// Small maps of one level, "a", each made for one rule.

function oneLevel(
  paths: WayfindingPathV2[],
  places: [ref: string, where: Metres][],
): WayfindingGraphV2 {
  return graphOf(
    mapV2({
      levels: [levelV2('a', 0, box(-300, -300, 300, 300), { outdoor: true })],
      places: places.map(([ref, where]) => placeV2(ref, 'a', 'gate', ref, where)),
      paths,
    }),
  );
}

describe('one-way paths', () => {
  // A drawn west to east, B the long way back round. Start at the west end, finish at the east.
  const ring = (oneway: WayfindingPathV2['properties']['oneway'], modes: 'walk' | 'both') =>
    oneLevel(
      [
        pathV2(
          'a',
          [
            [0, 0],
            [100, 0],
          ],
          { oneway, modes },
        ),
        pathV2(
          'a',
          [
            [100, 0],
            [100, 50],
            [0, 50],
            [0, 0],
          ],
          { modes },
        ),
      ],
      [
        ['west', [0, 0]],
        ['east', [100, 0]],
      ],
    );
  const go = (graph: WayfindingGraphV2, from: string, to: string, profile: WayfindingProfileV2) =>
    routeOf(findWayfindingRouteV2(graph, { from: place(from), to: place(to), profile }));

  it('`vehicles` binds vehicles alone: a car goes round, a walker straight back', () => {
    const graph = ring('vehicles', 'both');
    expect(pathsOf(go(graph, 'west', 'east', car(2)))).toEqual([0]);
    expect(pathsOf(go(graph, 'east', 'west', car(2)))).toEqual([1]);
    expect(pathsOf(go(graph, 'east', 'west', WALK))).toEqual([0]);
    expect(go(graph, 'east', 'west', WALK).legs[0]?.pieces[0]?.forward).toBe(false);
  });

  it('`all` binds everyone: walkers go round too', () => {
    const graph = ring('all', 'walk');
    expect(pathsOf(go(graph, 'west', 'east', WALK))).toEqual([0]);
    expect(pathsOf(go(graph, 'east', 'west', WALK))).toEqual([1]);
    expect(pathsOf(go(graph, 'east', 'west', STEP_FREE))).toEqual([1]);
  });

  it('`all` binds vehicles on a path for both', () => {
    const graph = ring('all', 'both');
    expect(pathsOf(go(graph, 'east', 'west', car(2)))).toEqual([1]);
  });

  it('holds when both ends are on the one-way path itself, the destination behind', () => {
    const graph = ring('vehicles', 'both');
    const result = findWayfindingRouteV2(graph, {
      from: position('a', [70, 1]),
      to: position('a', [30, 1]),
      profile: car(2),
    });
    // Forward 30 m to the east end, round the 200 m loop, 30 m in again: 260 m, never 40 m back.
    expect(routeOf(result).lengthM).toBeCloseTo(260, 0);
    const walked = findWayfindingRouteV2(graph, {
      from: position('a', [70, 1]),
      to: position('a', [30, 1]),
      profile: WALK,
    });
    expect(routeOf(walked).lengthM).toBeCloseTo(40, 0);
  });
});

describe('modes, step-free and clearances', () => {
  // A short way straight across and a long way round; the short one is varied per test.
  const choice = (short: Partial<WayfindingPathV2['properties']>) =>
    oneLevel(
      [
        pathV2(
          'a',
          [
            [0, 0],
            [100, 0],
          ],
          { modes: 'both', ...short },
        ),
        pathV2(
          'a',
          [
            [100, 0],
            [100, 80],
            [0, 80],
            [0, 0],
          ],
          { modes: 'both' },
        ),
      ],
      [
        ['west', [0, 0]],
        ['east', [100, 0]],
      ],
    );
  const go = (graph: WayfindingGraphV2, profile: WayfindingProfileV2) =>
    pathsOf(
      routeOf(findWayfindingRouteV2(graph, { from: place('west'), to: place('east'), profile })),
    );

  it('a vehicle never uses a path for walking only, nor a walker one for vehicles only', () => {
    expect(go(choice({ modes: 'walk' }), car(2))).toEqual([1]);
    expect(go(choice({ modes: 'walk' }), WALK)).toEqual([0]);
    expect(go(choice({ modes: 'vehicle' }), WALK)).toEqual([1]);
    expect(go(choice({ modes: 'vehicle' }), STEP_FREE)).toEqual([1]);
    expect(go(choice({ modes: 'vehicle' }), car(2))).toEqual([0]);
  });

  it('step-free uses only step-free paths; walking uses any', () => {
    expect(go(choice({ step_free: false }), STEP_FREE)).toEqual([1]);
    expect(go(choice({ step_free: false }), WALK)).toEqual([0]);
  });

  it('a vehicle goes round a path no higher than itself; a lower vehicle and a walker do not', () => {
    const graph = choice({ max_height_m: 2.5 });
    expect(go(graph, car(3))).toEqual([1]);
    expect(go(graph, car(2.5))).toEqual([1]);
    expect(go(graph, car(2.49))).toEqual([0]);
    expect(go(graph, WALK)).toEqual([0]);
    const under = routeOf(
      findWayfindingRouteV2(graph, { from: place('west'), to: place('east'), profile: car(2) }),
    );
    expect(under.lowestClearanceM).toBe(2.5);
    const walked = routeOf(
      findWayfindingRouteV2(graph, { from: place('west'), to: place('east'), profile: WALK }),
    );
    expect(walked.lowestClearanceM).toBeNull();
  });

  it('refuses a vehicle of no height, rather than guess one', () => {
    for (const heightM of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        findWayfindingRouteV2(choice({}), {
          from: place('west'),
          to: place('east'),
          profile: car(heightM),
        }),
      ).toEqual({ kind: 'none', reason: 'invalid_vehicle_height', end: null, nearestPathM: null });
    }
  });
});

describe('closures', () => {
  const graph = oneLevel(
    [
      pathV2(
        'a',
        [
          [0, 0],
          [100, 0],
        ],
        { ref: 'Short-Cut' },
      ),
      pathV2(
        'a',
        [
          [100, 0],
          [100, 80],
          [0, 80],
          [0, 0],
        ],
        { ref: 'long-way' },
      ),
    ],
    [
      ['west', [0, 0]],
      ['east', [100, 0]],
    ],
  );
  const go = (paths: string[]) =>
    findWayfindingRouteV2(graph, {
      from: place('west'),
      to: place('east'),
      profile: WALK,
      closed: { paths },
    });

  it('never routes through a closed path, named in any capitals', () => {
    expect(pathsOf(routeOf(go([])))).toEqual([0]);
    expect(pathsOf(routeOf(go(['short-cut'])))).toEqual([1]);
    expect(pathsOf(routeOf(go(['SHORT-CUT'])))).toEqual([1]);
    expect(go(['short-cut', 'long-way'])).toMatchObject({ kind: 'none', reason: 'no_route' });
  });

  it('ignores a reference the map does not have', () => {
    expect(pathsOf(routeOf(go(['no-such-path'])))).toEqual([0]);
  });

  it('does not start a position on a closed path', () => {
    const result = findWayfindingRouteV2(graph, {
      from: position('a', [50, 1]),
      to: place('east'),
      profile: WALK,
      closed: { paths: ['short-cut', 'long-way'] },
    });
    expect(result).toMatchObject({ kind: 'none', reason: 'off_map', end: 'from' });
  });

  it('takes a closed connector out of every profile', () => {
    const vehicle = findWayfindingRouteV2(fixture, {
      from: place(PLACE_V2.gate),
      to: place(PLACE_V2.basementParking),
      profile: car(2),
      closed: { connectors: [CONNECTOR_V2.carRamp] },
    });
    expect(vehicle).toMatchObject({ kind: 'none', reason: 'no_route' });
  });
});

describe('connectors', () => {
  // Two levels joined twice: an escalator at the west end (up only) and stairs 200 m east.
  function twoLevels(
    escalator: Partial<Parameters<typeof connectorV2>[3]>,
    paths: 'walk' | 'both' = 'walk',
  ) {
    return graphOf(
      mapV2({
        levels: [
          levelV2('low', 0, box(-50, -50, 250, 50)),
          levelV2('high', 1, box(-50, -50, 250, 50)),
        ],
        places: [
          placeV2('below', 'low', 'room', 'Below', [100, 0]),
          placeV2('above', 'high', 'room', 'Above', [100, 0]),
        ],
        paths: [
          pathV2(
            'low',
            [
              [0, 0],
              [100, 0],
            ],
            { modes: paths },
          ),
          pathV2(
            'low',
            [
              [100, 0],
              [200, 0],
            ],
            { modes: paths },
          ),
          pathV2(
            'high',
            [
              [0, 0],
              [100, 0],
            ],
            { modes: paths },
          ),
          pathV2(
            'high',
            [
              [100, 0],
              [200, 0],
            ],
            { modes: paths },
          ),
        ],
        connectors: [
          connectorV2(
            'west',
            'escalator',
            [
              ['low', [0, 0]],
              ['high', [0, 0]],
            ],
            escalator,
          ),
          connectorV2('east', 'stairs', [
            ['low', [200, 0]],
            ['high', [200, 0]],
          ]),
        ],
      }),
    );
  }

  it('binds a walker to its direction: up the escalator, down the stairs', () => {
    const graph = twoLevels({ direction: 'forward' });
    const up = routeOf(
      findWayfindingRouteV2(graph, { from: place('below'), to: place('above'), profile: WALK }),
    );
    const down = routeOf(
      findWayfindingRouteV2(graph, { from: place('above'), to: place('below'), profile: WALK }),
    );
    // Equally far either way; the escalator is dearer than the stairs, so its use up is its direction.
    expect(changesOf(down)).toEqual(['stairs:east:high>low']);
    const backward = twoLevels({ direction: 'backward' });
    const upAgain = routeOf(
      findWayfindingRouteV2(backward, { from: place('below'), to: place('above'), profile: WALK }),
    );
    expect(changesOf(upAgain)).toEqual(['stairs:east:low>high']);
    expect(up.changes).toHaveLength(1);
  });

  it('binds everyone: with the stairs closed, nobody goes against the escalator', () => {
    const graph = twoLevels({ direction: 'forward' });
    const closed = { connectors: ['east'] };
    expect(
      changesOf(
        routeOf(
          findWayfindingRouteV2(graph, {
            from: place('below'),
            to: place('above'),
            profile: WALK,
            closed,
          }),
        ),
      ),
    ).toEqual(['escalator:west:low>high']);
    expect(
      findWayfindingRouteV2(graph, {
        from: place('above'),
        to: place('below'),
        profile: WALK,
        closed,
      }),
    ).toMatchObject({ kind: 'none', reason: 'no_route' });
  });

  it('binds a vehicle on a one-way ramp, and keeps it off a ramp lower than itself', () => {
    const graph = graphOf(
      mapV2({
        levels: [
          levelV2('low', -1, box(-50, -50, 250, 50)),
          levelV2('top', 0, box(-50, -50, 250, 50)),
        ],
        places: [
          placeV2('in', 'top', 'parking', 'In', [100, 0]),
          placeV2('bay', 'low', 'parking', 'Bay', [100, 0]),
        ],
        paths: [
          pathV2(
            'low',
            [
              [0, 0],
              [100, 0],
            ],
            { modes: 'vehicle' },
          ),
          pathV2(
            'low',
            [
              [100, 0],
              [200, 0],
            ],
            { modes: 'vehicle' },
          ),
          pathV2(
            'top',
            [
              [0, 0],
              [100, 0],
            ],
            { modes: 'vehicle' },
          ),
          pathV2(
            'top',
            [
              [100, 0],
              [200, 0],
            ],
            { modes: 'vehicle' },
          ),
        ],
        connectors: [
          // Down only, at the west end; up only, 2.3 m, at the east end.
          connectorV2(
            'down',
            'ramp',
            [
              ['low', [0, 0]],
              ['top', [0, 0]],
            ],
            { modes: 'vehicle', direction: 'backward' },
          ),
          connectorV2(
            'up',
            'ramp',
            [
              ['low', [200, 0]],
              ['top', [200, 0]],
            ],
            { modes: 'vehicle', direction: 'forward', max_height_m: 2.3 },
          ),
        ],
      }),
    );
    const go = (from: string, to: string, heightM: number) =>
      findWayfindingRouteV2(graph, { from: place(from), to: place(to), profile: car(heightM) });
    expect(changesOf(routeOf(go('in', 'bay', 2)))).toEqual(['ramp:down:top>low']);
    expect(changesOf(routeOf(go('bay', 'in', 2)))).toEqual(['ramp:up:low>top']);
    expect(routeOf(go('bay', 'in', 2)).lowestClearanceM).toBe(2.3);
    // A 2.5 m truck gets in, and has no way out.
    expect(changesOf(routeOf(go('in', 'bay', 2.5)))).toEqual(['ramp:down:top>low']);
    expect(go('bay', 'in', 2.5)).toMatchObject({ kind: 'none', reason: 'no_route' });
    // Nobody walks a vehicle ramp.
    expect(
      findWayfindingRouteV2(graph, { from: place('in'), to: place('bay'), profile: WALK }),
    ).toMatchObject({ kind: 'none', reason: 'no_route' });
  });

  it('charges each kind its own time', () => {
    const c = WAYFINDING_V2_COSTS;
    const graph = twoLevels({ direction: 'both' });
    const result = routeOf(
      findWayfindingRouteV2(graph, {
        from: place('below'),
        to: place('above'),
        profile: WALK,
        closed: { connectors: ['east'] },
      }),
    );
    expect(result.changes[0]?.timeS).toBe(c.escalatorPerLevelS);
    expect(result.timeS).toBeCloseTo(200 / c.walkMps + c.escalatorPerLevelS, 1);
  });
});

describe('starts and ends', () => {
  // Two one-way lanes for vehicles 6 m apart: the north one drawn east, the south one west,
  // joined at both ends. The destination is beside the north lane, 100 m east of the car.
  const lanes = oneLevel(
    [
      pathV2(
        'a',
        [
          [0, 3],
          [200, 3],
        ],
        { modes: 'vehicle', oneway: 'vehicles' },
      ),
      pathV2(
        'a',
        [
          [200, -3],
          [0, -3],
        ],
        { modes: 'vehicle', oneway: 'vehicles' },
      ),
      pathV2(
        'a',
        [
          [0, -3],
          [0, 3],
        ],
        { modes: 'vehicle', oneway: 'vehicles' },
      ),
      pathV2(
        'a',
        [
          [200, 3],
          [200, -3],
        ],
        { modes: 'vehicle', oneway: 'vehicles' },
      ),
    ],
    [['shop', [150, 6]]],
  );
  // The car is in the north lane, driving east; its fix is 2.5 m south, nearer the other lane.
  const fix = (more: Partial<Extract<WayfindingEndV2, { kind: 'position' }>> = {}) =>
    findWayfindingRouteV2(lanes, {
      from: position('a', [50, -0.5], more),
      to: place('shop'),
      profile: car(2),
    });

  it('without a heading, a position is put on the nearest path (the wrong lane here)', () => {
    expect(routeOf(fix()).lengthM).toBeCloseTo(50 + 6 + 150, 0);
  });

  it("with the trail's heading, on the nearby path it can be driven along that way", () => {
    expect(routeOf(fix({ headingDeg: 90 })).lengthM).toBeCloseTo(100, 0);
    // Heading west, the south lane is the right one.
    expect(routeOf(fix({ headingDeg: 270 })).lengthM).toBeCloseTo(206, 0);
    // A heading of no number (a phone standing still) is no heading.
    expect(routeOf(fix({ headingDeg: Number.NaN })).lengthM).toBeCloseTo(206, 0);
    // 30 degrees off east is still east; 60 is not, and the nearest path wins.
    expect(routeOf(fix({ headingDeg: 120 })).lengthM).toBeCloseTo(100, 0);
    expect(routeOf(fix({ headingDeg: 150 })).lengthM).toBeCloseTo(206, 0);
  });

  it('on the path it was on, when that is within reach', () => {
    expect(routeOf(fix({ onPath: 0 })).lengthM).toBeCloseTo(100, 0);
    // A heading that cannot be travelled on the path it was on drops that path.
    expect(routeOf(fix({ onPath: 0, headingDeg: 270 })).lengthM).toBeCloseTo(206, 0);
    // A path out of reach (the west link is 50 m away) is not snapped to.
    expect(routeOf(fix({ onPath: 2 })).lengthM).toBeCloseTo(206, 0);
  });

  it('has no route from a position that is not a number', () => {
    for (const [lon, lat] of [
      [Number.NaN, 0],
      [0, Number.POSITIVE_INFINITY],
      ['135', '-30'],
    ] as const) {
      const result = findWayfindingRouteV2(lanes, {
        from: { kind: 'position', level: 'a', lon: lon as number, lat: lat as number },
        to: place('shop'),
        profile: car(2),
      });
      expect(result).toEqual({
        kind: 'none',
        reason: 'invalid_position',
        end: 'from',
        nearestPathM: null,
      });
    }
  });

  it('has no route from a position too far from every path it may use', () => {
    const far = findWayfindingRouteV2(lanes, {
      from: position('a', [100, 40]),
      to: place('shop'),
      profile: car(2),
    });
    expect(far).toMatchObject({ kind: 'none', reason: 'off_map', end: 'from' });
    if (far.kind === 'none') expect(far.nearestPathM).toBeCloseTo(37, 0);
    // Its accuracy widens the reach up to 50 m, no further.
    const rough = (accuracyM: number) =>
      findWayfindingRouteV2(lanes, {
        from: position('a', [100, 40], { accuracyM }),
        to: place('shop'),
        profile: car(2),
      }).kind;
    expect(rough(40)).toBe('route');
    expect(
      findWayfindingRouteV2(lanes, {
        from: position('a', [100, 60], { accuracyM: 1e9 }),
        to: place('shop'),
        profile: car(2),
      }),
    ).toMatchObject({ reason: 'off_map' });
    // On foot there is no path at all on this level.
    expect(
      findWayfindingRouteV2(lanes, {
        from: position('a', [50, 3]),
        to: place('shop'),
        profile: WALK,
      }),
    ).toMatchObject({ reason: 'off_map', nearestPathM: null });
  });

  it('knows no level that is not there, or is hidden from the public', () => {
    expect(
      findWayfindingRouteV2(lanes, {
        from: position('z', [50, 3]),
        to: place('shop'),
        profile: car(2),
      }),
    ).toMatchObject({ reason: 'unknown_level', end: 'from' });
    expect(
      findWayfindingRouteV2(lanes, {
        from: position('A', [50, 3]),
        to: place('shop'),
        profile: car(2),
      }).kind,
    ).toBe('route');
  });

  it('ends at a position as well as a place', () => {
    const result = routeOf(
      findWayfindingRouteV2(lanes, {
        from: position('a', [50, 3], { headingDeg: 90 }),
        to: position('a', [120, 4]),
        profile: car(2),
      }),
    );
    expect(result.lengthM).toBeCloseTo(70, 1);
    expect(result.end.place).toBeNull();
    expect(result.end.offPathM).toBeCloseTo(1, 1);
    expect(metresBetween(result.end.point, at(120, 3))).toBeLessThan(0.02);
  });

  it('a position at the destination is a route of no length', () => {
    const result = routeOf(
      findWayfindingRouteV2(lanes, {
        from: position('a', [150, 3]),
        to: place('shop'),
        profile: car(2),
      }),
    );
    expect(result.lengthM).toBeCloseTo(0, 6);
    expect(result.legs[0]?.coordinates).toHaveLength(2);
  });
});

describe('audience', () => {
  it('never uses a hidden path for the public, however much shorter', () => {
    const graph = oneLevel(
      [
        pathV2(
          'a',
          [
            [0, 0],
            [100, 0],
          ],
          { audience: 'hidden' },
        ),
        pathV2('a', [
          [100, 0],
          [100, 80],
          [0, 80],
          [0, 0],
        ]),
      ],
      [
        ['west', [0, 0]],
        ['east', [100, 0]],
      ],
    );
    const go = (audience?: 'all') =>
      pathsOf(
        routeOf(
          findWayfindingRouteV2(graph, {
            from: place('west'),
            to: place('east'),
            profile: WALK,
            audience,
          }),
        ),
      );
    expect(go()).toEqual([1]);
    expect(go('all')).toEqual([0]);
  });

  it('never takes a public connector to a hidden level for the public', () => {
    const graph = graphOf(
      mapV2({
        levels: [
          levelV2('g', 0, box(-50, -50, 250, 50)),
          levelV2('plant', 1, box(-50, -50, 250, 50), { audience: 'hidden' }),
          levelV2('top', 2, box(-50, -50, 250, 50)),
        ],
        places: [
          placeV2('lobby', 'g', 'room', 'Lobby', [100, 0]),
          placeV2('office', 'top', 'office', 'Office', [100, 0]),
        ],
        paths: [
          pathV2('g', [
            [0, 0],
            [100, 0],
          ]),
          pathV2(
            'plant',
            [
              [0, 0],
              [200, 0],
            ],
            { audience: 'hidden' },
          ),
          pathV2('top', [
            [100, 0],
            [200, 0],
          ]),
        ],
        connectors: [
          // Public, but its middle level is hidden: g to top is fine, a stop at plant is not.
          connectorV2('lift', 'lift', [
            ['g', [0, 0]],
            ['plant', [0, 0]],
            ['top', [200, 0]],
          ]),
        ],
      }),
    );
    const result = routeOf(
      findWayfindingRouteV2(graph, { from: place('lobby'), to: place('office'), profile: WALK }),
    );
    expect(changesOf(result)).toEqual(['lift:lift:g>top']);
    expect(
      findWayfindingRouteV2(graph, {
        from: position('plant', [50, 0]),
        to: place('office'),
        profile: WALK,
      }),
    ).toMatchObject({ reason: 'unknown_level' });
  });

  it('never changes connector on a hidden level for the public, even where two meet', () => {
    // Two public stairs meet on the hidden plant floor, at the end of its hidden path.
    const graph = graphOf(
      mapV2({
        levels: [
          levelV2('g', 0, box(-50, -50, 250, 50)),
          levelV2('plant', 1, box(-50, -50, 250, 50), { audience: 'hidden' }),
          levelV2('top', 2, box(-50, -50, 250, 50)),
        ],
        places: [
          placeV2('lobby', 'g', 'room', 'Lobby', [100, 0]),
          placeV2('office', 'top', 'office', 'Office', [100, 0]),
        ],
        paths: [
          pathV2('g', [
            [0, 0],
            [100, 0],
          ]),
          pathV2(
            'plant',
            [
              [0, 0],
              [10, 0],
            ],
            { audience: 'hidden' },
          ),
          pathV2('top', [
            [0, 0],
            [100, 0],
          ]),
        ],
        connectors: [
          connectorV2('lower', 'stairs', [
            ['g', [0, 0]],
            ['plant', [0, 0]],
          ]),
          connectorV2('upper', 'stairs', [
            ['plant', [0, 0]],
            ['top', [0, 0]],
          ]),
        ],
      }),
    );
    const go = (audience?: 'all') =>
      findWayfindingRouteV2(graph, {
        from: place('lobby'),
        to: place('office'),
        profile: WALK,
        audience,
      });
    expect(go()).toMatchObject({ kind: 'none', reason: 'no_route' });
    const staff = routeOf(go('all'));
    expect(changesOf(staff)).toEqual(['stairs:lower:g>plant', 'stairs:upper:plant>top']);
    // The leg on the plant floor has no length and no pieces: the two stairs meet.
    expect(staff.legs[1]).toMatchObject({ pieces: [], lengthM: 0 });
    expect(staff.legs[1]?.coordinates).toHaveLength(2);
  });
});

describe('the profile', () => {
  const graph = graphOf(
    mapV2({
      levels: [levelV2('a', 0, box(-50, -50, 150, 50))],
      places: [placeV2('x', 'a', 'room', 'X', [0, 0]), placeV2('y', 'a', 'room', 'Y', [100, 0])],
      paths: [
        pathV2(
          'a',
          [
            [0, 0],
            [100, 0],
          ],
          { step_free: false },
        ),
      ],
    }),
  );

  it('is one of three: anything else is refused, never routed as walking', () => {
    for (const profile of [
      { kind: 'stepfree' },
      { kind: 'step-free' },
      { kind: 'wheelchair' },
      { kind: 'VEHICLE', heightM: 5 },
      {},
      null,
      'walk',
    ]) {
      expect(
        findWayfindingRouteV2(graph, {
          from: place('x'),
          to: place('y'),
          profile: profile as unknown as WayfindingProfileV2,
        }),
      ).toEqual({ kind: 'none', reason: 'invalid_profile', end: null, nearestPathM: null });
    }
    expect(
      findWayfindingRouteV2(graph, { from: place('x'), to: place('y'), profile: WALK }).kind,
    ).toBe('route');
  });

  it('is refused where the places reached are asked for too, never walked', () => {
    const reach = (profile: unknown) =>
      wayfindingReachV2(graph, { from: ['x'], profile: profile as WayfindingProfileV2 });
    for (const profile of [{ kind: 'wheelchair' }, { kind: 'VEHICLE', heightM: 5 }, {}]) {
      expect(() => reach(profile)).toThrow(TypeError);
    }
    // A vehicle with no height above zero has no clearance to be held to: refused here too.
    for (const heightM of [undefined, 0, -2, Number.NaN, Infinity, '2']) {
      expect(() => reach({ kind: 'vehicle', heightM })).toThrow('a vehicle needs a height');
    }
    expect(reach(WALK)[0]?.has(1)).toBe(true);
    expect(reach({ kind: 'vehicle', heightM: 2 })).toHaveLength(1);
  });

  it('is not answered with the doors of another graph, though it is of the same map', () => {
    const of = () =>
      oneLevel(
        [
          pathV2('a', [
            [0, 0],
            [10, 0],
          ]),
        ],
        [['x', [0, 0]]],
      );
    const doors = wayfindingDoorsV2(of()) ?? undefined;
    const ask = () => wayfindingReachV2(of(), { from: ['x'], profile: WALK, doors });
    expect(ask).toThrow('the doors are those of another graph');
  });

  it('echoes the audience and the vehicle height the route was found for, and each level', () => {
    const walked = routeOf(
      findWayfindingRouteV2(graph, { from: place('x'), to: place('y'), profile: WALK }),
    );
    expect([walked.audience, walked.vehicleHeightM]).toEqual(['public', null]);
    const driven = routeOf(
      findWayfindingRouteV2(fixture, {
        from: place(PLACE_V2.gate),
        to: place(PLACE_V2.basementParking),
        profile: car(1.9),
        audience: 'all',
      }),
    );
    expect([driven.audience, driven.vehicleHeightM]).toEqual(['all', 1.9]);
    expect(driven.legs[0]?.level).toMatchObject({ ref: 'ground', building: null, outdoor: true });
    expect(driven.legs[1]?.level).toMatchObject({ ref: 'b1', building: 'main', outdoor: false });
    expect(driven.changes[0]?.to).toMatchObject({ building: 'main', outdoor: false });
    expect(driven.legs[0]?.level.buildingName).toBeNull();
    expect(driven.legs[1]?.level.buildingName).toBe('Main Building');
    expect(driven.changes[0]?.to.buildingName).toBe('Main Building');
  });

  it("names a hidden building only in the organisation's own view", () => {
    // A hidden plant house, whose one level is hidden, by a door from the ground.
    const graph = graphOf(
      mapV2({
        levels: [
          levelV2('ground', 0, box(-50, -50, 150, 50), { outdoor: true }),
          levelV2('plant', 0, box(-50, -50, 150, 50), {
            building: 'house',
            audience: 'hidden',
          }),
        ],
        buildings: [
          {
            ...buildingV2('house', box(0, -50, 150, 50), 'Plant House'),
            properties: { ref: 'house', name: 'Plant House', audience: 'hidden' },
          },
        ],
        places: [
          placeV2('gate', 'ground', 'gate', 'Gate', [0, 0]),
          placeV2('pumps', 'plant', 'room', 'Pumps', [20, 0], { audience: 'hidden' }),
        ],
        paths: [
          pathV2('ground', [
            [0, 0],
            [20, 0],
          ]),
          pathV2(
            'plant',
            [
              [20, 0],
              [40, 0],
            ],
            { audience: 'hidden' },
          ),
        ],
        connectors: [
          connectorV2(
            'door',
            'entrance',
            [
              ['ground', [20, 0]],
              ['plant', [20, 0]],
            ],
            { audience: 'hidden' },
          ),
        ],
      }),
    );
    const go = (audience?: 'all') =>
      findWayfindingRouteV2(graph, {
        from: place('gate'),
        to: place('pumps'),
        profile: WALK,
        audience,
      });
    expect(routeOf(go('all')).legs[1]?.level.buildingName).toBe('Plant House');
    const publicAnswer = go();
    expect(publicAnswer).toMatchObject({ kind: 'none', reason: 'unknown_place' });
    expect(JSON.stringify(publicAnswer)).not.toContain('Plant');
  });
});

/** Two levels `l0` and `l1` of building `m`, a corridor on each, joined by `connector`. */
function twoFloors(connector: ReturnType<typeof connectorV2>): WayfindingGraphV2 {
  return graphOf(
    mapV2({
      levels: [
        levelV2('l0', 0, box(-50, -50, 150, 50), { building: 'm' }),
        levelV2('l1', 1, box(-50, -50, 150, 50), { building: 'm' }),
      ],
      buildings: [buildingV2('m', box(-50, -50, 150, 50))],
      places: [placeV2('a', 'l0', 'room', 'A', [0, 0]), placeV2('b', 'l1', 'room', 'B', [0, 0])],
      paths: [
        pathV2('l0', [
          [0, 0],
          [20, 0],
        ]),
        pathV2('l1', [
          [0, 0],
          [30, 0],
        ]),
      ],
      connectors: [connector],
    }),
  );
}

describe('step-free connectors', () => {
  it('[B27.7] never takes stairs or an escalator, whatever their step_free says', () => {
    for (const kind of ['stairs', 'escalator'] as const) {
      const graph = twoFloors(
        connectorV2(
          's',
          kind,
          [
            ['l0', [20, 0]],
            ['l1', [30, 0]],
          ],
          { step_free: true },
        ),
      );
      const go = (profile: WayfindingProfileV2) =>
        findWayfindingRouteV2(graph, { from: place('a'), to: place('b'), profile });
      expect(go(STEP_FREE)).toMatchObject({ kind: 'none', reason: 'no_route', end: null });
      expect(go(WALK).kind).toBe('route');
    }
  });

  it('never takes a connector not marked step-free, an entrance included', () => {
    const doors = (stepFree: boolean) =>
      graphOf(
        mapV2({
          levels: [
            levelV2('out', 0, box(-50, -50, 150, 50), { outdoor: true }),
            levelV2('in', 0, box(-50, -50, 150, 50), { building: 'm' }),
          ],
          buildings: [buildingV2('m', box(-50, -50, 150, 50))],
          places: [
            placeV2('a', 'out', 'gate', 'A', [0, 0]),
            placeV2('b', 'in', 'room', 'B', [0, 0]),
          ],
          paths: [
            pathV2('out', [
              [0, 0],
              [20, 0],
            ]),
            pathV2('in', [
              [0, 0],
              [20, 0],
            ]),
          ],
          connectors: [
            connectorV2(
              'door',
              'entrance',
              [
                ['out', [20, 0]],
                ['in', [20, 0]],
              ],
              { step_free: stepFree },
            ),
          ],
        }),
      );
    const go = (stepFree: boolean) =>
      findWayfindingRouteV2(doors(stepFree), {
        from: place('a'),
        to: place('b'),
        profile: STEP_FREE,
      }).kind;
    expect(go(false)).toBe('none');
    expect(go(true)).toBe('route');
  });
});

describe('changes of level', () => {
  it('says where the connector is entered and where it is left', () => {
    // Stairs from the end of the lower corridor, 20 m east, up to 30 m east.
    const graph = twoFloors(
      connectorV2('s', 'stairs', [
        ['l0', [20, 0]],
        ['l1', [30, 0]],
      ]),
    );
    const up = routeOf(
      findWayfindingRouteV2(graph, { from: place('a'), to: place('b'), profile: WALK }),
    );
    const change = up.changes[0];
    if (change === undefined) throw new Error('expected a change');
    expect(metresBetween(change.fromPoint, at(20, 0))).toBeLessThan(0.01);
    expect(metresBetween(change.toPoint, at(30, 0))).toBeLessThan(0.01);
    expect(change.lengthM).toBeCloseTo(10, 2);
    expect(change.timeS).toBeCloseTo(
      WAYFINDING_V2_COSTS.stairsPerLevelS + 10 / WAYFINDING_V2_COSTS.walkMps,
      2,
    );
    const down = routeOf(
      findWayfindingRouteV2(graph, { from: place('b'), to: place('a'), profile: WALK }),
    );
    expect(down.changes[0]?.fromPoint).toEqual(change.toPoint);
    expect(down.changes[0]?.toPoint).toEqual(change.fromPoint);
  });

  it('takes one change rather than two that cost the same, whichever the search meets first', () => {
    // Walking from (0, 0) on l0 to (0, 0) on l2: along l0 and up the escalator at (36, 0), then
    // back along l2; or a travelator to l1 at (0, 0) and another on to l2 at (36, 0), then back
    // along l2. Both take 100 s, and the two-change way reaches l2 first.
    const levels = [0, 1, 2].map((n) =>
      levelV2(`l${n}`, n, box(-50, -50, 150, 50), { building: 'm' }),
    );
    const graph = graphOf(
      mapV2({
        levels,
        buildings: [buildingV2('m', box(-50, -50, 150, 50))],
        places: [placeV2('a', 'l0', 'room', 'A', [0, 0])],
        paths: [
          pathV2('l0', [
            [0, 0],
            [36, 0],
          ]),
          pathV2('l1', [
            [0, 0],
            [0, -10],
          ]),
          pathV2('l2', [
            [36, 0],
            [0, 0],
          ]),
        ],
        connectors: [
          connectorV2('escalator', 'escalator', [
            ['l0', [36, 0]],
            ['l2', [36, 0]],
          ]),
          connectorV2('travelator-1', 'travelator', [
            ['l0', [0, 0]],
            ['l1', [0, 0]],
          ]),
          connectorV2('travelator-2', 'travelator', [
            ['l1', [0, 0]],
            ['l2', [36, 0]],
          ]),
        ],
      }),
    );
    const route = routeOf(
      findWayfindingRouteV2(graph, {
        from: position('l0', [0, 0]),
        to: position('l2', [0, 0]),
        profile: WALK,
      }),
    );
    expect(changesOf(route)).toEqual(['escalator:escalator:l0>l2']);
    expect(route.timeS).toBeCloseTo(100, 1);
  });

  it('charges a connector between levels of one ordinal for one level', () => {
    // Stairs between the ground floors of two buildings, both ordinal 0.
    const graph = graphOf(
      mapV2({
        levels: [
          levelV2('east', 0, box(-50, -50, 150, 50), { building: 'e' }),
          levelV2('west', 0, box(-50, -50, 150, 50), { building: 'w' }),
        ],
        buildings: [buildingV2('e', box(0, -50, 150, 50)), buildingV2('w', box(-50, -50, 0, 50))],
        places: [
          placeV2('a', 'east', 'room', 'A', [0, 0]),
          placeV2('b', 'west', 'room', 'B', [0, 0]),
        ],
        paths: [
          pathV2('east', [
            [0, 0],
            [20, 0],
          ]),
          pathV2('west', [
            [0, 0],
            [20, 0],
          ]),
        ],
        connectors: [
          connectorV2('link', 'stairs', [
            ['east', [20, 0]],
            ['west', [20, 0]],
          ]),
        ],
      }),
    );
    const route = routeOf(
      findWayfindingRouteV2(graph, { from: place('a'), to: place('b'), profile: WALK }),
    );
    expect(route.changes[0]).toMatchObject({ ordinalChange: 0 });
    expect(route.changes[0]?.timeS).toBe(WAYFINDING_V2_COSTS.stairsPerLevelS);
  });

  it('rides one staircase over three levels as one change, whatever rounding does', () => {
    const levels = [0, 1, 2].map((n) =>
      levelV2(`l${n}`, n, box(-50, -50, 150, 50), { building: 'm' }),
    );
    let changes = 0;
    for (let k = 0; k < 200; k += 1) {
      const [a, b] = [3 + ((k * 0.37) % 9), 2 + ((k * 0.91) % 7)];
      const graph = graphOf(
        mapV2({
          levels,
          buildings: [buildingV2('m', box(-50, -50, 150, 50))],
          places: [
            placeV2('a', 'l0', 'room', 'A', [-20, 0]),
            placeV2('b', 'l2', 'room', 'B', [a + b + 20, 0]),
          ],
          paths: [
            pathV2('l0', [
              [-20, 0],
              [0, 0],
            ]),
            pathV2('l1', [
              [a, 0],
              [a, 10],
            ]),
            pathV2('l2', [
              [a + b, 0],
              [a + b + 20, 0],
            ]),
          ],
          connectors: [
            connectorV2('s', 'stairs', [
              ['l0', [0, 0]],
              ['l1', [a, 0]],
              ['l2', [a + b, 0]],
            ]),
          ],
        }),
      );
      const route = routeOf(
        findWayfindingRouteV2(graph, { from: place('a'), to: place('b'), profile: WALK }),
      );
      changes += route.changes.length;
    }
    expect(changes).toBe(200);
  });
});

describe('the search', () => {
  it('finds the quickest way when the way that heads straight for the destination is not', () => {
    // East along the top and down a dog-leg is 130 m; south, east and back up is 120 m.
    const leg = (from: Metres, to: Metres) => pathV2('a', [from, to]);
    const graph = oneLevel(
      [
        leg([0, 0], [90, 0]),
        leg([90, 0], [90, 15]),
        leg([90, 15], [100, 15]),
        leg([100, 15], [100, 0]),
        leg([0, 0], [0, -10]),
        leg([0, -10], [100, -10]),
        leg([100, -10], [100, 0]),
      ],
      [
        ['s', [0, 0]],
        ['t', [100, 0]],
      ],
    );
    const route = routeOf(
      findWayfindingRouteV2(graph, { from: place('s'), to: place('t'), profile: WALK }),
    );
    expect(pathsOf(route)).toEqual([4, 5, 6]);
    expect(route.lengthM).toBeCloseTo(120, 1);
  });

  it('breaks a tie between two equal ways on their references, not the order of the layer', () => {
    const north = pathV2(
      'a',
      [
        [0, 0],
        [50, 30],
        [100, 0],
      ],
      { ref: 'north' },
    );
    const south = pathV2(
      'a',
      [
        [0, 0],
        [50, -30],
        [100, 0],
      ],
      { ref: 'south' },
    );
    for (const paths of [
      [north, south],
      [south, north],
    ]) {
      const graph = oneLevel(paths, [
        ['w', [0, 0]],
        ['e', [100, 0]],
      ]);
      const route = routeOf(
        findWayfindingRouteV2(graph, { from: place('w'), to: place('e'), profile: WALK }),
      );
      expect(route.legs[0]?.pieces.map((piece) => piece.ref)).toEqual(['north']);
    }
  });

  it.each([
    ['one staircase', [0, -24], [0, 24]],
    ['two staircases', [0, 24], [0, -24]],
  ] as const)(
    'breaks a tie at the last path by fewer changes, though it begins at %s',
    (_, from, to) => {
      // Up two levels, 30 s, and 24 m across on the stairs; then 24 m from either end of the path.
      const area = box(-30, -30, 30, 30);
      const graph = graphOf(
        mapV2({
          levels: ['a', 'b', 'c'].map((ref, order) => levelV2(ref, order, area)),
          places: [placeV2('s', 'a', 'kiosk', 'S', [0, 0]), placeV2('t', 'c', 'aed', 'T', [1, 0])],
          paths: [
            pathV2('a', [
              [0, 0],
              [-20, 0],
            ]),
            pathV2('b', [
              [0, 0],
              [-20, 0],
            ]),
            pathV2('c', [from, to]),
          ],
          connectors: [
            connectorV2('first', 'stairs', [
              ['a', [0, 0]],
              ['b', [0, 0]],
            ]),
            connectorV2('second', 'stairs', [
              ['b', [0, 0]],
              ['c', [0, 24]],
            ]),
            connectorV2('through', 'stairs', [
              ['a', [0, 0]],
              ['c', [0, -24]],
            ]),
          ],
        }),
      );
      const asked = { from: place('s'), profile: WALK };
      const way = wayfindingWaysFromV2(graph, asked)(place('t'));
      if (way.kind !== 'route') throw new Error(way.reason);
      expect(way.timeS).toBeCloseTo(70, 1);
      for (const route of [
        way.route(),
        routeOf(findWayfindingRouteV2(graph, { ...asked, to: place('t') })),
      ]) {
        expect(route.changes.map(({ ref }) => ref)).toEqual(['through']);
      }
    },
  );
});

describe('the reasons', () => {
  it('are a closed list', () => {
    expect(WAYFINDING_V2_NO_ROUTE_REASONS).toEqual([
      'invalid_profile',
      'invalid_vehicle_height',
      'invalid_position',
      'unknown_place',
      'unknown_level',
      'off_map',
      'no_route',
    ]);
    expect(WAYFINDING_V2_ROUTING.offMapM).toBe(30);
  });
});
