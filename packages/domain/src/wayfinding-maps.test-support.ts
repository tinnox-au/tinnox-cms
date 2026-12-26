// Whole format 2 maps for tests that need one: `twoLevelMap`, whose times can be worked out by
// hand, and generated ones for property tests: `wildArb` draws maps most of which the checker
// refuses, `tidyArb` maps drawn by the rules, which it accepts, and `buildMap` makes the document.
// The site is INVENTED (wayfinding-v2.test-support.ts). What they draw is told in the headers
// below and in wayfinding-check-v2.property.test.ts, whose generators these were.
import fc from 'fast-check';
import type { WayfindingMapV2, WayfindingPathV2 } from '@tinnox/contracts';
import {
  box,
  buildingV2,
  connectorV2,
  levelV2,
  mapV2,
  pathV2,
  placeV2,
  type Metres,
} from './wayfinding-v2.test-support.ts';

// An invented two-level building, laid out so that every time below can be worked out by hand
// (walking 1.2 m/s, stairs 15 s a level, a lift 30 s wait and 6 s a level: plan 5.4, chosen in
// phase 1 and pinned by the route finder's own tests):
//
//   Ground (G):  lift at x 0 ── Café 28 ── Information (here) 100 ── stairs 200 ── 300 ── Shoe Shop 316 ── 400
//                                                                                                           │ steps
//                                                                                              Step Shop at 400,40
//                island path 0..50 at y 50 with the Locked Room at 25, joined to nothing
//   Level 1:     lift at x 0 ──────────────── stairs 200 ── Dentist 236 ── 300
//
// Times from Information (x 100 on G):
//   Shoe Shop  216 m east                                    = 180 s       -> 3 min, ahead when facing east
//   Café        72 m west                                    =  60 s       -> 1 min, behind when facing east
//   Dentist    100 m east + stairs 15 s + 36 m               = 128.3 s     -> 2 min on foot
//              step-free: 100 m west + lift 36 s + 236 m     = 316 s       -> 5 min
//   Step Shop  300 m east + 20 m up the steps                = 266.7 s     -> 4 min; no step-free route
//   Locked Room                                              no route at all
const GROUND = levelV2('g', 0, box(-10, -10, 410, 60), { name: 'Ground', short_name: 'G' });
const UPPER = levelV2('l1', 1, box(-10, -10, 410, 60), { name: 'Level 1', short_name: 'L1' });

export function twoLevelMap() {
  return mapV2({
    levels: [GROUND, UPPER],
    places: [
      placeV2('info', 'g', 'information', 'Information desk', [100, 20]),
      placeV2('cafe', 'g', 'cafe', 'Corner Café', [28, 20], { category: 'food' }),
      placeV2('shoes', 'g', 'shop', 'Shoe Shop', [316, 20], { category: 'fashion' }),
      placeV2('steps', 'g', 'shop', 'Step Shop', [400, 40], { category: 'home' }),
      placeV2('locked', 'g', 'room', 'Locked Room', [25, 50], { category: 'services' }),
      placeV2('wc', 'g', 'toilet', 'Toilets', [150, 22]),
      placeV2('dentist', 'l1', 'room', 'Dentist', [236, 20], { category: 'health' }),
    ],
    paths: [
      pathV2('g', [
        [0, 20],
        [200, 20],
      ]),
      pathV2('g', [
        [200, 20],
        [300, 20],
      ]),
      pathV2('g', [
        [300, 20],
        [400, 20],
      ]),
      pathV2(
        'g',
        [
          [400, 20],
          [400, 40],
        ],
        { step_free: false },
      ),
      pathV2('g', [
        [0, 50],
        [50, 50],
      ]),
      pathV2('l1', [
        [0, 20],
        [200, 20],
      ]),
      pathV2('l1', [
        [200, 20],
        [300, 20],
      ]),
    ],
    connectors: [
      connectorV2('lift', 'lift', [
        ['g', [0, 20]],
        ['l1', [0, 20]],
      ]),
      connectorV2('stairs', 'stairs', [
        ['g', [200, 20]],
        ['l1', [200, 20]],
      ]),
    ],
  });
}

const SPACING = 30;
const SIZE = 4;
const LEVELS = ['ground', 'g'] as const;

interface PathCase {
  readonly level: 0 | 1;
  readonly from: number;
  readonly to: number;
  /** A bend at the middle, pushed aside by this many metres; null for a straight path. */
  readonly bend: number | null;
  /** How far the last point is moved off its junction, east and north. */
  readonly nudge: readonly [number, number];
  readonly modes: WayfindingPathV2['properties']['modes'];
  readonly oneway: boolean;
  readonly stepFree: boolean;
  readonly hidden: boolean;
}

/** A path drawn as it is, off the grid of junctions. */
interface LaneCase {
  readonly level: 0 | 1;
  readonly points: readonly Metres[];
  readonly modes: WayfindingPathV2['properties']['modes'];
  readonly stepFree: boolean;
}

type ConnectorKind = 'lift' | 'stairs' | 'escalator' | 'entrance';

export interface MapCase {
  readonly paths: readonly PathCase[];
  /** Paths beside the grid: a lane a few metres from a street, and the link to it. */
  readonly lanes?: readonly LaneCase[];
  readonly places: readonly { level: 0 | 1; at: readonly [number, number]; hidden: boolean }[];
  readonly connectors: readonly {
    node: number;
    kind: ConnectorKind;
    direction: 'both' | 'forward' | 'backward';
    /** Whatever the kind: stairs marked step-free are stairs still. */
    stepFree: boolean;
    hidden: boolean;
  }[];
}

export const junction = (node: number): Metres => [
  (node % SIZE) * SPACING,
  Math.floor(node / SIZE) * SPACING,
];
const nodeArb = fc.nat({ max: SIZE * SIZE - 1 });
const levelArb = fc.constantFrom<0 | 1>(0, 1);

/** The junction a street from `node` leads to: its neighbour to the east or to the north. */
const neighbour = (node: number, upward: boolean) => (upward ? node + SIZE : node + 1);
const hasNeighbour = (node: number, upward: boolean) =>
  upward ? node + SIZE < SIZE * SIZE : node % SIZE !== SIZE - 1;

/** A path between two junctions: most often neighbours, as on a map drawn with care. */
const endsArb: fc.Arbitrary<{ from: number; to: number }> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc
      .record({ from: nodeArb, upward: fc.boolean() })
      .filter(({ from, upward }) => hasNeighbour(from, upward))
      .map(({ from, upward }) => ({ from, to: neighbour(from, upward) })),
  },
  {
    weight: 1,
    arbitrary: fc.record({ from: nodeArb, to: nodeArb }).filter(({ from, to }) => from !== to),
  },
);

const pathArb: fc.Arbitrary<PathCase> = fc
  .record({
    level: levelArb,
    ends: endsArb,
    bend: fc.oneof(
      { weight: 5, arbitrary: fc.constant(null) },
      { weight: 1, arbitrary: fc.constantFrom(-7, -3, 0.03, 3, 7) },
    ),
    nudge: fc.oneof(
      { weight: 9, arbitrary: fc.constant([0, 0] as const) },
      {
        weight: 1,
        arbitrary: fc.constantFrom(
          [0.3, 0] as const,
          [0, 1.2] as const,
          [1.9, 0] as const,
          [2.4, 0.1] as const,
          [0, -6] as const,
        ),
      },
    ),
    modes: fc.constantFrom<PathCase['modes']>('walk', 'vehicle', 'both'),
    oneway: fc.boolean(),
    stepFree: fc.boolean(),
    hidden: fc.boolean(),
  })
  .map(({ ends, ...path }) => ({ ...path, ...ends }));

// A place stands a few metres from the end of a path of its level, four times in five, and
// anywhere otherwise; a connector on a junction that paths of both levels end on, or anywhere.
const placeArb = fc.record({
  level: levelArb,
  anywhere: fc.integer({ min: 0, max: 4 }).map((n) => n === 0),
  pick: fc.nat({ max: 20 }),
  by: fc.tuple(fc.integer({ min: -15, max: 15 }), fc.integer({ min: -15, max: 15 })),
  at: fc.tuple(fc.integer({ min: -20, max: 110 }), fc.integer({ min: -20, max: 110 })),
  hidden: fc.boolean(),
});

const connectorArb = fc.record({
  stepFree: fc.boolean(),
  anywhere: fc.integer({ min: 0, max: 4 }).map((n) => n === 0),
  pick: fc.nat({ max: 20 }),
  node: nodeArb,
  kind: fc.constantFrom<ConnectorKind>('lift', 'stairs', 'escalator', 'entrance'),
  direction: fc.constantFrom<'both' | 'forward' | 'backward'>('both', 'forward', 'backward'),
  hidden: fc.boolean(),
});

export const wildArb: fc.Arbitrary<MapCase> = fc
  .record({
    paths: fc.array(pathArb, { minLength: 1, maxLength: 7 }),
    places: fc.array(placeArb, { minLength: 1, maxLength: 4 }),
    connectors: fc.array(connectorArb, { maxLength: 2 }),
  })
  .map(({ paths, places, connectors }) => {
    const endsOn = (level: 0 | 1) =>
      paths.filter((path) => path.level === level).flatMap(({ from, to }) => [from, to]);
    const onBoth = endsOn(0).filter((node) => endsOn(1).includes(node));
    return {
      paths,
      places: places.map(({ level, anywhere, pick, by, at, hidden }) => {
        const ends = endsOn(level);
        const end = ends[pick % Math.max(1, ends.length)];
        if (anywhere || end === undefined) return { level, at, hidden };
        const [east, north] = junction(end);
        return { level, at: [east + by[0], north + by[1]] as const, hidden };
      }),
      connectors: connectors.flatMap(({ anywhere, pick, node, ...connector }) => {
        const shared = onBoth[pick % Math.max(1, onBoth.length)];
        if (anywhere) return [{ node, ...connector }];
        return shared === undefined ? [] : [{ node: shared, ...connector }];
      }),
    };
  });

export function buildMap({ paths, lanes = [], places, connectors }: MapCase): WayfindingMapV2 {
  const outline = box(-60, -60, 150, 150);
  return mapV2({
    levels: [
      levelV2('ground', 0, outline, { name: 'Ground', short_name: 'G', outdoor: true }),
      levelV2('g', 0, outline, { name: 'Ground Floor', short_name: 'GF', building: 'main' }),
    ],
    buildings: [buildingV2('main', outline)],
    places: places.map((place, n) =>
      placeV2(`place-${n}`, LEVELS[place.level], 'office', `Office ${n}`, place.at, {
        audience: place.hidden ? 'hidden' : 'public',
      }),
    ),
    paths: paths
      .map((path) => {
        const [from, to] = [junction(path.from), junction(path.to)];
        const points: Metres[] = [from];
        if (path.bend !== null) {
          // The middle of the path, pushed square to it.
          const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
          const length = Math.hypot(dx, dy);
          points.push([
            (from[0] + to[0]) / 2 - (path.bend * dy) / length,
            (from[1] + to[1]) / 2 + (path.bend * dx) / length,
          ]);
        }
        points.push([to[0] + path.nudge[0], to[1] + path.nudge[1]]);
        const oneway = !path.oneway ? 'no' : path.modes === 'walk' ? 'all' : 'vehicles';
        return pathV2(LEVELS[path.level], points, {
          modes: path.modes,
          oneway,
          step_free: path.stepFree,
          audience: path.hidden ? 'hidden' : 'public',
        });
      })
      .concat(
        lanes.map((lane) =>
          pathV2(LEVELS[lane.level], lane.points, { modes: lane.modes, step_free: lane.stepFree }),
        ),
      ),
    connectors: connectors.map((connector, n) =>
      connectorV2(
        `connector-${n}`,
        connector.kind,
        [
          ['ground', junction(connector.node)],
          ['g', junction(connector.node)],
        ],
        {
          direction: connector.direction,
          step_free: connector.stepFree,
          audience: connector.hidden ? 'hidden' : 'public',
        },
      ),
    ),
  });
}

// A map drawn by the rules: streets between neighbouring junctions only, each drawn once, so
// nothing crosses, nothing lies on anything, and every end is on a junction. Each place stands
// 3 m to the side of the middle of a street, which is its door, and is hidden when the street
// is; a lift stands on a junction that public streets of both levels reach, when there is one.
const streetArb = fc
  .record({
    level: levelArb,
    node: nodeArb,
    upward: fc.boolean(),
    modes: fc.constantFrom<'walk' | 'vehicle' | 'both'>('walk', 'vehicle', 'both'),
    oneway: fc.boolean(),
    stepFree: fc.boolean(),
    hidden: fc.boolean(),
  })
  .filter(({ node, upward }) => hasNeighbour(node, upward));

/**
 * A lane beside the first street, `gap` metres from it and for other travellers if it so falls,
 * with a place between the two, `off` metres from the street: the street is its door when it
 * is nearer, the lane when that is, and whichever the traveller may not use, the other stands
 * in only if it is no more than 3 m further.
 */
const laneArb = fc.record({
  gap: fc.integer({ min: 4, max: 9 }),
  off: fc.constantFrom(1, 1.7, 2.4, 3.1, 3.8, 4.5, 5.2, 5.9, 6.6, 7.3),
  modes: fc.constantFrom<'walk' | 'vehicle' | 'both'>('walk', 'vehicle', 'both'),
  stepFree: fc.boolean(),
});

/** A connector on a junction that public streets of both levels reach: any kind, either way. */
const tidyConnectorArb = fc.record({
  pick: fc.nat({ max: 20 }),
  kind: fc.constantFrom<ConnectorKind>('lift', 'stairs', 'escalator', 'entrance'),
  direction: fc.constantFrom<'both' | 'forward' | 'backward'>('both', 'forward', 'backward'),
  stepFree: fc.boolean(),
  hidden: fc.boolean(),
});

export const tidyArb: fc.Arbitrary<MapCase> = fc
  .tuple(
    fc.uniqueArray(streetArb, {
      minLength: 1,
      maxLength: 14,
      selector: ({ level, node, upward }) => `${level}-${node}-${upward}`,
    }),
    fc.array(nodeArb, { maxLength: 6 }),
    fc.boolean(),
    fc.option(laneArb, { nil: null }),
    fc.array(tidyConnectorArb, { maxLength: 3 }),
  )
  .map(([streets, picks, hide, lane, joins]) => {
    const paths: PathCase[] = streets.map((street) => ({
      level: street.level,
      from: street.node,
      to: neighbour(street.node, street.upward),
      bend: null,
      nudge: [0, 0],
      modes: street.modes,
      oneway: street.oneway,
      stepFree: street.stepFree,
      // A map needs a public path: the first street always is.
      hidden: street !== streets[0] && street.hidden,
    }));
    const reached = (level: 0 | 1) =>
      paths
        .filter((path) => path.level === level && !path.hidden)
        .flatMap(({ from, to }) => [from, to]);
    /** The point `along` metres from the start of a street and `aside` metres to its side. */
    const beside = (path: PathCase, along: number, aside: number): Metres => {
      const [a, b] = [junction(path.from), junction(path.to)];
      const upward = a[0] === b[0];
      return upward ? [a[0] + aside, a[1] + along] : [a[0] + along, a[1] + aside];
    };
    // The first place is public, by the first street; each stands 3 m to the side of the middle
    // of its street.
    const places: MapCase['places'][number][] = [];
    [0, ...picks].forEach((pick, n) => {
      const street = paths[n === 0 ? 0 : pick % paths.length];
      if (street === undefined) return;
      places.push({
        level: street.level,
        at: beside(street, SPACING / 2, 3),
        hidden: street.hidden || (n > 0 && hide),
      });
    });
    const lanes: LaneCase[] = [];
    const [first] = paths;
    if (lane !== null && first !== undefined) {
      // The lane runs beside the first street from 3 m in to 3 m short of its end, joined to the
      // street's first junction by a link for everyone; the place lies between the two.
      const [from, to] = [beside(first, 3, lane.gap), beside(first, SPACING - 3, lane.gap)];
      lanes.push(
        { level: first.level, points: [junction(first.from), from], modes: 'both', stepFree: true },
        { level: first.level, points: [from, to], modes: lane.modes, stepFree: lane.stepFree },
      );
      if (lane.off < lane.gap - 0.5) {
        places.push({
          level: first.level,
          at: beside(first, SPACING / 2 + 2, lane.off),
          hidden: false,
        });
      }
    }
    const both = [...new Set(reached(0).filter((node) => reached(1).includes(node)))];
    const taken = new Set<number>();
    const connectors: MapCase['connectors'][number][] = joins.flatMap(({ pick, ...join }) => {
      const node = both[pick % Math.max(1, both.length)];
      if (node === undefined || taken.has(node)) return [];
      taken.add(node);
      return [{ node, ...join }];
    });
    return { paths, lanes, places, connectors };
  });
