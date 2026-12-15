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
  WAYFINDING_V2_COSTS,
  type WayfindingEndV2,
  type WayfindingProfileV2,
  type WayfindingRouteResultV2,
  type WayfindingRouteV2,
} from './wayfinding-route-v2.ts';
import {
  box,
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
// The generator draws maps of one to three levels, each with the same three to five junctions
// on a circle of radius 100 m (so every level repeats the others' coordinates: duplicate
// geometry that must never join two levels), and one to six paths per level between them, each
// of three or four segments: out from a junction, along a line pushed aside by an amount of its
// own (path k of a level by 4 m times k - 4), and back, so two paths between the same junctions
// keep apart. Each path has its own modes, step_free, oneway (of the kinds its modes allow),
// clearance and audience. Connectors (lifts over two or three levels, stairs, escalators, ramps
// for walking, vehicles or both, travelators) join junctions of different levels, with any
// direction, step_free, clearance and audience. The request draws a profile (a vehicle of one of
// three heights), closures and an audience, and its two ends: a point on a path (at a junction,
// or part of the way along) or beside it (up to 8 m off), given as a place or as a position.
//
// Chords of a circle cross, so some drawn maps have paths crossing without a junction, which
// the checker refuses (wayfinding-checked.ts, item 5). Neither the route finder nor the
// reference joins paths there, so those maps only make the test harder.
//
// The reference is written for this test alone: the rules of whom a path or connector admits
// are read from the contract again, ends are put on paths by its own search over every segment
// in the fixture's metres, and the route is a plain Dijkstra over an explicitly built list of
// directed edges in which each end is a real node that splits its path.

const JUNCTION_RADIUS_M = 100;
const HEIGHTS = [null, 2.2, 2.6, 3.5] as const;
const VEHICLE_HEIGHTS = [2, 2.4, 3] as const;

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
  readonly kind: Exclude<WayfindingConnectorKind, 'entrance'>;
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
}

interface Case {
  readonly junctions: number;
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

/** True one time in five: a hidden feature. */
const rarely = fc.integer({ min: 0, max: 4 }).map((n) => n === 0);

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
    levelCount: fc.integer({ min: 1, max: 3 }),
  })
  .chain(({ junctions, levelCount }) => {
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
        kind: weighted<GenConnector['kind']>(
          ['lift', 2],
          ['stairs', 1],
          ['escalator', 1],
          ['ramp', 2],
          ['travelator', 1],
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
        modes: connector.kind === 'ramp' ? vehicleModes : 'walk',
      }));
    const endArb: fc.Arbitrary<GenEnd> = fc.record({
      level: fc.nat({ max: levelCount - 1 }),
      path: fc.nat({ max: 5 }),
      fraction: fc.oneof(
        fc.constant(0),
        fc.constant(1),
        fc.double({ min: 0.02, max: 0.98, noNaN: true }),
      ),
      offsetM: fc.oneof(fc.constant(0), fc.double({ min: -8, max: 8, noNaN: true })),
      asPlace: fc.boolean(),
    });
    return fc.record({
      junctions: fc.constant(junctions),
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
      closedConnectors: fc.array(fc.nat({ max: 4 }), { maxLength: 1 }),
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
  const inner = Array.from({ length: path.bends }, (_, i): Metres => {
    const f = (i + 1) / (path.bends + 1);
    return [a[0] + f * (b[0] - a[0]) + nx * aside, a[1] + f * (b[1] - a[1]) + ny * aside];
  });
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

/** The connectors as the map has them: each on the levels where its junction is a path end. */
function usableConnectors(
  c: Case,
): { index: number; levels: [number, number][]; gen: GenConnector }[] {
  return c.connectors
    .flatMap((gen) => {
      const levels = gen.at.flatMap((choice, level): [number, number][] => {
        const ends = [...pathEnds(c, level)].sort((a, b) => a - b);
        const junction = choice === null ? undefined : ends[choice % ends.length];
        return junction === undefined ? [] : [[level, junction]];
      });
      const kept = gen.kind === 'lift' ? levels : levels.slice(0, 2);
      return kept.length >= 2 ? [{ index: 0, levels: kept, gen }] : [];
    })
    .map((entry, index) => ({ ...entry, index }));
}

function mapFor(c: Case): WayfindingMapV2 {
  const start = endXy(c, c.start);
  const finish = endXy(c, c.finish);
  return mapV2({
    levels: c.levels.map((_, level) => levelV2(levelRef(level), level, box(-150, -150, 150, 150))),
    places: [
      placeV2('start', levelRef(start.level), 'gate', 'Start', start.xy),
      placeV2('finish', levelRef(finish.level), 'dock', 'Finish', finish.xy),
    ],
    paths: flatPaths(c).map(({ level, k, path }, n) =>
      pathV2(levelRef(level), pathXy(c, path, k), {
        ref: `p${n}`,
        modes: path.modes,
        step_free: path.stepFree,
        oneway: path.oneway,
        max_height_m: path.height,
        audience: path.hidden ? 'hidden' : 'public',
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
  if (end.asPlace) return { kind: 'place', ref: name };
  const { level, xy } = endXy(c, end);
  const [lon, lat] = at(...xy);
  return { kind: 'position', level: levelRef(level), lon, lat };
}

// ---------------------------------------------------------------------------------------------
// The reference.

const metres = (point: Readonly<WayfindingCoordinate>) => ({
  x: (point[0] - 135) * METRES_PER_LON,
  y: (point[1] + 30) * METRES_PER_LAT,
});

/** The contract's rules again (wayfinding-v2.ts), for one path in its drawn direction. */
function referencePathOpen(c: Case, path: WayfindingPathV2, n: number): boolean {
  const p = path.properties;
  if (c.closedPaths.includes(n)) return false;
  if (c.audience === 'public' && p.audience === 'hidden') return false;
  if (c.profile.kind === 'vehicle') {
    if (p.modes === 'walk') return false;
    return p.max_height_m === null || p.max_height_m >= c.profile.heightM;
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
  connector: WayfindingConnectorV2,
  n: number,
  i: number,
  j: number,
): boolean {
  const p = connector.properties;
  if (p.direction === 'forward' && j < i) return false;
  if (p.direction === 'backward' && j > i) return false;
  if (c.closedConnectors.includes(n)) return false;
  if (c.audience === 'public' && p.audience === 'hidden') return false;
  if (c.profile.kind === 'vehicle') {
    if (p.modes === 'walk') return false;
    return p.max_height_m === null || p.max_height_m >= c.profile.heightM;
  }
  if (p.modes === 'vehicle') return false;
  return c.profile.kind === 'walk' || p.step_free;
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

interface ReferenceSnap {
  readonly path: number;
  readonly alongM: number;
  readonly distance: number;
}

/**
 * The nearest point of any open path of `level` to `xy`, within `limitM`. Null when there is
 * none, or (`ambiguous`) when another point a different place on the paths is as near to within
 * a centimetre, or the nearest is a centimetre from the limit: the case is then not compared.
 */
function referenceSnap(
  c: Case,
  map: WayfindingMapV2,
  level: string,
  here: { x: number; y: number },
  limitM: number,
): ReferenceSnap | null | 'ambiguous' {
  const hits: (ReferenceSnap & { x: number; y: number })[] = [];
  map.paths.features.forEach((path, n) => {
    if (path.properties.level !== level || !referencePathOpen(c, path, n)) return;
    const points = path.geometry.coordinates.map(metres);
    let before = 0;
    for (let i = 0; i + 1 < points.length; i += 1) {
      const [a, b] = [points[i], points[i + 1]];
      if (a === undefined || b === undefined) continue;
      const step = Math.hypot(b.x - a.x, b.y - a.y);
      const t = Math.min(
        1,
        Math.max(0, ((here.x - a.x) * (b.x - a.x) + (here.y - a.y) * (b.y - a.y)) / step ** 2),
      );
      const [x, y] = [a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)];
      hits.push({
        path: n,
        alongM: before + t * step,
        distance: Math.hypot(here.x - x, here.y - y),
        x,
        y,
      });
      before += step;
    }
  });
  hits.sort((a, b) => a.distance - b.distance);
  const [best] = hits;
  if (best === undefined) return null;
  if (Math.abs(best.distance - limitM) < 0.01) return 'ambiguous';
  if (best.distance > limitM) return null;
  const rival = hits.find(
    (hit) =>
      hit.distance - best.distance < 0.01 && Math.hypot(hit.x - best.x, hit.y - best.y) > 0.01,
  );
  return rival === undefined ? best : 'ambiguous';
}

/** The quickest time from one end to the other by the reference, or why there is none. */
function referenceSeconds(
  c: Case,
  map: WayfindingMapV2,
): number | 'off_map' | 'no_route' | 'ambiguous' {
  const pace =
    c.profile.kind === 'vehicle' ? WAYFINDING_V2_COSTS.vehicleMps : WAYFINDING_V2_COSTS.walkMps;
  const snaps: ReferenceSnap[] = [];
  for (const [end, name] of [
    [c.start, 'start'],
    [c.finish, 'finish'],
  ] as const) {
    const place = map.places.features.find((feature) => feature.properties.ref === name);
    if (place === undefined) throw new Error('unreachable');
    const snap = referenceSnap(
      c,
      map,
      place.properties.level,
      metres(place.geometry.coordinates),
      end.asPlace ? 50 : 30,
    );
    if (snap === 'ambiguous') return 'ambiguous';
    if (snap === null) return end.asPlace ? 'no_route' : 'off_map';
    snaps.push(snap);
  }
  const [start, finish] = snaps;
  if (start === undefined || finish === undefined) throw new Error('unreachable');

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
        { node: 0, snap: start },
        { node: 1, snap: finish },
      ]
        .filter(({ snap }) => snap.path === n)
        .map(({ node, snap }) => ({ node, alongM: snap.alongM }))
        .sort((a, b) => a.alongM - b.alongM),
      { node: id(nodeKey(path.properties.level, last)), alongM: length },
    ];
    for (let i = 0; i + 1 < chain.length; i += 1) {
      const [a, b] = [chain[i], chain[i + 1]];
      if (a === undefined || b === undefined) continue;
      const seconds = (b.alongM - a.alongM) / pace;
      edges.push({ from: a.node, to: b.node, seconds });
      // An end exactly on a junction IS the junction: it may leave by any path there, even
      // against a one-way path it was put on.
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
        if (i === j || !referenceConnectorOpen(c, connector, n, i, j)) return;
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
      if (!done[n] && value < Infinity && (next === -1 || value < (best[next] ?? Infinity)))
        next = n;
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
  return answer === Infinity ? 'no_route' : answer;
}

// ---------------------------------------------------------------------------------------------
// What a route may do, checked step by step against the document.

function expectRouteKeepsTheRules(c: Case, map: WayfindingMapV2, route: WayfindingRouteV2): void {
  expect(route.legs).toHaveLength(route.changes.length + 1);
  for (const [n, leg] of route.legs.entries()) {
    for (const piece of leg.pieces) {
      const path = map.paths.features[piece.path];
      if (path === undefined) throw new Error(`no path ${piece.path}`);
      expect(path.properties.level, 'a piece lies on its leg’s level').toBe(leg.level.ref);
      expect(referencePathOpen(c, path, piece.path), `path ${piece.path} is open`).toBe(true);
      if (!piece.forward && piece.lengthM > 0) {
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
    expect(referenceConnectorOpen(c, connector, change.connector, i, j)).toBe(true);
  }
  if (c.profile.kind === 'vehicle' && route.lowestClearanceM !== null) {
    expect(route.lowestClearanceM).toBeGreaterThanOrEqual(c.profile.heightM);
  }
  // Each leg's line is as long as its pieces, and the pieces follow one another.
  for (const leg of route.legs) {
    const line = leg.coordinates.map(metres);
    const drawn = line
      .slice(1)
      .reduce((sum, b, i) => sum + Math.hypot(b.x - (line[i]?.x ?? 0), b.y - (line[i]?.y ?? 0)), 0);
    expect(Math.abs(drawn - leg.lengthM)).toBeLessThan(0.05);
  }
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
        expect(WayfindingMapV2Schema.safeParse(mapFor(c)).success).toBe(true);
      }),
    );
  });

  it('finds a route exactly when the reference does, as quick, and keeping every rule', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const map = mapFor(c);
        const expected = referenceSeconds(c, map);
        fc.pre(expected !== 'ambiguous');
        const result = run(c, map);
        if (typeof expected === 'number') {
          if (result.kind !== 'route') throw new Error(`expected a route, got ${result.reason}`);
          expect(Math.abs(result.timeS - expected)).toBeLessThan(0.01);
          expectRouteKeepsTheRules(c, map, result);
        } else {
          expect(result).toMatchObject({ kind: 'none', reason: expected });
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
          start: { ...drawn.start, asPlace: true },
          finish: { ...drawn.finish, asPlace: true },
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
});
