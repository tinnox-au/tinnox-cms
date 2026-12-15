import { describe, expect, it } from 'vitest';
import type {
  WayfindingConnectorKind,
  WayfindingConnectorV2,
  WayfindingLevelV2,
  WayfindingMapV2,
  WayfindingPlaceV2,
} from '@tinnox/contracts';
import { buildWayfindingGraphV2, type WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import {
  findWayfindingRouteV2,
  type WayfindingEndV2,
  type WayfindingProfileV2,
  type WayfindingRouteRequestV2,
  type WayfindingRouteV2,
} from './wayfinding-route-v2.ts';
import {
  describeWayfindingRouteV2,
  WAYFINDING_V2_DIRECTIONS,
  WAYFINDING_V2_STEP_KINDS,
  wayfindingSpokenDistanceV2,
  type WayfindingStepV2,
} from './wayfinding-directions-v2.ts';
import {
  box,
  buildingV2,
  checkedForTest,
  connectorV2,
  CONNECTOR_V2,
  levelV2,
  mapV2,
  pathV2,
  PLACE_V2,
  placeV2,
  wayfindingV2Fixture,
  type Metres,
} from './wayfinding-v2.test-support.ts';
import { at } from './wayfinding.test-support.ts';

// Directions on the building fixture and on small maps made for one kind of step each. The
// geometry's properties (mirroring, rotating, reversing, the sums) are in
// wayfinding-directions-v2.property.test.ts.

const WALK: WayfindingProfileV2 = { kind: 'walk' };
const STEP_FREE: WayfindingProfileV2 = { kind: 'step_free' };
const car = (heightM: number): WayfindingProfileV2 => ({ kind: 'vehicle', heightM });
const place = (ref: string): WayfindingEndV2 => ({ kind: 'place', ref });
function position(level: string, where: Metres): WayfindingEndV2 {
  const [lon, lat] = at(...where);
  return { kind: 'position', level, lon, lat };
}

const graphOf = (map: WayfindingMapV2): WayfindingGraphV2 =>
  buildWayfindingGraphV2(checkedForTest(map));

function routeOn(graph: WayfindingGraphV2, request: WayfindingRouteRequestV2): WayfindingRouteV2 {
  const result = findWayfindingRouteV2(graph, request);
  if (result.kind !== 'route') throw new Error(`expected a route, got ${result.reason}`);
  return result;
}

function stepsOn(
  graph: WayfindingGraphV2,
  request: WayfindingRouteRequestV2,
): readonly WayfindingStepV2[] {
  return describeWayfindingRouteV2(routeOn(graph, request), graph);
}

const textsOf = (steps: readonly WayfindingStepV2[]) => steps.map((step) => step.text);
const kindsOf = (steps: readonly WayfindingStepV2[]) => steps.map((step) => step.kind);

const fixture = graphOf(wayfindingV2Fixture());
const onFixture = (from: string, to: string, profile: WayfindingProfileV2 = WALK) =>
  stepsOn(fixture, { from: place(from), to: place(to), profile });

/** The point `length` metres from `from` at `angle` degrees counter-clockwise from east, to the centimetre. */
function toward(from: Metres, angle: number, length: number): Metres {
  const radians = (angle * Math.PI) / 180;
  const round = (value: number) => Math.round(value * 100) / 100;
  return [round(from[0] + length * Math.cos(radians)), round(from[1] + length * Math.sin(radians))];
}

const J: Metres = [50, 0];

/**
 * One indoor level ("f", Level 0): a corridor east from (0, 0) to a junction J at (50, 0), then
 * out of J at `angle` degrees (counter-clockwise from east, so a turn of that many degrees to the
 * left) for 40 m; a side way out of J at each of `branches`, 30 m long. "Start Room" is 2 m
 * south of the corridor's west end, and "End Room" 2 m to the left of the way out, 30 m along.
 */
function turnMap(
  angle: number,
  branches: readonly number[] = [],
  places: WayfindingPlaceV2[] = [],
) {
  const end = toward(J, angle, 30);
  return mapV2({
    levels: [levelV2('f', 0, box(-100, -100, 150, 100))],
    places: [
      placeV2('start', 'f', 'room', 'Start Room', [0, -2]),
      placeV2('end', 'f', 'room', 'End Room', toward(end, angle + 90, 2)),
      ...places,
    ],
    paths: [
      pathV2('f', [[0, 0], J], { ref: 'in' }),
      pathV2('f', [J, toward(J, angle, 40)], { ref: 'out' }),
      ...branches.map((branch, n) =>
        pathV2('f', [J, toward(J, branch, 30)], { ref: `side-${String(n)}` }),
      ),
    ],
  });
}

function turnSteps(
  angle: number,
  branches: readonly number[] = [],
  places: WayfindingPlaceV2[] = [],
) {
  return stepsOn(graphOf(turnMap(angle, branches, places)), {
    from: place('start'),
    to: place('end'),
    profile: WALK,
  });
}
const turnsOf = (steps: readonly WayfindingStepV2[]) =>
  steps.filter((step) => step.kind === 'turn').map((step) => step.turn);

describe('describeWayfindingRouteV2 on the building fixture', () => {
  it('walks from the car park into the building and up the stairs to a room', () => {
    const steps = onFixture(PLACE_V2.parking, PLACE_V2.room);
    expect(textsOf(steps)).toEqual([
      'From Visitor Parking, go to the path about 6 m away, then walk about 3 m.',
      'Turn sharp left and walk about 20 m to Front Door.',
      'Go through Front Door into Main Building, on Ground Floor.',
      'Walk about 20 m.',
      'Turn left and walk about 20 m to the stairs.',
      'Take the stairs up to Level 1.',
      'Walk about 20 m.',
      'Turn right and walk about 20 m to Room 1.01.',
      'Room 1.01 is on your right.',
    ]);
    expect(kindsOf(steps)).toEqual([
      'start',
      'turn',
      'door',
      'continue',
      'turn',
      'change_level',
      'continue',
      'turn',
      'arrive',
    ]);
    const door = steps[2];
    expect(door?.level.ref).toBe('ground');
    expect(door?.toLevel?.ref).toBe('g');
    expect(door?.names).toEqual([
      { role: 'connector', ref: CONNECTOR_V2.frontDoor, name: 'Front Door' },
      { role: 'building', ref: 'main', name: 'Main Building' },
      { role: 'level', ref: 'g', name: 'Ground Floor' },
    ]);
    expect(steps[0]?.offPathM).toBeGreaterThan(WAYFINDING_V2_DIRECTIONS.sayOffPathM);
    expect(steps.at(-1)?.side).toBe('right');
  });

  it('takes the lift for a step-free route, and says "go", not "walk"', () => {
    const steps = onFixture(PLACE_V2.reception, PLACE_V2.room, STEP_FREE);
    expect(textsOf(steps)).toEqual([
      'From Reception on Ground Floor of Main Building, go about 30 m to Lift A.',
      'Take Lift A up to Level 1.',
      'Go about 40 m to Room 1.01.',
      'Room 1.01 is on your right.',
    ]);
    expect(steps[1]?.names).toEqual([
      { role: 'connector', ref: CONNECTOR_V2.lift, name: 'Lift A' },
      { role: 'level', ref: 'l1', name: 'Level 1' },
    ]);
  });

  it('goes out by the one-way side exit, and says "outside"', () => {
    const steps = onFixture(PLACE_V2.room, PLACE_V2.parking);
    expect(textsOf(steps)).toEqual([
      'From Room 1.01 on Level 1 of Main Building, walk about 20 m.',
      'Turn left and walk about 20 m to the stairs.',
      'Take the stairs down to Ground Floor.',
      'Walk about 20 m to Side Exit.',
      'Go outside through Side Exit.',
      'Walk about 25 m to Visitor Parking.',
      'Visitor Parking is on your right, about 6 m from the path.',
    ]);
  });

  it('drives, never walks, names the ramp and the roads, and says the lowest clearance', () => {
    const steps = onFixture(PLACE_V2.gate, PLACE_V2.basementParking, car(2));
    expect(textsOf(steps)).toEqual([
      'From Main Gate, go to the road about 5 m away, then drive about 80 m along Entry Road. The lowest clearance on this route is 2.1 m.',
      'Turn right and drive about 30 m along Ramp Road to Car Park Ramp.',
      'Drive down Car Park Ramp to Basement 1 in Main Building.',
      'Drive about 55 m to Basement Parking.',
      'Basement Parking is on your right.',
    ]);
    expect(steps[0]?.clearanceM).toBe(2.1);
    expect(steps.some((step) => /walk/i.test(step.text))).toBe(false);
    expect(steps[1]?.names).toContainEqual({ role: 'path', ref: null, name: 'Ramp Road' });
  });

  it('gives one step for a route that starts where it ends', () => {
    const steps = onFixture(PLACE_V2.reception, PLACE_V2.reception);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      kind: 'arrive',
      text: 'You are already at Reception.',
      distanceM: 0,
      leg: 0,
    });
    expect(steps[0]?.point).toEqual(steps[0]?.line[0]);
  });

  it('covers the route: distances add up and every point is on it, for every pair of places', () => {
    const refs = Object.values(PLACE_V2);
    for (const profile of [WALK, STEP_FREE, car(2)]) {
      for (const from of refs) {
        for (const to of refs) {
          const result = findWayfindingRouteV2(fixture, {
            from: place(from),
            to: place(to),
            profile,
          });
          if (result.kind !== 'route') continue;
          const steps = describeWayfindingRouteV2(result, fixture);
          const total = steps.reduce((sum, step) => sum + step.distanceM, 0);
          expect(total).toBeCloseTo(result.lengthM, 6);
          const onRoute = new Set(
            result.legs.flatMap((leg) => leg.coordinates.map((point) => point.join(','))),
          );
          for (const step of steps) expect(onRoute.has(step.point.join(','))).toBe(true);
          expect(steps[0]?.kind).toBe(steps.length === 1 ? 'arrive' : 'start');
          expect(steps.at(-1)?.kind).toBe('arrive');
          expect(WAYFINDING_V2_STEP_KINDS).toEqual(expect.arrayContaining(kindsOf(steps)));
        }
      }
    }
  });

  it('gives the same steps every time, frozen', () => {
    const route = routeOn(fixture, {
      from: place(PLACE_V2.parking),
      to: place(PLACE_V2.room),
      profile: WALK,
    });
    const first = describeWayfindingRouteV2(route, fixture);
    expect(describeWayfindingRouteV2(structuredClone(route), fixture)).toEqual(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first[0])).toBe(true);
    expect(Object.isFrozen(first[0]?.names)).toBe(true);
    expect(Object.isFrozen(first[0]?.line)).toBe(true);
  });
});

describe('describeWayfindingRouteV2: turns', () => {
  it.each([
    [90, 'left'],
    [-90, 'right'],
    [60, 'left'],
    [140, 'sharp_left'],
    [-140, 'sharp_right'],
    [170, 'around'],
  ] as const)('says a corner of %s degrees as %s', (angle, turn) => {
    expect(turnsOf(turnSteps(angle))).toEqual([turn]);
  });

  it('says nothing where the way only bends a little and there is no other way', () => {
    expect(turnsOf(turnSteps(30))).toEqual([]);
    expect(turnsOf(turnSteps(-10))).toEqual([]);
  });

  it('says a slight turn at a junction, where there is a choice', () => {
    expect(turnsOf(turnSteps(30, [-90]))).toEqual(['slight_left']);
    expect(turnsOf(turnSteps(-30, [90]))).toEqual(['slight_right']);
  });

  it('gives no step for going straight across a junction', () => {
    const steps = turnSteps(0, [90, -90]);
    expect(turnsOf(steps)).toEqual([]);
    expect(textsOf(steps)).toEqual([
      'From Start Room on Level 0, walk about 80 m to End Room.',
      'End Room is on your left.',
    ]);
  });

  it('says "keep left" or "keep right" at a fork where another way leaves close to the route', () => {
    expect(turnsOf(turnSteps(10, [-10]))).toEqual(['keep_left']);
    expect(turnsOf(turnSteps(-10, [10]))).toEqual(['keep_right']);
    expect(turnsOf(turnSteps(0, [15, -15]))).toEqual(['keep_middle']);
    expect(turnsOf(turnSteps(35, [10]))).toEqual(['keep_left']);
  });

  it('writes a turn with its stretch: "Turn left and walk about 30 m to End Room."', () => {
    const steps = turnSteps(90, [-90]);
    expect(textsOf(steps)).toEqual([
      'From Start Room on Level 0, walk about 50 m.',
      'Turn left and walk about 30 m to End Room.',
      'End Room is on your left.',
    ]);
    expect(steps[1]?.point).toEqual(at(...J));
    expect(steps[1]?.distanceM).toBeCloseTo(30, 1);
    expect(steps[1]?.saidM).toBe(30);
  });

  it('turns at a bend of one path as at two paths end to end', () => {
    const map = turnMap(90);
    map.paths.features = [pathV2('f', [[0, 0], J, toward(J, 90, 40)])];
    const steps = stepsOn(graphOf(map), { from: place('start'), to: place('end'), profile: WALK });
    expect(turnsOf(steps)).toEqual(['left']);
  });

  it('folds a jog in the drawing into nothing: no "turn left, then turn right in 1 m"', () => {
    const map = turnMap(0);
    map.paths.features = [
      pathV2('f', [[0, 0], [30, 0], [30, 1.5], [31, 1.5], [31, 0], J, toward(J, 0, 40)]),
    ];
    const steps = stepsOn(graphOf(map), { from: place('start'), to: place('end'), profile: WALK });
    expect(turnsOf(steps)).toEqual([]);
    expect(steps).toHaveLength(2);
  });

  it('folds a wobbly drawing of a straight corridor into nothing', () => {
    const map = turnMap(0);
    const wobbly: Metres[] = [];
    for (let east = 0; east <= 90; east += 2) wobbly.push([east, east % 4 === 0 ? 0 : 0.4]);
    map.paths.features = [pathV2('f', wobbly)];
    const steps = stepsOn(graphOf(map), { from: place('start'), to: place('end'), profile: WALK });
    expect(turnsOf(steps)).toEqual([]);
  });

  it('keeps two real turns that are further apart than the fold', () => {
    const map = turnMap(0);
    map.places.features = [
      placeV2('start', 'f', 'room', 'Start Room', [0, -2]),
      placeV2('end', 'f', 'room', 'End Room', [-20, 12]),
    ];
    map.paths.features = [
      pathV2('f', [
        [0, 0],
        [30, 0],
        [30, 10],
        [-30, 10],
      ]),
    ];
    const steps = stepsOn(graphOf(map), { from: place('start'), to: place('end'), profile: WALK });
    expect(turnsOf(steps)).toEqual(['left', 'left']);
    expect(textsOf(steps)[1]).toBe('Turn left and walk about 10 m.');
  });

  it('turns once for a corner drawn as a few short segments', () => {
    const map = turnMap(90);
    map.paths.features = [
      pathV2('f', [
        [0, 0],
        [48, 0],
        [49.5, 0.5],
        [50, 2],
        [50, 40],
      ]),
    ];
    const steps = stepsOn(graphOf(map), { from: place('start'), to: place('end'), profile: WALK });
    expect(turnsOf(steps)).toEqual(['left']);
  });
});

describe('describeWayfindingRouteV2: landmarks', () => {
  const desk = (where: Metres, more: Partial<WayfindingPlaceV2['properties']> = {}) =>
    placeV2('desk', 'f', 'information', 'Information Desk', where, more);

  it('names a place worth naming beside a turn, and walks to it', () => {
    const steps = turnSteps(90, [-90], [desk([53, -3])]);
    expect(textsOf(steps)).toEqual([
      'From Start Room on Level 0, walk about 50 m to Information Desk.',
      'Turn left at Information Desk and walk about 30 m to End Room.',
      'End Room is on your left.',
    ]);
    expect(steps[1]?.names[0]).toEqual({ role: 'landmark', ref: 'desk', name: 'Information Desk' });
  });

  it('does not name a place too far away, of a kind not worth naming, or on another level', () => {
    const far = WAYFINDING_V2_DIRECTIONS.landmarkM + 1;
    expect(textsOf(turnSteps(90, [-90], [desk([50 + far, 0])]))[1]).toBe(
      'Turn left and walk about 30 m to End Room.',
    );
    const office = placeV2('desk', 'f', 'office', 'Office 7', [53, -3]);
    expect(textsOf(turnSteps(90, [-90], [office]))[1]).toBe(
      'Turn left and walk about 30 m to End Room.',
    );
    const map = turnMap(90, [-90]);
    map.levels.features.push(levelV2('up', 1, box(-100, -100, 150, 100)));
    map.places.features.push(placeV2('desk', 'up', 'information', 'Information Desk', [51, 1]));
    map.paths.features.push(
      pathV2('up', [
        [0, 50],
        [10, 50],
      ]),
    );
    const steps = stepsOn(graphOf(map), { from: place('start'), to: place('end'), profile: WALK });
    expect(textsOf(steps)[1]).toBe('Turn left and walk about 30 m to End Room.');
  });

  it('takes the nearest, and of two as near the first by reference', () => {
    const steps = turnSteps(
      90,
      [-90],
      [
        placeV2('b-cafe', 'f', 'cafe', 'Cafe B', [53, -4]),
        placeV2('a-cafe', 'f', 'cafe', 'Cafe A', [47, -4]),
        placeV2('shop', 'f', 'shop', 'Shop', [58, -4]),
      ],
    );
    expect(textsOf(steps)[1]).toBe('Turn left at Cafe A and walk about 30 m to End Room.');
  });

  it('names a hidden place for the organisation, never for the public', () => {
    const map = turnMap(
      90,
      [-90],
      [desk([53, -3], { audience: 'hidden', name: 'Security Office' })],
    );
    const graph = graphOf(map);
    const request = { from: place('start'), to: place('end'), profile: WALK } as const;
    expect(textsOf(stepsOn(graph, { ...request, audience: 'all' }))[1]).toBe(
      'Turn left at Security Office and walk about 30 m to End Room.',
    );
    expect(textsOf(stepsOn(graph, request))[1]).toBe('Turn left and walk about 30 m to End Room.');
  });

  it('names a place beside the arrival, but never the destination itself or its namesake', () => {
    const steps = turnSteps(
      90,
      [-90],
      [
        placeV2('wc', 'f', 'toilet', 'Toilets', toward(toward(J, 90, 30), 0, 4)),
        placeV2('end-sign', 'f', 'information', 'End Room', toward(toward(J, 90, 30), 0, 1)),
      ],
    );
    expect(steps.at(-1)?.text).toBe('End Room is on your left, near Toilets.');
  });
});

describe('describeWayfindingRouteV2: the start and the arrival', () => {
  /** A straight corridor on Level 0 from (0, 0) to (50, 0), with places where a test wants them. */
  function corridor(places: WayfindingPlaceV2[] = []) {
    return graphOf(
      mapV2({
        levels: [levelV2('f', 0, box(-100, -100, 150, 100))],
        places: [placeV2('start', 'f', 'room', 'Start Room', [0, -2]), ...places],
        paths: [
          pathV2('f', [
            [0, 0],
            [50, 0],
          ]),
        ],
      }),
    );
  }
  const room = (where: Metres) => placeV2('end', 'f', 'room', 'Room 7', where);
  const arrival = (graph: WayfindingGraphV2, to: WayfindingEndV2, from = place('start')) =>
    stepsOn(graph, { from, to, profile: WALK }).at(-1);

  it('says which side the destination is on', () => {
    expect(arrival(corridor([room([25, 3])]), place('end'))).toMatchObject({
      text: 'Room 7 is on your left.',
      side: 'left',
      offPathM: null,
    });
    expect(arrival(corridor([room([25, -3])]), place('end'))?.text).toBe(
      'Room 7 is on your right.',
    );
    expect(arrival(corridor(), position('f', [53, 0]))).toMatchObject({
      text: 'Your destination is ahead.',
      side: 'ahead',
    });
  });

  it('says how far off the path the destination is when that is more than a few metres', () => {
    const step = arrival(corridor([room([25, 8])]), place('end'));
    expect(step?.text).toBe('Room 7 is on your left, about 8 m from the path.');
    expect(step?.offPathM).toBeCloseTo(8, 1);
    expect(arrival(corridor(), position('f', [25, -13]))?.text).toBe(
      'Your destination is on your right, about 15 m from the path.',
    );
  });

  it('says "behind you" when the asked point lies back along the way', () => {
    const graph = corridor([room([25, 3])]);
    const route = routeOn(graph, { from: place('start'), to: place('end'), profile: WALK });
    const behind = { ...route, end: { ...route.end, asked: at(20, 0.5) } };
    expect(describeWayfindingRouteV2(behind, graph).at(-1)?.text).toBe('Room 7 is behind you.');
  });

  it('says the destination is reached when it is on the path', () => {
    expect(arrival(corridor([room([25, 0.2])]), place('end'))).toMatchObject({
      text: 'You have arrived at Room 7.',
      side: null,
    });
  });

  it('starts from a position on the path, and says the level', () => {
    const steps = stepsOn(corridor([room([25, 3])]), {
      from: position('f', [10, 0]),
      to: place('end'),
      profile: WALK,
    });
    expect(steps[0]?.text).toBe('You are on Level 0. Walk about 15 m to Room 7.');
  });

  it('says how to reach the path from a start off it', () => {
    const graph = corridor([room([25, 3])]);
    const fromPosition = stepsOn(graph, {
      from: position('f', [10, 9]),
      to: place('end'),
      profile: WALK,
    });
    expect(fromPosition[0]).toMatchObject({
      text: 'You are on Level 0, about 9 m from the nearest path. Go to it, then walk about 15 m to Room 7.',
      point: at(10, 0),
    });
    expect(fromPosition[0]?.offPathM).toBeCloseTo(9, 1);
    const map = mapV2({
      levels: [levelV2('f', 0, box(-100, -100, 150, 100))],
      places: [placeV2('start', 'f', 'room', 'Start Room', [0, -8]), room([25, 3])],
      paths: [
        pathV2('f', [
          [0, 0],
          [50, 0],
        ]),
      ],
    });
    expect(
      stepsOn(graphOf(map), { from: place('start'), to: place('end'), profile: WALK })[0]?.text,
    ).toBe(
      'From Start Room on Level 0, go to the path about 8 m away, then walk about 25 m to Room 7.',
    );
  });

  it('gives one sensible step when the start is the end', () => {
    const graph = corridor([room([10, 3]), placeV2('far', 'f', 'room', 'Room 9', [0, -9])]);
    expect(
      textsOf(stepsOn(graph, { from: place('start'), to: place('start'), profile: WALK })),
    ).toEqual(['You are already at Start Room.']);
    expect(
      textsOf(
        stepsOn(graph, { from: position('f', [10, 1]), to: position('f', [10, 1]), profile: WALK }),
      ),
    ).toEqual(['You are already at your destination.']);
    expect(
      textsOf(stepsOn(graph, { from: position('f', [10, -1]), to: place('end'), profile: WALK })),
    ).toEqual(['You have arrived at Room 7.']);
    expect(
      textsOf(stepsOn(graph, { from: position('f', [0, 1]), to: place('far'), profile: WALK })),
    ).toEqual(['Room 9 is about 9 m from the path here.']);
    expect(
      textsOf(stepsOn(graph, { from: position('f', [0, 20]), to: place('far'), profile: WALK })),
    ).toEqual([
      'Go to the nearest path, about 20 m from you. Room 9 is about 9 m from the path there.',
    ]);
    const alone = stepsOn(graph, {
      from: position('f', [10, 1]),
      to: position('f', [10, 1]),
      profile: WALK,
    });
    expect(alone[0]).toMatchObject({ kind: 'arrive', distanceM: 0, saidM: null, turn: null });
  });
});

describe('describeWayfindingRouteV2: changes of level and doors', () => {
  interface Side {
    readonly ref: string;
    readonly ordinal: number;
    readonly level?: Partial<WayfindingLevelV2['properties']>;
  }
  /**
   * Two levels, each with a 20 m path to a connector at (20, 0) and on to (40, 0); "From" on the
   * first at (0, 2), "To" on the second at (40, 2).
   */
  function twoLevels(
    kind: WayfindingConnectorKind,
    from: Side,
    to: Side,
    connector: Partial<WayfindingConnectorV2['properties']> = {},
    modes: 'walk' | 'vehicle' = 'walk',
  ) {
    const joins = [
      [from.ref, [20, 0]],
      [to.ref, [20, 0]],
    ] as const;
    const ordered = from.ordinal <= to.ordinal ? joins : ([joins[1], joins[0]] as const);
    return graphOf(
      mapV2({
        levels: [
          levelV2(from.ref, from.ordinal, box(-10, -10, 50, 10), from.level),
          levelV2(to.ref, to.ordinal, box(-10, -10, 50, 10), to.level),
        ],
        buildings: [
          buildingV2('east', box(-10, -10, 50, 10), 'East Wing'),
          buildingV2('west', box(-10, -10, 50, 10)),
        ],
        places: [
          placeV2('from', from.ref, 'room', 'From', [0, 2]),
          placeV2('to', to.ref, 'room', 'To', [40, 2]),
        ],
        paths: [
          pathV2(
            from.ref,
            [
              [0, 0],
              [20, 0],
            ],
            { modes },
          ),
          pathV2(
            to.ref,
            [
              [20, 0],
              [40, 0],
            ],
            { modes },
          ),
        ],
        connectors: [connectorV2('c', kind, ordered, { modes, ...connector })],
      }),
    );
  }
  const change = (graph: WayfindingGraphV2, profile: WayfindingProfileV2 = WALK) =>
    stepsOn(graph, { from: place('from'), to: place('to'), profile }).find(
      (step) => step.kind === 'change_level' || step.kind === 'door',
    );
  const inEast = { building: 'east' } as const;

  it.each([
    ['lift', { name: 'Lift A' }, 0, 2, 'Take Lift A up to Level 2.'],
    ['lift', {}, 3, 1, 'Take the lift down to Level 1.'],
    ['escalator', {}, 0, 1, 'Take the escalator up to Level 1.'],
    ['stairs', {}, 0, -1, 'Take the stairs down to Level -1.'],
    ['travelator', {}, 0, 1, 'Take the travelator up to Level 1.'],
    ['ramp', { name: 'North Ramp' }, 1, 0, 'Take North Ramp down to Level 0.'],
  ] as const)('a %s %j from %s to %s: %s', (kind, connector, a, b, text) => {
    const step = change(
      twoLevels(kind, { ref: 'a', ordinal: a }, { ref: 'b', ordinal: b }, connector),
    );
    expect(step).toMatchObject({ kind: 'change_level', text });
    expect(step?.level.ref).toBe('a');
    expect(step?.toLevel?.ref).toBe('b');
  });

  it('names the level as it is: "Take the stairs down to Car Park"', () => {
    const graph = twoLevels(
      'stairs',
      { ref: 'g', ordinal: 0 },
      { ref: 'p', ordinal: -1, level: { name: 'Car Park' } },
    );
    expect(change(graph)?.text).toBe('Take the stairs down to Car Park.');
  });

  it('says the building when a connector reaches another one', () => {
    const graph = twoLevels(
      'lift',
      { ref: 'a', ordinal: 0, level: { building: 'west' } },
      { ref: 'b', ordinal: 1, level: inEast },
      { name: 'Link Lift' },
    );
    expect(change(graph)?.text).toBe('Take Link Lift up to Level 1 in East Wing.');
  });

  it('goes through a door into a building, out of one, and between two', () => {
    const outside = { outdoor: true, name: 'Forecourt' } as const;
    expect(
      change(
        twoLevels(
          'entrance',
          { ref: 'o', ordinal: 0, level: outside },
          { ref: 'g', ordinal: 0, level: inEast },
          { name: 'Main Entrance' },
        ),
      ),
    ).toMatchObject({ kind: 'door', text: 'Go through Main Entrance into East Wing, on Level 0.' });
    expect(
      change(
        twoLevels(
          'entrance',
          { ref: 'g', ordinal: 0, level: inEast },
          { ref: 'o', ordinal: 0, level: outside },
        ),
      )?.text,
    ).toBe('Go outside through the door.');
    expect(
      change(
        twoLevels(
          'entrance',
          { ref: 'w', ordinal: 0, level: { building: 'west' } },
          { ref: 'e', ordinal: 0, level: inEast },
          { name: 'Link Door' },
        ),
      )?.text,
    ).toBe('Go through Link Door into East Wing, on Level 0.');
    expect(
      change(
        twoLevels(
          'entrance',
          { ref: 'e', ordinal: 0, level: inEast },
          { ref: 'w', ordinal: 0, level: { building: 'west' } },
        ),
      )?.text,
    ).toBe('Go through the door into the building, on Level 0.');
  });

  it('drives through doors and down ramps, and names the ramp', () => {
    const outside = { outdoor: true, name: 'Yard' } as const;
    expect(
      change(
        twoLevels(
          'ramp',
          { ref: 'o', ordinal: 0, level: outside },
          { ref: 'b', ordinal: -1, level: { name: 'Car Park' } },
          { name: 'Car Ramp' },
          'vehicle',
        ),
        car(2),
      )?.text,
    ).toBe('Drive down Car Ramp to Car Park.');
    expect(
      change(
        twoLevels(
          'ramp',
          { ref: 'b', ordinal: -1 },
          { ref: 'o', ordinal: 0, level: outside },
          {},
          'vehicle',
        ),
        car(2),
      )?.text,
    ).toBe('Drive up the ramp to Yard.');
    expect(
      change(
        twoLevels(
          'entrance',
          { ref: 'o', ordinal: 0, level: outside },
          { ref: 'g', ordinal: 0, level: inEast },
          { name: 'Dock Door' },
          'vehicle',
        ),
        car(2),
      )?.text,
    ).toBe('Drive through Dock Door into East Wing, on Level 0.');
  });

  it('walks to the connector by its kind when it has no name, and to the exit when it leads out', () => {
    const steps = stepsOn(twoLevels('lift', { ref: 'a', ordinal: 0 }, { ref: 'b', ordinal: 1 }), {
      from: place('from'),
      to: place('to'),
      profile: WALK,
    });
    expect(textsOf(steps)).toEqual([
      'From From on Level 0, walk about 20 m to the lift.',
      'Take the lift up to Level 1.',
      'Walk about 20 m to To.',
      'To is on your left.',
    ]);
    const out = stepsOn(
      twoLevels(
        'entrance',
        { ref: 'g', ordinal: 0, level: inEast },
        { ref: 'o', ordinal: 0, level: { outdoor: true } },
      ),
      { from: place('from'), to: place('to'), profile: WALK },
    );
    expect(out[0]?.text).toBe('From From on Level 0 of East Wing, walk about 20 m to the exit.');
  });

  it('says a level change straight after another as two steps, with no walk between', () => {
    const map = mapV2({
      levels: [
        levelV2('a', 0, box(-10, -10, 50, 10)),
        levelV2('b', 1, box(-10, -10, 50, 10)),
        levelV2('c', 2, box(-10, -10, 50, 10)),
      ],
      places: [
        placeV2('from', 'a', 'room', 'From', [0, 2]),
        placeV2('to', 'c', 'room', 'To', [40, 2]),
      ],
      paths: [
        pathV2('a', [
          [0, 0],
          [20, 0],
        ]),
        pathV2('b', [
          [20, 0],
          [30, 0],
        ]),
        pathV2('c', [
          [20, 0],
          [40, 0],
        ]),
      ],
      connectors: [
        connectorV2('s1', 'stairs', [
          ['a', [20, 0]],
          ['b', [20, 0]],
        ]),
        connectorV2('s2', 'escalator', [
          ['b', [20, 0]],
          ['c', [20, 0]],
        ]),
      ],
    });
    const steps = stepsOn(graphOf(map), { from: place('from'), to: place('to'), profile: WALK });
    expect(kindsOf(steps)).toEqual(['start', 'change_level', 'change_level', 'continue', 'arrive']);
    expect(steps[2]?.text).toBe('Take the escalator up to Level 2.');
  });
});

describe('describeWayfindingRouteV2: the public never reads a hidden name', () => {
  // Every kind of hidden feature, named "Secret …", beside or on the way of public routes.
  const map = mapV2({
    levels: [
      levelV2('g', 0, box(-10, -60, 110, 60), { name: 'Ground Floor', building: 'main' }),
      levelV2('l1', 1, box(-10, -60, 110, 60), { name: 'Level 1', building: 'main' }),
      levelV2('x', 2, box(-10, -60, 110, 60), {
        name: 'Secret Level',
        building: 'main',
        audience: 'hidden',
      }),
      levelV2('v', 0, box(-10, -60, 110, 60), {
        name: 'Secret Vault Floor',
        building: 'vault',
        audience: 'hidden',
      }),
    ],
    buildings: [
      buildingV2('main', box(-10, -60, 110, 60), 'Main Hall'),
      {
        ...buildingV2('vault', box(-10, -60, 110, 60), 'Secret Building'),
        properties: { ref: 'vault', name: 'Secret Building', audience: 'hidden' },
      },
    ],
    places: [
      placeV2('a', 'g', 'room', 'Room A', [0, 2]),
      placeV2('b', 'g', 'room', 'Room B', [100, 2]),
      placeV2('c', 'l1', 'room', 'Room C', [100, 2]),
      placeV2('d', 'v', 'room', 'Secret Room D', [100, 2], { audience: 'hidden' }),
      placeV2('s1', 'g', 'information', 'Secret Desk', [52, 2], { audience: 'hidden' }),
      placeV2('s2', 'g', 'cafe', 'Secret Cafe', [98, -2], { audience: 'hidden' }),
      placeV2('s3', 'l1', 'toilet', 'Secret Toilets', [99, -1], { audience: 'hidden' }),
      placeV2('s4', 'x', 'shop', 'Secret Shop', [50, 0], { audience: 'hidden' }),
    ],
    paths: [
      pathV2('g', [
        [0, 0],
        [50, 0],
      ]),
      pathV2('g', [
        [50, 0],
        [50, 40],
        [100, 40],
        [100, 0],
      ]),
      pathV2(
        'g',
        [
          [50, 0],
          [55, -1],
          [100, 0],
        ],
        { name: 'Secret Passage', audience: 'hidden' },
      ),
      pathV2(
        'g',
        [
          [50, 0],
          [50, -40],
        ],
        { name: 'Secret Corridor', audience: 'hidden' },
      ),
      pathV2('l1', [
        [50, 0],
        [100, 0],
      ]),
      pathV2(
        'x',
        [
          [50, 0],
          [100, 0],
        ],
        { audience: 'hidden' },
      ),
      pathV2(
        'v',
        [
          [50, 0],
          [100, 0],
        ],
        { audience: 'hidden' },
      ),
    ],
    connectors: [
      connectorV2(
        'lift',
        'lift',
        [
          ['g', [50, 0]],
          ['l1', [50, 0]],
          ['x', [50, 0]],
        ],
        { name: 'Public Lift' },
      ),
      connectorV2(
        'slift',
        'lift',
        [
          ['g', [100, 0]],
          ['l1', [100, 0]],
        ],
        { name: 'Secret Lift', audience: 'hidden' },
      ),
      connectorV2(
        'door',
        'entrance',
        [
          ['g', [50, 0]],
          ['v', [50, 0]],
        ],
        { name: 'Secret Vault Door' },
      ),
    ],
  });
  const graph = graphOf(map);
  const refs = ['a', 'b', 'c'];

  it('names no hidden place, level, building, path or connector in public directions', () => {
    let routes = 0;
    for (const profile of [WALK, STEP_FREE]) {
      for (const from of refs) {
        for (const to of refs) {
          const result = findWayfindingRouteV2(graph, {
            from: place(from),
            to: place(to),
            profile,
          });
          if (result.kind !== 'route') continue;
          routes += 1;
          for (const step of describeWayfindingRouteV2(result, graph)) {
            expect(step.text).not.toMatch(/Secret/);
            for (const name of step.names) expect(name.name).not.toMatch(/Secret/);
            expect(JSON.stringify(step)).not.toMatch(/Secret/);
          }
        }
      }
    }
    expect(routes).toBe(18);
  });

  it('would name them for the organisation (the map does put them in the way)', () => {
    const named = new Set<string>();
    for (const from of [...refs, 'd']) {
      for (const to of [...refs, 'd']) {
        const result = findWayfindingRouteV2(graph, {
          from: place(from),
          to: place(to),
          profile: WALK,
          audience: 'all',
        });
        if (result.kind !== 'route') continue;
        for (const step of describeWayfindingRouteV2(result, graph)) {
          for (const name of step.names) if (name.name.startsWith('Secret')) named.add(name.name);
        }
      }
    }
    expect([...named]).toEqual(
      expect.arrayContaining([
        'Secret Building',
        'Secret Cafe',
        'Secret Lift',
        'Secret Passage',
        'Secret Vault Floor',
      ]),
    );
  });

  it('refuses a route whose audience was changed to public after it was found', () => {
    const result = routeOn(graph, {
      from: place('a'),
      to: place('d'),
      profile: WALK,
      audience: 'all',
    });
    expect(() => describeWayfindingRouteV2({ ...result, audience: 'public' }, graph)).toThrow(
      TypeError,
    );
  });
});

describe('describeWayfindingRouteV2: text', () => {
  const odd = '<b>Café</b> $& $1 ${level} {{x}} %s';

  it('inserts a name exactly as it is, and builds every other word from its own phrases', () => {
    const map = turnMap(90, [-90], [placeV2('desk', 'f', 'information', odd, [53, -3])]);
    map.places.features[1] = placeV2(
      'end',
      'f',
      'room',
      `${odd} end`,
      toward(toward(J, 90, 30), 180, 2),
    );
    map.paths.features[1] = pathV2('f', [J, toward(J, 90, 40)], {
      ref: 'out',
      name: `${odd} street`,
    });
    const steps = stepsOn(graphOf(map), { from: place('start'), to: place('end'), profile: WALK });
    expect(steps[1]?.text).toBe(
      `Turn left at ${odd} and walk about 30 m along ${odd} street to ${odd} end.`,
    );
    for (const step of steps) {
      let rest = step.text;
      for (const name of step.names) {
        const index = rest.indexOf(name.name);
        expect(index).toBeGreaterThanOrEqual(0);
        rest = rest.slice(0, index) + rest.slice(index + name.name.length);
      }
      expect(rest).toMatch(/^[A-Za-z0-9 .,-]*$/);
    }
  });

  it('rounds distances as a person says them', () => {
    const said = (metres: number) => wayfindingSpokenDistanceV2(metres).text;
    expect(said(0.2)).toBe('about 1 m');
    expect(said(4.4)).toBe('about 4 m');
    expect(said(9.6)).toBe('about 10 m');
    expect(said(12.4)).toBe('about 10 m');
    expect(said(12.6)).toBe('about 15 m');
    expect(said(41)).toBe('about 40 m');
    expect(said(97.6)).toBe('about 100 m');
    expect(said(344)).toBe('about 340 m');
    expect(said(996)).toBe('about 1 km');
    expect(said(1049)).toBe('about 1 km');
    expect(said(2345)).toBe('about 2.3 km');
    expect(wayfindingSpokenDistanceV2(41).metres).toBe(40);
    expect(() => wayfindingSpokenDistanceV2(Number.NaN)).toThrow(RangeError);
  });

  it('says a clearance down to the centimetre, never up', () => {
    const map = wayfindingV2Fixture();
    const ramp = map.connectors.features.find(
      (feature) => feature.properties.ref === CONNECTOR_V2.carRamp,
    );
    if (ramp === undefined) throw new Error('no ramp');
    ramp.properties.max_height_m = 2.159;
    const graph = graphOf(map);
    const steps = stepsOn(graph, {
      from: place(PLACE_V2.gate),
      to: place(PLACE_V2.basementParking),
      profile: car(2),
    });
    expect(steps[0]?.clearanceM).toBe(2.1);
    expect(steps[0]?.text).toMatch(/The lowest clearance on this route is 2\.1 m\.$/);
  });
});

describe('describeWayfindingRouteV2: refusals', () => {
  const route = routeOn(fixture, {
    from: place(PLACE_V2.parking),
    to: place(PLACE_V2.room),
    profile: WALK,
  });

  it('refuses anything but a graph and a route', () => {
    expect(() => describeWayfindingRouteV2(route, {} as WayfindingGraphV2)).toThrow(TypeError);
    expect(() =>
      describeWayfindingRouteV2({ kind: 'none' } as unknown as WayfindingRouteV2, fixture),
    ).toThrow(TypeError);
    expect(() => describeWayfindingRouteV2(null as unknown as WayfindingRouteV2, fixture)).toThrow(
      TypeError,
    );
  });

  it('refuses a route that did not come from the graph', () => {
    const other = graphOf(turnMap(90));
    expect(() => describeWayfindingRouteV2(route, other)).toThrow(TypeError);
    const renamed = {
      ...route,
      changes: route.changes.map((change) => ({ ...change, name: 'Somewhere Else' })),
    };
    expect(() => describeWayfindingRouteV2(renamed, fixture)).toThrow(TypeError);
  });
});
