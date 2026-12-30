import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  WayfindingMapV2Schema,
  type WayfindingConnectorDirection,
  type WayfindingConnectorKind,
  type WayfindingConnectorV2,
  type WayfindingCoordinate,
  type WayfindingMapV2,
  type WayfindingModes,
  type WayfindingPathOneway,
  type WayfindingPathV2,
} from '@tinnox/contracts';
import { buildWayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import {
  findWayfindingRouteV2,
  wayfindingDoorsV2,
  wayfindingLargestGroupV2,
  wayfindingReachV2,
  wayfindingWaysFromV2,
  WAYFINDING_V2_COSTS,
  type WayfindingEndV2,
  type WayfindingProfileV2,
  type WayfindingRouteResultV2,
  type WayfindingRouteV2,
} from './wayfinding-route-v2.ts';
import { hall } from './wayfinding-publish-review.test-support.ts';
import {
  box,
  buildingV2,
  checkedForTest,
  connectorV2,
  levelV2,
  mapV2,
  pathV2,
  placeV2,
  type Metres,
} from './wayfinding-v2.test-support.ts';
import { at, METRES_PER_LAT, METRES_PER_LON } from './wayfinding.test-support.ts';

// Every run draws a fresh seed (D11), and a failure prints the seed and the shrunk
// counterexample. A counterexample is committed below as a plain example test with its fix,
// never as a seed.
//
// The generator draws maps of one to three levels from a menu of (ordinal, building): the
// ground outside, and up to three floors of each of two buildings, so two levels may share an
// ordinal (the ground floors of two buildings, or a building's and the ground's). A level may be
// hidden, and everything on it is then hidden. Every level has the same three to five junctions
// on a circle of radius 100 m (duplicate geometry that must never join two levels), and one to
// six paths between them, each of three or four segments: out from a junction, along a line
// pushed aside by an amount of its own (path k of a level by 4 m times k - 4), and back, so two
// paths between the same junctions keep apart and never cross. Each path has its own modes, step_free, oneway
// (of the kinds its modes allow), clearance and audience. Connectors (lifts over two or three
// levels, stairs, escalators, ramps for walking, vehicles or both, travelators, and entrances
// between two buildings or a building and the ground) join path ends of different levels, with
// any direction, step_free, clearance and audience. The request draws a profile (a vehicle of
// one of three heights), closures, an audience, and two ends: a point on a path (at a junction,
// or part of the way along) or beside it, up to 60 m off (past both the 30 m reach and the 50 m
// allowance), as a place (which may be hidden) or a position (with or without an accuracy, and
// for the start a heading and a path it was on); or, now and then, a reference that is not
// there.
//
// Chords of a circle cross, so some drawn maps have paths between different junctions crossing
// without a junction, which the checker refuses (wayfinding-checked.ts, item 5). Neither the
// route finder nor the reference joins paths there. An end that lies on such a crossing is as
// near two paths, which the route finder decides by their keys; the reference does not compare
// that case.
//
// The reference is written for this test alone: the rules of whom a path or connector admits
// are read from the contract and plan 5.4 again; ends are put on paths by its own search over
// every segment in the fixture's metres, by the rules of a place's door and a moving start; and
// the route is a plain Dijkstra over an explicitly built list of directed edges in which each
// end is a real node that splits its path. Where a case lies within a hair of one of those
// rules' thresholds (a distance, an angle), the two may decide it differently by rounding alone,
// and it is not compared.

const JUNCTION_RADIUS_M = 100;
const HEIGHTS = [null, 2.2, 2.6, 3.5] as const;
const VEHICLE_HEIGHTS = [2, 2.4, 3] as const;
/** The rules' thresholds, written again (wayfinding-route-v2.ts states them as named constants). */
const OFF_MAP_M = 30;
const ACCURACY_ALLOWANCE_M = 50;
const STAND_IN_M = 3;
const HEADING_WINDOW_M = 10;
const HEADING_TOLERANCE_DEG = 45;
const NODE_SNAP_M = 0.01;

const LEVEL_MENU = [
  { ordinal: 0, building: null },
  { ordinal: 0, building: 'A' },
  { ordinal: 1, building: 'A' },
  { ordinal: -1, building: 'A' },
  { ordinal: 0, building: 'B' },
  { ordinal: 1, building: 'B' },
] as const;

interface GenLevel {
  readonly ordinal: number;
  readonly building: 'A' | 'B' | null;
  readonly hidden: boolean;
}

interface GenPath {
  readonly from: number;
  readonly to: number;
  readonly bends: 2 | 3;
  readonly modes: WayfindingModes;
  readonly stepFree: boolean;
  readonly oneway: WayfindingPathOneway;
  readonly height: number | null;
  readonly hidden: boolean;
}

interface GenConnector {
  readonly kind: WayfindingConnectorKind;
  /**
   * Per level: which of the level's path ends it stands on (an index into them, taken modulo
   * their number), or null when it does not serve the level.
   */
  readonly at: readonly (number | null)[];
  readonly direction: WayfindingConnectorDirection;
  readonly modes: WayfindingModes;
  readonly stepFree: boolean;
  readonly height: number | null;
  readonly hidden: boolean;
}

interface GenEnd {
  readonly level: number;
  readonly path: number;
  readonly fraction: number;
  readonly offsetM: number;
  readonly asPlace: boolean;
  readonly hiddenPlace: boolean;
  /** Ask for a reference the map does not have. */
  readonly unknown: boolean;
  readonly accuracyM: number | null;
  readonly headingDeg: number | null;
  /** An index into the paths layer; out of range now and then. */
  readonly onPath: number | null;
}

interface Case {
  readonly junctions: number;
  readonly levelSpecs: readonly GenLevel[];
  readonly levels: readonly (readonly GenPath[])[];
  readonly connectors: readonly GenConnector[];
  readonly profile: WayfindingProfileV2;
  readonly closedPaths: readonly number[];
  readonly closedConnectors: readonly number[];
  readonly audience: 'public' | 'all';
  readonly start: GenEnd;
  readonly finish: GenEnd;
}

/** One of `choices`, each as often as its weight. */
function weighted<T>(...choices: [value: T, weight: number][]): fc.Arbitrary<T> {
  return fc.oneof(...choices.map(([value, weight]) => ({ arbitrary: fc.constant(value), weight })));
}

/** True one time in five. */
const rarely = fc.integer({ min: 0, max: 4 }).map((n) => n === 0);
/** True one time in twenty. */
const seldom = fc.integer({ min: 0, max: 19 }).map((n) => n === 0);

/** The oneway kinds a path of `modes` may have, `no` as often as the others together. */
const onewayFor = (modes: WayfindingModes) =>
  modes === 'walk'
    ? weighted<WayfindingPathOneway>(['no', 1], ['all', 1])
    : modes === 'vehicle'
      ? weighted<WayfindingPathOneway>(['no', 1], ['vehicles', 1])
      : weighted<WayfindingPathOneway>(['no', 2], ['vehicles', 1], ['all', 1]);

const caseArb: fc.Arbitrary<Case> = fc
  .record({
    junctions: fc.integer({ min: 3, max: 5 }),
    levelSpecs: fc
      .uniqueArray(fc.nat({ max: LEVEL_MENU.length - 1 }), { minLength: 1, maxLength: 3 })
      .chain((menu) =>
        fc.tuple(
          ...menu.map((n) => rarely.map((hidden): GenLevel => ({ ...LEVEL_MENU[n]!, hidden }))),
        ),
      ),
  })
  .chain(({ junctions, levelSpecs }) => {
    const levelCount = levelSpecs.length;
    const pathArb: fc.Arbitrary<GenPath> = fc
      .record({
        from: fc.nat({ max: junctions - 1 }),
        to: fc.nat({ max: junctions - 1 }),
        bends: fc.constantFrom<2 | 3>(2, 3),
        modes: weighted<WayfindingModes>(['walk', 1], ['vehicle', 1], ['both', 2]),
        stepFree: weighted([true, 3], [false, 1]),
        height: fc.oneof(fc.constant(null), fc.constantFrom(...HEIGHTS)),
        hidden: rarely,
      })
      .filter(({ from, to }) => from !== to)
      .chain((path) => onewayFor(path.modes).map((oneway) => ({ ...path, oneway })));
    const connectorArb: fc.Arbitrary<GenConnector> = fc
      .record({
        kind: weighted<WayfindingConnectorKind>(
          ['lift', 2],
          ['stairs', 1],
          ['escalator', 1],
          ['ramp', 2],
          ['travelator', 1],
          ['entrance', 2],
        ),
        at: fc.array(fc.option(fc.nat({ max: 5 }), { freq: 4 }), {
          minLength: levelCount,
          maxLength: levelCount,
        }),
        direction: weighted<WayfindingConnectorDirection>(
          ['both', 2],
          ['forward', 1],
          ['backward', 1],
        ),
        vehicleModes: weighted<WayfindingModes>(['walk', 1], ['vehicle', 1], ['both', 2]),
        stepFree: weighted([true, 3], [false, 1]),
        height: fc.oneof(fc.constant(null), fc.constantFrom(...HEIGHTS)),
        hidden: rarely,
      })
      .map(({ vehicleModes, ...connector }) => ({
        ...connector,
        modes: connector.kind === 'ramp' || connector.kind === 'entrance' ? vehicleModes : 'walk',
      }));
    const endArb: fc.Arbitrary<GenEnd> = fc.record({
      level: fc.nat({ max: levelCount - 1 }),
      path: fc.nat({ max: 5 }),
      fraction: fc.oneof(
        fc.constant(0),
        fc.constant(1),
        fc.double({ min: 0.02, max: 0.98, noNaN: true }),
      ),
      offsetM: fc.oneof(
        { arbitrary: fc.constant(0), weight: 2 },
        { arbitrary: fc.double({ min: -8, max: 8, noNaN: true }), weight: 3 },
        { arbitrary: fc.double({ min: -60, max: 60, noNaN: true }), weight: 1 },
      ),
      asPlace: fc.boolean(),
      hiddenPlace: rarely,
      unknown: seldom,
      accuracyM: fc.option(fc.double({ min: 0, max: 60, noNaN: true }), { freq: 2 }),
      headingDeg: fc.option(fc.double({ min: 0, max: 360, noNaN: true }), { freq: 2 }),
      onPath: fc.option(fc.integer({ min: -1, max: 20 }), { freq: 2 }),
    });
    return fc.record({
      junctions: fc.constant(junctions),
      levelSpecs: fc.constant(levelSpecs),
      levels: fc.array(fc.array(pathArb, { minLength: 1, maxLength: 6 }), {
        minLength: levelCount,
        maxLength: levelCount,
      }),
      connectors: fc.array(connectorArb, { minLength: levelCount > 1 ? 2 : 0, maxLength: 6 }),
      profile: fc.oneof(
        fc.constant<WayfindingProfileV2>({ kind: 'walk' }),
        fc.constant<WayfindingProfileV2>({ kind: 'step_free' }),
        fc
          .constantFrom(...VEHICLE_HEIGHTS)
          .map((heightM): WayfindingProfileV2 => ({ kind: 'vehicle', heightM })),
      ),
      closedPaths: fc.array(fc.nat({ max: 17 }), { maxLength: 2 }),
      closedConnectors: fc.array(fc.nat({ max: 5 }), { maxLength: 1 }),
      audience: fc.constantFrom<'public' | 'all'>('public', 'all'),
      start: endArb,
      finish: endArb,
    });
  });

const levelRef = (level: number) => `level-${level}`;

function junctionXy(c: Case, n: number): Metres {
  const angle = (2 * Math.PI * n) / c.junctions;
  return [JUNCTION_RADIUS_M * Math.cos(angle), JUNCTION_RADIUS_M * Math.sin(angle)];
}

/** Path `k` of a level in metres, in its drawn order. */
function pathXy(c: Case, path: GenPath, k: number): Metres[] {
  const [low, high] = [Math.min(path.from, path.to), Math.max(path.from, path.to)];
  const [a, b] = [junctionXy(c, low), junctionXy(c, high)];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [nx, ny] = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
  const aside = 4 * (k - 4);
  // Bends at a quarter and three quarters of the way, and with three, also half way: every path
  // between the same two junctions has the same shape, pushed aside its own amount, so two of
  // them never cross (the checker refuses that: wayfinding-checked.ts, item 5).
  const fractions = path.bends === 2 ? [0.25, 0.75] : [0.25, 0.5, 0.75];
  const inner = fractions.map((f): Metres => [
    a[0] + f * (b[0] - a[0]) + nx * aside,
    a[1] + f * (b[1] - a[1]) + ny * aside,
  ]);
  const points = [a, ...inner, b];
  return path.from === low ? points : points.reverse();
}

/** The paths of the case in the map's order: level by level. */
function flatPaths(c: Case): { level: number; k: number; path: GenPath }[] {
  return c.levels.flatMap((paths, level) => paths.map((path, k) => ({ level, k, path })));
}

/** Where an end is, in metres: part of the way along its path, then pushed aside. */
function endXy(c: Case, end: GenEnd): { level: number; xy: Metres } {
  const paths = c.levels[end.level] ?? [];
  const k = end.path % paths.length;
  const path = paths[k];
  if (path === undefined) throw new Error('unreachable');
  const points = pathXy(c, path, k);
  const lengths = points.slice(1).map((p, i) => {
    const q = points[i] ?? p;
    return Math.hypot(p[0] - q[0], p[1] - q[1]);
  });
  let left = end.fraction * lengths.reduce((sum, value) => sum + value, 0);
  for (const [i, step] of lengths.entries()) {
    const [a, b] = [points[i], points[i + 1]];
    if (a === undefined || b === undefined) break;
    if (left <= step || i === lengths.length - 1) {
      const t = Math.min(1, left / step);
      const [ux, uy] = [(b[0] - a[0]) / step, (b[1] - a[1]) / step];
      return {
        level: end.level,
        xy: [
          a[0] + t * (b[0] - a[0]) - uy * end.offsetM,
          a[1] + t * (b[1] - a[1]) + ux * end.offsetM,
        ],
      };
    }
    left -= step;
  }
  throw new Error('unreachable');
}

/** The junctions of a level that are the end of one of its paths. */
function pathEnds(c: Case, level: number): Set<number> {
  return new Set((c.levels[level] ?? []).flatMap((path) => [path.from, path.to]));
}

const levelHidden = (c: Case, level: number) => c.levelSpecs[level]?.hidden === true;

/**
 * The connectors as the map has them: each on the levels where it stands on a path end, listed
 * from the lowest ordinal up; an entrance only between two levels of different buildings.
 */
function usableConnectors(
  c: Case,
): { index: number; levels: [number, number][]; gen: GenConnector }[] {
  return c.connectors
    .flatMap((gen) => {
      const levels = gen.at
        .flatMap((choice, level): [number, number][] => {
          const ends = [...pathEnds(c, level)].sort((a, b) => a - b);
          const junction = choice === null ? undefined : ends[choice % ends.length];
          return junction === undefined ? [] : [[level, junction]];
        })
        .sort(([a], [b]) => (c.levelSpecs[a]?.ordinal ?? 0) - (c.levelSpecs[b]?.ordinal ?? 0));
      const kept = gen.kind === 'lift' ? levels : levels.slice(0, 2);
      if (kept.length < 2) return [];
      if (gen.kind === 'entrance') {
        const [one, other] = kept.map(([level]) => c.levelSpecs[level]?.building ?? null);
        if (one === other) return [];
      }
      return [{ index: 0, levels: kept, gen }];
    })
    .map((entry, index) => ({ ...entry, index }));
}

function mapFor(c: Case): WayfindingMapV2 {
  const start = endXy(c, c.start);
  const finish = endXy(c, c.finish);
  const buildings = [
    ...new Set(c.levelSpecs.flatMap(({ building }) => (building ? [building] : []))),
  ];
  const endPlace = (ref: string, end: GenEnd, at: { level: number; xy: Metres }) =>
    placeV2(ref, levelRef(at.level), 'room', ref, at.xy, {
      audience: end.hiddenPlace || levelHidden(c, at.level) ? 'hidden' : 'public',
    });
  return mapV2({
    levels: c.levelSpecs.map((spec, level) =>
      levelV2(levelRef(level), spec.ordinal, box(-200, -200, 200, 200), {
        building: spec.building,
        outdoor: spec.building === null,
        audience: spec.hidden ? 'hidden' : 'public',
      }),
    ),
    buildings: buildings.map((ref) => buildingV2(ref, box(-150, -150, 150, 150))),
    places: [endPlace('start', c.start, start), endPlace('finish', c.finish, finish)],
    paths: flatPaths(c).map(({ level, k, path }, n) =>
      pathV2(levelRef(level), pathXy(c, path, k), {
        ref: `p${n}`,
        modes: path.modes,
        step_free: path.stepFree,
        oneway: path.oneway,
        max_height_m: path.height,
        audience: path.hidden || levelHidden(c, level) ? 'hidden' : 'public',
      }),
    ),
    connectors: usableConnectors(c).map(({ index, levels, gen }) =>
      connectorV2(
        `c${index}`,
        gen.kind,
        levels.map(([level, junction]) => [levelRef(level), junctionXy(c, junction)] as const),
        {
          modes: gen.modes,
          step_free: gen.stepFree,
          direction: gen.direction,
          max_height_m: gen.height,
          audience: gen.hidden ? 'hidden' : 'public',
        },
      ),
    ),
  });
}

function requestEnd(c: Case, end: GenEnd, name: 'start' | 'finish'): WayfindingEndV2 {
  if (end.asPlace) return { kind: 'place', ref: end.unknown ? 'nowhere' : name };
  const { level, xy } = endXy(c, end);
  const [lon, lat] = at(...xy);
  return {
    kind: 'position',
    level: end.unknown ? 'nowhere' : levelRef(level),
    lon,
    lat,
    accuracyM: end.accuracyM,
    headingDeg: end.headingDeg,
    onPath: end.onPath,
  };
}

// ---------------------------------------------------------------------------------------------
// The reference.

const metres = (point: Readonly<WayfindingCoordinate>) => ({
  x: (point[0] - 135) * METRES_PER_LON,
  y: (point[1] + 30) * METRES_PER_LAT,
});

/** May the audience see the path? */
function referencePathSeen(c: Case, path: WayfindingPathV2): boolean {
  return c.audience === 'all' || path.properties.audience === 'public';
}

/** The contract's rules again (wayfinding-v2.ts), for one path in its drawn direction. */
function referencePathOpen(c: Case, path: WayfindingPathV2, n: number): boolean {
  const p = path.properties;
  if (c.closedPaths.includes(n)) return false;
  if (!referencePathSeen(c, path)) return false;
  if (c.profile.kind === 'vehicle') {
    if (p.modes === 'walk') return false;
    return p.max_height_m === null || p.max_height_m > c.profile.heightM;
  }
  if (p.modes === 'vehicle') return false;
  return c.profile.kind === 'walk' || p.step_free;
}

/** And against its drawn direction. */
function referencePathBack(c: Case, path: WayfindingPathV2): boolean {
  const { oneway } = path.properties;
  if (oneway === 'no') return true;
  if (oneway === 'vehicles') return c.profile.kind !== 'vehicle';
  return false;
}

/** May the profile go through a connector from its point `i` to its point `j`? */
function referenceConnectorOpen(
  c: Case,
  map: WayfindingMapV2,
  connector: WayfindingConnectorV2,
  n: number,
  i: number,
  j: number,
): boolean {
  const p = connector.properties;
  if (p.direction === 'forward' && j < i) return false;
  if (p.direction === 'backward' && j > i) return false;
  if (c.closedConnectors.includes(n)) return false;
  if (c.audience === 'public') {
    if (p.audience === 'hidden') return false;
    const hidden = (ref: string | undefined) =>
      map.levels.features.find((level) => level.properties.ref === ref)?.properties.audience ===
      'hidden';
    if (hidden(p.levels[i]) || hidden(p.levels[j])) return false;
  }
  if (c.profile.kind === 'vehicle') {
    if (p.modes === 'walk') return false;
    return p.max_height_m === null || p.max_height_m > c.profile.heightM;
  }
  if (p.modes === 'vehicle') return false;
  if (c.profile.kind === 'step_free') {
    // Plan 5.4: no stairs or escalators, and nothing marked not step-free.
    return p.step_free && p.kind !== 'stairs' && p.kind !== 'escalator';
  }
  return true;
}

function referenceConnectorSeconds(
  kind: WayfindingConnectorKind,
  levels: number,
  across: number,
  vehicle: boolean,
): number {
  const k = WAYFINDING_V2_COSTS;
  const walking = across / (vehicle ? k.vehicleMps : k.walkMps);
  const perLevel = {
    lift: k.liftPerLevelS,
    stairs: k.stairsPerLevelS,
    escalator: k.escalatorPerLevelS,
    travelator: k.travelatorPerLevelS,
    ramp: vehicle ? k.rampVehiclePerLevelS : k.rampWalkPerLevelS,
    entrance: 0,
  }[kind];
  const fixed = kind === 'lift' ? k.liftWaitS : kind === 'entrance' ? k.entranceS : 0;
  return fixed + perLevel * Math.max(1, levels) + walking;
}

/** The nearest point of one segment of one path. */
interface ReferenceHit {
  readonly path: number;
  readonly alongM: number;
  readonly lengthM: number;
  readonly distance: number;
  readonly x: number;
  readonly y: number;
  /** The compass bearing of the segment in its drawn direction. */
  readonly bearing: number;
}

/** Every segment of every path of `level` that `keep` keeps, nearest point to `here`. */
function referenceHits(
  map: WayfindingMapV2,
  level: string,
  here: { x: number; y: number },
  keep: (path: WayfindingPathV2, n: number) => boolean,
): ReferenceHit[] {
  const hits: ReferenceHit[] = [];
  map.paths.features.forEach((path, n) => {
    if (path.properties.level !== level || !keep(path, n)) return;
    const points = path.geometry.coordinates.map(metres);
    const steps = points.slice(1).map((b, i) => {
      const a = points[i] ?? b;
      return Math.hypot(b.x - a.x, b.y - a.y);
    });
    const lengthM = steps.reduce((sum, step) => sum + step, 0);
    let before = 0;
    steps.forEach((step, i) => {
      const [a, b] = [points[i], points[i + 1]];
      if (a === undefined || b === undefined) return;
      const t = Math.min(
        1,
        Math.max(0, ((here.x - a.x) * (b.x - a.x) + (here.y - a.y) * (b.y - a.y)) / step ** 2),
      );
      const [x, y] = [a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)];
      hits.push({
        path: n,
        alongM: before + t * step,
        lengthM,
        distance: Math.hypot(here.x - x, here.y - y),
        x,
        y,
        bearing: ((Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI + 360) % 360,
      });
      before += step;
    });
  });
  return hits;
}

const AMBIGUOUS = 'ambiguous';
type Snapped = { readonly path: number; readonly alongM: number } | 'ambiguous';
type EndAnswer = Snapped | { readonly reason: string; readonly end: 'from' | 'to' };

/** True when a hit lies within `NODE_SNAP_M` of an end of its path: the end is a junction. */
function atJunction(hit: ReferenceHit): boolean {
  return hit.alongM <= NODE_SNAP_M || hit.lengthM - hit.alongM <= NODE_SNAP_M;
}

/**
 * The nearest of `hits`; ambiguous when another is as near to a centimetre and is not the same
 * place: elsewhere on the paths, or the same point on another path (where two paths cross
 * without a junction). Two paths that end on the same junction are the same place there.
 */
function nearestOf(hits: readonly ReferenceHit[]): ReferenceHit | null | 'ambiguous' {
  const sorted = [...hits].sort((a, b) => a.distance - b.distance);
  const [best] = sorted;
  if (best === undefined) return null;
  const rival = sorted.find((hit) => {
    if (hit === best || hit.distance - best.distance >= 0.01) return false;
    const apart = Math.hypot(hit.x - best.x, hit.y - best.y) > 0.01;
    if (apart) return true;
    return hit.path !== best.path && !(atJunction(hit) && atJunction(best));
  });
  return rival === undefined ? best : AMBIGUOUS;
}

/** A hit as an end: on the path's end when within a centimetre of it. */
function endOn(hit: ReferenceHit): Snapped {
  const fromEnd = Math.min(hit.alongM, hit.lengthM - hit.alongM);
  if (Math.abs(fromEnd - NODE_SNAP_M) < 0.002) return AMBIGUOUS;
  if (hit.alongM <= NODE_SNAP_M) return { path: hit.path, alongM: 0 };
  if (hit.lengthM - hit.alongM <= NODE_SNAP_M) return { path: hit.path, alongM: hit.lengthM };
  return { path: hit.path, alongM: hit.alongM };
}

function angleOff(heading: number, bearing: number): number {
  const d = Math.abs(heading - bearing) % 360;
  return d > 180 ? 360 - d : d;
}

/** Where the reference puts one end, or why it cannot. */
function referenceEnd(c: Case, map: WayfindingMapV2, end: GenEnd, side: 'from' | 'to'): EndAnswer {
  const name = side === 'from' ? 'start' : 'finish';
  const place = map.places.features.find((feature) => feature.properties.ref === name);
  if (place === undefined) throw new Error('unreachable');
  const level = place.properties.level;
  const here = metres(place.geometry.coordinates);
  if (end.asPlace) {
    if (end.unknown) return { reason: 'unknown_place', end: side };
    if (c.audience === 'public' && place.properties.audience === 'hidden') {
      return { reason: 'unknown_place', end: side };
    }
    // The door: the nearest path of the level, whatever may use it.
    const door = nearestOf(referenceHits(map, level, here, () => true));
    const usable = nearestOf(referenceHits(map, level, here, (p, n) => referencePathOpen(c, p, n)));
    if (door === AMBIGUOUS || usable === AMBIGUOUS) return AMBIGUOUS;
    if (door === null || usable === null) return { reason: 'no_route', end: side };
    const limit = door.distance + STAND_IN_M;
    if (Math.abs(usable.distance - limit) < 0.01) return AMBIGUOUS;
    if (usable.distance > limit) return { reason: 'no_route', end: side };
    return endOn(usable);
  }
  if (end.unknown) return { reason: 'unknown_level', end: side };
  if (c.audience === 'public' && levelHidden(c, end.level)) {
    return { reason: 'unknown_level', end: side };
  }
  const accuracy = end.accuracyM !== null && end.accuracyM > 0 ? end.accuracyM : 0;
  const reach = Math.max(Math.min(accuracy, ACCURACY_ALLOWANCE_M), OFF_MAP_M);
  const hits = referenceHits(map, level, here, (p, n) => referencePathOpen(c, p, n));
  const nearest = nearestOf(hits);
  if (nearest === AMBIGUOUS) return AMBIGUOUS;
  if (nearest === null) return { reason: 'off_map', end: side };
  if (Math.abs(nearest.distance - reach) < 0.01) return AMBIGUOUS;
  if (nearest.distance > reach) return { reason: 'off_map', end: side };
  const heading = side === 'from' ? end.headingDeg : null;
  const onPath =
    side === 'from' &&
    end.onPath !== null &&
    end.onPath >= 0 &&
    end.onPath < map.paths.features.length
      ? end.onPath
      : null;
  if (heading === null && onPath === null) return endOn(nearest);
  const window = Math.min(
    nearest.distance + Math.min(Math.max(HEADING_WINDOW_M, accuracy), ACCURACY_ALLOWANCE_M),
    reach,
  );
  if (hits.some((hit) => Math.abs(hit.distance - window) < 0.01)) return AMBIGUOUS;
  const inWindow = hits.filter((hit) => hit.distance <= window);
  const fits = (hit: ReferenceHit): boolean | 'ambiguous' => {
    if (heading === null) return true;
    const path = map.paths.features[hit.path];
    if (path === undefined) throw new Error('unreachable');
    const offs = [angleOff(heading, hit.bearing)];
    if (referencePathBack(c, path)) offs.push(angleOff(heading, hit.bearing + 180));
    if (offs.some((off) => Math.abs(off - HEADING_TOLERANCE_DEG) < 0.5)) return AMBIGUOUS;
    return offs.some((off) => off <= HEADING_TOLERANCE_DEG);
  };
  if (onPath !== null) {
    const own = nearestOf(inWindow.filter((hit) => hit.path === onPath));
    if (own === AMBIGUOUS) return AMBIGUOUS;
    if (own !== null) {
      const fit = fits(own);
      if (fit === AMBIGUOUS) return AMBIGUOUS;
      if (fit) return endOn(own);
    }
  }
  if (heading !== null) {
    const judged = inWindow.map((hit) => ({ hit, fit: fits(hit) }));
    if (judged.some(({ fit }) => fit === AMBIGUOUS)) return AMBIGUOUS;
    const headed = nearestOf(judged.filter(({ fit }) => fit === true).map(({ hit }) => hit));
    if (headed === AMBIGUOUS) return AMBIGUOUS;
    if (headed !== null) return endOn(headed);
  }
  return endOn(nearest);
}

/** The quickest time from one end to the other by the reference, or why there is none. */
function referenceSeconds(
  c: Case,
  map: WayfindingMapV2,
): number | { reason: string; end: 'from' | 'to' | null } | 'ambiguous' {
  const pace =
    c.profile.kind === 'vehicle' ? WAYFINDING_V2_COSTS.vehicleMps : WAYFINDING_V2_COSTS.walkMps;
  const start = referenceEnd(c, map, c.start, 'from');
  if (start === AMBIGUOUS) return AMBIGUOUS;
  if ('reason' in start) return start;
  const finish = referenceEnd(c, map, c.finish, 'to');
  if (finish === AMBIGUOUS) return AMBIGUOUS;
  if ('reason' in finish) return finish;

  // Nodes by key; the start and the finish are nodes of their own.
  const ids = new Map<string, number>([
    ['start', 0],
    ['finish', 1],
  ]);
  const id = (key: string) => {
    const known = ids.get(key);
    if (known !== undefined) return known;
    ids.set(key, ids.size);
    return ids.size - 1;
  };
  const nodeKey = (level: string, point: Readonly<WayfindingCoordinate>) =>
    `${level}|${point[0]},${point[1]}`;
  const edges: { from: number; to: number; seconds: number }[] = [];
  map.paths.features.forEach((path, n) => {
    if (!referencePathOpen(c, path, n)) return;
    const points = path.geometry.coordinates;
    const xy = points.map(metres);
    const length = xy
      .slice(1)
      .reduce((sum, b, i) => sum + Math.hypot(b.x - (xy[i]?.x ?? 0), b.y - (xy[i]?.y ?? 0)), 0);
    const first = points[0];
    const last = points[points.length - 1];
    if (first === undefined || last === undefined) throw new Error('unreachable');
    const chain = [
      { node: id(nodeKey(path.properties.level, first)), alongM: 0 },
      ...[
        { node: 0, end: start },
        { node: 1, end: finish },
      ]
        .filter(({ end }) => end.path === n)
        .map(({ node, end }) => ({ node, alongM: Math.min(end.alongM, length) }))
        .sort((a, b) => a.alongM - b.alongM),
      { node: id(nodeKey(path.properties.level, last)), alongM: length },
    ];
    for (let i = 0; i + 1 < chain.length; i += 1) {
      const [a, b] = [chain[i], chain[i + 1]];
      if (a === undefined || b === undefined) continue;
      const seconds = (b.alongM - a.alongM) / pace;
      edges.push({ from: a.node, to: b.node, seconds });
      // An end on a junction IS the junction: it may leave by any path there, even against a
      // one-way path it was put on.
      if (referencePathBack(c, path) || Math.abs(seconds) < 1e-9) {
        edges.push({ from: b.node, to: a.node, seconds });
      }
    }
  });
  map.connectors.features.forEach((connector, n) => {
    const { levels } = connector.properties;
    const ordinal = (ref: string) =>
      map.levels.features.find((level) => level.properties.ref === ref)?.properties.ordinal ?? 0;
    connector.geometry.coordinates.forEach((p, i) => {
      connector.geometry.coordinates.forEach((q, j) => {
        if (i === j || !referenceConnectorOpen(c, map, connector, n, i, j)) return;
        const [li, lj] = [levels[i] ?? '', levels[j] ?? ''];
        const [mp, mq] = [metres(p), metres(q)];
        edges.push({
          from: id(nodeKey(li, p)),
          to: id(nodeKey(lj, q)),
          seconds: referenceConnectorSeconds(
            connector.properties.kind,
            Math.abs(ordinal(lj) - ordinal(li)),
            Math.hypot(mq.x - mp.x, mq.y - mp.y),
            c.profile.kind === 'vehicle',
          ),
        });
      });
    });
  });

  // Plain Dijkstra: scan for the nearest unsettled node.
  const best = Array.from({ length: ids.size }, (_, n) => (n === 0 ? 0 : Infinity));
  const done = best.map(() => false);
  for (;;) {
    let next = -1;
    best.forEach((value, n) => {
      if (!done[n] && value < Infinity && (next === -1 || value < (best[next] ?? Infinity))) {
        next = n;
      }
    });
    if (next === -1) break;
    done[next] = true;
    for (const edge of edges) {
      if (edge.from !== next) continue;
      const through = (best[next] ?? Infinity) + edge.seconds;
      if (through < (best[edge.to] ?? Infinity)) best[edge.to] = through;
    }
  }
  const answer = best[1] ?? Infinity;
  return answer === Infinity ? { reason: 'no_route', end: null } : answer;
}

// ---------------------------------------------------------------------------------------------
// What a route may do, checked step by step against the document.

function expectRouteKeepsTheRules(c: Case, map: WayfindingMapV2, route: WayfindingRouteV2): void {
  expect(route.legs).toHaveLength(route.changes.length + 1);
  for (const [n, leg] of route.legs.entries()) {
    for (const piece of leg.pieces) {
      expect(piece.lengthM).toBeGreaterThan(0);
      const path = map.paths.features[piece.path];
      if (path === undefined) throw new Error(`no path ${piece.path}`);
      expect(path.properties.level, 'a piece lies on its leg’s level').toBe(leg.level.ref);
      expect(referencePathOpen(c, path, piece.path), `path ${piece.path} is open`).toBe(true);
      if (!piece.forward) {
        expect(referencePathBack(c, path), `path ${piece.path} may be taken backwards`).toBe(true);
      }
    }
    const change = route.changes[n];
    if (change === undefined) continue;
    const connector = map.connectors.features[change.connector];
    if (connector === undefined) throw new Error(`no connector ${change.connector}`);
    const { levels } = connector.properties;
    const [i, j] = [levels.indexOf(change.from.ref), levels.indexOf(change.to.ref)];
    expect(i).toBe(levels.indexOf(leg.level.ref));
    expect(j).toBe(levels.indexOf(route.legs[n + 1]?.level.ref ?? ''));
    expect(referenceConnectorOpen(c, map, connector, change.connector, i, j)).toBe(true);
    expect(metresBetweenPoints(change.fromPoint, connector.geometry.coordinates[i])).toBeLessThan(
      0.01,
    );
    expect(metresBetweenPoints(change.toPoint, connector.geometry.coordinates[j])).toBeLessThan(
      0.01,
    );
  }
  if (c.profile.kind === 'vehicle' && route.lowestClearanceM !== null) {
    expect(route.lowestClearanceM).toBeGreaterThan(c.profile.heightM);
  }
  expect(route.audience).toBe(c.audience);
  // Each leg's line is as long as its pieces, and the pieces follow one another.
  for (const leg of route.legs) {
    const line = leg.coordinates.map(metres);
    const drawn = line
      .slice(1)
      .reduce((sum, b, i) => sum + Math.hypot(b.x - (line[i]?.x ?? 0), b.y - (line[i]?.y ?? 0)), 0);
    expect(Math.abs(drawn - leg.lengthM)).toBeLessThan(0.05);
  }
}

function metresBetweenPoints(
  a: Readonly<WayfindingCoordinate>,
  b: Readonly<WayfindingCoordinate> | undefined,
): number {
  if (b === undefined) return Infinity;
  const [p, q] = [metres(a), metres(b)];
  return Math.hypot(p.x - q.x, p.y - q.y);
}

function run(c: Case, map: WayfindingMapV2): WayfindingRouteResultV2 {
  return findWayfindingRouteV2(buildWayfindingGraphV2(checkedForTest(map)), {
    from: requestEnd(c, c.start, 'start'),
    to: requestEnd(c, c.finish, 'finish'),
    profile: c.profile,
    closed: {
      paths: c.closedPaths.map((n) => `p${n}`),
      connectors: c.closedConnectors.map((n) => `c${n}`),
    },
    audience: c.audience,
  });
}

describe('findWayfindingRouteV2: properties', () => {
  it('self-check: the generator draws documents of format 2', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const parsed = WayfindingMapV2Schema.safeParse(mapFor(c));
        expect(parsed.error?.issues ?? []).toEqual([]);
      }),
    );
  });

  it('answers as the reference does: a route as quick, keeping every rule, or the same reason', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const map = mapFor(c);
        const expected = referenceSeconds(c, map);
        fc.pre(expected !== AMBIGUOUS);
        const result = run(c, map);
        if (typeof expected === 'number') {
          if (result.kind !== 'route') {
            throw new Error(`expected a route, got ${result.reason} (${result.end})`);
          }
          expect(Math.abs(result.timeS - expected)).toBeLessThan(0.02);
          expectRouteKeepsTheRules(c, map, result);
        } else {
          expect(result).toMatchObject({ kind: 'none', ...expected });
        }
      }),
      { numRuns: 400 },
    );
  });

  it('takes as long either way where nothing one-way is in the way', () => {
    fc.assert(
      fc.property(caseArb, (drawn) => {
        const c: Case = {
          ...drawn,
          profile: { kind: 'walk' },
          levels: drawn.levels.map((paths) =>
            paths.map((path) => ({ ...path, oneway: 'no' as const })),
          ),
          connectors: drawn.connectors.map((connector) => ({
            ...connector,
            direction: 'both' as const,
          })),
        };
        const map = mapFor(c);
        const graph = buildWayfindingGraphV2(checkedForTest(map));
        const go = (from: string, to: string) =>
          findWayfindingRouteV2(graph, {
            from: { kind: 'place', ref: from },
            to: { kind: 'place', ref: to },
            profile: c.profile,
            audience: c.audience,
          });
        const [there, back] = [go('start', 'finish'), go('finish', 'start')];
        expect(there.kind).toBe(back.kind);
        if (there.kind === 'route' && back.kind === 'route') {
          expect(Math.abs(there.timeS - back.timeS)).toBeLessThan(1e-6);
        }
      }),
    );
  });

  it('reaches from a start exactly the places it gives a route to', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        // Both places are asked both ways, and each to itself; hidden ones reach nothing.
        const graph = buildWayfindingGraphV2(checkedForTest(mapFor(c)));
        const refs = ['start', 'finish', 'nowhere'];
        const closed = {
          paths: c.closedPaths.map((n) => `p${n}`),
          connectors: c.closedConnectors.map((n) => `c${n}`),
        };
        const reach = wayfindingReachV2(graph, { from: refs, profile: c.profile, closed });
        const routed = refs.map(
          (from) =>
            new Set(
              ['start', 'finish'].flatMap((to) => {
                const found = findWayfindingRouteV2(graph, {
                  from: { kind: 'place', ref: from },
                  to: { kind: 'place', ref: to },
                  profile: c.profile,
                  closed,
                });
                const index = graph.placeIndex(to);
                return found.kind === 'route' && index !== undefined ? [index] : [];
              }),
            ),
        );
        expect(reach).toEqual(routed);
        // And the other way about: the places that have a route TO each of them.
        const back = wayfindingReachV2(graph, {
          from: refs,
          profile: c.profile,
          closed,
          towards: true,
          doors: wayfindingDoorsV2(graph) ?? undefined,
        });
        const indexes = refs.map((ref) => graph.placeIndex(ref));
        expect(back).toEqual(
          indexes.map(
            (to) =>
              new Set(
                indexes.filter(
                  (from, n) =>
                    from !== undefined && to !== undefined && routed[n]?.has(to) === true,
                ),
              ),
          ),
        );
      }),
      { numRuns: 1000 },
    );
  });

  it('takes several starts for one, and finds the largest group of places that reach each other', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const graph = buildWayfindingGraphV2(checkedForTest(mapFor(c)));
        const closed = {
          paths: c.closedPaths.map((n) => `p${n}`),
          connectors: c.closedConnectors.map((n) => `c${n}`),
        };
        const asked = { profile: c.profile, closed };
        const refs = graph.places.map(({ ref }) => ref);
        for (const towards of [false, true]) {
          const each = wayfindingReachV2(graph, { ...asked, from: refs, towards });
          const all = wayfindingReachV2(graph, { ...asked, from: [refs], towards });
          expect(all).toEqual([new Set(each.flatMap((places) => [...places]))]);
        }
        const reach = wayfindingReachV2(graph, { ...asked, from: refs });
        const groups = refs.map((_, one) =>
          refs.filter((_ref, other) => reach[one]?.has(other) && reach[other]?.has(one)),
        );
        const most = Math.max(...groups.map((group) => group.length));
        const largest = new Set(groups.flatMap((group) => (group.length === most ? group : [])));
        const found = wayfindingLargestGroupV2(graph, { ...asked, counts: () => true });
        expect(new Set(found)).toEqual(largest);
        expect(found).toHaveLength(largest.size);
        const none = { ...asked, counts: () => false };
        expect(wayfindingLargestGroupV2(graph, none)).toEqual([]);
      }),
      { numRuns: 500 },
    );
  });

  it('looks for no door again when it is given them, and takes those of its own graph alone', () => {
    const map = checkedForTest(hall());
    const [graph, other] = [buildWayfindingGraphV2(map), buildWayfindingGraphV2(map)];
    const doors = wayfindingDoorsV2(graph)!;
    const way = (given: typeof doors) =>
      wayfindingWaysFromV2(graph, {
        from: { kind: 'place', ref: 'front' },
        profile: { kind: 'walk' },
        doors: given,
      })({ kind: 'place', ref: 'pool' }).kind;
    expect(way(doors)).toBe('route');
    const last = graph.placeIndex('pool');
    const shut = doors.paths.map((near, index) => (index === last ? [] : near));
    expect(way({ ...doors, paths: shut })).toBe('none');
    expect(() => way(wayfindingDoorsV2(other)!)).toThrow(/doors are those of another graph/);
  });

  it('finds the largest group among many places at corners and midway, on walks one way or both', () => {
    const corner = (n: number): [number, number] => [
      100 * Math.cos((n * Math.PI) / 3),
      100 * Math.sin((n * Math.PI) / 3),
    ];
    const walks = fc.uniqueArray(
      fc.record({
        from: fc.nat({ max: 5 }),
        to: fc.nat({ max: 5 }),
        oneway: fc.constantFrom('no' as const, 'all' as const),
        // Where along it places stand: at an end, or midway, two of them perhaps on one spot.
        places: fc.array(fc.constantFrom(0, 0.3, 0.6, 1), { maxLength: 3 }),
      }),
      {
        minLength: 3,
        maxLength: 9,
        selector: ({ from, to }) => `${String(Math.min(from, to))}-${String(Math.max(from, to))}`,
      },
    );
    let several = 0;
    fc.assert(
      fc.property(walks, (drawn) => {
        const kept = drawn.filter(({ from, to }) => from !== to);
        const along = ({ from, to }: (typeof kept)[number], at: number): [number, number] => {
          const [[x, y], [east, north]] = [corner(from), corner(to)];
          return [x + (east - x) * at, y + (north - y) * at];
        };
        fc.pre(kept.some(({ places }) => places.length > 0));
        const map = mapV2({
          levels: [levelV2('g', 0, box(-150, -150, 150, 150))],
          paths: kept.map((walk, n) =>
            pathV2('g', [along(walk, 0), along(walk, 1)], { ref: `w${n}`, oneway: walk.oneway }),
          ),
          places: kept.flatMap((walk, n) =>
            walk.places.map((at, m) => placeV2(`s${n}-${m}`, 'g', 'shop', 'Shop', along(walk, at))),
          ),
        });
        const graph = buildWayfindingGraphV2(checkedForTest(map));
        const refs = graph.places.map(({ ref }) => ref);
        const asked = { profile: { kind: 'walk' as const } };
        const reach = wayfindingReachV2(graph, { ...asked, from: refs });
        const groups = refs.map((_, one) =>
          refs.filter((_ref, other) => reach[one]?.has(other) && reach[other]?.has(one)),
        );
        const most = Math.max(0, ...groups.map((group) => group.length));
        const largest = new Set(groups.flatMap((group) => (group.length === most ? group : [])));
        const found = wayfindingLargestGroupV2(graph, { ...asked, counts: () => true });
        expect(new Set(found)).toEqual(largest);
        expect(found).toHaveLength(largest.size);
        if (most > 1 && most < refs.length) several += 1;
      }),
      { numRuns: 500 },
    );
    expect(several).toBeGreaterThan(100);
  });

  it('gives from one walk a way as quick as its own search, or the same reason, to every end', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const graph = buildWayfindingGraphV2(checkedForTest(mapFor(c)));
        const closed = {
          paths: c.closedPaths.map((n) => `p${n}`),
          connectors: c.closedConnectors.map((n) => `c${n}`),
        };
        const asked = { profile: c.profile, audience: c.audience, closed };
        const [start, finish] = [
          requestEnd(c, c.start, 'start'),
          requestEnd(c, c.finish, 'finish'),
        ];
        // The two ends, a place there is not, and a point on every path, asked twice of one walk.
        const ends: WayfindingEndV2[] = [
          finish,
          start,
          { kind: 'place', ref: 'nowhere' },
          ...c.levels.flatMap((paths, level) =>
            paths.map((_, path) =>
              requestEnd(c, { ...c.finish, level, path, asPlace: false, unknown: false }, 'finish'),
            ),
          ),
        ];
        for (const from of [start, finish]) {
          const wayTo = wayfindingWaysFromV2(graph, { ...asked, from });
          // With the doors already found the ways are the same, but for how far the next path is.
          const known = wayfindingWaysFromV2(graph, {
            ...asked,
            from,
            doors: wayfindingDoorsV2(graph) ?? undefined,
          });
          for (const to of ends) {
            const [way, own] = [known(to), wayTo(to)];
            if (way.kind === 'route' && own.kind === 'route') {
              expect(way.route()).toEqual(own.route());
            } else expect({ ...way, nearestPathM: null }).toEqual({ ...own, nearestPathM: null });
          }
          for (const to of [...ends, ...ends]) {
            const [way, own] = [wayTo(to), findWayfindingRouteV2(graph, { ...asked, from, to })];
            if (way.kind === 'none' || own.kind === 'none') {
              expect(way).toEqual(own);
              continue;
            }
            const found = way.route();
            for (const timeS of [way.timeS, found.timeS]) {
              expect(Math.abs(timeS - own.timeS)).toBeLessThan(2 * WAYFINDING_V2_COSTS.tieS);
            }
            expect(way.start.offPathM).toBe(own.start.offPathM);
            expect([found.start, found.end]).toEqual([own.start, own.end]);
            const refs = found.legs.flatMap(({ pieces }) => pieces.map(({ ref }) => ref));
            expect(refs.filter((ref) => closed.paths.includes(ref ?? ''))).toEqual([]);
            const taken = found.changes.map(({ ref }) => ref);
            expect(taken).toHaveLength(own.changes.length);
            expect(taken.filter((ref) => closed.connectors.includes(ref))).toEqual([]);
          }
        }
      }),
      { numRuns: 1000 },
    );
  }, 30_000);

  it('gives the same route whatever order the layers list their features in', () => {
    fc.assert(
      fc.property(caseArb, fc.boolean(), (c, reverseConnectors) => {
        const map = mapFor(c);
        // The paths and the connectors reversed: closures and onPath follow their features.
        const count = map.paths.features.length;
        const shuffled: WayfindingMapV2 = {
          ...map,
          paths: { ...map.paths, features: [...map.paths.features].reverse() },
          connectors: reverseConnectors
            ? { ...map.connectors, features: [...map.connectors.features].reverse() }
            : map.connectors,
          levels: { ...map.levels, features: [...map.levels.features].reverse() },
        };
        const ask = (onPath: number | null) => ({
          from: { ...requestEnd(c, c.start, 'start'), ...(c.start.asPlace ? {} : { onPath }) },
          to: requestEnd(c, c.finish, 'finish'),
          profile: c.profile,
          closed: { paths: c.closedPaths.map((n) => `p${n}`) },
          audience: c.audience,
        });
        const onPath = c.start.onPath;
        const moved =
          onPath !== null && onPath >= 0 && onPath < count ? count - 1 - onPath : onPath;
        const a = findWayfindingRouteV2(buildWayfindingGraphV2(checkedForTest(map)), ask(onPath));
        const b = findWayfindingRouteV2(
          buildWayfindingGraphV2(checkedForTest(shuffled)),
          ask(moved),
        );
        const shape = (result: WayfindingRouteResultV2) =>
          result.kind === 'none'
            ? result
            : {
                time: Math.round(result.timeS * 1e6),
                refs: result.legs.map((leg) => leg.pieces.map((piece) => piece.ref)),
                changes: result.changes.map((change) => change.ref),
              };
        expect(shape(b)).toEqual(shape(a));
      }),
      { numRuns: 200 },
    );
  });
});
