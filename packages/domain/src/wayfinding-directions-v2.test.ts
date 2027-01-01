import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  parseWayfindingMapV2,
  type WayfindingConnectorKind,
  type WayfindingAreaV2,
  type WayfindingConnectorV2,
  type WayfindingLevelV2,
  type WayfindingMapV2,
  type WayfindingPathV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import { checkWayfindingMapV2, WAYFINDING_V2_CHECKS } from './wayfinding-check-v2.ts';
import { buildWayfindingGraphV2, type WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import {
  findWayfindingRouteV2,
  type WayfindingEndV2,
  type WayfindingProfileV2,
  type WayfindingRouteLegV2,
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
  areaV2,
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

// Directions on the building fixture, the demo shopping centre, and small maps made for one
// kind of step or one finding of the review each. The geometry's properties (mirroring at three
// latitudes, turning, reversing, the sums, junctions judged against a reference) are in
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
const turnsOf = (steps: readonly WayfindingStepV2[]) =>
  steps.filter((step) => step.kind === 'turn').map((step) => step.turn);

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
const LEVEL = () => levelV2('f', 0, box(-150, -150, 200, 150));

/**
 * One indoor level ("f", Level 0): a corridor east from (0, 0) to a junction J at (50, 0), then
 * out of J at `angle` degrees (counter-clockwise from east, so a turn of that many degrees to the
 * left) for 40 m; a side way out of J at each of `branches`, 30 m long. "Start Room" is half a
 * metre behind the corridor's west end (so the start says no turn), and "End Room" 2 m to the
 * left of the way out, 30 m along.
 */
function turnMap(
  angle: number,
  branches: readonly number[] = [],
  places: WayfindingPlaceV2[] = [],
) {
  const end = toward(J, angle, 30);
  return mapV2({
    levels: [LEVEL()],
    places: [
      placeV2('start', 'f', 'room', 'Start Room', [-0.5, 0]),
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

const AB = { from: place('start'), to: place('end'), profile: WALK } as const;
const turnSteps = (
  angle: number,
  branches: readonly number[] = [],
  places: WayfindingPlaceV2[] = [],
) => stepsOn(graphOf(turnMap(angle, branches, places)), AB);
const onMap = (
  paths: WayfindingPathV2[],
  places: WayfindingPlaceV2[],
  request: Partial<WayfindingRouteRequestV2> = {},
) => stepsOn(graphOf(mapV2({ levels: [LEVEL()], places, paths })), { ...AB, ...request });
const room = (ref: string, name: string, where: Metres) => placeV2(ref, 'f', 'room', name, where);

describe('describeWayfindingRouteV2 on the building fixture', () => {
  it('walks from the car park into the building and up the stairs to a room', () => {
    const steps = onFixture(PLACE_V2.parking, PLACE_V2.room);
    expect(textsOf(steps)).toEqual([
      'From Visitor Parking, go to the path about 6 metres away, then turn right and walk about 3 metres to a sharp left turn.',
      'Turn sharp left and walk about 20 metres to Front Door.',
      'Go through Front Door into Main Building, on Ground Floor.',
      'Walk about 20 metres to a left turn.',
      'Turn left and walk about 20 metres to the stairs.',
      'Take the stairs up to Level 1.',
      'Walk about 20 metres to a right turn.',
      'Turn right and walk about 20 metres to Room 1.01.',
      'Your destination, Room 1.01, is on your right.',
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
    expect(steps[0]).toMatchObject({ turn: 'right', needsMap: false });
    expect(steps[0]?.offPathM).toBeGreaterThan(WAYFINDING_V2_DIRECTIONS.sayOffPathM);
    expect(steps.at(-1)?.side).toBe('right');
  });

  it('takes the lift for a step-free route, and says "go", not "walk"', () => {
    expect(textsOf(onFixture(PLACE_V2.reception, PLACE_V2.room, STEP_FREE))).toEqual([
      'From Reception on Ground Floor of Main Building, go to the path, then turn left and go about 30 metres to Lift A.',
      'Take Lift A up to Level 1.',
      'Go about 40 metres to Room 1.01.',
      'Your destination, Room 1.01, is on your right.',
    ]);
  });

  it('goes out by the one-way side exit, and says "outside"', () => {
    expect(textsOf(onFixture(PLACE_V2.room, PLACE_V2.parking))).toEqual([
      'From Room 1.01 on Level 1 of Main Building, go to the path, then turn left and walk about 20 metres to a left turn.',
      'Turn left and walk about 20 metres to the stairs.',
      'Take the stairs down to Ground Floor.',
      'Walk about 20 metres to Side Exit.',
      'Go outside through Side Exit.',
      'Walk about 25 metres to Visitor Parking.',
      'Your destination, Visitor Parking, is on your right, about 6 metres from the path.',
    ]);
  });

  it('drives, never walks, names the ramp and the roads, and says the lowest clearance', () => {
    const steps = onFixture(PLACE_V2.gate, PLACE_V2.basementParking, car(1.8));
    expect(textsOf(steps)).toEqual([
      'From Main Gate, go to the road about 5 metres away, then turn left and drive about 80 metres along Entry Road to a right turn. The lowest clearance on this route is 2.1 metres.',
      'Turn right and drive about 30 metres along Ramp Road to Car Park Ramp.',
      'Drive down Car Park Ramp to Basement 1 in Main Building.',
      'Drive about 55 metres to Basement Parking.',
      'Your destination, Basement Parking, is on your right.',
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

  it('counts a stretch too short to say in the step before it: out of a lift and round a corner', () => {
    // Up the lift at (20, 0), then 0.6 m to a corner and 20 m north: the 0.6 m has no sentence.
    const levels = [
      levelV2('f0', 0, box(-10, -10, 40, 40), { name: 'Floor 0' }),
      levelV2('f1', 1, box(-10, -10, 40, 40), { name: 'Floor 1' }),
    ];
    const graph = graphOf(
      mapV2({
        levels,
        places: [
          placeV2('a', 'f0', 'room', 'Room A', [0, 1]),
          placeV2('b', 'f1', 'room', 'Room B', [21.6, 20]),
        ],
        paths: [
          pathV2('f0', [
            [0, 0],
            [20, 0],
          ]),
          pathV2('f1', [
            [20, 0],
            [20.6, 0],
          ]),
          pathV2('f1', [
            [20.6, 0],
            [20.6, 20],
          ]),
        ],
        connectors: [
          connectorV2('lift', 'lift', [
            ['f0', [20, 0]],
            ['f1', [20, 0]],
          ]),
        ],
      }),
    );
    const route = routeOn(graph, { from: place('a'), to: place('b'), profile: WALK });
    const steps = describeWayfindingRouteV2(route, graph);
    expect(textsOf(steps)).toEqual([
      'From Room A on Floor 0, go to the path, then turn left and walk about 20 metres to the lift.',
      'Take the lift up to Floor 1.',
      'Turn left and walk about 20 metres to Room B.',
      'Your destination, Room B, is on your right.',
    ]);
    const up = steps[1];
    expect(up?.distanceM).toBeCloseTo(0.6, 2);
    expect(up?.line).toHaveLength(3);
    expect(steps.reduce((sum, step) => sum + step.distanceM, 0)).toBeCloseTo(route.lengthM, 6);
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

  it('gives the same steps every time, frozen through and through (L4)', () => {
    const route = routeOn(fixture, {
      from: place(PLACE_V2.reception),
      to: place(PLACE_V2.room),
      profile: STEP_FREE,
    });
    const first = describeWayfindingRouteV2(route, fixture);
    expect(describeWayfindingRouteV2(structuredClone(route), fixture)).toEqual(first);
    const step = first[1];
    if (step === undefined) throw new Error('no step');
    for (const part of [
      first,
      step,
      step.names,
      step.parts,
      step.line,
      step.point,
      step.level,
      step.toLevel,
    ]) {
      expect(Object.isFrozen(part)).toBe(true);
    }
    expect(step.level).not.toBe(route.changes[0]?.from);
    expect(() => {
      (step.level as { name: string }).name = 'Changed';
    }).toThrow(TypeError);
    expect(route.changes[0]?.from.name).toBe('Ground Floor');
  });
});

describe('describeWayfindingRouteV2 on the demo shopping centre', () => {
  // The committed demo site, as wayfinding-demo-site.routes.test.ts reads it.
  const parsed = parseWayfindingMapV2(
    JSON.parse(
      readFileSync(
        new URL('../../../apps/wayfinding-web/dev-map-v2/shopping-centre.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  if (!parsed.ok) throw new Error('the demo map does not parse');
  const centre = graphOf(parsed.map);
  const trip = (
    from: string,
    to: string,
    profile: WayfindingProfileV2,
    more: Partial<WayfindingRouteRequestV2> = {},
  ) => textsOf(stepsOn(centre, { from: place(from), to: place(to), profile, ...more }));

  it('on foot from the main entrance to a shop on Level 2', () => {
    expect(trip('entrance-main', 'shop-l2-s01', WALK)).toEqual([
      'From Main Entrance on Ground of Demo Shopping Centre, set off with the exit behind you and walk about 50 metres to a left turn.',
      'Turn left and walk about 3 metres to Escalator B up.',
      'Take Escalator B up to Level 1.',
      'Walk about 3 metres to a left turn.',
      'Turn left and walk about 8 metres along Cross corridor to a left turn.',
      'Turn left and walk about 3 metres to Escalator C up.',
      'Take Escalator C up to Level 2.',
      'Walk about 3 metres to a right turn.',
      'Turn right and walk about 20 metres along Cross corridor towards Food Court.',
      'Turn right near Food Court and walk about 25 metres along Concourse to a left turn.',
      'Turn left and walk about 8 metres to Delphine Dresses.',
      'Your destination, Delphine Dresses, is ahead.',
    ]);
  });

  it('says which way to set off in the two examples of the accessibility audit (CMS-244)', () => {
    expect(trip('entrance-east', 'shop-g-s02', WALK)[0]).toBe(
      'From East Entrance on Ground of Demo Shopping Centre, set off with the exit behind you and walk about 90 metres to a left turn.',
    );
    expect(trip('shop-g-s02', 'bay-b1-330a', WALK)[4]).toBe(
      'Set off with Stairs A on your right and walk about 15 metres to a right turn.',
    );
  });

  it('step-free for the same trip', () => {
    expect(trip('entrance-main', 'shop-l2-s01', STEP_FREE)).toEqual([
      'From Main Entrance on Ground of Demo Shopping Centre, go about 40 metres towards Information Desk.',
      'Turn left near Information Desk and go about 45 metres along Concourse to a left turn.',
      'Turn left and go about 25 metres to Lift A.',
      'Take Lift A up to Level 2.',
      'Go about 25 metres to a right turn.',
      'Turn right and go about 20 metres along Concourse to a right turn.',
      'Turn right and go about 8 metres to Delphine Dresses.',
      'Your destination, Delphine Dresses, is ahead.',
    ]);
  });

  it('a 1.8 m car from the gate to a basement bay', () => {
    expect(trip('gate', 'bay-b1-330a', car(1.8))).toEqual([
      'From Main Gate, drive about 230 metres to a left turn. The lowest clearance on this route is 2.1 metres.',
      'Turn left and drive about 65 metres along Car park ramp road to Car park ramp.',
      'Drive down Car park ramp to Car park in Demo Shopping Centre.',
      'Drive about 15 metres along Ramp aisle to a right turn.',
      'Turn right and drive about 15 metres to a left turn.',
      'Turn left and drive about 110 metres to Bay B1-01.',
      'Your destination, Bay B1-01, is on your left.',
    ]);
  });

  it('never walks from Stairs B to Stairs B, and names an escalator once (N9)', () => {
    expect(trip('stairs-b-b1', 'shop-l1-n04', WALK).slice(0, 2)).toEqual([
      'From Stairs B on Car park of Demo Shopping Centre, go to the path, then turn right and walk about 1 metre.',
      'Take Stairs B up to Level 1.',
    ]);
    // With the exit-only door shut, the way out is down Escalator B and through the main entrance.
    expect(trip('shop-l1-n04', 'gate', WALK, { closed: { connectors: ['door-exit'] } })).toContain(
      'Take Escalator B down to Ground.',
    );
  });

  it('from a shop on Level 1 out through the exit-only door', () => {
    const closed = { connectors: ['door-main', 'door-east'] };
    expect(trip('shop-l1-s01', 'gate', WALK, { closed })).toEqual([
      'From Alder Outfitters on Level 1 of Demo Shopping Centre, go to the path, then walk about 8 metres to a left turn.',
      'Turn left and walk about 40 metres along Concourse to a left turn.',
      'Turn left and walk about 15 metres to Stairs A.',
      'Take Stairs A down to Ground.',
      'Walk about 15 metres to a left turn.',
      'Turn left and walk about 15 metres along West exit to West exit (exit only).',
      'Go outside through West exit (exit only).',
      'Walk about 20 metres along West exit steps to a left turn.',
      'Turn left and walk about 80 metres along West exit path to a right turn.',
      'Turn right and walk about 40 metres along Approach road to Main Gate.',
      'You have arrived at Main Gate.',
    ]);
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
      'From Start Room on Level 0, walk about 80 metres to End Room.',
      'Your destination, End Room, is on your left.',
    ]);
  });

  it('writes a turn with its stretch, and the start says the turn it walks to', () => {
    const steps = turnSteps(90, [-90]);
    expect(textsOf(steps)).toEqual([
      'From Start Room on Level 0, walk about 50 metres to a left turn.',
      'Turn left and walk about 30 metres to End Room.',
      'Your destination, End Room, is on your left.',
    ]);
    expect(steps[1]?.point).toEqual(at(...J));
    expect(steps[1]?.distanceM).toBeCloseTo(30, 1);
    expect(steps[1]?.saidM).toBe(30);
  });

  it('turns at a bend of one path as at two paths end to end', () => {
    const steps = onMap([pathV2('f', [[0, 0], J, toward(J, 90, 40)])], turnMap(90).places.features);
    expect(turnsOf(steps)).toEqual(['left']);
  });

  it('folds a jog in the drawing of one path into nothing', () => {
    const steps = onMap(
      [pathV2('f', [[0, 0], [30, 0], [30, 1.5], [31, 1.5], [31, 0], J, toward(J, 0, 40)])],
      turnMap(0).places.features,
    );
    expect(turnsOf(steps)).toEqual([]);
    expect(steps).toHaveLength(2);
  });

  it('folds a wobbly drawing of a straight corridor into nothing', () => {
    const wobbly: Metres[] = [];
    for (let east = 0; east <= 90; east += 2) wobbly.push([east, east % 4 === 0 ? 0 : 0.4]);
    expect(turnsOf(onMap([pathV2('f', wobbly)], turnMap(0).places.features))).toEqual([]);
  });

  it('turns once for a corner of one path drawn as a few short segments', () => {
    const steps = onMap(
      [
        pathV2('f', [
          [0, 0],
          [48, 0],
          [49.5, 0.5],
          [50, 2],
          [50, 40],
        ]),
      ],
      turnMap(90).places.features,
    );
    expect(turnsOf(steps)).toEqual(['left']);
  });

  it('says two corners of one path 3 m apart as two turns, never "turn around" (L7)', () => {
    const steps = onMap(
      [
        pathV2('f', [
          [0, 0],
          [30, 0],
          [30, 3],
          [0, 3],
        ]),
      ],
      [room('start', 'Start Room', [-0.5, 0]), room('end', 'End Room', [10, 4])],
    );
    expect(turnsOf(steps)).toEqual(['left', 'left']);
  });

  it('keeps two corners further apart than the fold, and a long gentle curve says nothing', () => {
    const steps = onMap(
      [
        pathV2('f', [
          [0, 0],
          [30, 0],
          [30, 10],
          [-30, 10],
        ]),
      ],
      [room('start', 'Start Room', [-0.5, 0]), room('end', 'End Room', [-20, 12])],
    );
    expect(turnsOf(steps)).toEqual(['left', 'left']);
    expect(textsOf(steps)[1]).toBe('Turn left and walk about 10 metres to a left turn.');
    const arc: Metres[] = [[0, 0]];
    for (let k = 0; k <= 18; k += 1) {
      const t = (k / 18) * (Math.PI / 2);
      arc.push([
        Math.round((20 + 30 * Math.sin(t)) * 100) / 100,
        Math.round((30 - 30 * Math.cos(t)) * 100) / 100,
      ]);
    }
    arc.push([50, 60]);
    expect(
      turnsOf(
        onMap(
          [pathV2('f', arc)],
          [room('start', 'Start Room', [-0.5, 0]), room('end', 'End Room', [49, 58])],
        ),
      ),
    ).toEqual([]);
  });
});

describe('describeWayfindingRouteV2: junctions close together (H1)', () => {
  /** East 20 m, then through junctions at the corners `corners`, each with a way straight on. */
  function corners(points: Metres[], end: Metres) {
    const paths: WayfindingPathV2[] = [];
    for (let k = 0; k + 1 < points.length; k += 1) {
      const a = points[k];
      const b = points[k + 1];
      if (a === undefined || b === undefined) continue;
      paths.push(pathV2('f', [a, b]));
      const before = points[k - 1];
      if (before !== undefined) {
        // The way straight on at `a`.
        const heading = Math.atan2(a[1] - before[1], a[0] - before[0]);
        paths.push(
          pathV2('f', [
            a,
            [
              Math.round((a[0] + 15 * Math.cos(heading)) * 100) / 100,
              Math.round((a[1] + 15 * Math.sin(heading)) * 100) / 100,
            ],
          ]),
        );
      }
    }
    return onMap(paths, [room('start', 'Start', [-0.5, 0]), room('end', 'End', end)]);
  }

  it.each([2, 4, 5])('says both turns of a jog of %s m through two junctions', (jog) => {
    const steps = corners(
      [
        [0, 0],
        [20, 0],
        [20, jog],
        [40, jog],
      ],
      [35, jog + 1],
    );
    expect(turnsOf(steps)).toEqual(['left', 'right']);
    expect(steps[1]?.text).toBe(`Turn left and walk about ${String(jog)} metres to a right turn.`);
  });

  it('says two lefts 3 m apart as two lefts, not "turn around"', () => {
    expect(
      turnsOf(
        corners(
          [
            [0, 0],
            [20, 0],
            [20, 3],
            [0, 3],
          ],
          [5, 4],
        ),
      ),
    ).toEqual(['left', 'left']);
  });

  it('says every one of twelve turns 4 m apart', () => {
    const points: Metres[] = [[0, 0]];
    for (let k = 0; k < 13; k += 1) {
      const [x, y] = points[points.length - 1] ?? [0, 0];
      points.push(k % 2 === 0 ? [x + (k === 0 ? 20 : 4), y] : [x, y + 4]);
    }
    const last = points[points.length - 1] ?? [0, 0];
    const steps = corners(points, [last[0] + 1, last[1] - 0.5]);
    expect(turnsOf(steps)).toEqual([
      'left',
      'right',
      'left',
      'right',
      'left',
      'right',
      'left',
      'right',
      'left',
      'right',
      'left',
      'right',
    ]);
  });

  it('measures a junction 3 m after a 45 degree bend from the bend: "turn left", not "sharp left"', () => {
    const P: Metres = [20, 0];
    const Jn = toward(P, 45, 3);
    const steps = onMap(
      [
        pathV2('f', [[0, 0], P, Jn]),
        pathV2('f', [Jn, toward(Jn, 135, 30)]),
        pathV2('f', [Jn, toward(Jn, 180, 30)]),
        pathV2('f', [Jn, toward(Jn, 45, 30)]),
      ],
      [room('start', 'Start', [-0.5, 0]), room('end', 'End', toward(toward(Jn, 135, 20), 225, 1))],
    );
    expect(turnsOf(steps)).toEqual(['left']);
  });
});

describe('describeWayfindingRouteV2: forks and exits (H3, M2, L1)', () => {
  it.each([
    [19, -12, 'keep_left'],
    [15, -16, 'keep_left'],
    [10, -21, 'keep_left'],
    [-19, 12, 'keep_right'],
    [10, -10, 'keep_left'],
  ] as const)('a fork with the route at %s and another way at %s: %s', (route, other, turn) => {
    expect(turnsOf(turnSteps(route, [other]))).toEqual([turn]);
  });

  it('says nothing where the route goes straight on and the other way is well off straight', () => {
    expect(turnsOf(turnSteps(0, [31]))).toEqual([]);
    expect(turnsOf(turnSteps(5, [-45]))).toEqual([]);
  });

  it('tells two ways on one side that fit the same word by their shape, and three or more by counting from straight ahead (N5)', () => {
    const gentler = turnSteps(60, [85, 0, -90]);
    expect(gentler[1]).toMatchObject({
      turn: 'left',
      exit: 1,
      among: 2,
      text: 'Take the gentler left and walk about 30 metres to End Room.',
    });
    // The stretch before it says where it ends, not what to do there (N4).
    expect(gentler[0]?.text).toBe(
      'From Start Room on Level 0, walk about 50 metres to two left turns.',
    );
    expect(turnSteps(85, [60, 0, -90])[1]).toMatchObject({
      exit: 2,
      among: 2,
      text: 'Take the sharper left and walk about 30 metres to End Room.',
    });
    expect(turnSteps(60, [85, 110])[1]).toMatchObject({
      exit: 1,
      among: 3,
      text: 'Take the first left, counting from straight ahead, and walk about 30 metres to End Room.',
    });
    expect(turnSteps(100, [30, 95, -60, -100])[1]?.text).toBe(
      'Take the third left, counting from straight ahead, and walk about 30 metres to End Room.',
    );
    expect(turnSteps(-60, [-88, 0, 90])[1]?.text).toBe(
      'Take the gentler right and walk about 30 metres to End Room.',
    );
    expect(turnSteps(140, [115, 0])[1]).toMatchObject({ turn: 'sharp_left', exit: 2, among: 2 });
    expect(turnSteps(140, [105, 0])[1]).toMatchObject({ turn: 'sharp_left', exit: null });
    // With a landmark at the turn, it is named too.
    expect(
      turnSteps(
        60,
        [85, 0],
        [placeV2('desk', 'f', 'information', 'Information Desk', [50, -2.5])],
      )[1]?.text,
    ).toBe('Take the gentler left at Information Desk and walk about 30 metres to End Room.');
    // A way on the other side, or of another word and far apart, needs no counting.
    expect(turnSteps(90, [-90, 150])[1]).toMatchObject({ turn: 'left', exit: null });
  });

  it('counts a road as a way out for a walker (L1)', () => {
    const steps = onMap(
      [
        pathV2(
          'f',
          [
            [0, 0],
            [30, 0],
          ],
          { modes: 'both' },
        ),
        pathV2('f', [[30, 0], toward([30, 0], 25, 30)]),
        pathV2(
          'f',
          [
            [30, 0],
            [60, 0],
          ],
          { modes: 'vehicle' },
        ),
      ],
      [
        room('start', 'Start', [-0.5, 0]),
        room('end', 'End', toward(toward([30, 0], 25, 20), 115, 1)),
      ],
    );
    // The road goes on straight, so the footpath is a branch off it: a slight turn (N7).
    expect(turnsOf(steps)).toEqual(['slight_left']);
  });

  it('does not count a hidden way for the public (L2, accepted), but does for the organisation', () => {
    const paths = [
      pathV2('f', [
        [0, 0],
        [30, 0],
      ]),
      pathV2('f', [[30, 0], toward([30, 0], 35, 30)]),
      pathV2(
        'f',
        [
          [30, 0],
          [60, 0],
        ],
        { audience: 'hidden' },
      ),
    ];
    const places = [
      room('start', 'Start', [-0.5, 0]),
      room('end', 'End', toward(toward([30, 0], 35, 20), 125, 1)),
    ];
    expect(turnsOf(onMap(paths, places))).toEqual([]);
    expect(turnsOf(onMap(paths, places, { audience: 'all' }))).toEqual(['slight_left']);
  });
});

describe('describeWayfindingRouteV2: two ways out at the same angle (CMS-283)', () => {
  // Reduced from the reversal property. Both paths share their first 10 m, so 5 m along them is
  // one point. Measured from the far end of the unused path, its angle has other last digits.
  it.each([
    [[-11.16, 19.23], 'left', 'Turn sharp left and walk about 10 metres to a left turn.'],
    [[-11.16, 19.23], 'right', 'Turn sharp right and walk about 10 metres to a right turn.'],
    [[30, 65], 'left', 'Turn left and walk about 70 metres to End.'],
    [[30, 65], 'right', 'Turn right and walk about 70 metres to End.'],
  ] as const)('from %j, to the %s: %s', ([startX, startY], side, text) => {
    const point = (x: number, y: number): Metres => [x, side === 'left' ? y : -y];
    const start = point(startX, startY);
    const junction = point(9.9, 56.2);
    const shared = [junction, point(5.42, 53.98), point(0.89, 51.86)];
    const end = point(7.9, -16.3);
    const unused = [...shared, point(9.6, 65.3)];
    for (const drawn of [unused, unused.toReversed()]) {
      const steps = onMap(
        [pathV2('f', [start, junction]), pathV2('f', [...shared, end]), pathV2('f', drawn)],
        [room('start', 'Start', start), room('end', 'End', end)],
      );
      expect(textsOf(steps)[1]).toBe(text);
    }
  });

  // The route goes 3.2 m east. The way round a pillar leaves beside it and joins it there, so
  // both look the same 5 m along. A short dead end can lie between the two: the words must not
  // lead into it. The whole drawing moves 1 cm at a time, as its rounding depends on the place.
  const near: Metres = [1.6, -0.85];
  const wide: Metres = [1.3, -0.85];
  it.each([
    ['straight on', 'no dead end', null, 'You have arrived at End.'],
    ['straight on', 'a dead end', near, 'Keep left and walk about 3 metres to End.'],
    ['straight on', 'a dead end well off straight', wide, 'You have arrived at End.'],
    ['left', 'no dead end', null, 'Turn left and walk about 3 metres to End.'],
    ['left', 'a dead end', near, 'Take the sharper left and walk about 3 metres to End.'],
  ] as const)('past a pillar on a checked map, %s with %s', (way, _between, deadEnd, text) => {
    for (const mirror of [1, -1]) {
      for (let cm = -20; cm <= 20; cm += 1) {
        const at = ([x, y]: Metres): Metres => [cm / 100 + x, cm / 100 + mirror * y];
        const start = at(way === 'left' ? [0, 20] : [-20, 0]);
        const [junction, end] = [at([0, 0]), at([3.2, 0])];
        const around = [junction, at([1.3, -1.9]), end];
        const said = [around, around.toReversed()].map((drawn) => {
          const checked = checkWayfindingMapV2(
            mapV2({
              levels: [levelV2('f', 0, box(-40, -40, 40, 40))],
              paths: [
                pathV2('f', [start, junction]),
                pathV2('f', [junction, end]),
                pathV2('f', drawn),
                ...(deadEnd === null ? [] : [pathV2('f', [junction, at(deadEnd)])]),
              ],
              places: [room('start', 'Start', start), room('end', 'End', end)],
            }),
          );
          if (!checked.ok) throw new Error(checked.faults.map(({ message }) => message).join());
          return stepsOn(buildWayfindingGraphV2(checked.checked), AB);
        });
        const label = `${String(cm)} cm, mirrored ${String(mirror)}`;
        expect(said[1], label).toEqual(said[0]);
        expect(textsOf(said[0] ?? [])[1], label).toBe(
          mirror === 1 ? text : text.replace('left', 'right'),
        );
      }
    }
  });
});

describe('describeWayfindingRouteV2: landmarks (M1)', () => {
  const desk = (where: Metres, more: Partial<WayfindingPlaceV2['properties']> = {}) =>
    placeV2('desk', 'f', 'information', 'Information Desk', where, more);

  it('names a place within 3 m as "at", and walks to it', () => {
    const steps = turnSteps(90, [-90], [desk([51.5, -2])]);
    expect(textsOf(steps)).toEqual([
      'From Start Room on Level 0, walk about 50 metres to Information Desk.',
      'Turn left at Information Desk and walk about 30 metres to End Room.',
      'Your destination, End Room, is on your left.',
    ]);
    expect(steps[1]?.names[0]).toEqual({ role: 'landmark', ref: 'desk', name: 'Information Desk' });
  });

  it('names a place 3 to 5 m away as "near", and walks towards it', () => {
    const steps = turnSteps(90, [-90], [desk([51, -4])]);
    expect(textsOf(steps).slice(0, 2)).toEqual([
      'From Start Room on Level 0, walk about 50 metres towards Information Desk.',
      'Turn left near Information Desk and walk about 30 metres to End Room.',
    ]);
  });

  it('does not name a place too far away, of a kind not worth naming, or on another level', () => {
    const plain = 'Turn left and walk about 30 metres to End Room.';
    expect(
      textsOf(turnSteps(90, [-90], [desk([50 + WAYFINDING_V2_DIRECTIONS.landmarkM + 0.5, 0])]))[1],
    ).toBe(plain);
    expect(
      textsOf(turnSteps(90, [-90], [placeV2('desk', 'f', 'office', 'Office 7', [51.5, -2])]))[1],
    ).toBe(plain);
    const map = turnMap(90, [-90]);
    map.levels.features.push(levelV2('up', 1, box(-100, -100, 150, 100)));
    map.places.features.push(placeV2('desk', 'up', 'information', 'Information Desk', [51, 1]));
    map.paths.features.push(
      pathV2('up', [
        [0, 50],
        [10, 50],
      ]),
    );
    expect(textsOf(stepsOn(graphOf(map), AB))[1]).toBe(plain);
  });

  it('does not name a place more than 2 m past the turn, or nearer another junction', () => {
    expect(textsOf(turnSteps(90, [-90], [desk([53, -1])]))[1]).toBe(
      'Turn left and walk about 30 metres to End Room.',
    );
    // A second junction 4 m before J, with the desk beside it.
    const map = turnMap(90, [-90], [desk([47, -1.5])]);
    map.paths.features[0] = pathV2(
      'f',
      [
        [0, 0],
        [46, 0],
      ],
      { ref: 'in' },
    );
    map.paths.features.push(
      pathV2('f', [[46, 0], J], { ref: 'link' }),
      pathV2(
        'f',
        [
          [46, 0],
          [46, -30],
        ],
        { ref: 'side-x' },
      ),
    );
    expect(textsOf(stepsOn(graphOf(map), AB))).toContain(
      'Turn left and walk about 30 metres to End Room.',
    );
  });

  it("never names the route's own start or end place for a turn", () => {
    const steps = onMap(
      [
        pathV2('f', [
          [0, 0],
          [20, 0],
        ]),
        pathV2('f', [
          [20, 0],
          [20, 20],
        ]),
        pathV2('f', [
          [20, 0],
          [40, 0],
        ]),
        pathV2('f', [
          [20, 20],
          [20, 30],
        ]),
        pathV2('f', [
          [20, 20],
          [0, 20],
        ]),
      ],
      [
        placeV2('start', 'f', 'information', 'Reception', [18, -1]),
        placeV2('end', 'f', 'toilet', 'Toilets', [21, 24]),
      ],
    );
    expect(textsOf(steps)).toEqual([
      'From Reception on Level 0, go to the path, then turn right and walk about 2 metres to a left turn.',
      'Turn left and walk about 25 metres to Toilets.',
      'Your destination, Toilets, is on your right.',
    ]);
  });

  it('takes the nearest, and of two as near the first by reference', () => {
    const steps = turnSteps(
      90,
      [-90],
      [
        placeV2('b-cafe', 'f', 'cafe', 'Cafe B', [50, 2.5]),
        placeV2('a-cafe', 'f', 'cafe', 'Cafe A', [50, -2.5]),
        placeV2('shop', 'f', 'shop', 'Shop', [51, -3]),
      ],
    );
    expect(textsOf(steps)[1]).toBe('Turn left at Cafe A and walk about 30 metres to End Room.');
  });

  it('takes two places as far east as west of the turn as equally near, whatever the float noise', () => {
    // The offsets are exact in the format's 7 decimals; the distances in metres differ in their
    // last digits. Seen by the property "turning the map changes no step", once in 30,000 cases.
    const [lon, lat] = at(...J);
    const beside = (ref: string, name: string, units: number): WayfindingPlaceV2 => ({
      ...placeV2(ref, 'f', 'cafe', name, J),
      geometry: { type: 'Point', coordinates: [Math.round(lon * 1e7 + units) / 1e7, lat] },
    });
    for (let units = 20; units <= 200; units += 1) {
      for (const side of [units, -units]) {
        const steps = turnSteps(
          90,
          [-90],
          [beside('b-cafe', 'Cafe B', -side), beside('a-cafe', 'Cafe A', side)],
        );
        expect(textsOf(steps)[1], `${side} units`).toBe(
          'Turn left at Cafe A and walk about 30 metres to End Room.',
        );
      }
    }
  });

  it('takes the nearer place, though the reference of the farther comes first', () => {
    const cafes = [
      placeV2('a-cafe', 'f', 'cafe', 'Cafe A', [50, -2.9]),
      placeV2('b-cafe', 'f', 'cafe', 'Cafe B', [50, 2.5]),
    ];
    for (const places of [cafes, cafes.toReversed()]) {
      expect(textsOf(turnSteps(90, [-90], places))[1]).toBe(
        'Turn left at Cafe B and walk about 30 metres to End Room.',
      );
    }
  });

  it('names a place midway between the turn and another junction, whatever the float noise', () => {
    // A second junction K south of J and a cafe exactly between them: as far from one as from the
    // other in the format's 7 decimals, while the two distances in metres differ in their last
    // digits. The cafe is not nearer to K, so the turn at J names it.
    const [lon, lat] = at(...J);
    const south = (units: number): [number, number] => [lon, Math.round(lat * 1e7 - units) / 1e7];
    for (let units = 50; units <= 220; units += 1) {
      const k = south(2 * units);
      const map = turnMap(90, [], [placeV2('cafe', 'f', 'cafe', 'Cafe', J)]);
      const cafe = map.places.features.at(-1);
      if (cafe === undefined) throw new Error('no cafe');
      cafe.geometry = { type: 'Point', coordinates: south(units) };
      const pathFrom = (ref: string, to: Metres): WayfindingPathV2 => {
        const path = pathV2('f', [J, to], { ref });
        path.geometry.coordinates[0] = k;
        return path;
      };
      const link = pathV2('f', [J, J], { ref: 'link' });
      link.geometry.coordinates[1] = k;
      map.paths.features.push(link, pathFrom('on', [50, -30]), pathFrom('off', [80, -10]));
      expect(textsOf(stepsOn(graphOf(map), AB))[1], `${String(units)} units`).toBe(
        'Turn left at Cafe and walk about 30 metres to End Room.',
      );
    }
  });

  it('names a hidden place for the organisation, never for the public', () => {
    const graph = graphOf(
      turnMap(90, [-90], [desk([51.5, -2], { audience: 'hidden', name: 'Security Office' })]),
    );
    expect(textsOf(stepsOn(graph, { ...AB, audience: 'all' }))[1]).toBe(
      'Turn left at Security Office and walk about 30 metres to End Room.',
    );
    expect(textsOf(stepsOn(graph, AB))[1]).toBe('Turn left and walk about 30 metres to End Room.');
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
    expect(steps.at(-1)?.text).toBe('Your destination, End Room, is on your left, near Toilets.');
  });
});

describe('describeWayfindingRouteV2: the start and the arrival', () => {
  /** A straight corridor on Level 0 from (0, 0) to (50, 0), with places where a test wants them. */
  function corridor(places: WayfindingPlaceV2[] = []) {
    return graphOf(
      mapV2({
        levels: [LEVEL()],
        places: [room('start', 'Start Room', [-0.5, 0]), ...places],
        paths: [
          pathV2('f', [
            [0, 0],
            [50, 0],
          ]),
        ],
      }),
    );
  }
  const seven = (where: Metres) => room('end', 'Room 7', where);
  const arrival = (graph: WayfindingGraphV2, to: WayfindingEndV2, from = place('start')) =>
    stepsOn(graph, { from, to, profile: WALK }).at(-1);

  it('says which side the destination is on', () => {
    expect(arrival(corridor([seven([25, 3])]), place('end'))).toMatchObject({
      text: 'Your destination, Room 7, is on your left.',
      side: 'left',
      offPathM: null,
    });
    expect(arrival(corridor([seven([25, -3])]), place('end'))?.text).toBe(
      'Your destination, Room 7, is on your right.',
    );
    expect(arrival(corridor(), position('f', [53, 0]))).toMatchObject({
      text: 'Your destination is ahead.',
      side: 'ahead',
    });
  });

  it('says how far off the path the destination is when that is more than a few metres', () => {
    const step = arrival(corridor([seven([25, 8])]), place('end'));
    expect(step?.text).toBe(
      'Your destination, Room 7, is on your left, about 8 metres from the path.',
    );
    expect(step?.offPathM).toBeCloseTo(8, 1);
    expect(arrival(corridor(), position('f', [25, -13]))?.text).toBe(
      'Your destination is on your right, about 15 metres from the path.',
    );
  });

  it('says "behind you" when the asked point lies back along the way', () => {
    const graph = corridor();
    const route = routeOn(graph, {
      from: place('start'),
      to: position('f', [25, 3]),
      profile: WALK,
    });
    // Snapping to the nearest point never puts the asked point behind; an edited one may be,
    // with its distance off the path to match (the route is checked for that).
    const asked = at(22, 0.5);
    const behind = {
      ...route,
      end: { ...route.end, asked, offPathM: metresBetween(asked, route.end.point) },
    };
    expect(describeWayfindingRouteV2(behind, graph).at(-1)?.text).toBe(
      'Your destination is behind you.',
    );
  });

  it('measures the arrival from the last turn, not across it (H2)', () => {
    for (const [angle, side] of [
      [150, 1],
      [150, -1],
      [-150, 1],
      [-150, -1],
      [90, 1],
      [90, -1],
    ] as const) {
      const on = toward(J, angle, 1.5);
      const graph = graphOf(
        mapV2({
          levels: [LEVEL()],
          places: [
            room('start', 'Start', [-0.5, 0]),
            room('end', 'End', toward(on, angle + 90 * side, 0.8)),
          ],
          paths: [
            pathV2('f', [[0, 0], J]),
            pathV2('f', [J, toward(J, angle, 2.5)]),
            pathV2('f', [J, [80, 0]]),
          ],
        }),
      );
      const route = routeOn(graph, AB);
      if (route.legs[0]?.pieces.length !== 2) continue; // the room's door is on the other path
      expect(
        describeWayfindingRouteV2(route, graph).at(-1)?.side,
        `${String(angle)} ${String(side)}`,
      ).toBe(side > 0 ? 'left' : 'right');
    }
    const bend = onMap(
      [
        pathV2('f', [
          [0, 0],
          [30, 0],
          [30, 3],
        ]),
      ],
      [room('start', 'Start', [-0.5, 0]), room('end', 'End', [29, 3])],
    );
    expect(bend.at(-1)?.side).toBe('left');
  });

  it('ends at the first equally near point in drawing order, just past a bend or at it', () => {
    // Keep the property example at the equator. Approaching B from C, the projection
    // onto BA is 0.607 mm past B and only 0.083 micrometres nearer the room than B.
    const level = LEVEL();
    const end = room('end', 'End Room', [-42.9, 55.7]);
    const path = pathV2('f', [
      [56.9, 15.6],
      [-43.5, 53.6],
      [43.6, -55.3],
    ]);
    for (const point of [
      ...level.geometry.coordinates.flat(),
      ...path.geometry.coordinates,
      end.geometry.coordinates,
    ]) {
      point[1] = Math.round((point[1] + 30) * 1e7) / 1e7;
    }
    const walk = () => {
      const checked = checkWayfindingMapV2(
        mapV2({ levels: [level], places: [end], paths: [path] }),
      );
      if (!checked.ok) throw new Error(checked.faults.map(({ message }) => message).join());
      return stepsOn(buildWayfindingGraphV2(checked.checked), {
        from: { kind: 'position', level: 'f', lon: 135, lat: 0 },
        to: place('end'),
        profile: WALK,
      });
    };
    const abc = walk();
    expect(turnsOf(abc)).toEqual(['sharp_right']);
    expect(abc.at(-1)?.side).toBe('left');
    path.geometry.coordinates.reverse();
    const cba = walk();
    expect(turnsOf(cba)).toEqual([]);
    expect(cba.at(-1)?.side).toBe('right');
  });

  it('says the destination is reached when it is on the path', () => {
    expect(arrival(corridor([seven([25, 0.2])]), place('end'))).toMatchObject({
      text: 'You have arrived at Room 7.',
      side: null,
    });
  });

  it('says which way to turn on reaching the path from a start off it (M3)', () => {
    const graph = corridor([
      seven([25, 3]),
      room('north', 'North Room', [10, 3]),
      room('south', 'South Room', [10, -3]),
      room('far', 'Far Room', [10, -9]),
    ]);
    expect(
      stepsOn(graph, { from: place('north'), to: place('end'), profile: WALK })[0],
    ).toMatchObject({
      text: 'From North Room on Level 0, go to the path, then turn left and walk about 15 metres to Room 7.',
      turn: 'left',
    });
    expect(stepsOn(graph, { from: place('south'), to: place('end'), profile: WALK })[0]?.text).toBe(
      'From South Room on Level 0, go to the path, then turn right and walk about 15 metres to Room 7.',
    );
    expect(stepsOn(graph, { from: place('far'), to: place('end'), profile: WALK })[0]?.text).toBe(
      'From Far Room on Level 0, go to the path about 9 metres away, then turn right and walk about 15 metres to Room 7.',
    );
    const fromPosition = stepsOn(graph, {
      from: position('f', [10, 9]),
      to: place('end'),
      profile: WALK,
    });
    expect(fromPosition[0]).toMatchObject({
      text: 'You are on Level 0, about 9 metres from the nearest path. Go to it, then turn left and walk about 15 metres to Room 7.',
      point: at(10, 0),
      needsMap: false,
    });
    expect(fromPosition[0]?.offPathM).toBeCloseTo(9, 1);
    expect(
      stepsOn(graph, { from: position('f', [-3, 0]), to: place('end'), profile: WALK })[0]?.text,
    ).toBe('You are on Level 0. Go to the path, then walk about 25 metres to Room 7.');
  });

  it('starts from a position on the path, and flags a step that cannot say which way to set off', () => {
    const graph = corridor([seven([25, 3])]);
    expect(
      stepsOn(graph, { from: position('f', [10, 0]), to: place('end'), profile: WALK })[0],
    ).toMatchObject({
      text: 'You are on Level 0. Walk about 15 metres to Room 7.',
      needsMap: false,
    });
    expect(
      stepsOn(graph, {
        from: position('f', [10, 0]),
        to: position('f', [30, 0]),
        profile: WALK,
      })[0],
    ).toMatchObject({
      text: 'You are on Level 0. Walk about 20 metres.',
      needsMap: true,
    });
  });

  it('gives one sensible step when the start is the end', () => {
    const graph = corridor([seven([10, 3]), room('far', 'Room 9', [0, -9])]);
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
    ).toEqual(['Your destination, Room 9, is about 9 metres from the path here.']);
    expect(
      textsOf(stepsOn(graph, { from: position('f', [0, 20]), to: place('far'), profile: WALK })),
    ).toEqual([
      'Go to the nearest path, about 20 metres from you. Your destination, Room 9, is about 9 metres from the path there.',
    ]);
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
   * first at (-0.5, 0), "To" on the second at (40, 2).
   */
  function twoLevels(
    kind: WayfindingConnectorKind,
    from: Side,
    to: Side,
    connector: Partial<WayfindingConnectorV2['properties']> = {},
    modes: 'walk' | 'vehicle' = 'walk',
    toPlace: Metres = [40, 2],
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
          placeV2('from', from.ref, 'room', 'From', [-0.5, 0]),
          placeV2('to', to.ref, 'room', 'To', toPlace),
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
    ).toBe('Go outside through the exit.');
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
          { ref: 'w', ordinal: 0, level: { building: 'west', name: 'West Hall' } },
        ),
      )?.text,
    ).toBe('Go through the entrance to West Hall.');
  });

  it('drives through entrances, never doors, and down named ramps (L7)', () => {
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
          { ref: 'g', ordinal: 0, level: { building: 'west', name: 'Warehouse Floor' } },
          {},
          'vehicle',
        ),
        car(3),
      )?.text,
    ).toBe('Drive through the entrance to Warehouse Floor.');
    const steps = stepsOn(
      twoLevels(
        'entrance',
        { ref: 'o', ordinal: 0, level: outside },
        { ref: 'g', ordinal: 0, level: inEast },
        { name: 'Dock Door' },
        'vehicle',
      ),
      { from: place('from'), to: place('to'), profile: car(2) },
    );
    expect(textsOf(steps).join(' ')).not.toMatch(/\bdoor\b(?! Door)/);
  });

  it('after a change of level, says what the stretch heads for, or the turn it reaches (M3)', () => {
    const steps = stepsOn(twoLevels('lift', { ref: 'a', ordinal: 0 }, { ref: 'b', ordinal: 1 }), {
      from: place('from'),
      to: place('to'),
      profile: WALK,
    });
    expect(textsOf(steps)).toEqual([
      'From From on Level 0, walk about 20 metres to the lift.',
      'Take the lift up to Level 1.',
      'Walk about 20 metres to To.',
      'Your destination, To, is on your left.',
    ]);
    const map = mapV2({
      levels: [levelV2('a', 0, box(-10, -30, 60, 30)), levelV2('b', 1, box(-10, -30, 60, 30))],
      places: [
        placeV2('from', 'a', 'room', 'From', [-0.5, 0]),
        placeV2('to', 'b', 'room', 'To', [41, -15]),
      ],
      paths: [
        pathV2('a', [
          [0, 0],
          [20, 0],
        ]),
        pathV2('b', [
          [40, 0],
          [20, 0],
        ]),
        pathV2('b', [
          [40, -20],
          [40, 0],
        ]),
        pathV2('b', [
          [40, 0],
          [60, 0],
        ]),
      ],
      connectors: [
        connectorV2(
          'lift',
          'lift',
          [
            ['a', [20, 0]],
            ['b', [20, 0]],
          ],
          { name: 'Lift A' },
        ),
      ],
    });
    const after = stepsOn(graphOf(map), { from: place('from'), to: place('to'), profile: WALK });
    expect(after[2]).toMatchObject({
      kind: 'continue',
      text: 'Walk about 20 metres to a right turn.',
      needsMap: false,
    });
    // The lift opens on a dead end here: there is one way to go, so the map is not needed.
    const bare = stepsOn(graphOf(map), {
      from: place('from'),
      to: position('b', [30, 0]),
      profile: WALK,
    });
    expect(bare[2]).toMatchObject({
      kind: 'continue',
      text: 'Walk about 10 metres.',
      needsMap: false,
    });
    // On a crossroads, which way to set off is not known (N6), even towards a turn.
    map.paths.features.push(
      pathV2('b', [
        [20, 0],
        [20, 30],
      ]),
      pathV2('b', [
        [20, 0],
        [0, 0],
      ]),
    );
    const crossroads = stepsOn(graphOf(map), {
      from: place('from'),
      to: place('to'),
      profile: WALK,
    });
    expect(crossroads[2]).toMatchObject({
      kind: 'continue',
      text: 'Walk about 20 metres to a right turn.',
      needsMap: true,
    });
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

describe('describeWayfindingRouteV2: the second review (N1 to N9)', () => {
  /** One path from (0, 0) east 20 m, then corner by corner, `gaps` apart, then 20 m on. */
  function bends(corners: readonly number[], gaps: readonly number[]) {
    let heading = 0;
    let here: Metres = [20, 0];
    const points: Metres[] = [[0, 0], here];
    corners.forEach((corner, k) => {
      heading += corner;
      here = toward(here, heading, gaps[k] ?? 20);
      points.push(here);
    });
    return onMap(
      [pathV2('f', points)],
      [room('start', 'Start', [-0.5, 0]), room('end', 'End', toward(here, heading, 1))],
    );
  }

  it('says bends that add up past a turn back by each corner, never to the other side (N1)', () => {
    // Two right corners of 120 degrees 5 m apart: drawn (0,0) (20,0) (17.5,-4.33) (7.5,12.99).
    expect(turnsOf(bends([-120, -120], [5]))).toEqual(['right', 'right']);
    expect(turnsOf(bends([90, 90, 90], [3, 3]))).toEqual(['left', 'left', 'left']);
    expect(turnsOf(bends([150, 120, 120], [1.5, 1]))).toEqual(['sharp_left', 'left', 'left']);
    // Below a turn back, folded corners are said once, to the side they add up to.
    expect(turnsOf(bends([-120, 100], [2]))).toEqual([]);
    expect(turnsOf(bends([45, -150, -45], [5, 1]))).toEqual(['sharp_right']);
  });

  it('says a tight curve back on itself as following the path (N8)', () => {
    const curve: Metres[] = [[0, 0]];
    for (let k = 0; k <= 12; k += 1) {
      const t = (k / 12) * Math.PI;
      curve.push([
        Math.round((20 + 2.5 * Math.sin(t)) * 100) / 100,
        Math.round((2.5 - 2.5 * Math.cos(t)) * 100) / 100,
      ]);
    }
    curve.push([0, 5]);
    const steps = onMap(
      [pathV2('f', curve)],
      [room('start', 'Start', [-0.5, 0]), room('end', 'End', [-1, 5])],
    );
    expect(textsOf(steps)).toEqual([
      'From Start on Level 0, walk about 25 metres to where the way turns back.',
      'Follow the path as it turns back and walk about 25 metres to End.',
      'Your destination, End, is ahead.',
    ]);
    expect(steps[1]?.turn).toBe('follow_back');
  });

  /** A path with bends drawn in it and a junction at its last bend: the route takes `route`, another way goes straight on. */
  function bendsThenJunction(corners: readonly number[], gaps: readonly number[]) {
    let heading = 0;
    let here: Metres = [20, 0];
    const points: Metres[] = [[0, 0], here];
    corners.slice(0, -1).forEach((corner, k) => {
      heading += corner;
      here = toward(here, heading, gaps[k] ?? 1);
      points.push(here);
    });
    const junction = here;
    const out = heading + (corners[corners.length - 1] ?? 0);
    return onMap(
      [
        pathV2('f', points),
        pathV2('f', [junction, toward(junction, out, 20)]),
        pathV2('f', [junction, toward(junction, heading, 9)]),
      ],
      [
        room('start', 'Start', [-0.5, 0]),
        room('end', 'End', toward(toward(junction, out, 15), out - 90, 1)),
      ],
    );
  }

  it('measures a junction from the last bend before it, not across it (N2)', () => {
    // A fork 1 m after a 45 degree right bend: the route goes 35 left, the other way straight on.
    expect(turnsOf(bendsThenJunction([-45, 35], [1]))).toEqual(['slight_left']);
    // 150 right after two opposite 60s: never "sharp left".
    expect(turnsOf(bendsThenJunction([60, -60, -150], [5, 1]))).toEqual(['sharp_right']);
  });

  /**
   * A crossroads drawn as two points: east 20 m to J1 (a way south), a link of `length` m at
   * `angle` degrees to J2 (ways north and east). The route goes on east, or turns north at J2.
   */
  function twoPoints(length: number, angle: number) {
    const J1: Metres = [20, 0];
    const J2 = toward(J1, angle, length);
    const paths = [
      pathV2('f', [[0, 0], J1]),
      pathV2('f', [J1, J2]),
      pathV2('f', [J1, [20, -20]]),
      pathV2('f', [J2, [J2[0], 20]]),
      pathV2('f', [J2, [J2[0] + 30, J2[1]]]),
    ];
    const start = room('start', 'Start', [-0.5, 0]);
    return {
      J2,
      east: onMap(paths, [start, room('end', 'End', [J2[0] + 25, J2[1] + 1])]),
      north: onMap(paths, [start, room('end', 'End', [J2[0] - 1, 15])]),
    };
  }
  const sideOf = (turn: string | null) =>
    turn === null ? 0 : turn.endsWith('left') ? 1 : turn.endsWith('right') ? -1 : 0;
  const norm = (angle: number) => {
    const a = (((angle % 360) + 540) % 360) - 180;
    return a === -180 ? 180 : a;
  };

  it('takes junctions nearer than the checker allows (an unchecked drawing) as one (N3)', () => {
    // The checker refuses two junctions under `snapM` (0.5 m indoors) apart, so this is only a
    // defence for a drawing that was not checked.
    expect(WAYFINDING_V2_CHECKS.indoor.snapM).toBe(0.5);
    for (const length of [0.03, 0.2, 0.45]) {
      for (const angle of [45, -90]) {
        const { east, north } = twoPoints(length, angle);
        const label = `${String(length)} m at ${String(angle)}`;
        expect(turnsOf(east), label).toEqual([]);
        expect(turnsOf(north), label).toEqual(['left']);
        expect(textsOf(north)[0], label).toBe(
          'From Start on Level 0, walk about 20 metres to a left turn.',
        );
      }
    }
    // A link pointing back makes two corners that add up past 180 degrees: not merged, and each
    // is said by its own corner, never to the side opposite their sum (here both are right).
    for (const length of [0.03, 0.2]) {
      const { north } = twoPoints(length, 225);
      expect(turnsOf(north).length).toBeGreaterThan(0);
      for (const turn of turnsOf(north)) expect(turn, String(length)).toMatch(/right$/);
    }
  });

  it('on a checked map, says each of two junctions half a metre or more apart, each to its own side', () => {
    // 0.55 m, not 0.5: drawn to the centimetre, a link of 0.5 m can measure a hair under it.
    for (const length of [0.55, 0.6, 0.95]) {
      for (const angle of [225, 45, -90, 135]) {
        const { east, north } = twoPoints(length, angle);
        for (const [steps, out] of [
          [east, 0],
          [north, 90],
        ] as const) {
          const corners = [norm(angle), norm(out - angle)];
          // A way out straight back over the link (south, then north) is drawn over it: the
          // checker refuses that, and it has no side to hold.
          if (corners.some((corner) => Math.abs(corner) > 170)) continue;
          const label = `${String(length)} m at ${String(angle)}, out ${String(out)}`;
          const said = turnsOf(steps);
          expect(said.length, label).toBe(2);
          said.forEach((turn, k) => {
            expect(sideOf(turn), `${label}: junction ${String(k + 1)}`).toBe(
              Math.sign(corners[k] ?? 0),
            );
          });
        }
      }
    }
  });

  /** East 20 m to J1, turn `first` there, `gap` m on to J2, turn `second` there; a way straight on at each. */
  function twoJunctions(first: number, second: number, gap: number, endSide = -90) {
    const J1: Metres = [20, 0];
    const J2 = toward(J1, first, gap);
    const out = first + second;
    return onMap(
      [
        pathV2('f', [[0, 0], J1]),
        pathV2('f', [J1, J2]),
        pathV2('f', [J1, [40, 0]]),
        pathV2('f', [J2, toward(J2, first, 20)]),
        pathV2('f', [J2, toward(J2, out, 30)]),
      ],
      [
        room('start', 'Start', [-0.5, 0]),
        room('end', 'End', toward(toward(J2, out, 20), out + endSide, 1)),
      ],
    );
  }

  it('says two real junctions a metre or less apart one by one, on their own sides', () => {
    expect(turnsOf(twoJunctions(150, 150, 0.98))).toEqual(['sharp_left', 'sharp_left']);
    expect(turnsOf(twoJunctions(-150, -150, 0.98))).toEqual(['sharp_right', 'sharp_right']);
    expect(turnsOf(twoJunctions(100, 100, 0.6))).toEqual(['left', 'left']);
    // The reviewer's: -60 then -120, 1 m apart; -90 then +120; never "turn around" or one word.
    // (Its destination 1 m to the south: the way out runs back beside the way in.)
    expect(turnsOf(twoJunctions(-60, -120, 1, 90))).toEqual(['right', 'right']);
    expect(turnsOf(twoJunctions(-90, 120, 1))).toEqual(['right', 'left']);
    expect(turnsOf(twoJunctions(-90, 120, 0.55))).toEqual(['right', 'left']);
  });

  it('merges an unchecked cluster only while its corners add up to less than 180 degrees', () => {
    expect(turnsOf(twoJunctions(45, 45, 0.3))).toEqual(['left']);
    expect(turnsOf(twoJunctions(150, 150, 0.3))).toEqual(['sharp_left', 'sharp_left']);
    expect(turnsOf(twoJunctions(100, 100, 0.3))).toEqual(['left', 'left']);
  });

  it('says a sharp turn through an unchecked cluster once, and a way out beside the route as the middle way', () => {
    const J1: Metres = [20, 0];
    const J2 = toward(J1, 90, 0.3);
    const sharp = onMap(
      [
        pathV2('f', [[0, 0], J1]),
        pathV2('f', [J1, J2]),
        pathV2('f', [J1, [40, 0]]),
        pathV2('f', [J2, toward(J2, 150, 30)]),
        pathV2('f', [J2, [J2[0], 20]]),
      ],
      [room('start', 'Start', [-0.5, 0]), room('end', 'End', toward(toward(J2, 150, 20), 240, 1))],
    );
    expect(textsOf(sharp).filter((text) => text.startsWith('Turn'))).toEqual([
      'Turn sharp left and walk about 20 metres to End.',
    ]);
    // 60 left, 0.4 m, 60 right, with a way straight on at each: the route leaves beside the
    // first junction's way straight on, between it and the second's way on to the left.
    const K2 = toward(J1, 60, 0.4);
    const middle = onMap(
      [
        pathV2('f', [[0, 0], J1]),
        pathV2('f', [J1, K2]),
        pathV2('f', [J1, [40, 0]]),
        pathV2('f', [K2, [K2[0] + 30, K2[1]]]),
        pathV2('f', [K2, toward(K2, 60, 20)]),
      ],
      [room('start', 'Start', [-0.5, 0]), room('end', 'End', [K2[0] + 25, K2[1] + 1])],
    );
    expect(textsOf(middle)[1]).toBe('Take the middle way and walk about 25 metres to End.');
  });

  it('says a branch off a way that goes on straight as a slight turn, and keeps "keep" for true forks (N7)', () => {
    expect(turnsOf(turnSteps(25, [0]))).toEqual(['slight_left']);
    expect(turnsOf(turnSteps(40, [-3]))).toEqual(['slight_left']);
    expect(turnsOf(turnSteps(-45, [0]))).toEqual(['slight_right']);
    expect(turnsOf(turnSteps(25, [-25]))).toEqual(['keep_left']);
    expect(turnSteps(25, [-25])[0]?.text).toBe(
      'From Start Room on Level 0, walk about 50 metres to a fork.',
    );
  });

  it("never walks to a target with the start's or the connector's own name (N9)", () => {
    const map = mapV2({
      levels: [levelV2('a', 0, box(-10, -10, 50, 10)), levelV2('b', 1, box(-10, -10, 50, 10))],
      places: [
        placeV2('stairs-here', 'a', 'stairs', 'Stairs B', [19, 1]),
        placeV2('lift-sign', 'b', 'lift', 'Escalator A up', [21, 1]),
        placeV2('to', 'b', 'room', 'To', [40, 2]),
      ],
      paths: [
        pathV2('a', [
          [0, 0],
          [20, 0],
        ]),
        pathV2('b', [
          [20, 0],
          [40, 0],
        ]),
      ],
      connectors: [
        connectorV2(
          'stairs',
          'escalator',
          [
            ['a', [20, 0]],
            ['b', [20, 0]],
          ],
          { name: 'Stairs B' },
        ),
      ],
    });
    expect(
      textsOf(
        stepsOn(graphOf(map), { from: place('stairs-here'), to: place('to'), profile: WALK }),
      ),
    ).toEqual([
      'From Stairs B on Level 0, go to the path, then turn left and walk about 1 metre.',
      'Take Stairs B up to Level 1.',
      'Walk about 20 metres to To.',
      'Your destination, To, is on your left.',
    ]);
  });

  it('does not repeat the way after a name that ends with it: "Take Escalator A up to Level 1"', () => {
    const graph = graphOf(
      mapV2({
        levels: [levelV2('a', 0, box(-10, -10, 50, 10)), levelV2('b', 1, box(-10, -10, 50, 10))],
        places: [
          placeV2('from', 'a', 'room', 'From', [-0.5, 0]),
          placeV2('to', 'b', 'room', 'To', [40, 2]),
        ],
        paths: [
          pathV2('a', [
            [0, 0],
            [20, 0],
          ]),
          pathV2('b', [
            [20, 0],
            [40, 0],
          ]),
        ],
        connectors: [
          connectorV2(
            'esc',
            'escalator',
            [
              ['a', [20, 0]],
              ['b', [20, 0]],
            ],
            { name: 'Escalator A up', direction: 'forward' },
          ),
        ],
      }),
    );
    expect(stepsOn(graph, { from: place('from'), to: place('to'), profile: WALK })[1]?.text).toBe(
      'Take Escalator A up to Level 1.',
    );
  });
});

describe('describeWayfindingRouteV2: text', () => {
  const odd = '<b>Café</b> $& $1 ${level} {{x}} %s';

  it('inserts a name exactly as it is, and builds every other word from its own phrases', () => {
    const map = turnMap(90, [-90], [placeV2('desk', 'f', 'information', odd, [51.5, -2])]);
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
    const steps = stepsOn(graphOf(map), AB);
    expect(steps[1]?.text).toBe(
      `Turn left at ${odd} and walk about 30 metres along ${odd} street to ${odd} end.`,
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

  it('gives the sentence as parts, our words and the names apart, so a name cannot pass for an instruction', () => {
    const map = turnMap(90, [-90]);
    map.places.features[1] = placeV2(
      'end',
      'f',
      'room',
      'Lift. Then turn right',
      toward(toward(J, 90, 30), 180, 2),
    );
    const step = stepsOn(graphOf(map), AB)[1];
    expect(step?.parts).toEqual([
      { kind: 'text', text: 'Turn left and walk about 30 metres to ' },
      { kind: 'name', role: 'place', ref: 'end', name: 'Lift. Then turn right' },
      { kind: 'text', text: '.' },
    ]);
    expect(step?.text).toBe(
      step?.parts.map((part) => (part.kind === 'text' ? part.text : part.name)).join(''),
    );
  });

  it('never makes a name the subject of "is", so a plural name reads right (L7)', () => {
    const map = turnMap(90, [-90]);
    map.places.features[1] = placeV2(
      'end',
      'f',
      'toilet',
      'Toilets',
      toward(toward(J, 90, 30), 180, 2),
    );
    expect(stepsOn(graphOf(map), AB).at(-1)?.text).toBe(
      'Your destination, Toilets, is on your left.',
    );
  });

  it('rounds distances as a person says them, in words for reading aloud (L7)', () => {
    const said = (metres: number) => wayfindingSpokenDistanceV2(metres).text;
    expect(said(0.2)).toBe('about 1 metre');
    expect(said(4.4)).toBe('about 4 metres');
    expect(said(9.6)).toBe('about 10 metres');
    expect(said(12.4)).toBe('about 10 metres');
    expect(said(12.6)).toBe('about 15 metres');
    expect(said(41)).toBe('about 40 metres');
    expect(said(97.6)).toBe('about 100 metres');
    expect(said(344)).toBe('about 340 metres');
    expect(said(996)).toBe('about 1 kilometre');
    expect(said(1049)).toBe('about 1 kilometre');
    expect(said(2345)).toBe('about 2.3 kilometres');
    expect(wayfindingSpokenDistanceV2(41).metres).toBe(40);
    // The number is the one said, a whole number of metres: never 16100.000000000002.
    expect(wayfindingSpokenDistanceV2(16_050).metres).toBe(16_100);
    for (let metres = 0; metres <= 20_000; metres += 12.5) {
      expect(Number.isInteger(wayfindingSpokenDistanceV2(metres).metres), String(metres)).toBe(
        true,
      );
    }
    expect(() => wayfindingSpokenDistanceV2(Number.NaN)).toThrow(RangeError);
  });

  it('says a clearance down to the centimetre, never up', () => {
    const map = wayfindingV2Fixture();
    for (const feature of [...map.connectors.features, ...map.paths.features]) {
      if (feature.properties.max_height_m === 2.1) feature.properties.max_height_m = 2.159;
    }
    const steps = stepsOn(graphOf(map), {
      from: place(PLACE_V2.gate),
      to: place(PLACE_V2.basementParking),
      profile: car(2),
    });
    expect(steps[0]?.clearanceM).toBe(2.15);
    expect(steps[0]?.text).toMatch(/The lowest clearance on this route is 2\.15 metres\.$/);
  });
});

describe('describeWayfindingRouteV2: refusals (L3, L5)', () => {
  const route = routeOn(fixture, {
    from: place(PLACE_V2.reception),
    to: place(PLACE_V2.room),
    profile: STEP_FREE,
  });
  const basement = {
    index: 3,
    ref: 'b1',
    name: 'Basement 1',
    shortName: 'B1',
    ordinal: -1,
    building: 'main',
    buildingName: 'Main Building',
    outdoor: false,
  };
  const refuses = (doctored: unknown, message: RegExp = /does not match the graph/) =>
    expect(() => describeWayfindingRouteV2(doctored as WayfindingRouteV2, fixture)).toThrow(
      message,
    );

  it('refuses anything but a graph and a route shaped as one, with one clear message', () => {
    expect(() => describeWayfindingRouteV2(route, {} as WayfindingGraphV2)).toThrow(TypeError);
    const shape = /Directions need a route of findWayfindingRouteV2/;
    for (const bad of [
      null,
      { kind: 'none' },
      { kind: 'route' },
      { ...route, legs: [] },
      { ...route, start: { ...route.start, offPathM: Number.NaN } },
      { ...route, legs: route.legs.map((leg) => ({ ...leg, pieces: undefined })) },
      { ...route, changes: route.changes.map((change) => ({ ...change, kind: 'teleporter' })) },
    ]) {
      refuses(bad, shape);
    }
  });

  it('refuses a route that does not match the graph, wherever it was changed', () => {
    refuses(routeOn(graphOf(turnMap(90)), AB));
    refuses({
      ...route,
      changes: route.changes.map((change) => ({ ...change, name: 'Somewhere Else' })),
    });
    refuses({ ...route, changes: route.changes.map((change) => ({ ...change, to: basement })) });
    refuses({
      ...route,
      changes: route.changes.map((change) => ({ ...change, ordinalChange: -change.ordinalChange })),
    });
    refuses({
      ...route,
      legs: route.legs.map((leg, n) => (n === 0 ? { ...leg, level: basement } : leg)),
    });
    refuses({ ...route, start: { ...route.start, level: basement } });
    refuses({
      ...route,
      legs: route.legs.map((leg) => ({ ...leg, pieces: [...leg.pieces].reverse() })),
    });
    refuses({ ...route, profile: 'vehicle', vehicleHeightM: 2 });
    refuses({ ...route, end: { ...route.end, asked: at(2, -3) } });
    refuses({ ...route, legs: route.legs.map((leg) => ({ ...leg, lengthM: leg.lengthM + 5 })) });
    refuses({ ...route, lengthM: route.lengthM + 5 });
    // A vehicle's lowest clearance changed, or a walking route said to be a vehicle's.
    const drive = routeOn(fixture, {
      from: place(PLACE_V2.gate),
      to: place(PLACE_V2.basementParking),
      profile: car(2),
    });
    refuses({ ...drive, lowestClearanceM: 3 });
    refuses({ ...route, profile: 'vehicle', vehicleHeightM: 2, lowestClearanceM: null });
  });

  // Each guard on its own, told by what it says: a guard taken out fails its line here, and no
  // other guard can stand in for it.
  it('says which part does not match, guard by guard', () => {
    const said: string[] = [];
    const says = (doctored: unknown, what: string, graph: WayfindingGraphV2 = fixture) => {
      said.push(what);
      expect(() => describeWayfindingRouteV2(doctored as WayfindingRouteV2, graph), what).toThrow(
        `Directions: the route does not match the graph (${what}).`,
      );
    };
    const legs = (change: (leg: WayfindingRouteLegV2, n: number) => object) => ({
      ...route,
      legs: route.legs.map(change),
    });
    const [first] = route.legs;
    if (first === undefined) throw new Error('the route has a leg');

    says({ ...route, changes: [] }, 'legs and changes');
    says({ ...route, vehicleHeightM: 2 }, 'the profile and the vehicle height');
    const drive = routeOn(fixture, {
      from: place(PLACE_V2.gate),
      to: place(PLACE_V2.basementParking),
      profile: car(2),
    });
    says({ ...drive, vehicleHeightM: -1 }, 'the vehicle height');
    says(
      legs((leg) => ({
        ...leg,
        pieces: leg.pieces.map((piece) => ({ ...piece, name: 'Elsewhere' })),
      })),
      `path ${String(first.pieces[0]?.path)}`,
    );
    says(
      { ...route, start: { ...route.start, offPathM: route.start.offPathM + 1 } },
      'the distance of an end off the path',
    );

    // The pieces of the first leg meet a hair beside the junction; the leg's own line is moved.
    const [joint] = first.pieces[0]?.coordinates.slice(-1) ?? [];
    if (joint === undefined || first.pieces.length < 2) throw new Error('two pieces on the leg');
    const beside: [number, number] = [joint[0] + 1e-6, joint[1]];
    says(
      legs((leg, n) =>
        n > 0
          ? leg
          : {
              ...leg,
              pieces: leg.pieces.map((piece, k) => ({
                ...piece,
                coordinates:
                  k === 0
                    ? [...piece.coordinates.slice(0, -1), beside]
                    : k === 1
                      ? [beside, ...piece.coordinates.slice(1)]
                      : piece.coordinates,
              })),
            },
      ),
      'a piece that ends off a junction',
    );
    says(
      legs((leg, n) =>
        n > 0
          ? leg
          : { ...leg, coordinates: leg.coordinates.map((point, k) => (k === 1 ? beside : point)) },
      ),
      "a leg's line",
    );
    says(
      {
        ...legs((leg) => ({ ...leg, lengthM: leg.lengthM + 5 })),
        lengthM: route.lengthM + 5 * route.legs.length,
      },
      "a leg's length",
    );

    // On foot the way up is the stairs: no step-free route takes them, and they do not reach
    // the basement.
    const onFoot = routeOn(fixture, {
      from: place(PLACE_V2.reception),
      to: place(PLACE_V2.room),
      profile: WALK,
    });
    expect(onFoot.changes.map((change) => change.ref)).toEqual([CONNECTOR_V2.stairs]);
    says({ ...onFoot, profile: 'step_free' }, `connector ${CONNECTOR_V2.stairs} for this profile`);
    says(
      { ...onFoot, changes: onFoot.changes.map((change) => ({ ...change, to: basement })) },
      `connector ${CONNECTOR_V2.stairs} does not serve level ${String(basement.index)}`,
    );

    // What the organisation may route through, the public is never told of: a hidden path, a
    // hidden connector, a hidden place.
    const asPublic = (map: WayfindingMapV2, to: string, what: string) => {
      const graph = graphOf(map);
      const found = routeOn(graph, {
        from: place(PLACE_V2.reception),
        to: place(to),
        profile: STEP_FREE,
        audience: 'all',
      });
      says({ ...found, audience: 'public' }, what, graph);
    };
    asPublic(wayfindingV2Fixture(), PLACE_V2.plant, 'a hidden path on a public route');
    const liftHidden = wayfindingV2Fixture();
    for (const connector of liftHidden.connectors.features) {
      if (connector.properties.ref === CONNECTOR_V2.lift) connector.properties.audience = 'hidden';
    }
    asPublic(liftHidden, PLACE_V2.room, 'a hidden connector on a public route');
    const storeHidden = wayfindingV2Fixture();
    storeHidden.places.features.push(
      placeV2('store', 'g', 'room', 'Store Room', [12, -3], { audience: 'hidden' }),
    );
    asPublic(storeHidden, 'store', 'a hidden place on a public route');
    // A hidden level: everything on it is hidden too, and the lift still stops there.
    const floorHidden = wayfindingV2Fixture();
    for (const { properties } of floorHidden.levels.features) {
      if (properties.ref === 'l1') properties.audience = 'hidden';
    }
    for (const layer of [floorHidden.areas, floorHidden.places, floorHidden.paths]) {
      for (const { properties } of layer.features) {
        if (properties.level === 'l1') properties.audience = 'hidden';
      }
    }
    asPublic(floorHidden, PLACE_V2.room, 'a hidden level on a public route');

    // A level, its building, and the ends.
    says(
      legs((leg, n) => (n > 0 ? leg : { ...leg, level: { ...leg.level, name: 'Another' } })),
      `level ${String(first.level.index)}`,
    );
    says(
      legs((leg, n) => (n > 0 ? leg : { ...leg, level: { ...leg.level, buildingName: 'Annex' } })),
      `the building of level ${first.level.ref}`,
    );
    says({ ...route, start: { ...route.start, point: beside } }, 'an end of the route');
    const { place: asked } = route.end;
    if (asked === null) throw new Error('the route ends at a place');
    says(
      { ...route, end: { ...route.end, place: { ...asked, name: 'Elsewhere' } } },
      `place ${asked.ref}`,
    );
    says({ ...route, lengthM: route.lengthM + 5 }, "the route's length");

    // A piece: on a path of another floor (one with no name, as its own has none), and one that
    // starts a hair from where the piece before it ended.
    says(
      legs((leg, n) =>
        n > 0
          ? leg
          : {
              ...leg,
              pieces: leg.pieces.map((piece, k) =>
                k > 0 ? piece : { ...piece, path: PATH_V2.firstLiftToHall },
              ),
            },
      ),
      `path ${String(PATH_V2.firstLiftToHall)} on another level`,
    );
    says(
      legs((leg, n) =>
        n > 0
          ? leg
          : {
              ...leg,
              pieces: leg.pieces.map((piece, k) =>
                k === 1
                  ? { ...piece, coordinates: [beside, ...piece.coordinates.slice(1)] }
                  : piece,
              ),
            },
      ),
      'pieces that do not meet',
    );

    // A change: its connector's name, its ordinals, and a vehicle's clearances.
    const [change] = route.changes;
    if (change === undefined) throw new Error('the route changes level');
    says(
      { ...route, changes: route.changes.map((c) => ({ ...c, name: 'Somewhere Else' })) },
      `connector ${String(change.connector)}`,
    );
    says(
      { ...route, changes: route.changes.map((c) => ({ ...c, ordinalChange: -c.ordinalChange })) },
      'change 0',
    );
    says({ ...drive, lowestClearanceM: 3 }, 'the lowest clearance');
    // The car of 2 m drove under 2.1 m: said to be 4 m high, it never fitted.
    expect(drive.lowestClearanceM).toBe(2.1);
    says({ ...drive, vehicleHeightM: 4 }, 'a clearance no higher than the vehicle');

    // A walking route over a path with steps, said to be step-free: the path refuses it before
    // the stairs do.
    const steps = wayfindingV2Fixture();
    const toStairs = steps.paths.features[PATH_V2.groundHallToStairs];
    if (toStairs === undefined) throw new Error('the fixture has the path');
    toStairs.properties.step_free = false;
    const stepsGraph = graphOf(steps);
    const overSteps = routeOn(stepsGraph, {
      from: place(PLACE_V2.reception),
      to: place(PLACE_V2.room),
      profile: WALK,
    });
    says(
      { ...overSteps, profile: 'step_free' },
      `path ${String(PATH_V2.groundHallToStairs)} for this profile`,
      stepsGraph,
    );

    // Every guard of the source has its line above: a new `mismatch(...)` with none fails here.
    const source = readFileSync(new URL('./wayfinding-directions-v2.ts', import.meta.url), 'utf8');
    const guards = [...source.matchAll(/throw mismatch\(\s*(['"`])(.*?)\1/g)].map(
      (m) => m[2] ?? '',
    );
    expect(guards.length).toBeGreaterThanOrEqual(26);
    for (const guard of guards) {
      // What the source writes with `${...}` stands for any text.
      const shape = new RegExp(
        `^${guard
          .split(/\$\{[^}]*\}/)
          .map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('.+')}$`,
      );
      expect(
        said.some((what) => shape.test(what)),
        guard,
      ).toBe(true);
    }
  });
});

describe('describeWayfindingRouteV2: cost (M4)', () => {
  it('stays near linear: 10,000 turns and 5,000 places in well under a second', () => {
    const points: Metres[] = [[0, 0]];
    for (let k = 0; k < 10_000; k += 1) {
      const [x, y] = points[points.length - 1] ?? [0, 0];
      points.push(k % 2 === 1 ? [x, y + 6] : [x + 6, y]);
    }
    const paths = points.slice(1).map((point, k) => pathV2('f', [points[k] ?? point, point]));
    const places = Array.from({ length: 5000 }, (_, k) => {
      const [x, y] = points[k * 2] ?? [0, 0];
      return placeV2(`p${String(k)}`, 'f', 'shop', `Shop ${String(k)}`, [x + 1, y - 1]);
    });
    const last = points[points.length - 1] ?? [0, 0];
    const map = mapV2({
      levels: [levelV2('f', 0, box(-50, -50, last[0] + 50, last[1] + 50))],
      places: [
        room('start', 'Start', [-0.5, 0]),
        room('end', 'End', [last[0], last[1] + 1]),
        ...places,
      ],
      paths,
    });
    const graph = graphOf(map);
    const route = routeOn(graph, AB);
    // The time this process worked, never the wall clock, which counts what else the machine
    // does (wayfinding-route-v2.limits.test.ts says what that cost once).
    const worked = () => {
      const { user, system } = process.cpuUsage();
      return (user + system) / 1000;
    };
    const started = worked();
    const steps = describeWayfindingRouteV2(route, graph);
    const took = worked() - started;
    expect(steps.length).toBeGreaterThan(9000);
    // About 30 ms on a laptop; the quadratic version this replaces took 1.7 s.
    expect(took).toBeLessThan(1000);
    // The budget above is of work done; the test's own limit is the clock's, so it is wide.
  }, 30_000);
});

// The way to set off (CMS-244, docs/wayfinding-plan.md 14.67): on a step that cannot say it from
// the route alone, one thing within a few metres and the side it is on once the person walks the
// right way. Said only where it is false of every other way out; that rule is judged on drawn
// maps in wayfinding-directions-v2.property.test.ts.
describe('describeWayfindingRouteV2: the way to set off', () => {
  /**
   * Up "Stairs A" to (0, 0) of Level 1, where a corridor goes 40 m east, to a right turn to
   * "East Room", and 40 m west, to "West Room" round a corner; and what `more` adds up there.
   */
  function upstairs(
    more: {
      places?: WayfindingPlaceV2[];
      paths?: WayfindingPathV2[];
      connectors?: WayfindingConnectorV2[];
      areas?: WayfindingAreaV2[];
      stairs?: string | null;
    } = {},
  ): WayfindingMapV2 {
    const corners = box(-60, -60, 60, 60);
    return mapV2({
      levels: [
        levelV2('a', 0, corners, { building: 'm' }),
        levelV2('b', 1, corners, { building: 'm' }),
        levelV2('out', 0, corners, { outdoor: true, name: 'Outside' }),
      ],
      buildings: [buildingV2('m', corners, 'Main')],
      areas: more.areas ?? [],
      places: [
        placeV2('from', 'a', 'room', 'From', [-20.5, 0]),
        placeV2('east', 'b', 'room', 'East Room', [41, -20]),
        placeV2('west', 'b', 'room', 'West Room', [-41, -20]),
        ...(more.places ?? []),
      ],
      paths: [
        pathV2('a', [
          [-20, 0],
          [0, 0],
        ]),
        pathV2('b', [
          [0, 0],
          [40, 0],
          [40, -30],
        ]),
        pathV2('b', [
          [0, 0],
          [-40, 0],
          [-40, -30],
        ]),
        pathV2('out', [
          [-50, 50],
          [50, 50],
        ]),
        ...(more.paths ?? []),
      ],
      connectors: [
        connectorV2(
          'stairs',
          'stairs',
          [
            ['a', [0, 0]],
            ['b', [0, 0]],
          ],
          { name: more.stairs === undefined ? 'Stairs A' : more.stairs, step_free: false },
        ),
        ...(more.connectors ?? []),
      ],
    });
  }
  /** The step that sets off on Level 1: its sentence and whether it needs the map. */
  const setOff = (
    map: WayfindingMapV2,
    to: string,
    more: Partial<WayfindingRouteRequestV2> = {},
  ) => {
    const step = stepsOn(graphOf(map), {
      from: place('from'),
      to: place(to),
      profile: WALK,
      ...more,
    }).find(({ kind }) => kind === 'continue');
    return [step?.text, step?.needsMap];
  };
  const TO_EAST = 'Walk about 40 metres to a right turn.';
  const TO_WEST = 'Walk about 40 metres to a left turn.';
  const stairsPlace = (where: Metres = [1, -1.5]) =>
    placeV2('stairs-a', 'b', 'stairs', 'Stairs A', where);

  it('says which side the stairs just taken are on, either way along the corridor', () => {
    const map = upstairs({ places: [stairsPlace()] });
    expect(setOff(map, 'east')).toEqual([
      'Set off with Stairs A on your right and walk about 40 metres to a right turn.',
      false,
    ]);
    expect(setOff(map, 'west')).toEqual([
      'Set off with Stairs A on your left and walk about 40 metres to a left turn.',
      false,
    ]);
    // With nothing near, nothing is said, and the step needs the map as before.
    expect(setOff(upstairs(), 'east')).toEqual([TO_EAST, true]);
    expect(setOff(upstairs(), 'west')).toEqual([TO_WEST, true]);
  });

  const shopAt = (ref: string, name: string, where: Metres, more = {}) =>
    placeV2(ref, 'b', 'shop', name, where, more);
  const way = (...points: Metres[]) => pathV2('b', points);
  const RIGHT_OF = (name: string) =>
    `Set off with ${name} on your right and walk about 40 metres to a right turn.`;

  it('names the stairs just taken before a nearer shop, and a shop where the stairs have no place', () => {
    const shop = shopAt('cups', 'Corner Cups', [0.5, 1.2]);
    expect(setOff(upstairs({ places: [stairsPlace(), shop] }), 'east')).toEqual([
      RIGHT_OF('Stairs A'),
      false,
    ]);
    expect(setOff(upstairs({ places: [shop], stairs: null }), 'east')[0]).toBe(
      'Set off with Corner Cups on your left and walk about 40 metres to a right turn.',
    );
  });

  it('gives the name as a part of its own, never as our words', () => {
    const name = 'Shop <b>. Then turn left';
    const graph = graphOf(upstairs({ places: [shopAt('odd', name, [1, -1.5])] }));
    const step = stepsOn(graph, { from: place('from'), to: place('east'), profile: WALK })[2];
    expect(step?.parts).toEqual([
      { kind: 'text', text: 'Set off with ' },
      { kind: 'name', role: 'landmark', ref: 'odd', name },
      { kind: 'text', text: ' on your right and walk about 40 metres to a right turn.' },
    ]);
    expect(step?.names).toEqual([{ role: 'landmark', ref: 'odd', name }]);
    expect(step?.side).toBeNull();
  });

  it('says nothing where the same words are true of another way out', () => {
    // At a crossroads, the stairs in the corner are on the right going east and going north.
    const crossroads = [way([0, 0], [0, 40]), way([0, 0], [0, -40])];
    const corner = upstairs({ places: [stairsPlace([1.5, -1.5])], paths: crossroads });
    expect(setOff(corner, 'east')).toEqual([TO_EAST, true]);
    expect(setOff(corner, 'west')).toEqual([TO_WEST, true]);
    // Two ways that leave side by side, both with the stairs on the right.
    const fork = upstairs({ places: [stairsPlace()], paths: [way([0, 0], [35, 8])] });
    expect(setOff(fork, 'east')).toEqual([TO_EAST, true]);
  });

  it('says nothing when a person who went another way would pass the thing on that side', () => {
    // North is right for "north", with the stall on the left. Going west it is ahead at first,
    // then passed on the left.
    const map = upstairs({
      places: [
        shopAt('stall', 'Juice Stall', [-4, -0.8]),
        placeV2('north', 'b', 'room', 'North Room', [21, 40]),
      ],
      paths: [way([0, 0], [0, 40], [30, 40])],
      stairs: null,
    });
    expect(setOff(map, 'north')).toEqual([TO_EAST, true]);
  });

  it('counts the ways out of a junction a few steps from where the person stands', () => {
    // North out of (-2, 0), the stairs are behind on the right: as true as going east.
    const north = upstairs({ places: [stairsPlace()] });
    const west = north.paths.features.pop();
    if (west === undefined) throw new Error('the path west');
    north.paths.features.push(way([0, 0], [-2, 0]), way([-2, 0], [-40, 0], [-40, -30]));
    expect(setOff(north, 'east')).toEqual([RIGHT_OF('Stairs A'), false]);
    north.paths.features.push(way([-2, 0], [-2, 40]));
    expect(setOff(north, 'east')).toEqual([TO_EAST, true]);
  });

  it('counts a thing that stands on another way as passed on either side', () => {
    // Going west the stall is all but on the way, five centimetres to the left.
    const map = upstairs({
      places: [
        shopAt('stall', 'Juice Stall', [-2.25, -0.05]),
        placeV2('north', 'b', 'room', 'North Room', [21, 40]),
      ],
      paths: [way([0, 0], [0, 40], [30, 40])],
      stairs: null,
    });
    expect(setOff(map, 'north')).toEqual([TO_EAST, true]);
  });

  it('looks for a second bearer of a name up to 25 m away', () => {
    const map = (x: number) =>
      setOff(
        upstairs({
          places: [shopAt('cups', 'Corner Cups', [1, -1.5]), shopAt('two', 'Corner Cups', [x, 2])],
        }),
        'east',
      );
    expect(map(-24)).toEqual([TO_EAST, true]);
    expect(map(-26)).toEqual([RIGHT_OF('Corner Cups'), false]);
  });

  it('shows the public nothing of a lift it may not see, not by a cue that goes missing', () => {
    // Hidden itself, or joining the level to a hidden one only: neither is on the public map.
    const lift = (audience: 'public' | 'hidden', level: 'public' | 'hidden') => {
      const map = upstairs({
        places: [shopAt('cups', 'Corner Cups', [1, -1.5])],
        connectors: [
          connectorV2(
            'other',
            'lift',
            [
              ['b', [40, 0]],
              ['c', [40, 0]],
            ],
            { name: 'Corner Cups Lift', audience },
          ),
        ],
      });
      map.levels.features.push(
        levelV2('c', 2, box(-60, -60, 60, 60), { building: 'm', audience: level }),
      );
      map.paths.features.push(
        pathV2(
          'c',
          [
            [40, 0],
            [40, 20],
          ],
          { audience: level },
        ),
      );
      // Within 25 m of where the person stands, at a bend of the corridor.
      for (const { properties, geometry } of map.connectors.features) {
        if (properties.ref === 'other') {
          geometry.coordinates = geometry.coordinates.map(() => at(20, 0));
        }
      }
      for (const { properties, geometry } of map.paths.features) {
        if (properties.level === 'c') geometry.coordinates = [at(20, 0), at(20, 20)] as never;
      }
      map.paths.features.splice(1, 1, way([0, 0], [20, 0]), way([20, 0], [40, 0], [40, -30]));
      return map;
    };
    expect(setOff(lift('public', 'public'), 'east')).toEqual([TO_EAST, true]);
    for (const map of [lift('hidden', 'public'), lift('public', 'hidden')]) {
      expect(setOff(map, 'east')).toEqual([RIGHT_OF('Corner Cups'), false]);
      expect(setOff(map, 'east', { audience: 'all' })).toEqual([TO_EAST, true]);
    }
  });

  it('gives up where more ways leave than it weighs', () => {
    /** So many ways out in a narrow fan to the west, all with the shop on the left. */
    const fan = (ways: number) => {
      const rays = Array.from({ length: ways }, (_, n) => {
        const angle = ((170 + (20 * n) / ways) * Math.PI) / 180;
        return way([0, 0], [30 * Math.cos(angle), 30 * Math.sin(angle)]);
      });
      return upstairs({ places: [shopAt('cups', 'Corner Cups', [0.2, -2])], paths: rays });
    };
    expect(setOff(fan(20), 'east')).toEqual([RIGHT_OF('Corner Cups'), false]);
    expect(setOff(fan(80), 'east')).toEqual([TO_EAST, true]);
  });

  /** The way east drawn through these points, with "East Room" beside its end. */
  const eastBy = (places: WayfindingPlaceV2[], ...points: [Metres, Metres, ...Metres[]]) => {
    const map = upstairs({ places, stairs: null });
    map.paths.features.splice(1, 1, way(...points));
    const [x, y] = points[points.length - 1] ?? [0, 0];
    map.places.features = map.places.features.map((one) =>
      one.properties.ref === 'east' ? placeV2('east', 'b', 'room', 'East Room', [x + 1, y]) : one,
    );
    return map;
  };

  it('reads the route for 5 m, and no further than the turn its sentence ends at', () => {
    // 50 degrees to the left. 4 m on the way bends towards the shop, though not enough to say.
    const angle = (50 * Math.PI) / 180;
    const cups = shopAt('cups', 'Corner Cups', [3 * Math.cos(angle), 3 * Math.sin(angle)]);
    const bendAt = (x: number) =>
      setOff(eastBy([cups], [0, 0], [x, 0], [x + 26, 26], [x + 26, -20]), 'east')[1];
    expect(bendAt(5.5)).toBe(false);
    expect(bendAt(4)).toBe(true);
    // Past a turn that is said, 2 m on, the shop is behind: that is the next step's.
    const back = shopAt('cups', 'Corner Cups', [-3, 3.5]);
    expect(setOff(eastBy([back], [0, 0], [2, 0], [2, -40]), 'east')).toEqual([
      'Set off with Corner Cups on your left and walk about 2 metres to a right turn.',
      false,
    ]);
  });

  it('says nothing by a name that stands twice near by, or that another name there holds', () => {
    for (const other of ['Stairs A', 'stairs  a.', 'Stairs A (staff)', 'Stáirs A']) {
      const two = [stairsPlace(), placeV2('two', 'b', 'room', other, [-10, 2])];
      expect(setOff(upstairs({ places: two }), 'east')).toEqual([TO_EAST, true]);
    }
    const far = [stairsPlace(), placeV2('two', 'b', 'stairs', 'Stairs A', [-30, 2])];
    expect(setOff(upstairs({ places: far }), 'east')).toEqual([RIGHT_OF('Stairs A'), false]);
    // The name on another lift near by counts as well.
    const lift = connectorV2(
      'other',
      'lift',
      [
        ['a', [-20, 0]],
        ['b', [-12, 0]],
      ],
      { name: 'Stairs A' },
    );
    const map = upstairs({ places: [stairsPlace()], connectors: [lift] });
    const west = map.paths.features.pop();
    if (west === undefined) throw new Error('the path west');
    map.paths.features.push(way([0, 0], [-12, 0]), way([-12, 0], [-40, 0], [-40, -30]));
    expect(setOff(map, 'east')).toEqual([TO_EAST, true]);
    // So does the name of a shop, on a lift that is not beside it.
    const cups = structuredClone(map);
    cups.places.features = cups.places.features.filter(
      ({ properties }) => properties.ref !== 'stairs-a',
    );
    cups.places.features.push(shopAt('cups', 'Corner Cups', [1, -1.5]));
    expect(setOff(cups, 'east')).toEqual([RIGHT_OF('Corner Cups'), false]);
    for (const { properties } of cups.connectors.features) {
      if (properties.ref === 'other') properties.name = 'Corner Cups Lift';
    }
    expect(setOff(cups, 'east')).toEqual([TO_EAST, true]);
  });

  it('says nothing by a thing too near to have a side, too far, or of a kind not worth naming', () => {
    const only = (where: Metres) => upstairs({ places: [stairsPlace(where)] });
    expect(setOff(only([0.1, -0.8]), 'east')).toEqual([TO_EAST, true]);
    // Names of their own, which nothing else there bears: only the distance is in question.
    const cups = (where: Metres) => upstairs({ places: [shopAt('cups', 'Corner Cups', where)] });
    expect(setOff(cups([1, -4.8]), 'east')).toEqual([RIGHT_OF('Corner Cups'), false]);
    expect(setOff(cups([1, -5.2]), 'east')).toEqual([TO_EAST, true]);
    const room = placeV2('r', 'b', 'room', 'Room 9', [1, -1.5]);
    expect(setOff(upstairs({ places: [room] }), 'east')).toEqual([TO_EAST, true]);
    // Nor by a name with nothing in it to read aloud.
    expect(setOff(upstairs({ places: [shopAt('star', '★', [1, -1.5])] }), 'east')).toEqual([
      TO_EAST,
      true,
    ]);
  });

  it('never sets off by the destination, but for the stairs a person just came by', () => {
    // As near this corridor as the next one, where its door is: the way there is 90 m.
    const map = upstairs({
      places: [shopAt('back', 'Back Shop', [1, 3.4])],
      paths: [way([0, 0], [40, 0]), way([40, 0], [40, -30]), way([40, 0], [40, 4], [0, 4])],
    });
    map.paths.features.splice(1, 1);
    expect(setOff(map, 'east')).toEqual([
      'Set off with Back Shop on your left and walk about 40 metres to a right turn.',
      false,
    ]);
    expect(setOff(map, 'back')[1]).toBe(true);
    const graph = graphOf(upstairs({ places: [stairsPlace([1.2, -1.5])] }));
    const request = { from: place('from'), to: place('stairs-a'), profile: WALK };
    expect(textsOf(stepsOn(graph, request)).slice(2)).toEqual([
      'Set off with Stairs A on your right and walk about 1 metre.',
      'Your destination, Stairs A, is on your right.',
    ]);
  });

  it('names nothing hidden to the public, and is the same with it and without it', () => {
    const hidden = { audience: 'hidden' } as const;
    const secret = shopAt('secret', 'Secret Store', [1, -1.5], hidden);
    const map = upstairs({ places: [secret], stairs: null });
    expect(setOff(map, 'east')).toEqual([TO_EAST, true]);
    expect(setOff(map, 'east', { audience: 'all' })).toEqual([RIGHT_OF('Secret Store'), false]);
    // A hidden place of the same name, a hidden way out: neither shows in what is said.
    const around = upstairs({
      places: [stairsPlace(), shopAt('twin', 'Stairs A', [-5, 2], hidden)],
      paths: [
        pathV2(
          'b',
          [
            [0, 0],
            [30, -20],
          ],
          hidden,
        ),
      ],
    });
    expect(setOff(around, 'east')).toEqual([RIGHT_OF('Stairs A'), false]);
    expect(setOff(around, 'east', { audience: 'all' })).toEqual([TO_EAST, true]);
  });

  /**
   * A hall 30 m east from its door at (0, 0), then 20 m on, with "Front Door" 2 m in, "Shop" up
   * a turn at (30, 0), and the ground outside.
   */
  function hall(
    more: {
      places?: WayfindingPlaceV2[];
      connectors?: WayfindingConnectorV2[];
      paths?: WayfindingPathV2[];
      door?: Partial<WayfindingConnectorV2['properties']>;
      start?: Metres;
    } = {},
  ): WayfindingMapV2 {
    const corners = box(-40, -40, 60, 60);
    return mapV2({
      levels: [
        levelV2('b', 0, corners, { building: 'm' }),
        levelV2('out', 0, corners, { outdoor: true, name: 'Outside' }),
      ],
      buildings: [buildingV2('m', corners, 'Main')],
      places: [
        placeV2('front', 'b', 'entrance', 'Front Door', more.start ?? [2, 0.4]),
        placeV2('shop', 'b', 'shop', 'Shop', [31, 20]),
        placeV2('gate', 'out', 'gate', 'Gate', [-20.4, 0]),
        ...(more.places ?? []),
      ],
      paths: [
        way([0, 0], [30, 0]),
        way([30, 0], [30, 30]),
        way([30, 0], [50, 0]),
        pathV2('out', [
          [0, 0],
          [-20, 0],
        ]),
        pathV2('out', [
          [-20, 0],
          [-20, 30],
        ]),
        ...(more.paths ?? []),
      ],
      connectors: [
        connectorV2(
          'door',
          'entrance',
          [
            ['b', [0, 0]],
            ['out', [0, 0]],
          ],
          { name: 'Front Door', ...more.door },
        ),
        ...(more.connectors ?? []),
      ],
    });
  }
  const start = (
    map: WayfindingMapV2,
    to: string,
    more: Partial<WayfindingRouteRequestV2> = {},
  ) => {
    const step = stepsOn(graphOf(map), {
      from: place('front'),
      to: place(to),
      profile: WALK,
      ...more,
    })[0];
    return [step?.text, step?.needsMap];
  };
  const PLAIN = 'From Front Door on Level 0 of Main, walk about 30 metres to a left turn.';

  it('sets off from a door by the exit: behind on the way in, ahead on the way out', () => {
    expect(start(hall(), 'shop')).toEqual([
      'From Front Door on Level 0 of Main, set off with the exit behind you and walk about 30 metres to a left turn.',
      false,
    ]);
    expect(start(hall(), 'gate', { profile: STEP_FREE })).toEqual([
      'From Front Door on Level 0 of Main, set off with the exit ahead of you and go about 2 metres.',
      false,
    ]);
  });

  it('calls a door the exit only when it is the one door near, leads outside, that way, and is seen', () => {
    // The door may only be come in by.
    expect(start(hall({ door: { direction: 'backward' } }), 'shop')).toEqual([PLAIN, true]);
    expect(start(hall({ door: { audience: 'hidden' } }), 'shop')).toEqual([PLAIN, true]);
    expect(start(hall({ door: { modes: 'vehicle' } }), 'shop')).toEqual([PLAIN, true]);
    // A door that is public but leads to a hidden yard: the public map does not hold it.
    const yard = hall();
    for (const { properties } of yard.levels.features) {
      if (properties.ref === 'out') properties.audience = 'hidden';
    }
    for (const { properties } of [...yard.places.features, ...yard.paths.features]) {
      if (properties.level === 'out') properties.audience = 'hidden';
    }
    expect(start(yard, 'shop')).toEqual([PLAIN, true]);
    expect(start(yard, 'shop', { audience: 'all' })[1]).toBe(true);
    // A door into the next building is no way outside.
    const next = hall();
    next.buildings.features.push(buildingV2('n', box(-40, -40, 60, 60), 'Next'));
    for (const { properties } of next.levels.features) {
      if (properties.ref === 'out') Object.assign(properties, { outdoor: false, building: 'n' });
    }
    expect(start(next, 'shop')).toEqual([PLAIN, true]);
    const second = (where: Metres) => {
      const map = hall({
        connectors: [
          connectorV2('side', 'entrance', [
            ['b', where],
            ['out', where],
          ]),
        ],
        paths: [pathV2('out', [where, [where[0], 30]])],
      });
      // The hall in two, joined at the second door.
      map.paths.features.splice(0, 1, way([0, 0], where), way(where, [30, 0]));
      return map;
    };
    expect(start(second([20, 0]), 'shop')).toEqual([PLAIN, true]);
    expect(start(second([29, 0]), 'shop')[1]).toBe(false);
    // A place that is a door too, or says so, with no connector drawn.
    for (const [kind, name] of [
      ['entrance', 'Side Door'],
      ['room', 'Fire exit'],
    ] as const) {
      const other = placeV2('other', 'b', kind, name, [12, 1]);
      expect(start(hall({ places: [other] }), 'shop')).toEqual([PLAIN, true]);
    }
  });

  it('never calls one door the exit and leads to another by the same words', () => {
    // A second door, 48 m from the first, unnamed or named, that the route goes out by.
    const map = (name: string | null, bend: boolean) => {
      const second: Metres = bend ? [30, 20] : [50, 0];
      const made = hall({
        door: { name: 'North Entrance' },
        connectors: [
          connectorV2(
            'second',
            'entrance',
            [
              ['b', second],
              ['out', second],
            ],
            { name },
          ),
        ],
        places: [placeV2('stop', 'out', 'gate', 'Bus Stop', [second[0], 40.4])],
        paths: [pathV2('out', [second, [second[0], 40]])],
      });
      made.paths.features.splice(
        0,
        3,
        way([0, 0], [30, 0]),
        way([30, 0], second),
        ...(bend ? [way([30, 0], [50, 0])] : []),
      );
      // The outside ways do not meet, so the route goes through the hall.
      const steps = stepsOn(graphOf(made), {
        from: place('front'),
        to: place('stop'),
        profile: WALK,
      });
      return { said: textsOf(steps).join(' '), needsMap: steps[0]?.needsMap };
    };
    for (const bend of [false, true]) {
      const clash = map(null, bend);
      expect(clash.said).toContain('Go outside through the exit.');
      expect(clash.said).not.toContain('set off with');
      for (const name of ['East Exit', 'Exits', 'Way Out'])
        expect(map(name, bend).said).not.toContain('set off with');
    }
    expect(map(null, true).needsMap).toBe(true);
    // A door with other words is not taken for it.
    expect(map('South Doors', true).said).toContain('set off with the exit behind you');
  });

  it('says the exit once in a sentence that leads to it', () => {
    // 4 m from the door, which is ahead; the path to it bends a little.
    const steps = (name: string | null) => {
      const map = hall({
        door: { name },
        places: [placeV2('kiosk', 'b', 'kiosk', 'Directory', [4, 0.1])],
      });
      map.places.features = map.places.features.filter(
        ({ properties }) => properties.ref !== 'front',
      );
      map.paths.features.splice(0, 1, way([0, 0], [2, 0.42], [4, 0]), way([4, 0], [30, 0]));
      return textsOf(
        stepsOn(graphOf(map), { from: place('kiosk'), to: place('gate'), profile: WALK }),
      );
    };
    expect(steps(null).slice(0, 2)).toEqual([
      'From Directory on Level 0 of Main, walk about 4 metres to the exit.',
      'Go outside through the exit.',
    ]);
    // With a name of its own it is said by two names, and both are true.
    expect(steps('Front Door')[0]).toBe(
      'From Directory on Level 0 of Main, set off with the exit ahead of you and walk about 4 metres to Front Door.',
    );
  });

  it('may call the door the exit from a place at it that says the same', () => {
    const map = hall();
    for (const { properties } of map.places.features) {
      if (properties.ref === 'front') properties.name = 'West Exit';
    }
    expect(start(map, 'shop')[0]).toBe(
      'From West Exit on Level 0 of Main, set off with the exit behind you and walk about 30 metres to a left turn.',
    );
    // An exit by the end of the way is another one.
    map.places.features.push(placeV2('far', 'b', 'entrance', 'Exit', [32, 19]));
    expect(start(map, 'shop')[1]).toBe(true);
  });

  it('calls no door the exit from further than 5 m', () => {
    const from = (x: number) => {
      const map = hall({ places: [placeV2('kiosk', 'b', 'kiosk', 'Directory', [x, 0.6])] });
      map.places.features = map.places.features.filter(
        ({ properties }) => properties.ref !== 'front',
      );
      return start(map, 'shop', { from: place('kiosk') })[0];
    };
    expect(from(4.8)).toMatch(/set off with the exit behind you and /);
    expect(from(5.2)).not.toMatch(/the exit/);
  });

  it('judges a start by where the place stands too, not only by its point on the path', () => {
    // From the path the kiosk is on the left; the start stands between, with the kiosk behind.
    const kiosk = placeV2('info', 'b', 'information', 'Info', [6.4, 1.3]);
    const map = hall({ places: [kiosk], start: [7, 0.9], door: { audience: 'hidden' } });
    expect(start(map, 'shop')[1]).toBe(true);
    const clear = hall({ places: [kiosk], start: [7, -0.9], door: { audience: 'hidden' } });
    expect(start(clear, 'shop')).toEqual([
      'From Front Door on Level 0 of Main, set off with Info on your left and walk about 25 metres to a left turn.',
      false,
    ]);
  });

  it('counts the ways out of a crossing the start all but stands on, though the route goes over it', () => {
    // Half a metre on, a way goes south: the kiosk is on the right there too.
    const kiosk = placeV2('info', 'b', 'information', 'Info', [6.6, -1.2]);
    const crossed = (x: number) => {
      const other = hall({ places: [kiosk], start: [7, 0.4], door: { audience: 'hidden' } });
      other.paths.features.splice(
        0,
        1,
        way([0, 0], [x, 0]),
        way([x, 0], [30, 0]),
        way([x, 0], [x, -30]),
      );
      return other;
    };
    expect(start(crossed(7.5), 'shop')).toEqual([
      'From Front Door on Level 0 of Main, walk about 25 metres to a left turn.',
      true,
    ]);
    // Further on it is a crossing on the way, not a way to set off.
    expect(start(crossed(10), 'shop')[1]).toBe(false);
  });

  it('says nothing from a position: it may be further off than the thing is', () => {
    const map = hall({ places: [placeV2('info', 'b', 'information', 'Info', [6, 2])] });
    const step = stepsOn(graphOf(map), {
      from: position('b', [5, 0]),
      to: place('shop'),
      profile: WALK,
    })[0];
    expect([step?.text, step?.needsMap]).toEqual([
      'You are on Level 0 of Main. Walk about 25 metres to a left turn.',
      true,
    ]);
  });

  it('says a side only where the thing is on it by 15 degrees or more', () => {
    /** The stall 3 m from where the person stands, this far round to the right of the way east. */
    const round = (degrees: number) => {
      const angle = (-degrees * Math.PI) / 180;
      const where: Metres = [3 * Math.cos(angle), 3 * Math.sin(angle)];
      return setOff(
        upstairs({ places: [shopAt('stall', 'Juice Stall', where)], stairs: null }),
        'east',
      );
    };
    // Ahead is within 30 degrees of straight on, behind within 30 of straight back.
    for (const degrees of [47, 90, 133]) {
      expect(round(degrees)).toEqual([RIGHT_OF('Juice Stall'), false]);
    }
    for (const degrees of [17, 28, 32, 43, 137, 148, 152, 163]) {
      expect(round(degrees)).toEqual([TO_EAST, true]);
    }
    expect(round(13)[0]).toMatch(/^Set off with Juice Stall ahead of you and /);
    expect(round(167)[0]).toMatch(/^Set off with Juice Stall behind you and /);
  });

  it('follows the bends of the first metres, and says nothing by a thing that changes side in them', () => {
    // On the left as the person sets off. Past the bend, 4 m on, it is behind them on the right.
    const bent = (bend: Metres[]) => {
      const map = upstairs({ places: [shopAt('stall', 'Juice Stall', [-0.6, 1.1])], stairs: null });
      map.paths.features.splice(1, 1, way([0, 0], ...bend, [40, -30]));
      return setOff(map, 'east');
    };
    expect(bent([[40, 0]])[0]).toMatch(/^Set off with Juice Stall on your left and /);
    expect(bent([[4, 0]])[1]).toBe(true);
  });

  it('reads a way at its corners, not only every half metre', () => {
    // The stall is 46.5 degrees round. Between the readings at 1 m and 1.5 m the way swings 3
    // degrees towards it, and back.
    const angle = (46.5 * Math.PI) / 180;
    const stall = shopAt('stall', 'Juice Stall', [3 * Math.cos(angle), 3 * Math.sin(angle)]);
    const cornered = (north: number) => {
      const map = upstairs({ places: [stall], stairs: null });
      map.paths.features.splice(
        1,
        1,
        way([0, 0], [0.7, -0.06], [1.25, north], [40, -6], [40, -30]),
      );
      return setOff(map, 'east')[1];
    };
    expect(cornered(-0.06)).toBe(false);
    expect(cornered(0.06)).toBe(true);
  });

  it('reads the corners of another way too, whichever way it is drawn', () => {
    // North by 78 degrees the stall is behind. At 0.8 m that way swings to 71 and back.
    const polar = (metres: number, degrees: number): Metres => [
      metres * Math.cos((degrees * Math.PI) / 180),
      metres * Math.sin((degrees * Math.PI) / 180),
    ];
    const map = (swing: number, towards: boolean) => {
      const north = [polar(0, 78), polar(0.6, 78), polar(0.78, swing), polar(1, 78), polar(40, 78)];
      return setOff(
        upstairs({
          places: [shopAt('stall', 'Juice Stall', [0, -2.5])],
          paths: [way(...(towards ? [...north].reverse() : north))],
          stairs: null,
        }),
        'east',
      );
    };
    for (const towards of [false, true]) {
      expect(map(78, towards)).toEqual([RIGHT_OF('Juice Stall'), false]);
      expect(map(71, towards)).toEqual([TO_EAST, true]);
    }
  });

  it('says nothing by a lift drawn where the person stands, and goes on to the next thing', () => {
    // On an imported map the place and the connector are often one point.
    for (const where of [
      [0, 0],
      [0.3, -0.8],
    ] satisfies Metres[]) {
      expect(setOff(upstairs({ places: [stairsPlace(where)] }), 'east')).toEqual([TO_EAST, true]);
      const cups = shopAt('cups', 'Corner Cups', [0.5, -2]);
      expect(setOff(upstairs({ places: [stairsPlace(where), cups] }), 'east')).toEqual([
        RIGHT_OF('Corner Cups'),
        false,
      ]);
    }
  });

  it('says nothing by lifts side by side that one name, or none, could mean', () => {
    /** A second lift 1 m west of where the person comes out of the first. */
    const pair = (name: string | null, places: WayfindingPlaceV2[]) => {
      const map = upstairs({
        places,
        stairs: name,
        connectors: [
          connectorV2(
            'second',
            'lift',
            [
              ['a', [-1, 0]],
              ['b', [-1, 0]],
            ],
            { name },
          ),
        ],
      });
      for (const { properties } of map.connectors.features) {
        Object.assign(properties, { kind: 'lift', step_free: true });
      }
      for (const [level, ends] of [
        ['a', [[-20, 0]]],
        [
          'b',
          [
            [-40, 0],
            [-40, -30],
          ],
        ],
      ] satisfies [string, Metres[]][]) {
        const west = map.paths.features.findIndex(
          ({ properties, geometry }) =>
            properties.level === level && geometry.coordinates.some(([lon]) => lon < at(-10, 0)[0]),
        );
        map.paths.features.splice(
          west,
          1,
          pathV2(level, [
            [0, 0],
            [-1, 0],
          ]),
          pathV2(level, [[-1, 0], ...ends]),
        );
      }
      return setOff(map, 'east');
    };
    const lift = (ref: string, name: string, where: Metres) =>
      placeV2(ref, 'b', 'lift', name, where);
    for (const name of ['Lifts', null]) {
      expect(pair(name, [lift('one', 'Lifts', [0.2, -1.5])])).toEqual([TO_EAST, true]);
      const both = [lift('one', 'Lifts', [0.2, -1.5]), lift('two', 'Lifts', [-1, -1.5])];
      expect(pair(name, both)).toEqual([TO_EAST, true]);
    }
    // Another thing near by still tells the way.
    expect(
      pair('Lifts', [lift('one', 'Lifts', [0.2, -1.5]), shopAt('cups', 'Cups', [0, -2])]),
    ).toEqual([RIGHT_OF('Cups'), false]);
  });

  it('says nothing by a thing that is near only through a wall', () => {
    // The shop is 4.7 m away and 90 m to walk: its door is on the next corridor.
    const map = (where: Metres) => {
      const made = upstairs({
        places: [shopAt('back', 'Back Shop', where)],
        paths: [way([0, 0], [40, 0]), way([40, 0], [40, -30]), way([40, 0], [40, 5], [0, 5])],
      });
      made.paths.features.splice(1, 1);
      return setOff(made, 'east');
    };
    expect(map([1, 4.7])).toEqual([TO_EAST, true]);
    const beside = 'Set off with Back Shop on your left and walk about 40 metres to a right turn.';
    // No nearer the next corridor than this one by 3 m: as a route may end at it from here.
    expect(map([1, 3.9])).toEqual([beside, false]);
    expect(map([1, 4.1])).toEqual([TO_EAST, true]);
    // By the way ahead itself, though not by where the person stands.
    const ahead = upstairs({ places: [shopAt('stall', 'Juice Stall', [4.8, 0.6])] });
    expect(setOff(ahead, 'east')[0]).toMatch(/^Set off with Juice Stall ahead of you and /);
  });

  it('shows the public nothing of a staff corridor behind a shop, not by a cue that goes missing', () => {
    const map = upstairs({ places: [shopAt('cups', 'Corner Cups', [1, -4.7])] });
    const staff = pathV2(
      'b',
      [
        [0, -5],
        [30, -5],
      ],
      { audience: 'hidden' },
    );
    map.paths.features.push(staff);
    expect(setOff(map, 'east')).toEqual([RIGHT_OF('Corner Cups'), false]);
    expect(setOff(map, 'east', { audience: 'all' })).toEqual([TO_EAST, true]);
  });

  it('counts a thing near by that is round a corner of the paths as near', () => {
    const map = upstairs({ places: [shopAt('cups', 'Corner Cups', [2, -3])] });
    map.paths.features.push(way([0, 0], [-1.5, -2.5]), way([-1.5, -2.5], [1.2, -3]));
    // The way there is another way out, and has the shop ahead, then at hand.
    expect(setOff(map, 'east')[1]).toBe(false);
  });

  it('never sets off by a name the directions use for another thing', () => {
    // Toilets by the stairs, and others by the turn that the first stretch goes to, past a bend.
    const wc = (ref: string, name: string, where: Metres) =>
      placeV2(ref, 'b', 'toilet', name, where);
    const by = (near: string, far: string, more: WayfindingPlaceV2[] = []) =>
      setOff(
        eastBy(
          [wc('wc1', near, [1, -1.5]), wc('wc2', far, [39, 9.5]), ...more],
          [0, 0],
          [20, 0],
          [40, 8],
          [40, -30],
        ),
        'east',
      );
    const TO_IT = (name: string) => `Walk about 40 metres to ${name}.`;
    for (const [near, far] of [
      ['Toilets', 'Toilets'],
      ['Toilets', 'toilets.'],
      ['Toilets', 'Toilets East'],
      ['Toilets East', 'Toilets'],
    ] as const) {
      expect(by(near, far)).toEqual([TO_IT(far), true]);
      // The next thing near by still tells the way.
      expect(by(near, far, [shopAt('cups', 'Corner Cups', [1, -3])])).toEqual([
        `Set off with Corner Cups on your right and walk about 40 metres to ${far}.`,
        false,
      ]);
    }
    expect(by('Toilets', 'Lockers')).toEqual([
      'Set off with Toilets on your right and walk about 40 metres to Lockers.',
      false,
    ]);
  });

  it('takes a place at the stairs just taken for those stairs, whichever floor it is on', () => {
    // "From Stairs A ... Take Stairs A up. Set off with Stairs A on your right": all one thing.
    const map = upstairs({
      places: [stairsPlace(), placeV2('foot', 'a', 'stairs', 'Stairs A', [1, 1])],
    });
    const from = (ref: string) =>
      stepsOn(graphOf(map), { from: place(ref), to: place('east'), profile: WALK }).find(
        ({ kind }) => kind === 'continue',
      )?.text;
    expect(from('foot')).toBe(RIGHT_OF('Stairs A'));
    // At those stairs, but named for them and not their name.
    const foot = map.places.features.find(({ properties }) => properties.ref === 'foot');
    if (foot !== undefined) foot.properties.name = 'Stairs A Cafe';
    expect(from('foot')).toBe(TO_EAST);
    if (foot !== undefined) foot.properties.name = 'Stairs A';
    // The same name on that floor, but not at those stairs.
    for (const { properties, geometry } of map.places.features) {
      if (properties.ref === 'foot') geometry.coordinates = at(-12, 1);
    }
    expect(from('foot')).toBe(TO_EAST);
  });

  it('weighs what has no name by the word it is called by', () => {
    // "Take the stairs up to Level 1. Set off with Stairs Cafe on your right".
    const cafe = [shopAt('cafe', 'Stairs Cafe', [1, -1.5])];
    expect(setOff(upstairs({ places: cafe, stairs: null }), 'east')).toEqual([TO_EAST, true]);
    expect(setOff(upstairs({ places: cafe, stairs: 'West Steps' }), 'east')).toEqual([
      RIGHT_OF('Stairs Cafe'),
      false,
    ]);
  });

  it('weighs a name against every step, not only its own', () => {
    // The other "Corner Cups" is beside the destination, two turns on.
    const map = (name: string) =>
      upstairs({
        places: [shopAt('cups', 'Corner Cups', [1, -1.5]), shopAt('two', name, [38.5, -29])],
        stairs: null,
      });
    const route = { from: place('from'), to: position('b', [40, -30]), profile: WALK };
    expect(textsOf(stepsOn(graphOf(map('Corner Cups')), route)).pop()).toMatch(/near Corner Cups/);
    const step = (name: string) => stepsOn(graphOf(map(name)), route)[2];
    expect(step('Corner Cups')?.needsMap).toBe(true);
    expect(step('Corner Cups')?.text).toBe(TO_EAST);
    expect(step('Tea Room')?.text).toBe(RIGHT_OF('Corner Cups'));
    // A path that bears the name.
    const lane = map('Tea Room');
    for (const { properties } of lane.paths.features) {
      if (properties.level === 'b') properties.name = 'Corner Cups';
    }
    expect(stepsOn(graphOf(lane), route)[2]?.needsMap).toBe(true);
  });

  it('weighs the name of a path, a level or a building only when it is the same', () => {
    const cups = (what: 'path' | 'level' | 'building', name: string) => {
      const map = upstairs({ places: [shopAt('cups', 'Corner Cups', [1, -1.5])], stairs: null });
      for (const { properties } of map.paths.features)
        if (what === 'path' && properties.level === 'b') properties.name = name;
      for (const { properties } of map.levels.features)
        if (what === 'level' && properties.ref === 'b') properties.name = name;
      for (const { properties } of map.buildings.features)
        if (what === 'building') properties.name = name;
      const steps = stepsOn(graphOf(map), {
        from: place('from'),
        to: place('east'),
        profile: WALK,
      });
      expect(textsOf(steps).join(' ')).toContain(name);
      return steps.find(({ kind }) => kind === 'continue')?.needsMap;
    };
    for (const what of ['path', 'level', 'building'] as const) {
      expect([what, cups(what, 'Corner Cups')]).toEqual([what, true]);
      expect([what, cups(what, 'Corner Cups Walk')]).toEqual([what, false]);
    }
  });

  it('takes a name with "The" before it for the same name', () => {
    const terrace = (name: string) => shopAt('terrace', name, [1, -1.5]);
    // "Set off with The Terrace on your right and walk about 40 metres along The Terrace."
    for (const [cafe, lane] of [
      ['The Terrace', 'The Terrace'],
      ['The Terrace', 'Terrace'],
      ['Terrace', 'The Terrace'],
    ] as const) {
      const map = upstairs({ places: [terrace(cafe)] });
      for (const { properties } of map.paths.features)
        if (properties.level === 'b') properties.name = lane;
      expect(setOff(map, 'east')).toEqual([
        `Walk about 40 metres along ${lane} to a right turn.`,
        true,
      ]);
    }
    // Two of them near by: neither tells which.
    const second = shopAt('second', 'The Terrace', [-1, 2]);
    expect(setOff(upstairs({ places: [terrace('Terrace'), second] }), 'east')).toEqual([
      TO_EAST,
      true,
    ]);
    expect(setOff(upstairs({ places: [terrace('Tea Room'), second] }), 'east')).toEqual([
      RIGHT_OF('Tea Room'),
      false,
    ]);
  });

  it('may name the same thing in another step, but not as what the sentence leads to', () => {
    // Shoes is by where the person sets off and by the turn the first stretch goes to.
    const both = eastBy([shopAt('shoes', 'Shoes', [1.8, 3.5])], [0, 0], [3, 0], [6, 1.3], [6, -40]);
    expect(setOff(both, 'east')).toEqual(['Walk about 6 metres towards Shoes.', true]);
    // Here it is by the second turn: the next step names it, where it still is.
    const next = eastBy(
      [shopAt('shoes', 'Shoes', [1.2, -4]), shopAt('cups', 'Corner Cups', [5, 2])],
      [0, 0],
      [2, 0],
      [4, 0.9],
      [4, -6],
      [30, -6],
    );
    const steps = stepsOn(graphOf(next), {
      from: place('from'),
      to: place('east'),
      profile: WALK,
    });
    expect(textsOf(steps).slice(2, 4)).toEqual([
      'Set off with Shoes on your right and walk about 4 metres to Corner Cups.',
      'Turn right at Corner Cups and walk about 7 metres towards Shoes.',
    ]);
  });

  it('reads as well with a plural name', () => {
    const toilets = placeV2('wc', 'b', 'toilet', 'Toilets', [1, -1.5]);
    expect(setOff(upstairs({ places: [toilets] }), 'east')).toEqual([RIGHT_OF('Toilets'), false]);
  });

  it('sets staff off by stairs whose place the public may not see, and says nothing to the public', () => {
    const place = stairsPlace();
    place.properties.audience = 'hidden';
    const map = upstairs({ places: [place] });
    expect(setOff(map, 'east')).toEqual([TO_EAST, true]);
    expect(setOff(map, 'east', { audience: 'all' })).toEqual([RIGHT_OF('Stairs A'), false]);
  });

  it('counts a way that may only be come in by, or only driven, or is closed: a person can see it', () => {
    const north = (more: Partial<WayfindingPathV2['properties']>) => {
      const path = pathV2(
        'b',
        [
          [0, 40],
          [0, 0],
        ],
        { ref: 'north', ...more },
      );
      // In the corner, on the right going east and going north.
      return upstairs({ places: [stairsPlace([1.5, -1.5])], paths: [path] });
    };
    for (const more of [{}, { oneway: 'all' }, { modes: 'vehicle' }] as const) {
      expect(setOff(north(more), 'east')).toEqual([TO_EAST, true]);
    }
    const map = north({});
    const closed = { paths: ['north'] };
    map.places.features.push(placeV2('up', 'b', 'room', 'Up There', [1, 40]));
    const up = { from: place('from'), to: place('up'), profile: WALK };
    expect(findWayfindingRouteV2(graphOf(map), up).kind).toBe('route');
    expect(findWayfindingRouteV2(graphOf(map), { ...up, closed }).kind).not.toBe('route');
    expect(setOff(map, 'east', { closed })).toEqual([TO_EAST, true]);
  });

  it('sets off from a kiosk by what is near it, never by the kiosk itself', () => {
    const kiosk = (where: Metres, places: WayfindingPlaceV2[] = []) =>
      start(
        hall({
          door: { audience: 'hidden' },
          places: [placeV2('kiosk', 'b', 'kiosk', 'Directory', where), ...places],
        }),
        'shop',
        { from: place('kiosk') },
      );
    const info = placeV2('info', 'b', 'information', 'Info', [10, -2]);
    expect(kiosk([10, 0.6])).toEqual([
      'From Directory on Level 0 of Main, walk about 20 metres to a left turn.',
      true,
    ]);
    expect(kiosk([10, 0.6], [info])).toEqual([
      'From Directory on Level 0 of Main, set off with Info on your right and walk about 20 metres to a left turn.',
      false,
    ]);
  });

  it('counts the ways out of a crossing that the start stands on', () => {
    // Outside the corner of two ways. Going north the information desk is on the right too; going
    // north-west it is behind.
    const info = placeV2('info', 'b', 'information', 'Info', [10.6, -2]);
    const crossing = (other: Metres) => {
      const map = hall({
        door: { audience: 'hidden' },
        places: [placeV2('kiosk', 'b', 'kiosk', 'Directory', [9.6, -0.4]), info],
      });
      map.paths.features.splice(0, 1, way([10, 0], [30, 0]), way([10, 0], other));
      return start(map, 'shop', { from: place('kiosk') });
    };
    expect(crossing([4, 15])).toEqual([
      'From Directory on Level 0 of Main, set off with Info on your right and walk about 20 metres to a left turn.',
      false,
    ]);
    expect(crossing([10, 30])).toEqual([
      'From Directory on Level 0 of Main, walk about 20 metres to a left turn.',
      true,
    ]);
  });

  it('calls only a door everyone may leave by the exit, whoever asks', () => {
    const asked = (map: WayfindingMapV2, more: Partial<WayfindingRouteRequestV2> = {}) =>
      start(map, 'shop', { audience: 'all', ...more })[1];
    expect(asked(hall())).toBe(false);
    // A staff door, though staff ask.
    expect(asked(hall({ door: { audience: 'hidden' } }))).toBe(true);
    // A door with a step, to a person who cannot take one.
    expect(asked(hall({ door: { step_free: false } }))).toBe(false);
    expect(asked(hall({ door: { step_free: false } }), { profile: STEP_FREE })).toBe(true);
    // A door whose name, or whose place's name, says that it is not for everyone.
    for (const name of [
      'Emergency exit',
      'FIRE EXIT',
      'Staff entrance',
      'Entry only',
      'Authorised persons',
      'Goods entrance',
      'Goods In',
      'Trade entrance',
      'Trades',
      'Ambulance entrance',
      'Ambulance bay',
      'Restricted',
      'Team members only',
      'Team member door',
      'Contractors',
      'Back of house',
      'Alarmed door',
      'No entry',
      'Do not enter',
      'Tenants only',
      'Evacuation Door',
      'Employees',
      'Personnel',
      'Crew',
      'Tradespeople',
      'Private',
      'No exit',
      'Do not exit',
      'Do not use',
      'Do not open',
      'Service Door',
      'Loading Dock',
      'Deliveries',
      'Delivery Door',
    ]) {
      expect([name, asked(hall({ door: { name } }))]).toEqual([name, true]);
      const sign = placeV2('sign', 'b', 'entrance', name, [0.5, 1]);
      expect([name, asked(hall({ places: [sign] }))]).toEqual([name, true]);
    }
    // By the word, not by letters in one; and a door that is only a way out is one.
    for (const name of [
      'Steam Room Door',
      'Firefly Doors',
      'Exit only',
      'Way out only',
      'Tradewinds',
    ]) {
      expect([name, asked(hall({ door: { name } }))]).toEqual([name, false]);
    }
    // Another way out near by, by a place that is no entrance.
    for (const name of ['Exit', 'Exits', 'Way out', 'Way Out (North)']) {
      const sign = placeV2('sign', 'b', 'information', name, [12, 1]);
      expect([name, asked(hall({ places: [sign] }))]).toEqual([name, true]);
    }
    expect(asked(hall({ places: [placeV2('x', 'b', 'shop', 'Exitus', [12, 1])] }))).toBe(false);
  });

  it('calls a roller door the exit only to a vehicle that fits under it', () => {
    const map = hall({ door: { modes: 'both', max_height_m: 2.5 } });
    for (const { properties } of map.paths.features) properties.modes = 'both';
    const drive = (heightM: number) =>
      start(map, 'shop', { profile: { kind: 'vehicle', heightM } });
    expect(drive(2)[0]).toMatch(/set off with the exit behind you and drive /);
    expect(drive(3)[1]).toBe(true);
  });

  it('still sets off by a door that is closed for a time: it stands there', () => {
    const map = hall();
    const closed = { connectors: ['door'] };
    const out = { from: place('front'), to: place('gate'), profile: WALK };
    expect(findWayfindingRouteV2(graphOf(map), out).kind).toBe('route');
    expect(findWayfindingRouteV2(graphOf(map), { ...out, closed }).kind).not.toBe('route');
    expect(start(map, 'shop', { closed })).toEqual(start(map, 'shop'));
    expect(start(map, 'shop', { closed })[0]).toMatch(/set off with the exit behind you/);
  });

  /** "Big Shop" and its room, drawn through `corners`; the shop's point is by the corridor. */
  const bigShop = (
    corners: Metres[],
    { at: where = [1, 1.5], hole, more = {} }: { at?: Metres; hole?: Metres[]; more?: object } = {},
  ) => {
    const room = areaV2('big-room', 'b', 'shop', corners, { name: 'Big Shop', ...more });
    if (hole !== undefined) {
      room.geometry.coordinates.push(...areaV2('h', 'b', 'shop', hole).geometry.coordinates);
    }
    return { places: [shopAt('big', 'Big Shop', where)], areas: [room], stairs: null };
  };
  const LEFT_OF_IT = [
    'Set off with Big Shop on your left and walk about 40 metres to a right turn.',
    false,
  ];

  it('says a side by the whole of a shop, not only by its point', () => {
    // A long front beside the corridor is on one side of it, however far it goes.
    expect(setOff(upstairs(bigShop(box(-30, 1, 44, 12))), 'east')).toEqual(LEFT_OF_IT);
    // Round the corner at the corridor's end it goes on, on the other side of the way.
    const round: Metres[] = [
      [-30, 1],
      [42, 1],
      [42, -10],
      [44, -10],
      [44, 12],
      [-30, 12],
    ];
    expect(setOff(upstairs(bigShop(round)), 'east')).toEqual([TO_EAST, true]);
  });

  it('says nothing by a shop on both sides of the path', () => {
    const bridge: Metres[] = [
      [-5, 1],
      [6, 1],
      [6, -1],
      [-5, -1],
      [-5, -6],
      [9, -6],
      [9, 6],
      [-5, 6],
    ];
    expect(setOff(upstairs(bigShop(bridge)), 'east')).toEqual([TO_EAST, true]);
  });

  it('says nothing by a shop the person stands in, or in a hole of', () => {
    expect(setOff(upstairs(bigShop(box(-3, -1, 8, 6))), 'east')).toEqual([TO_EAST, true]);
    const around = bigShop(box(-8, -8, 8, 8), { hole: box(-6, -1, 6, 1) });
    expect(setOff(upstairs(around), 'east')).toEqual([TO_EAST, true]);
    // A hole that is not underfoot changes nothing.
    const courtyard = bigShop(box(-8, 1, 8, 12), { hole: box(-2, 5, 2, 8) });
    expect(setOff(upstairs(courtyard), 'east')).toEqual(LEFT_OF_IT);
  });

  it('says ahead or behind only of a shop that is no wider than that', () => {
    const end = (corners: Metres[]) => {
      const map = upstairs(bigShop(corners, { at: [-3, 0.2] }));
      map.paths.features = map.paths.features.filter(
        ({ geometry }) => !geometry.coordinates.some(([lon]) => lon < at(-30, 0)[0]),
      );
      map.places.features = map.places.features.filter(
        ({ properties }) => properties.ref !== 'west',
      );
      // Another way out, north.
      map.paths.features.push(way([0, 0], [0, 40]));
      return setOff(map, 'east');
    };
    expect(end(box(-4, -1, -2.5, 1))[0]).toMatch(/^Set off with Big Shop behind you and /);
    expect(end(box(-4, -6, -2.5, 6))).toEqual([TO_EAST, true]);
    // Too wide on the one hand alone, where the way north does not have it behind.
    expect(end(box(-4, -1, -2.5, 6))).toEqual([TO_EAST, true]);
  });

  it('judges the whole of a shop from where the person stands, too, not only from the path', () => {
    // Its front is 0.7 m north of the path: on the right of a person who stands 0.9 m north of it.
    const places = [shopAt('cups', 'Corner Cups', [8.5, 3])];
    const areas = [areaV2('r', 'b', 'shop', box(7.9, 0.7, 20, 6), { name: 'Corner Cups' })];
    const from = (where: Metres) => {
      const map = hall({ places, start: where, door: { audience: 'hidden' } });
      return start({ ...map, areas: { ...map.areas, features: areas } }, 'shop');
    };
    expect(from([7, 0.1])[0]).toMatch(/set off with Corner Cups on your left and /);
    expect(from([7, 0.9])).toEqual([PLAIN.replace('30', '25'), true]);
  });

  it('says nothing by a shop whose room is on that side of another way too', () => {
    // Behind a person who goes north, by its point; its front goes on to their right.
    const map = (corners: Metres[]) => {
      const made = upstairs(bigShop(corners, { at: [0.2, -2] }));
      made.paths.features.push(way([0, 0], [0, 40]));
      return setOff(made, 'east');
    };
    expect(map(box(-0.2, -4, 0.2, -1.5))[0]).toMatch(/^Set off with Big Shop on your right and /);
    expect(map(box(-0.2, -4, 9, -1.5))).toEqual([TO_EAST, true]);
  });

  it('counts a corner of the room that another way all but touches', () => {
    // The other way clips the room's corner by a few centimetres, between two readings of it.
    const map = (top: number) => {
      const made = upstairs(bigShop(box(-4.2, -0.4, -3.6, top), { at: [-3.9, -0.1] }));
      made.paths.features.splice(1, 2, way([0, 0], [-19, -23.5], [-40, -23.5]));
      made.paths.features.push(way([0, 0], [-29.6, 4.7]));
      made.places.features = made.places.features.filter(
        ({ properties }) => properties.ref !== 'east',
      );
      return setOff(made, 'west');
    };
    expect(map(0)[0]).toMatch(/^Set off with Big Shop on your right and /);
    expect(map(0.6)[1]).toBe(true);
  });

  it('counts a wall that another way goes in through, far from its corners', () => {
    // West the other way starts just north of the room and slants in through its long wall: the
    // wall is then on the right, though its ends are all but straight on and straight back.
    const map = (north: number) => {
      const made = upstairs(bigShop(box(-6, -1.4, 6, north), { at: [0.2, -1.1] }));
      made.paths.features.splice(2, 1, way([0, 0], [-40, -1.4], [-40, -30]));
      return setOff(made, 'east');
    };
    expect(map(-0.6)[0]).toMatch(/^Set off with Big Shop on your right and /);
    expect(map(-0.1)).toEqual([TO_EAST, true]);
  });

  it('says nothing by a room whose corner is where the person stands', () => {
    const wedge = (tip: number) => {
      const room: Metres[] = [
        [tip, 0],
        [5, -1],
        [5, 1],
      ];
      const made = upstairs(bigShop(room, { at: [3, 0.2] }));
      made.paths.features.splice(1, 1, way([0, 0], [0, 40]));
      made.places.features = made.places.features.filter(
        ({ properties }) => properties.ref !== 'east',
      );
      return setOff(made, 'west');
    };
    expect(wedge(0.5)[0]).toMatch(/^Set off with Big Shop behind you and /);
    expect(wedge(0)).toEqual([TO_WEST, true]);
  });

  it('goes on to the next thing when a shop is on more than one side', () => {
    const shop = bigShop(box(-3, -1, 8, 6));
    shop.places.push(shopAt('cups', 'Corner Cups', [1, -3]));
    expect(setOff(upstairs(shop), 'east')).toEqual([RIGHT_OF('Corner Cups'), false]);
  });

  it('judges a shop by all of the room it stands in, whoever else stands there', () => {
    // On both sides of the corridor's west end; the other place stands in its south part.
    const around: Metres[] = [
      [-9, 1],
      [6, 1],
      [6, -1],
      [-9, -1],
      [-9, -6],
      [9, -6],
      [9, 6],
      [-9, 6],
    ];
    const both = (map: WayfindingMapV2) => [setOff(map, 'east'), setOff(map, 'west')];
    const silent = [
      [TO_EAST, true],
      [TO_WEST, true],
    ];
    const cash = placeV2('cash', 'b', 'atm', 'Cash Machine', [7.5, -4]);
    for (const name of [null, 'Unit 12']) {
      const unit = bigShop(around, { at: [1, 3], more: { name } });
      expect(both(upstairs(unit))).toEqual(silent);
      expect(both(upstairs({ ...unit, places: [...unit.places, cash] }))).toEqual(silent);
      // 3 cm behind the wall of the room beside it.
      const books = bigShop(around, { at: [1, 5.97], more: { name } });
      const beside = areaV2('beside', 'b', 'shop', box(-9, 6, 9, 9), { name: 'Books' });
      books.places.push(shopAt('books', 'Books', [3, 5.97]));
      expect(both(upstairs({ ...books, areas: [...books.areas, beside] }))).toEqual(silent);
    }
    // A hall is no shop's own room when it is drawn as what it is: then the point counts.
    const hall = bigShop(around, { at: [1, 3], more: { name: 'Hall', kind: 'lobby' } });
    expect(setOff(upstairs(hall), 'east')).toEqual(LEFT_OF_IT);
  });

  it('judges every one of two rooms, on every way, by every rule', () => {
    const shoes = (where: Metres, rooms: Metres[][], ...ways: WayfindingPathV2[]) =>
      setOff(
        upstairs({
          places: [shopAt('shoes', 'Shoes', where)],
          areas: rooms.map((corners, n) =>
            areaV2(`r${String(n)}`, 'b', 'shop', corners, { name: 'Shoes' }),
          ),
          paths: ways,
          stairs: null,
        }),
        'east',
      );
    const named = [
      'Set off with Shoes on your left and walk about 40 metres to a right turn.',
      false,
    ];
    const north = way([0, 0], [0, 40]);
    // Who goes north has the second room on their left as they set off.
    const first = box(0.8, 1.5, 4, 4);
    expect(shoes([1.5, 2.2], [first], north)).toEqual(named);
    expect(shoes([1.5, 2.2], [first, box(-6, 3, -4, 5)], north)).toEqual([TO_EAST, true]);
    // Who goes north all but touches a corner of the second one.
    const low = box(0.8, 1.5, 4, 2.8);
    expect(shoes([1.5, 2.2], [low], north)).toEqual(named);
    expect(shoes([1.5, 2.2], [low, box(0.1, 3, 3, 4)], north)).toEqual([TO_EAST, true]);
    // The route itself passes within half a metre of a wall: it could be on either hand.
    expect(shoes([1, 2], [box(0.5, 0.6, 3, 4)])).toEqual(named);
    expect(shoes([1, 2], [box(0.5, 0.3, 3, 4)])).toEqual([TO_EAST, true]);
  });

  it('judges two rooms of the name near by together: a shop on both sides of the corridor', () => {
    const shoes = (...rooms: Metres[][]) => {
      const map = upstairs({
        places: [shopAt('shoes', 'Shoes', [1, 3])],
        areas: rooms.map((corners, n) =>
          areaV2(`r${String(n)}`, 'b', 'shop', corners, { name: 'Shoes' }),
        ),
        stairs: null,
      });
      return [setOff(map, 'east'), setOff(map, 'west')];
    };
    const north = box(-5, 2, 8, 8);
    expect(shoes(north)).toEqual([
      ['Set off with Shoes on your left and walk about 40 metres to a right turn.', false],
      ['Set off with Shoes on your right and walk about 40 metres to a left turn.', false],
    ]);
    const neither = [
      [TO_EAST, true],
      [TO_WEST, true],
    ];
    expect(shoes(north, box(-5, -8, 8, -2))).toEqual(neither);
    // Also where the shop stands in neither of them.
    expect(shoes(box(-5, 4, 8, 8), box(-5, -8, 8, -2))).toEqual(neither);
    // The second one reaches 0.3 m over the path, 14 m on.
    expect(shoes(north, box(14, -0.3, 20, 6))[0]).toEqual([TO_EAST, true]);
    expect(shoes(north, box(14, 0.3, 20, 6))[0]?.[1]).toBe(false);
    // A second one further off than anyone could mean is not weighed.
    expect(shoes(north, box(-5, -40, 8, -30))[0]).toEqual([
      'Set off with Shoes on your left and walk about 40 metres to a right turn.',
      false,
    ]);
  });

  it('leaves out a shop with more rooms round it than anyone draws', () => {
    const nested = (count: number) =>
      upstairs({
        places: [shopAt('big', 'Big Shop', [1, 3])],
        areas: Array.from({ length: count }, (_, n) =>
          areaV2(`r${String(n)}`, 'b', 'shop', box(0.5 - n / 20, 2.5 - n / 20, 2, 4)),
        ),
        stairs: null,
      });
    expect(setOff(nested(32), 'east')).toEqual(LEFT_OF_IT);
    expect(setOff(nested(33), 'east')).toEqual([TO_EAST, true]);
  });

  it('judges the room of a shop whose point stands in another area too', () => {
    // On both sides of the corridor, with the shop's point between them.
    const around: Metres[] = [
      [-9, 1],
      [6, 1],
      [6, -1],
      [-9, -1],
      [-9, -6],
      [9, -6],
      [9, 6],
      [-9, 6],
    ];
    const niche = box(0.1, 0.6, 1, 1);
    for (const areas of [
      [],
      [areaV2('n', 'b', 'other', niche)],
      [areaV2('n', 'b', 'other', niche, { name: 'Kiosk 4' })],
      [areaV2('n', 'b', 'room', box(-10, -1, 10, 1), { name: 'Atrium' })],
    ]) {
      const map = upstairs(bigShop(around, { at: [0.5, 0.9] }));
      map.areas.features.push(...areas);
      map.places.features.push(placeV2('help', 'b', 'office', 'Help Desk', [-7, 0]));
      expect(setOff(map, 'east')).toEqual([TO_EAST, true]);
      expect(setOff(map, 'west')).toEqual([TO_WEST, true]);
    }
  });

  it('says ahead and behind of a shop up to 30 degrees each way, and no wider', () => {
    // Another way out goes north, and the way west ends here.
    const map = (corners: Metres[], where: Metres) => {
      const made = upstairs(bigShop(corners, { at: where }));
      made.paths.features.splice(2, 1, way([0, 0], [0, 40]));
      made.places.features = made.places.features.filter(
        ({ properties }) => properties.ref !== 'west',
      );
      return setOff(made, 'east');
    };
    // The nearest corners 29, then 31 degrees off.
    const behind = (half: number) => map(box(-4, -half, -2.5, half), [-3, 0.2]);
    expect(behind(1.386)[0]).toMatch(/^Set off with Big Shop behind you and /);
    expect(behind(1.502)).toEqual([TO_EAST, true]);
    const ahead = (half: number) => map(box(4, -half, 4.8, half), [4.4, 0.2]);
    expect(ahead(2.217)[0]).toMatch(/^Set off with Big Shop ahead of you and /);
    expect(ahead(2.403)).toEqual([TO_EAST, true]);
  });

  it('judges the whole of a shop from the first of the first metres to the last', () => {
    // The far end of its front is 3 degrees left of straight on. The path bends 5 to 9 degrees.
    const map = (...bends: Metres[]) => {
      const made = upstairs(bigShop(box(1, 1.2, 20, 8), { at: [1.1, 2] }));
      made.paths.features.splice(1, 1, way([0, 0], ...bends, [40, 0], [40, -30]));
      return setOff(made, 'east');
    };
    expect(map()).toEqual(LEFT_OF_IT);
    expect(map([2, 0], [5, 0.5])).toEqual([TO_EAST, true]);
    expect(map([2, 0.3], [5, 0])).toEqual([TO_EAST, true]);
  });

  it('judges the whole of a shop from the path, too, not only from where the start stands', () => {
    // The start stands 0.9 m south of the path; the front reaches 0.3 m over the path, 7 m on.
    const from = (south: number) => {
      const map = hall({
        places: [shopAt('cups', 'Corner Cups', [8.5, 3])],
        start: [7, -0.9],
        door: { audience: 'hidden' },
      });
      map.areas.features.push(
        areaV2('r', 'b', 'shop', box(14, south, 20, 6), { name: 'Corner Cups' }),
      );
      return start(map, 'shop');
    };
    expect(from(0.3)[0]).toMatch(/set off with Corner Cups on your left and /);
    expect(from(-0.3)).toEqual([PLAIN.replace('30', '25'), true]);
  });

  /** A shop's room north of the corridor, its front in small steps: about `corners` corners. */
  const fineFront = (corners: number): Metres[] => [
    [44, 1.2],
    [44, 12],
    [-30, 12],
    ...Array.from({ length: corners - 4 }, (_, n): Metres => [
      -30 + (74 * n) / (corners - 4),
      n % 2 === 0 ? 1 : 1.2,
    ]),
  ];
  /** The step's sentence, and how many directions were worked out for it, twice on one graph. */
  const readings = (map: WayfindingMapV2) => {
    const graph = graphOf(map);
    const route = { from: place('from'), to: place('east'), profile: WALK };
    const angles = vi.spyOn(Math, 'atan2');
    try {
      const said = [0, 1].map(
        () => stepsOn(graph, route).find(({ kind }) => kind === 'continue')?.text,
      );
      expect(said[1]).toBe(said[0]);
      return { said: said[0], angles: angles.mock.calls.length / 2 };
    } finally {
      angles.mockRestore();
    }
  };

  it('reads a room of thousands of corners, and leaves out a shop whose room has more than that', () => {
    const fine = readings(upstairs(bigShop(fineFront(3000))));
    expect(fine.said).toBe(LEFT_OF_IT[0]);
    // Each of its corners, from some dozens of points: the count is of the map, not of the machine.
    expect(fine.angles).toBeGreaterThan(3000 * 20);
    expect(fine.angles).toBeLessThan(1_000_000);
    const huge = readings(upstairs(bigShop(fineFront(60_000))));
    expect(huge.said).toBe(TO_EAST);
    expect(huge.angles).toBeLessThan(1000);
    // The next thing near by still tells the way.
    const next = bigShop(fineFront(60_000));
    next.places.push(shopAt('cups', 'Corner Cups', [1, -3]));
    expect(readings(upstairs(next)).said).toBe(RIGHT_OF('Corner Cups'));
  });

  it('reads four fine rooms of shops that do not fit, and no more', () => {
    // Each room is over the corridor at its very last corner. 2,500 corners from 40 points, and
    // 25,000 for the shop, are a quarter of what may be read.
    const over = (n: number): Metres[] => [
      ...fineFront(2497),
      [-31, 1 + n / 100],
      [-31, -0.1],
      [-32, 6],
    ];
    const said = (count: number) => {
      const shops = Array.from({ length: count }, (_, n) =>
        shopAt(`s${String(n)}`, `Shop ${String(n)}`, [-0.6 + n / 8, 1.6]),
      );
      const areas = shops.map(({ properties }, n) =>
        areaV2(`r${String(n)}`, 'b', 'shop', over(n), { name: properties.name }),
      );
      const places = [...shops, shopAt('last', 'Last', [0, -4.5])];
      return setOff(upstairs({ places, areas, stairs: null }), 'east');
    };
    expect(said(3)).toEqual([RIGHT_OF('Last'), false]);
    expect(said(4)).toEqual([TO_EAST, true]);
  });

  it('reads a corner once for each point it is judged from, and 475,000 times in all', () => {
    // Ten points on each way, half a metre apart, each read from the path, as people set off and
    // as they pass, and once more from where the start stands.
    const said = (corners: number, ...ways: WayfindingPathV2[]) =>
      setOff(upstairs({ ...bigShop(fineFront(corners)), paths: ways }), 'east')[1];
    expect([said(475_000 / 40), said(475_000 / 40 + 1)]).toEqual([false, true]);
    const third = way([0, 0], [-40, -5]);
    expect([said(7916, third), said(7917, third)]).toEqual([false, true]);
    const fromDoor = (corners: number) => {
      const map = hall({
        places: [shopAt('cups', 'Corner Cups', [8.5, 3])],
        start: [7, 0.1],
        door: { audience: 'hidden' },
      });
      map.areas.features.push(
        areaV2('r', 'b', 'shop', fineFront(corners), { name: 'Corner Cups' }),
      );
      return start(map, 'shop')[1];
    };
    expect([fromDoor(7916), fromDoor(7917)]).toEqual([false, true]);
  });

  it('looks at 20 places for one route, and no more', () => {
    // Each of these is nearer to a path no way out leads to, and the last is not.
    const shops = (count: number) =>
      upstairs({
        places: [
          ...Array.from({ length: count }, (_, n) =>
            shopAt(`s${String(n)}`, `Shop ${String(n)}`, [-0.6 + n / 20, 4.4]),
          ),
          shopAt('last', 'Last', [0, -4.5]),
        ],
        paths: [way([-20, 4.4], [20, 4.4])],
        stairs: null,
      });
    expect(setOff(shops(19), 'east')).toEqual([RIGHT_OF('Last'), false]);
    expect(setOff(shops(20), 'east')).toEqual([TO_EAST, true]);
  });

  it('counts the exit among the 20 things, too', () => {
    // The shops are refused by the room they stand in, which reaches over the corridor.
    const shops = (count: number) =>
      upstairs({
        places: Array.from({ length: count }, (_, n) =>
          shopAt(`s${String(n)}`, `Shop ${String(n)}`, [-0.3 + n / 100, 1.5]),
        ),
        areas: [areaV2('r', 'b', 'shop', box(-9, -2, 9, 6))],
        connectors: [
          connectorV2('door', 'entrance', [
            ['out', [0, -2.9]],
            ['b', [0, -2.9]],
          ]),
        ],
        stairs: null,
      });
    expect(setOff(shops(18), 'east')).toEqual([RIGHT_OF('the exit'), false]);
    expect(setOff(shops(19), 'east')).toEqual([TO_EAST, true]);
  });

  it('does not count a thing whose point does not tell the way', () => {
    // Who goes north could say the same of each of these shops, and not of the last.
    const map = upstairs({
      places: [
        ...Array.from({ length: 25 }, (_, n) =>
          shopAt(`s${String(n)}`, `Shop ${String(n)}`, [-0.3 + n / 100, 1.5]),
        ),
        shopAt('good', 'Good', [0.3, -4]),
      ],
      paths: [way([0, 0], [0, 40])],
      stairs: null,
    });
    expect(setOff(map, 'east')).toEqual([RIGHT_OF('Good'), false]);
  });

  it('counts the corners of every room of a shop', () => {
    const rooms = (count: number) => {
      const shop = bigShop(fineFront(3000));
      const areas = Array.from({ length: count }, (_, n) =>
        areaV2(`r${String(n)}`, 'b', 'shop', fineFront(3000), { name: 'Big Shop' }),
      );
      return readings(upstairs({ ...shop, areas }));
    };
    // Three are 360,000 of the 475,000 readings there are. Thirty are not read at all.
    expect(rooms(3).said).toBe(LEFT_OF_IT[0]);
    const many = rooms(30);
    expect(many.said).toBe(TO_EAST);
    expect(many.angles).toBeLessThan(1000);
  });

  it('compares 20 places with the paths of the level, however many shops are near by', () => {
    // Every shop's room reaches over the corridor. A path of so many points is far off.
    const lengths = (points: number) => {
      const shops = Array.from({ length: 200 }, (_, n) =>
        shopAt(`s${String(n)}`, `Shop ${String(n)}`, [-0.6 + (n % 10) / 8, 1.2 + n / 100]),
      );
      const graph = graphOf(
        upstairs({
          places: shops,
          areas: shops.map(({ properties }, n) =>
            areaV2(`r${String(n)}`, 'b', 'shop', box(-2, -0.5, 2, 5), { name: properties.name }),
          ),
          paths: [
            way(
              ...Array.from({ length: points }, (_, n): Metres => [
                -50 + n / 100,
                50 + (n % 2) / 10,
              ]),
            ),
          ],
          stairs: null,
        }),
      );
      const route = { from: place('from'), to: place('east'), profile: WALK };
      const found = routeOn(graph, route);
      const measured = vi.spyOn(Math, 'hypot');
      try {
        expect(describeWayfindingRouteV2(found, graph).some(({ text }) => /Shop/.test(text))).toBe(
          false,
        );
        return measured.mock.calls.length;
      } finally {
        measured.mockRestore();
      }
    };
    expect((lengths(8000) - lengths(3000)) / 5000).toBe(20);
  });

  it('judges a shop by the one room of its name, whatever hidden or upstairs place has it too', () => {
    // It stands in no room. The room is on the other side of the corridor, over 25 m on.
    const shoes = (...others: WayfindingPlaceV2[]) =>
      upstairs({
        places: [shopAt('shoes', 'Shoes', [1, 3]), ...others],
        areas: [areaV2('r', 'b', 'shop', box(27, -8, 34, -3), { name: 'Shoes' })],
        stairs: null,
      });
    const hidden = shopAt('twin', 'Shoes', [30, 3], { audience: 'hidden' });
    const below = placeV2('twin', 'a', 'shop', 'Shoes', [30, 3]);
    for (const others of [[], [hidden], [below]]) {
      expect(setOff(shoes(...others), 'east')).toEqual([TO_EAST, true]);
    }
    // One that is seen on the level may be the one whose room it is: then the point counts.
    expect(setOff(shoes(shopAt('twin', 'Shoes', [30, 3])), 'east')).toEqual([
      'Set off with Shoes on your left and walk about 40 metres to a right turn.',
      false,
    ]);
  });

  it('is the same to the public with a hidden room and without it', () => {
    const hidden = bigShop(box(-3, -1, 8, 6), { more: { audience: 'hidden' } });
    expect(setOff(upstairs(hidden), 'east')).toEqual(LEFT_OF_IT);
    expect(setOff(upstairs({ ...hidden, areas: [] }), 'east')).toEqual(LEFT_OF_IT);
    expect(setOff(upstairs(hidden), 'east', { audience: 'all' })).toEqual([TO_EAST, true]);
  });
});
