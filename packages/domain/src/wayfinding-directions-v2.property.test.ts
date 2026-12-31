import fc from 'fast-check';
import { chai, describe, expect, it } from 'vitest';
import type {
  WayfindingCoordinate,
  WayfindingMapV2,
  WayfindingModes,
  WayfindingPathV2,
  WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import { buildWayfindingGraphV2, type WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import {
  findWayfindingRouteV2,
  type WayfindingEndV2,
  type WayfindingProfileV2,
  type WayfindingRouteEndInfoV2,
  type WayfindingRouteRequestV2,
  type WayfindingRouteV2,
} from './wayfinding-route-v2.ts';
import {
  describeWayfindingRouteV2,
  WAYFINDING_V2_STEP_KINDS,
  type WayfindingStepV2,
} from './wayfinding-directions-v2.ts';
import {
  areaV2,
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
import { at } from './wayfinding.test-support.ts';

// Properties that hold the geometry of directions honest. Every run draws a fresh seed (D11); a
// failure prints the seed and the shrunk map, which is then committed as a plain example test
// with its fix in wayfinding-directions-v2.test.ts, never as a seed.
//
// The maps are moved to the equator before anything is compared. There a degree of longitude
// is as long as a degree of latitude, so a quarter turn of the map is exact in degrees
// ((lon, lat) about (135, 0) to (135 - lat, lon - 135)) and the turned map keeps the 7 decimals
// the format holds: no coordinate is rounded differently, so no case moves across a threshold by
// rounding. A mirror (lon to 270 - lon) and a half turn are exact anywhere. An arbitrary angle
// is not tried: it would round every coordinate to the centimetre the format keeps, and a case
// within that of a threshold could fairly change.
//
// The generator draws one or two levels of an invented building. Each level has three to six
// junctions (anywhere in 160 m by 160 m, to the decimetre), paths from each to the next with
// up to two bends, and up to four more paths between any two with one to three bends, now and
// then a wobble of a few centimetres or a jog of a metre, and now and then leaving its junction
// within 40 degrees of the way to another junction (a fork); paths for walking or for both, some
// hidden. Places of kinds worth naming and not, some hidden, some within a few metres of a
// junction (landmarks), and a lift between the levels. The route is between two places or
// positions, on foot, step-free or by car, for the public or the organisation.

const ROUND = 1e7;
const round7 = (value: number) => Math.round(value * ROUND) / ROUND + 0;

type Move = (point: Readonly<WayfindingCoordinate>) => WayfindingCoordinate;
/** From the fixture's latitude, -30, to the equator. */
const toEquator: Move = ([lon, lat]) => [lon, round7(lat + 30)];
const mirror: Move = ([lon, lat]) => [round7(270 - lon), lat];
const quarterTurn: Move = ([lon, lat]) => [round7(135 - lat), round7(lon - 135)];
const turns =
  (count: number): Move =>
  (point) => {
    let moved: WayfindingCoordinate = [point[0], point[1]];
    for (let n = 0; n < count; n += 1) moved = quarterTurn(moved);
    return moved;
  };

/** Every coordinate of a geometry's nested arrays moved. */
function moveCoordinates(value: unknown, move: Move): unknown {
  if (!Array.isArray(value)) return value;
  if (typeof value[0] === 'number') return move(value as unknown as WayfindingCoordinate);
  return value.map((inner) => moveCoordinates(inner, move));
}

function moveMap(map: WayfindingMapV2, move: Move): WayfindingMapV2 {
  const copy = structuredClone(map);
  for (const layer of [
    copy.levels,
    copy.buildings,
    copy.areas,
    copy.places,
    copy.paths,
    copy.connectors,
  ]) {
    for (const feature of layer.features) {
      const geometry = feature.geometry as { coordinates: unknown };
      geometry.coordinates = moveCoordinates(geometry.coordinates, move);
    }
  }
  return copy;
}

function moveEnd(end: WayfindingEndV2, move: Move): WayfindingEndV2 {
  if (end.kind === 'place') return end;
  const [lon, lat] = move([end.lon, end.lat]);
  return { ...end, lon, lat };
}

const metres = fc.integer({ min: -800, max: 800 }).map((dm) => dm / 10);
const point: fc.Arbitrary<Metres> = fc.tuple(metres, metres);

interface GenPath {
  readonly from: number;
  readonly to: number;
  readonly bends: readonly Metres[];
  readonly modes: WayfindingModes;
  readonly hidden: boolean;
  /** 0: none; 1: a wobble of a few centimetres in the middle of the first segment; 2: a jog of a metre. */
  readonly noise: 0 | 1 | 2;
  /**
   * A fork: the path leaves its junction 10 m toward junction `toward`, turned by `angleDeg`,
   * so that it leaves close to a path that goes there.
   */
  readonly fork: { readonly toward: number; readonly angleDeg: number } | null;
}

interface GenPlace {
  /** Where it is: from junction `near` when that is not null, else from the map's centre. */
  readonly at: Metres;
  readonly near: number | null;
  readonly kind: WayfindingPlaceKindV2;
  readonly hidden: boolean;
}

interface GenLevel {
  readonly junctions: readonly Metres[];
  readonly paths: readonly GenPath[];
  readonly places: readonly GenPlace[];
}

interface GenEnd {
  readonly level: number;
  readonly place: number | null;
  readonly at: Metres;
}

interface Case {
  readonly levels: readonly GenLevel[];
  readonly lift: readonly [number, number];
  readonly from: GenEnd;
  readonly to: GenEnd;
  readonly profile: WayfindingProfileV2;
  readonly audience: 'public' | 'all';
}

const genPath = (junctions: number, from: number, to: number, minBends: number) =>
  fc.record({
    from: fc.constant(from),
    to: fc.constant(to),
    bends: fc.array(point, { minLength: minBends, maxLength: minBends + 2 }),
    modes: fc.constantFrom<WayfindingModes>('walk', 'both'),
    hidden: fc.integer({ min: 0, max: 5 }).map((n) => n === 0 && junctions > 0 && minBends > 0),
    noise: fc.constantFrom<0 | 1 | 2>(0, 0, 1, 2),
    fork:
      minBends > 0
        ? fc.option(
            fc.record({
              toward: fc.nat({ max: Math.max(0, junctions - 1) }),
              angleDeg: fc.integer({ min: -40, max: 40 }),
            }),
            { freq: 2 },
          )
        : fc.constant(null),
  });

const genLevel: fc.Arbitrary<GenLevel> = fc
  .uniqueArray(point, {
    minLength: 3,
    maxLength: 6,
    selector: ([e, n]) => `${String(e)},${String(n)}`,
  })
  .chain((junctions) => {
    const count = junctions.length;
    const chain = junctions.slice(1).map((_, n) => genPath(0, n, n + 1, 0));
    const extra = fc.array(
      fc
        .tuple(fc.nat({ max: count - 1 }), fc.nat({ max: count - 2 }))
        .chain(([a, b]) => genPath(count, a, b >= a ? b + 1 : b, 1)),
      { maxLength: 4 },
    );
    const places = fc.array(
      fc.record({
        at: fc.oneof(
          point,
          fc
            .tuple(fc.integer({ min: -80, max: 80 }), fc.integer({ min: -80, max: 80 }))
            .map(([e, n]): Metres => [e / 10, n / 10]),
        ),
        near: fc.option(fc.nat({ max: count - 1 })),
        kind: fc.constantFrom<WayfindingPlaceKindV2>(
          'room',
          'information',
          'toilet',
          'shop',
          'cafe',
          'office',
        ),
        hidden: fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
      }),
      { minLength: 2, maxLength: 6 },
    );
    return fc.record({
      junctions: fc.constant(junctions),
      paths: fc.tuple(fc.tuple(...chain), extra).map(([a, b]) => [...a, ...b]),
      places,
    });
  });

const genEnd = (levels: number): fc.Arbitrary<GenEnd> =>
  fc.record({
    level: fc.nat({ max: levels - 1 }),
    place: fc.option(fc.nat({ max: 5 }), { freq: 3 }),
    at: point,
  });

const caseArb: fc.Arbitrary<Case> = fc
  .array(genLevel, { minLength: 1, maxLength: 2 })
  .chain((levels) =>
    fc.record({
      levels: fc.constant(levels),
      lift: fc.tuple(fc.nat({ max: 5 }), fc.nat({ max: 5 })),
      from: genEnd(levels.length),
      to: genEnd(levels.length),
      profile: fc.constantFrom<WayfindingProfileV2>(
        { kind: 'walk' },
        { kind: 'step_free' },
        { kind: 'vehicle', heightM: 2 },
      ),
      audience: fc.constantFrom<'public' | 'all'>('public', 'public', 'all'),
    }),
  );

const levelRef = (level: number) => `l${String(level)}`;

/** The points of a path: its junctions, its bends, and its noise in the first segment. */
function pathPoints(level: GenLevel, path: GenPath): Metres[] {
  const start = level.junctions[path.from] ?? [0, 0];
  const end = level.junctions[path.to] ?? [0, 0];
  const round = (value: number) => Math.round(value * 100) / 100;
  const toward = path.fork === null ? undefined : level.junctions[path.fork.toward];
  const forked: Metres | null =
    path.fork === null || toward === undefined || (toward[0] === start[0] && toward[1] === start[1])
      ? null
      : (() => {
          const angle =
            Math.atan2(toward[1] - start[1], toward[0] - start[0]) +
            (path.fork.angleDeg * Math.PI) / 180;
          return [round(start[0] + 10 * Math.cos(angle)), round(start[1] + 10 * Math.sin(angle))];
        })();
  const next = forked ?? path.bends[0] ?? end;
  const points: Metres[] = [start];
  const along = (t: number, side: number): Metres => {
    const [dx, dy] = [next[0] - start[0], next[1] - start[1]];
    const length = Math.hypot(dx, dy) || 1;
    return [
      round(start[0] + t * dx - (side * dy) / length),
      round(start[1] + t * dy + (side * dx) / length),
    ];
  };
  if (path.noise === 1) points.push(along(0.5, 0.05));
  if (path.noise === 2) points.push(along(0.4, 0), along(0.4, 1), along(0.42, 1), along(0.42, 0));
  if (forked !== null) points.push(forked);
  points.push(...path.bends, end);
  // No two points in a row the same, and none of no length: the drawing must stay a path.
  return points.filter(
    (p, n) => n === 0 || p[0] !== points[n - 1]?.[0] || p[1] !== points[n - 1]?.[1],
  );
}

function placeAt(level: GenLevel, place: GenPlace): Metres {
  const junction = place.near === null ? undefined : level.junctions[place.near];
  if (junction === undefined) return place.at;
  const round = (value: number) => Math.round(value * 10) / 10;
  return [round(junction[0] + place.at[0] / 10), round(junction[1] + place.at[1] / 10)];
}

function mapFor(c: Case): WayfindingMapV2 {
  const area = box(-120, -120, 120, 120);
  const places = c.levels.flatMap((level, l) =>
    level.places.map((p, n) =>
      placeV2(
        `p${String(l)}-${String(n)}`,
        levelRef(l),
        p.kind,
        p.hidden ? `Hidden ${String(l)}.${String(n)}` : `Place ${String(l)}.${String(n)}`,
        placeAt(level, p),
        { audience: p.hidden ? 'hidden' : 'public' },
      ),
    ),
  );
  const paths: WayfindingPathV2[] = c.levels.flatMap((level, l) =>
    level.paths.map((path, n) =>
      pathV2(levelRef(l), pathPoints(level, path), {
        ref: `w${String(l)}-${String(n)}`,
        name: n % 3 === 0 ? `Way ${String(l)}.${String(n)}` : null,
        modes: path.modes,
        audience: path.hidden ? 'hidden' : 'public',
      }),
    ),
  );
  const lift = (l: number) => {
    const level = c.levels[l];
    const junction = level?.junctions[(c.lift[l] ?? 0) % level.junctions.length];
    return junction ?? [0, 0];
  };
  const map = mapV2({
    levels: c.levels.map((_, l) =>
      levelV2(levelRef(l), l, area, { building: 'b', name: `Floor ${String(l)}` }),
    ),
    buildings: [buildingV2('b', area, 'Test Building')],
    places,
    paths,
    connectors:
      c.levels.length === 2
        ? [
            connectorV2(
              'lift',
              'lift',
              [
                [levelRef(0), lift(0)],
                [levelRef(1), lift(1)],
              ],
              { name: 'The Lift' },
            ),
          ]
        : [],
  });
  return moveMap(map, toEquator);
}

function endFor(c: Case, end: GenEnd): WayfindingEndV2 {
  const level = c.levels[end.level];
  if (end.place !== null && level !== undefined && level.places.length > 0) {
    return {
      kind: 'place',
      ref: `p${String(end.level)}-${String(end.place % level.places.length)}`,
    };
  }
  const [lon, lat] = toEquator(at(...end.at));
  return { kind: 'position', level: levelRef(end.level), lon, lat, accuracyM: 25 };
}

function requestFor(c: Case): WayfindingRouteRequestV2 {
  return { from: endFor(c, c.from), to: endFor(c, c.to), profile: c.profile, audience: c.audience };
}

const graphOf = (map: WayfindingMapV2): WayfindingGraphV2 =>
  buildWayfindingGraphV2(checkedForTest(map));

function directions(
  map: WayfindingMapV2,
  request: WayfindingRouteRequestV2,
): {
  graph: WayfindingGraphV2;
  route: WayfindingRouteV2;
  steps: readonly WayfindingStepV2[];
} | null {
  const graph = graphOf(map);
  const route = findWayfindingRouteV2(graph, request);
  if (route.kind !== 'route') return null;
  return { graph, route, steps: describeWayfindingRouteV2(route, graph) };
}

/** What a step says, without where it is. */
const said = (step: WayfindingStepV2) => ({
  kind: step.kind,
  text: step.text,
  turn: step.turn,
  side: step.side,
  saidM: step.saidM,
  names: step.names,
  level: step.level.ref,
  toLevel: step.toLevel?.ref ?? null,
  leg: step.leg,
  change: step.change,
  offPathSaid: step.offPathM !== null,
  clearanceM: step.clearanceM,
  exit: step.exit,
  needsMap: step.needsMap,
  parts: step.parts,
});

/**
 * Where a step is and how far it goes may differ by float noise between a map and its moved
 * copy, and by up to a centimetre where the route finder puts an end on a junction within its
 * `nodeSnapM` in one and not the other; what a step says may not differ at all.
 */
const CENTIMETRE_M = 0.01;
const CENTIMETRE_DEG = 1e-7;

function expectSameGeometry(
  a: readonly WayfindingStepV2[],
  b: readonly WayfindingStepV2[],
  move: Move,
): void {
  a.forEach((step, n) => {
    const other = b[n];
    expect(Math.abs((other?.distanceM ?? Infinity) - step.distanceM)).toBeLessThan(CENTIMETRE_M);
    const [lon, lat] = move(step.point);
    expect(Math.abs((other?.point[0] ?? Infinity) - lon)).toBeLessThan(CENTIMETRE_DEG);
    expect(Math.abs((other?.point[1] ?? Infinity) - lat)).toBeLessThan(CENTIMETRE_DEG);
  });
}

const swapSides = (text: string) =>
  text.replace(/\b(left|right)\b/g, (word) => (word === 'left' ? 'right' : 'left'));
const SWAPPED: Record<string, string> = {
  slight_left: 'slight_right',
  left: 'right',
  sharp_left: 'sharp_right',
  keep_left: 'keep_right',
};
for (const [a, b] of Object.entries(SWAPPED)) SWAPPED[b] = a;
const swapTurn = (turn: string | null) => (turn === null ? null : (SWAPPED[turn] ?? turn));
const swapSide = (side: string | null) =>
  side === 'left' ? 'right' : side === 'right' ? 'left' : side;

describe('describeWayfindingRouteV2: properties', () => {
  it('self-check: the generator draws maps the route finder routes on, with turns and changes', () => {
    let routes = 0;
    let turnSteps = 0;
    let changes = 0;
    fc.assert(
      fc.property(caseArb, (c) => {
        const found = directions(mapFor(c), requestFor(c));
        if (found === null) return;
        routes += 1;
        turnSteps += found.steps.filter((step) => step.kind === 'turn').length;
        changes += found.route.changes.length;
      }),
      { numRuns: 300 },
    );
    expect(routes).toBeGreaterThan(100);
    expect(turnSteps).toBeGreaterThan(100);
    expect(changes).toBeGreaterThan(10);
  });

  it('covers the route: distances add up, every point is on it, the same route gives the same steps', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const found = directions(mapFor(c), requestFor(c));
        if (found === null) return;
        const { route, steps, graph } = found;
        const total = steps.reduce((sum, step) => sum + step.distanceM, 0);
        expect(total).toBeCloseTo(route.lengthM, 6);
        const onRoute = new Set(
          route.legs.flatMap((leg) => leg.coordinates.map((p) => p.join(','))),
        );
        for (const step of steps) {
          expect(onRoute.has(step.point.join(','))).toBe(true);
          expect(step.line[0]).toEqual(step.point);
          expect(step.distanceM).toBeGreaterThanOrEqual(0);
          expect(WAYFINDING_V2_STEP_KINDS).toContain(step.kind);
          // Every name is in the sentence, in order; what is left is our own words.
          let rest = step.text;
          for (const name of step.names) {
            const index = rest.indexOf(name.name);
            expect(index).toBeGreaterThanOrEqual(0);
            rest = rest.slice(0, index) + rest.slice(index + name.name.length);
          }
          expect(rest).toMatch(/^[A-Za-z0-9 .,-]*$/);
          if (route.audience === 'public') expect(step.text).not.toMatch(/Hidden/);
          if (route.profile === 'vehicle') expect(step.text).not.toMatch(/\bwalk/i);
        }
        expect(steps.at(-1)?.kind).toBe('arrive');
        expect(steps[0]?.kind).toBe(steps.length === 1 ? 'arrive' : 'start');
        expect(describeWayfindingRouteV2(route, graph)).toEqual(steps);
        expect(describeWayfindingRouteV2(structuredClone(route), graph)).toEqual(steps);
      }),
    );
  });

  it('mirroring the map left to right swaps every left and right, and nothing else, at 35 S, 0 and 60 N', () => {
    fc.assert(
      fc.property(caseArb, fc.constantFrom(-35, 0, 60), (c, latitude) => {
        // A move north or south is exact in degrees: the map keeps its 7 decimals.
        const there: Move = ([lon, lat]) => [lon, round7(lat + latitude)];
        const map = moveMap(mapFor(c), there);
        const request = requestFor(c);
        const moved = {
          ...request,
          from: moveEnd(request.from, there),
          to: moveEnd(request.to, there),
        };
        const before = directions(map, moved);
        const after = directions(moveMap(map, mirror), {
          ...moved,
          from: moveEnd(moved.from, mirror),
          to: moveEnd(moved.to, mirror),
        });
        expect(after === null).toBe(before === null);
        if (before === null || after === null) return;
        expect(after.steps.map(said)).toEqual(
          before.steps.map((step) => ({
            ...said(step),
            text: swapSides(step.text),
            turn: swapTurn(step.turn),
            side: swapSide(step.side),
            parts: step.parts.map((part) =>
              part.kind === 'text' ? { ...part, text: swapSides(part.text) } : part,
            ),
          })),
        );
        expectSameGeometry(before.steps, after.steps, mirror);
      }),
    );
  });

  it('turning the map changes no step', () => {
    fc.assert(
      fc.property(caseArb, fc.integer({ min: 1, max: 3 }), (c, quarters) => {
        const map = mapFor(c);
        const request = requestFor(c);
        const move = turns(quarters);
        const before = directions(map, request);
        const after = directions(moveMap(map, move), {
          ...request,
          from: moveEnd(request.from, move),
          to: moveEnd(request.to, move),
        });
        expect(after === null).toBe(before === null);
        if (before === null || after === null) return;
        expect(after.steps.map(said)).toEqual(before.steps.map(said));
        expectSameGeometry(before.steps, after.steps, move);
      }),
    );
  });

  const METRES_PER_DEGREE = (6_371_008.8 * Math.PI) / 180;
  const TIE_M = 1e-6;

  // The first equally near point in drawing order wins (wayfinding-cases, "Ties"). At a
  // junction the walk may take a different path, or no path at all, so match by distance.
  function tieOnReversedPath(
    map: WayfindingMapV2,
    flips: readonly boolean[],
    before: WayfindingRouteEndInfoV2,
    after: WayfindingRouteEndInfoV2,
  ): boolean {
    if (before.level.ref !== after.level.ref) return false;
    if (Math.abs(before.offPathM - after.offPathM) > TIE_M) return false;
    const [lon, lat] = before.asked;
    const distance = ([x, y]: WayfindingCoordinate) =>
      Math.hypot(x - lon, y - lat) * METRES_PER_DEGREE;
    if (Math.abs(distance(before.point) - distance(after.point)) > TIE_M) return false;
    return map.paths.features.some(({ properties, geometry }, n) => {
      if (flips[n % flips.length] !== true || properties.level !== before.level.ref) return false;
      // Project onto each segment in degrees (equal both ways at the equator).
      const hits: { distanceM: number; alongM: number }[] = [];
      let along = 0;
      geometry.coordinates.forEach(([x, y], i, points) => {
        const a = points[i - 1];
        if (a === undefined) return;
        const dx = x - a[0];
        const dy = y - a[1];
        const length = Math.hypot(dx, dy);
        if (length === 0) return;
        const t = Math.max(0, Math.min(1, ((lon - a[0]) * dx + (lat - a[1]) * dy) / length ** 2));
        hits.push({
          distanceM: distance([a[0] + t * dx, a[1] + t * dy]),
          alongM: (along + t * length) * METRES_PER_DEGREE,
        });
        along += length;
      });
      const nearest = Math.min(...hits.map((hit) => hit.distanceM));
      if (Math.abs(nearest - before.offPathM) > CENTIMETRE_M) return false;
      if (Math.abs(nearest - after.offPathM) > CENTIMETRE_M) return false;
      const tied = hits.filter((hit) => hit.distanceM <= nearest + TIE_M);
      // A shared bend is one place. A path can also visit the same coordinate twice.
      const first = tied[0];
      const last = tied.at(-1);
      return first !== undefined && last !== undefined && last.alongM - first.alongM > TIE_M;
    });
  }

  it('reversing the direction a path is drawn in changes no step', () => {
    // About five cases per million change at a tie. They are counted here and judged after the
    // run: a limit inside the property would also count while fast-check shrinks a real fault,
    // and could then print a tie in its place.
    const explained: string[] = [];
    fc.assert(
      fc.property(caseArb, fc.array(fc.boolean(), { minLength: 20, maxLength: 20 }), (c, flips) => {
        const map = mapFor(c);
        const request = requestFor(c);
        const reversed = structuredClone(map);
        reversed.paths.features.forEach((path, n) => {
          if (flips[n % flips.length] === true) path.geometry.coordinates.reverse();
        });
        const before = directions(map, request);
        const after = directions(reversed, request);
        expect(after === null).toBe(before === null);
        if (before === null || after === null) return;
        try {
          expect(after.steps.map(said)).toEqual(before.steps.map(said));
          expectSameGeometry(before.steps, after.steps, (p) => [p[0], p[1]]);
        } catch (error) {
          if (!(error instanceof chai.AssertionError)) throw error;
          if (
            !tieOnReversedPath(map, flips, before.route.start, after.route.start) &&
            !tieOnReversedPath(map, flips, before.route.end, after.route.end)
          )
            throw error;
          explained.push(fc.stringify([c, flips]));
        }
      }),
    );
    expect(explained.length, `ties in one run:\n${explained.join('\n')}`).toBeLessThan(2);
  });

  // Junctions against a reference written here from the angles alone. The maps are drawn in
  // metres and put at 35 S, the equator or 60 N straight from those metres (one rounding to the
  // 7 decimals the format keeps), so left and right are tried where a degree of longitude is far
  // shorter than one of latitude. A case within a degree or two of a threshold is not compared:
  // that rounding moves an angle over a short segment by up to about half a degree.

  const LATITUDES = [-35, 0, 60] as const;
  const norm = (angle: number) => {
    let a = angle % 360;
    if (a > 180) a -= 360;
    if (a <= -180) a += 360;
    return a;
  };
  const toward = (from: Metres, angle: number, length: number): Metres => [
    from[0] + length * Math.cos((angle * Math.PI) / 180),
    from[1] + length * Math.sin((angle * Math.PI) / 180),
  ];

  /** A one-level map drawn in metres, at `latitude`, longitude 135. */
  function drawnAt(
    latitude: number,
    paths: readonly { readonly ref: string; readonly points: readonly Metres[] }[],
    places: readonly { readonly ref: string; readonly at: Metres }[],
  ): WayfindingMapV2 {
    const scale = METRES_PER_DEGREE * Math.cos((latitude * Math.PI) / 180);
    const pt = ([east, north]: Metres): WayfindingCoordinate => [
      round7(135 + east / scale),
      round7(latitude + north / METRES_PER_DEGREE),
    ];
    const corners = box(-120, -120, 120, 120);
    const map = mapV2({
      levels: [levelV2('f', 0, corners)],
      places: places.map((p) => placeV2(p.ref, 'f', 'room', p.ref === 'b' ? 'End' : 'Start', p.at)),
      paths: paths.map((p) => pathV2('f', p.points, { ref: p.ref })),
    });
    const level = map.levels.features[0];
    if (level !== undefined)
      level.geometry.coordinates = [[...corners, corners[0] ?? [0, 0]].map(pt)];
    map.places.features.forEach((feature, n) => {
      feature.geometry.coordinates = pt(places[n]?.at ?? [0, 0]);
    });
    map.paths.features.forEach((feature, n) => {
      feature.geometry.coordinates = (paths[n]?.points ?? []).map(pt);
    });
    return map;
  }

  const AB_WALK = {
    from: { kind: 'place', ref: 'a' },
    to: { kind: 'place', ref: 'b' },
    profile: { kind: 'walk' },
  } as const;
  const turnsSaid = (steps: readonly WayfindingStepV2[]) =>
    steps.filter((step) => step.kind === 'turn').map((step) => [step.turn, step.exit] as const);

  /** The word for a turn of `angle` degrees, positive left, as the plan's thresholds give it. */
  function wordFor(angle: number): string | null {
    const size = Math.abs(angle);
    if (size < 20) return null;
    if (size >= 165) return 'around';
    const side = angle > 0 ? 'left' : 'right';
    return size < 50 ? `slight_${side}` : size >= 130 ? `sharp_${side}` : side;
  }

  /**
   * What a junction says, from the route's angle off straight on and the other ways' (positive
   * left). Near straight, a way about as straight or close beside makes it "keep"; a full turn
   * with another way on its side of the same word, or close beside, counts from the way in.
   */
  function reference(
    route: number,
    others: readonly number[],
  ): readonly [string, number | null] | null {
    // With no other way there is no choice: only a corner of 50 degrees or more is said.
    if (others.length === 0) {
      const word = Math.abs(route) < 50 ? null : wordFor(route);
      return word === null ? null : [word, null];
    }
    // Where another way on the same side fits the same word or lies within 30 degrees, the
    // ways on that side are counted from straight ahead outwards.
    const counted = (word: string): readonly [string, number | null] => {
      const mine = others.filter(
        (other) =>
          Math.sign(other) === Math.sign(route) && Math.abs(other) >= 20 && Math.abs(other) < 165,
      );
      if (!mine.some((other) => wordFor(other) === word || Math.abs(norm(other - route)) < 30)) {
        return [word, null];
      }
      return [word, 1 + mine.filter((other) => Math.abs(other) < Math.abs(route)).length];
    };
    if (Math.abs(route) < 50) {
      const word = wordFor(route);
      // A slight turn off a way that goes on straight is a turn, not a fork.
      if (word !== null && others.some((other) => Math.abs(other) < 20)) return counted(word);
      const near = others.filter(
        (other) => Math.abs(norm(other - route)) < 30 || Math.abs(other) <= Math.abs(route) + 15,
      );
      if (near.length === 0) return word === null ? null : counted(word);
      if (near.every((other) => other < route)) return ['keep_left', null];
      if (near.every((other) => other > route)) return ['keep_right', null];
      return ['keep_middle', null];
    }
    const word = wordFor(route);
    if (word === null || word === 'around') return word === null ? null : [word, null];
    return counted(word);
  }

  /** Whether an angle lies within `margin` degrees of one of `thresholds`, by size. */
  const nearAny = (value: number, thresholds: readonly number[], margin: number) =>
    thresholds.some((threshold) => Math.abs(Math.abs(value) - threshold) < margin);
  const WORD_EDGES = [20, 50, 130, 165];

  it('says at one junction, at any latitude, what a reference from its angles alone says; mirrored, mirrored', () => {
    // Any angle, to a tenth of a degree. Drawn so alone, a fork ("keep left") came up in about
    // 34 of 800 runs and in 20 or fewer once in 190 runs of this test, under the floor below. So
    // half the routes go on within 50 degrees of straight, and half the other ways are drawn
    // within 45 degrees of the route's own: 93 forks of 800 in the middle, never under 70 in
    // 3,000 seeds, and as many counted turns as before (58 in the middle, never under 34).
    const anyAngle = fc.integer({ min: -1799, max: 1800 }).map((n) => n / 10);
    const starArb = fc
      .record({
        latitude: fc.constantFrom(...LATITUDES),
        inDeg: fc.integer({ min: 0, max: 3599 }).map((n) => n / 10),
        route: fc.oneof(
          anyAngle,
          fc.integer({ min: -499, max: 499 }).map((n) => n / 10),
        ),
        others: fc.array(
          fc.record({
            free: anyAngle,
            beside: fc.integer({ min: -450, max: 450 }).map((n) => n / 10),
            isBeside: fc.boolean(),
          }),
          { maxLength: 3 },
        ),
      })
      .map(({ others, ...star }) => ({
        ...star,
        others: others.map(({ free, beside, isBeside }) =>
          isBeside ? Math.round(norm(star.route + beside) * 10) / 10 : free,
        ),
      }));
    let keeps = 0;
    let counted = 0;
    fc.assert(
      fc.property(starArb, ({ latitude, inDeg, route, others }) => {
        // Ways never along the way back, the route's way or each other.
        if (Math.abs(norm(route - 180)) < 8) return;
        if (
          others.some(
            (o, n) =>
              Math.abs(norm(o - 180)) < 8 ||
              Math.abs(norm(o - route)) < 3 ||
              others.slice(0, n).some((p) => Math.abs(norm(o - p)) < 3),
          )
        ) {
          return;
        }
        const margin = 1.5;
        if (nearAny(route, WORD_EDGES, margin)) return;
        if (
          others.some(
            (o) =>
              nearAny(o, WORD_EDGES, margin) ||
              Math.abs(Math.abs(norm(o - route)) - 30) < margin ||
              Math.abs(Math.abs(o) - (Math.abs(route) + 15)) < margin ||
              Math.abs(Math.abs(o) - Math.abs(route)) < margin,
          )
        ) {
          return;
        }
        const J: Metres = [0, 0];
        const map = drawnAt(
          latitude,
          [
            { ref: 'in', points: [toward(J, inDeg + 180, 40), J] },
            { ref: 'out', points: [J, toward(J, inDeg + route, 40)] },
            ...others.map((o, n) => ({
              ref: `side${String(n)}`,
              points: [J, toward(J, inDeg + o, 30)],
            })),
          ],
          [
            { ref: 'a', at: toward(J, inDeg + 180, 40.4) },
            { ref: 'b', at: toward(J, inDeg + route, 42) },
          ],
        );
        const expected = reference(route, others);
        if (expected?.[0].startsWith('keep') === true) keeps += 1;
        if (expected?.[1] !== null && expected !== null) counted += 1;
        const before = directions(map, AB_WALK);
        const after = directions(moveMap(map, mirror), AB_WALK);
        if (before === null || after === null) throw new Error('a star always routes');
        expect(turnsSaid(before.steps)).toEqual(expected === null ? [] : [expected]);
        expect(turnsSaid(after.steps)).toEqual(
          expected === null ? [] : [[swapTurn(expected[0]), expected[1]]],
        );
      }),
      { numRuns: 800 },
    );
    expect(keeps).toBeGreaterThan(20);
    expect(counted).toBeGreaterThan(20);
  });

  it('says both of two junctions closer together than the fold, each measured alone', () => {
    const angle = fc.integer({ min: -1600, max: 1600 }).map((n) => n / 10);
    const twoArb = fc.record({
      latitude: fc.constantFrom(...LATITUDES),
      inDeg: fc.integer({ min: 0, max: 3599 }).map((n) => n / 10),
      first: angle,
      second: angle,
      gap: fc.integer({ min: 15, max: 50 }).map((n) => n / 10),
      sides: fc.tuple(fc.integer({ min: 0, max: 900 }), fc.integer({ min: 0, max: 900 })),
    });
    fc.assert(
      fc.property(twoArb, ({ latitude, inDeg, first, second, gap, sides }) => {
        if (nearAny(first, WORD_EDGES, 2) || nearAny(second, WORD_EDGES, 2)) return;
        // Each junction has one side way, on the other side of its turn and well off it, so the
        // turn is told by its word alone.
        const sideOf = (turn: number, pick: number) => {
          const size = Math.max(Math.abs(turn) + 30, 60) + (pick / 900) * 20;
          if (size > 165) return null;
          return (turn >= 0 ? -1 : 1) * size;
        };
        const side1 = sideOf(first, sides[0]);
        const side2 = sideOf(second, sides[1]);
        if (side1 === null || side2 === null) return;
        const J1: Metres = [0, 0];
        const heading2 = inDeg + first;
        const J2 = toward(J1, heading2, gap);
        const out = heading2 + second;
        const map = drawnAt(
          latitude,
          [
            { ref: 'in', points: [toward(J1, inDeg + 180, 30), J1] },
            { ref: 'link', points: [J1, J2] },
            { ref: 'out', points: [J2, toward(J2, out, 30)] },
            { ref: 'side1', points: [J1, toward(J1, inDeg + side1, 20)] },
            { ref: 'side2', points: [J2, toward(J2, heading2 + side2, 20)] },
          ],
          [
            { ref: 'a', at: toward(J1, inDeg + 180, 30.4) },
            { ref: 'b', at: toward(J2, out, 32) },
          ],
        );
        const found = directions(map, AB_WALK);
        if (found === null) throw new Error('two junctions always route');
        if (found.route.legs[0]?.pieces.map((piece) => piece.ref).join() !== 'in,link,out') return;
        const expected = [wordFor(first), wordFor(second)]
          .filter((word) => word !== null)
          .map((word) => [word, null] as const);
        expect(turnsSaid(found.steps)).toEqual(expected);
      }),
      { numRuns: 500 },
    );
  });

  it("says the destination's side right when it lies within a few metres after a turn", () => {
    const arriveArb = fc.record({
      latitude: fc.constantFrom(...LATITUDES),
      inDeg: fc.integer({ min: 0, max: 3599 }).map((n) => n / 10),
      turn: fc.integer({ min: 500, max: 1600 }).map((n) => n / 10),
      leftTurn: fc.boolean(),
      along: fc.integer({ min: 10, max: 45 }).map((n) => n / 10),
      off: fc.integer({ min: 6, max: 15 }).map((n) => n / 10),
      leftSide: fc.boolean(),
    });
    let compared = 0;
    fc.assert(
      fc.property(arriveArb, ({ latitude, inDeg, turn, leftTurn, along, off, leftSide }) => {
        const J: Metres = [0, 0];
        const out = inDeg + (leftTurn ? turn : -turn);
        const end = toward(toward(J, out, along), out + (leftSide ? 90 : -90), off);
        const map = drawnAt(
          latitude,
          [
            { ref: 'in', points: [toward(J, inDeg + 180, 30), J] },
            { ref: 'out', points: [J, toward(J, out, 6)] },
            { ref: 'on', points: [J, toward(J, inDeg, 30)] },
          ],
          [
            { ref: 'a', at: toward(J, inDeg + 180, 30.4) },
            { ref: 'b', at: end },
          ],
        );
        const found = directions(map, AB_WALK);
        if (found === null) throw new Error('a turn always routes');
        // Only where the destination's door is on the way out, after the turn.
        const pieces = found.route.legs[0]?.pieces ?? [];
        if (pieces.at(-1)?.ref !== 'out' || pieces.length !== 2) return;
        compared += 1;
        expect(found.steps.at(-1)?.side).toBe(leftSide ? 'left' : 'right');
      }),
      { numRuns: 500 },
    );
    expect(compared).toBeGreaterThan(200);
  });

  // Bends of one path (no junction): the side said is the sign of the corners added up (N1).
  // The path runs east 20 m to its first corner, then corner by corner (each `gaps` apart, all
  // within one chain), then 20 m on to the destination. Corners of one sign may be as gentle as
  // 25 degrees; of mixed signs, each is 50 or more, so each is a corner of its own.
  it('says a chain of bends to the side its corners add up to, or each corner when they add up to a turn back', () => {
    const chainArb = fc
      .record({
        latitude: fc.constantFrom(...LATITUDES),
        count: fc.integer({ min: 2, max: 4 }),
        mixed: fc.boolean(),
      })
      .chain(({ latitude, count, mixed }) =>
        fc.record({
          latitude: fc.constant(latitude),
          corners: fc.array(
            fc
              .tuple(fc.integer({ min: mixed ? 500 : 250, max: 1500 }), fc.boolean())
              .map(([size, left]) => ((left || !mixed ? 1 : -1) * size) / 10),
            { minLength: count, maxLength: count },
          ),
          negative: fc.boolean(),
          gaps: fc.array(
            fc
              // Clear of `foldM` (5 m) and, all together, of `chainMaxM` (10 m).
              .integer({ min: 10, max: Math.min(45, Math.floor(95 / (count - 1))) })
              .map((dm) => dm / 10),
            { minLength: count - 1, maxLength: count - 1 },
          ),
        }),
      );
    let turnedBack = 0;
    fc.assert(
      fc.property(chainArb, ({ latitude, corners: drawn, negative, gaps }) => {
        const corners = negative ? drawn.map((c) => -c) : drawn;
        const sum = corners.reduce((total, c) => total + c, 0);
        if (nearAny(sum, WORD_EDGES, 2) || corners.some((c) => nearAny(c, WORD_EDGES, 2))) return;
        let heading = 0;
        let at: Metres = [20, 0];
        const points: Metres[] = [[0, 0], at];
        corners.forEach((corner, k) => {
          heading += corner;
          at = toward(at, heading, gaps[k] ?? 20);
          points.push(at);
        });
        const end = toward(at, heading, 1);
        const map = drawnAt(
          latitude,
          [{ ref: 'one', points }],
          [
            { ref: 'a', at: [-0.4, 0] },
            { ref: 'b', at: end },
          ],
        );
        const found = directions(map, AB_WALK);
        if (found === null) throw new Error('one path always routes');
        // Only where the destination's door is the path's end (a path that crosses itself may
        // put it on an earlier segment).
        const last = map.paths.features[0]?.geometry.coordinates.at(-1);
        const reached = found.route.end.point;
        if (last === undefined || last[0] !== reached[0] || last[1] !== reached[1]) return;
        // ...and the route travels the whole path (its start is not beside the end instead).
        const pathLength = 40 + gaps.reduce((total, gap) => total + gap, 0);
        if (Math.abs(found.route.lengthM - pathLength) > 0.1) return;
        const said = turnsSaid(found.steps).map(([turn]) => turn);
        let expected: string[];
        if (Math.abs(sum) >= 165) {
          turnedBack += 1;
          const own = corners.filter((c) => Math.abs(c) >= 50).map((c) => wordFor(c) ?? '');
          expected = own.length > 0 ? own : ['follow_back'];
        } else {
          expected = Math.abs(sum) >= 50 ? [wordFor(sum) ?? ''] : [];
        }
        expect(said).toEqual(expected);
      }),
      { numRuns: 600 },
    );
    expect(turnedBack).toBeGreaterThan(50);
  });

  // Junctions nearer than the checker's snap distance (0.5 m; only in a drawing that was not
  // checked) are merged only while their corners add up to less than 180 degrees either way;
  // then the turn said for them is to the side of that sum.
  it('says a merged cluster of junctions to the side its corners add up to', () => {
    const clusterArb = fc.record({
      latitude: fc.constantFrom(...LATITUDES),
      inDeg: fc.integer({ min: 0, max: 3599 }).map((n) => n / 10),
      first: fc.integer({ min: -1700, max: 1700 }).map((n) => n / 10),
      second: fc.integer({ min: -1700, max: 1700 }).map((n) => n / 10),
      gap: fc.integer({ min: 5, max: 45 }).map((cm) => cm / 100),
    });
    let merged = 0;
    fc.assert(
      fc.property(clusterArb, ({ latitude, inDeg, first, second, gap }) => {
        const sum = first + second;
        // Each junction's way straight on must not lie along the route's own ways.
        if (Math.abs(first) < 8 || Math.abs(second) < 8) return;
        if (Math.abs(sum) >= 175 || nearAny(sum, WORD_EDGES, 2)) return;
        const J1: Metres = [0, 0];
        const J2 = toward(J1, inDeg + first, gap);
        const out = inDeg + sum;
        const map = drawnAt(
          latitude,
          [
            { ref: 'in', points: [toward(J1, inDeg + 180, 30), J1] },
            { ref: 'link', points: [J1, J2] },
            { ref: 'out', points: [J2, toward(J2, out, 30)] },
            { ref: 'on1', points: [J1, toward(J1, inDeg, 20)] },
            { ref: 'on2', points: [J2, toward(J2, inDeg + first, 20)] },
          ],
          [
            { ref: 'a', at: toward(J1, inDeg + 180, 30.4) },
            { ref: 'b', at: toward(J2, out, 32) },
          ],
        );
        const found = directions(map, AB_WALK);
        if (found === null) throw new Error('a cluster always routes');
        if (found.route.legs[0]?.pieces.map((piece) => piece.ref).join() !== 'in,link,out') return;
        merged += 1;
        const said = turnsSaid(found.steps).map(([turn]) => turn);
        expect(said.length).toBeLessThanOrEqual(1);
        for (const turn of said) {
          if (turn === null || turn === 'keep_middle' || turn === 'around') continue;
          expect(turn.endsWith('left') ? 1 : -1).toBe(Math.sign(sum));
        }
      }),
      // With 600 draws, 10 of 5,000 seeds left 200 or fewer cases after filtering.
      // With 800 draws, the same seeds left at least 255 cases (median 316).
      { numRuns: 800 },
    );
    expect(merged).toBeGreaterThan(200);
  });

  // On a checked map, junctions are at least 0.5 m apart, and each is said on its own: two steps,
  // each to the side of its own corner.
  it('says each of two junctions half a metre to a metre apart, each to the side of its own corner', () => {
    const clusterArb = fc.record({
      latitude: fc.constantFrom(...LATITUDES),
      inDeg: fc.integer({ min: 0, max: 3599 }).map((n) => n / 10),
      first: fc.integer({ min: -1700, max: 1700 }).map((n) => n / 10),
      second: fc.integer({ min: -1700, max: 1700 }).map((n) => n / 10),
      gap: fc.integer({ min: 55, max: 100 }).map((cm) => cm / 100),
    });
    let merged = 0;
    fc.assert(
      fc.property(clusterArb, ({ latitude, inDeg, first, second, gap }) => {
        const sum = first + second;
        // Each junction's way straight on must not lie along the route's own ways.
        if (Math.abs(first) < 8 || Math.abs(second) < 8) return;
        // Corners within a few degrees of a threshold of the turn words, or of a turn back.
        if (nearAny(first, WORD_EDGES, 2) || nearAny(second, WORD_EDGES, 2)) return;
        if (Math.abs(first) > 160 || Math.abs(second) > 160) return;
        const J1: Metres = [0, 0];
        const J2 = toward(J1, inDeg + first, gap);
        const out = inDeg + sum;
        const map = drawnAt(
          latitude,
          [
            { ref: 'in', points: [toward(J1, inDeg + 180, 30), J1] },
            { ref: 'link', points: [J1, J2] },
            { ref: 'out', points: [J2, toward(J2, out, 30)] },
            { ref: 'on1', points: [J1, toward(J1, inDeg, 20)] },
            { ref: 'on2', points: [J2, toward(J2, inDeg + first, 20)] },
          ],
          [
            { ref: 'a', at: toward(J1, inDeg + 180, 30.4) },
            { ref: 'b', at: toward(J2, out, 32) },
          ],
        );
        const found = directions(map, AB_WALK);
        if (found === null) throw new Error('a cluster always routes');
        if (found.route.legs[0]?.pieces.map((piece) => piece.ref).join() !== 'in,link,out') return;
        merged += 1;
        const said = turnsSaid(found.steps).map(([turn]) => turn);
        expect(said.length).toBe(2);
        said.forEach((turn, k) => {
          expect(turn?.endsWith('left') === true ? 1 : -1).toBe(
            Math.sign(k === 0 ? first : second),
          );
        });
      }),
      { numRuns: 600 },
    );
    // That the property was not empty. Every run draws a fresh seed, and the share of clusters
    // that pass the filters varies with it: CI once counted 195 of 600. The floor is far under
    // what any seed gives, and still far above none.
    expect(merged).toBeGreaterThan(100);
  });
});

// The way to set off (CMS-244), against a judge written here from the drawing alone: the paths as
// lines in metres, the thing as a point, sides by cross and dot products, a person walked along
// every line that leaves the point, ten centimetres at a time. It shares nothing with the module.
describe('describeWayfindingRouteV2: the way to set off, judged on the drawing', () => {
  const ORIGIN = 135;
  const PER_DEGREE = (6_371_008.8 * Math.PI) / 180;
  /** A point of the map in metres: at the equator a degree is as long both ways. */
  const toDrawing = ([lon, lat]: Readonly<WayfindingCoordinate>): Metres => [
    (lon - ORIGIN) * PER_DEGREE,
    lat * PER_DEGREE,
  ];
  const minus = (a: Metres, b: Metres): Metres => [a[0] - b[0], a[1] - b[1]];
  const size = (a: Metres) => Math.hypot(a[0], a[1]);
  /** How far `p` is from the line from `a` to `b`. The format keeps centimetres, so near is on it. */
  function offLine(p: Metres, a: Metres, b: Metres): number {
    const along = minus(b, a);
    const to = minus(p, a);
    const t = (to[0] * along[0] + to[1] * along[1]) / (size(along) ** 2 || 1);
    const k = Math.min(1, Math.max(0, t));
    return size(minus(p, [a[0] + k * along[0], a[1] + k * along[1]]));
  }
  const ON_LINE = 0.02;
  /** Whether `p` is in the ring, by the angle its corners go round it. */
  function standsIn(p: Metres, ring: readonly Metres[]): boolean {
    let round = 0;
    ring.forEach((b, n) => {
      const a = ring[n - 1];
      if (a === undefined) return;
      const [u, v] = [minus(a, p), minus(b, p)];
      round += Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]);
    });
    return Math.abs(round) > Math.PI;
  }

  type Said = 'on your left' | 'on your right' | 'ahead of you' | 'behind you';
  /**
   * Whether `thing` is where the sentence says, for a person at `at` who faces along `facing`: by
   * `clear` degrees or more, or, below 0, all but so by that much.
   */
  function isSo(said: Said, at: Metres, facing: Metres, thing: Metres, clear = 0): boolean {
    const to = minus(thing, at);
    const reach = size(facing) * size(to);
    if (reach === 0) return false;
    const ahead = (facing[0] * to[0] + facing[1] * to[1]) / reach;
    const left = (facing[0] * to[1] - facing[1] * to[0]) / reach;
    // Within 30 degrees of straight on is ahead, of straight back behind.
    const cos = (degrees: number) => Math.cos((degrees * Math.PI) / 180);
    if (said === 'ahead of you') return ahead >= cos(30 - clear);
    if (said === 'behind you') return ahead <= -cos(30 - clear);
    return Math.abs(ahead) < cos(30 + clear) && (said === 'on your left' ? left > 0 : left < 0);
  }

  /** The 15 degrees the module keeps, less what it may miss between the points it reads. */
  const CLEAR = 14;
  const AGAINST: Readonly<Record<Said, Said>> = {
    'on your left': 'on your right',
    'on your right': 'on your left',
    'ahead of you': 'behind you',
    'behind you': 'ahead of you',
  };

  const STEP = 0.1;
  const FAR = 5;
  /** Where a person is, every ten centimetres of five metres, on every walk out of `from`. */
  function walksOut(lines: readonly (readonly Metres[])[], from: Metres): Metres[][] {
    const walks: Metres[][] = [];
    const follow = (line: readonly Metres[], n: number, way: 1 | -1, passed: Metres[]): void => {
      let at = passed.at(-1) ?? from;
      let k = n;
      const steps = [...passed];
      while (steps.length <= FAR / STEP) {
        const next = line[k];
        if (next === undefined) {
          const onward = lines.flatMap((other) => {
            if (other === line) return [];
            const starts = size(minus(other[0] ?? [0, 0], at)) < 0.03;
            const ends = size(minus(other.at(-1) ?? [0, 0], at)) < 0.03;
            return starts
              ? [() => follow(other, 1, 1, steps)]
              : ends
                ? [() => follow(other, other.length - 2, -1, steps)]
                : [];
          });
          if (onward.length === 0) break;
          for (const go of onward) go();
          return;
        }
        const left = minus(next, at);
        if (size(left) <= STEP) {
          at = next;
          k += way;
          if (size(left) > 0.02) steps.push(at);
          continue;
        }
        at = [at[0] + (left[0] / size(left)) * STEP, at[1] + (left[1] / size(left)) * STEP];
        steps.push(at);
      }
      walks.push(steps);
    };
    for (const line of lines) {
      const end = line.findIndex(
        (p, n) => (n === 0 || n === line.length - 1) && size(minus(p, from)) < 0.03,
      );
      if (end === 0) follow(line, 1, 1, [from]);
      else if (end > 0) follow(line, line.length - 2, -1, [from]);
      else {
        const n = line.findIndex((b, k) => {
          const a = line[k - 1];
          if (a === undefined) return false;
          return offLine(from, a, b) < ON_LINE;
        });
        if (n > 0) {
          follow(line, n, 1, [from]);
          follow(line, n - 1, -1, [from]);
        }
      }
    }
    return walks;
  }

  interface SetOffCase {
    /** The ways out of the lift's door, the route's first: each a bearing, a bend, and a side way. */
    readonly arms: readonly {
      readonly bearing: number;
      readonly bendAt: number;
      readonly bend: number;
      readonly side: { readonly at: number; readonly angle: number } | null;
      readonly hidden: boolean;
    }[];
    readonly things: readonly {
      readonly at: Metres;
      readonly name: string;
      readonly kind: WayfindingPlaceKindV2;
      readonly hidden: boolean;
      /** The room round it, this far each way; with a wing of it, this far on past one end. */
      readonly room: {
        readonly reach: readonly [west: number, south: number, east: number, north: number];
        readonly wing: Metres | null;
        readonly hidden: boolean;
        /** What the room is called: as the thing is, nothing, or something else. */
        readonly called: 'same' | 'nothing' | 'other';
        /** A second room of the thing's name, this far from it. */
        readonly second: Metres | null;
      } | null;
    }[];
    /** From a place beside the first way, this far along it and off it; null to come by the lift. */
    readonly start: { readonly along: number; readonly off: number } | null;
    readonly audience: 'public' | 'all';
  }
  const tenth = (min: number, max: number) =>
    fc.integer({ min: min * 10, max: max * 10 }).map((n) => n / 10);
  // Mostly a small room, now and then a long front.
  const reachArb = fc.oneof(tenth(0.3, 1.5), tenth(0.3, 1.5), tenth(0.3, 12));
  const setOffArb: fc.Arbitrary<SetOffCase> = fc.record({
    arms: fc.uniqueArray(
      fc.record({
        // Square corners are what floors have, and where an angle meets a threshold.
        bearing: fc.oneof(fc.constantFrom(0, 90, 180, 270), fc.integer({ min: 0, max: 359 })),
        bendAt: tenth(0.6, 12),
        bend: fc.oneof(fc.constant(0), fc.integer({ min: -100, max: 100 })),
        side: fc.option(
          fc.record({ at: tenth(0.6, 6), angle: fc.integer({ min: 20, max: 340 }) }),
          {
            freq: 1,
          },
        ),
        hidden: fc.integer({ min: 0, max: 5 }).map((n) => n === 0),
      }),
      { minLength: 2, maxLength: 4, selector: ({ bearing }) => Math.round(bearing / 8) },
    ),
    things: fc.array(
      fc.record({
        at: fc.tuple(tenth(-4, 4), tenth(-4, 4)),
        name: fc.constantFrom('The Lift', 'Stall One', 'Stall Two', 'Stall'),
        kind: fc.constantFrom<WayfindingPlaceKindV2>('lift', 'shop', 'cafe', 'room'),
        hidden: fc.integer({ min: 0, max: 5 }).map((n) => n === 0),
        room: fc.option(
          fc.record({
            reach: fc.tuple(reachArb, reachArb, reachArb, reachArb),
            wing: fc.option(fc.tuple(tenth(0.5, 4), tenth(-9, 9)), { freq: 1 }),
            hidden: fc.integer({ min: 0, max: 5 }).map((n) => n === 0),
            called: fc.constantFrom('same', 'same', 'nothing', 'other'),
            second: fc.option(fc.tuple(tenth(-9, 9), tenth(-9, 9)), { freq: 1 }),
          }),
          { freq: 2 },
        ),
      }),
      { minLength: 1, maxLength: 3 },
    ),
    // Never a whole metre along: a stretch shorter than that is said in another way.
    start: fc.option(
      fc.record({ along: tenth(0, 6).map((n) => n + 0.05), off: tenth(-0.9, 0.9) }),
      { freq: 2 },
    ),
    audience: fc.constantFrom<'public' | 'all'>('public', 'public', 'all'),
  });

  const goOn = (from: Metres, angle: number, length: number): Metres => [
    from[0] + length * Math.cos((angle * Math.PI) / 180),
    from[1] + length * Math.sin((angle * Math.PI) / 180),
  ];
  const round2 = ([e, n]: Metres): Metres => [Math.round(e * 100) / 100, Math.round(n * 100) / 100];
  const DOOR: Metres = [0, 0];

  /** The case drawn: its lines on the upper floor, whether each is hidden, and where the route ends. */
  function drawSetOff(c: SetOffCase) {
    const lines: { points: Metres[]; hidden: boolean }[] = [];
    let end: Metres = DOOR;
    c.arms.forEach((arm, n) => {
      const bend = round2(goOn(DOOR, arm.bearing, arm.bendAt));
      const tip = round2(goOn(bend, arm.bearing + arm.bend, 25));
      const hidden = n > 0 && arm.hidden;
      if (n === 0) end = round2(goOn(bend, arm.bearing + arm.bend, 20));
      const { side } = arm;
      if (side === null) {
        lines.push({ points: [DOOR, bend, tip], hidden });
        return;
      }
      const before = side.at < arm.bendAt;
      const join = round2(
        before
          ? goOn(DOOR, arm.bearing, side.at)
          : goOn(bend, arm.bearing + arm.bend, side.at - arm.bendAt),
      );
      const same = join[0] === bend[0] && join[1] === bend[1];
      lines.push(
        { points: before || same ? [DOOR, join] : [DOOR, bend, join], hidden },
        { points: before && !same ? [join, bend, tip] : [join, tip], hidden },
        { points: [join, round2(goOn(join, arm.bearing + side.angle, 25))], hidden },
      );
    });
    return { lines, end };
  }

  /** The corners of a thing's room: a box round it, with a wing east of it that goes further. */
  function roomCorners({ at: [e, n], room }: SetOffCase['things'][number]): Metres[] {
    if (room === null) return [];
    const [west, south, east, north] = room.reach;
    const corners = box(e - west, n - south, e + east, n + north);
    if (room.wing === null) return corners.map(round2);
    const [width, on] = room.wing;
    const [x, top] = [e + east, n + north];
    // Down the box's east side to the wing's, which ends `on` above the box's top, or below it.
    const end = Math.max(top + on, n - south + 0.2);
    return [
      ...corners.slice(0, 1),
      [x + width, n - south] as Metres,
      [x + width, end] as Metres,
      [x, end] as Metres,
      [x, top] as Metres,
      ...corners.slice(3),
    ].map(round2);
  }

  function setOffMap(c: SetOffCase): {
    map: WayfindingMapV2;
    request: WayfindingRouteRequestV2;
  } {
    const { lines, end } = drawSetOff(c);
    const corners = box(-60, -60, 60, 60);
    const first = c.arms[0]?.bearing ?? 0;
    const startAt =
      c.start === null
        ? DOOR
        : round2(
            goOn(
              goOn(DOOR, first, Math.min(c.start.along, (c.arms[0]?.bendAt ?? 1) - 0.15)),
              first + 90,
              c.start.off,
            ),
          );
    const map = mapV2({
      levels: [
        levelV2('g', 0, corners, { building: 'b' }),
        levelV2('u', 1, corners, { building: 'b' }),
      ],
      buildings: [buildingV2('b', corners, 'Test Building')],
      areas: c.things.flatMap((thing, n) =>
        thing.room === null
          ? []
          : [
              areaV2(`r${String(n)}`, 'u', 'shop', roomCorners(thing), {
                name: { same: thing.name, nothing: null, other: 'Hall' }[thing.room.called],
                audience: thing.room.hidden ? 'hidden' : 'public',
              }),
              ...(thing.room.second === null
                ? []
                : [
                    areaV2(
                      `s${String(n)}`,
                      'u',
                      'shop',
                      box(
                        thing.at[0] + thing.room.second[0],
                        thing.at[1] + thing.room.second[1],
                        thing.at[0] + thing.room.second[0] + 1.5,
                        thing.at[1] + thing.room.second[1] + 1.5,
                      ).map(round2),
                      { name: thing.name },
                    ),
                  ]),
            ],
      ),
      places: [
        placeV2('below', 'g', 'room', 'Below', [-20, 0]),
        placeV2('start', 'u', 'room', 'Start', startAt),
        ...c.things.map((thing, n) =>
          placeV2(`t${String(n)}`, 'u', thing.kind, thing.name, thing.at, {
            audience: thing.hidden ? 'hidden' : 'public',
          }),
        ),
      ],
      paths: [
        pathV2('g', [[-20, 0], DOOR]),
        // With references, which a start as near to two paths is settled by, turned or not.
        ...lines.map(({ points, hidden }, n) =>
          pathV2('u', points, { ref: `w${String(n)}`, audience: hidden ? 'hidden' : 'public' }),
        ),
      ],
      connectors: [
        connectorV2(
          'lift',
          'lift',
          [
            ['g', DOOR],
            ['u', DOOR],
          ],
          { name: 'The Lift' },
        ),
      ],
    });
    const [lon, lat] = toEquator(at(...end));
    return {
      map: moveMap(map, toEquator),
      request: {
        from: { kind: 'place', ref: c.start === null ? 'below' : 'start' },
        to: { kind: 'position', level: 'u', lon, lat },
        profile: { kind: 'walk' },
        audience: c.audience,
      },
    };
  }

  const CUE =
    /^(?:From Start on .*?, s|S)et off with (.+?) (on your left|on your right|ahead of you|behind you) and /;

  it('is true of the way to go, and false of every other way open there', () => {
    let judged = 0;
    let rooms = 0;
    let ways = 0;
    const sides: Record<string, number> = {};
    fc.assert(
      fc.property(setOffArb, (c) => {
        const { map, request } = setOffMap(c);
        const found = directions(map, request);
        if (found === null) return;
        const step = found.steps.find(
          ({ kind, level }) => level.ref === 'u' && (kind === 'start' || kind === 'continue'),
        );
        const told = CUE.exec(step?.text ?? '');
        if (step === undefined || told === null) {
          expect(step?.text ?? '').not.toMatch(/et off/);
          return;
        }
        expect(step.needsMap).toBe(false);
        const said = told[2] as Said;
        const seen = <T extends { properties: { level: string; audience: string } }>(
          features: readonly T[],
        ) =>
          features.filter(
            ({ properties: { level, audience } }) =>
              level === 'u' && (c.audience === 'all' || audience === 'public'),
          );
        const lines = seen(map.paths.features).map((path) =>
          path.geometry.coordinates.map(toDrawing),
        );
        // The thing: by name, the only one this audience can see that has it.
        const places = seen(map.places.features);
        const named = places.filter((place) => place.properties.name === told[1]);
        expect(named).toHaveLength(1);
        const thing = toDrawing(named[0]?.geometry.coordinates ?? [0, 0]);
        // Its rooms, of those this audience sees: with its name, all there are (none is 25 m off);
        // without, those it stands in, unless one of them has its name.
        // Their walls are read every quarter metre.
        const drawn = seen(map.areas.features).map(({ properties, geometry }) => ({
          name: properties.name,
          ring: (geometry.coordinates[0] ?? []).map(toDrawing),
        }));
        const isIn = (p: Metres, ring: readonly Metres[]) =>
          standsIn(p, ring) || ring.some((b, n) => n > 0 && offLine(p, ring[n - 1] ?? b, b) < 0.05);
        const stoodIn = drawn.filter(({ ring }) => isIn(thing, ring));
        const ofName = drawn.filter(({ name }) => name === told[1]);
        const rings = [
          ...ofName,
          ...(stoodIn.some(({ name }) => name === told[1])
            ? []
            : stoodIn.filter((room) => !ofName.includes(room))),
        ].map(({ ring }) => ring);
        const walls = rings.flatMap((ring) =>
          ring.flatMap((b, n): Metres[] => {
            const a = ring[n - 1];
            if (a === undefined) return [];
            const parts = Math.max(1, Math.ceil(size(minus(b, a)) / 0.25));
            return Array.from({ length: parts }, (_, k): Metres => [
              a[0] + ((b[0] - a[0]) * k) / parts,
              a[1] + ((b[1] - a[1]) * k) / parts,
            ]);
          }),
        );
        if (walls.length > 0) rooms += 1;
        const from = toDrawing(step.point);
        const stands = [
          from,
          ...places
            .filter((place) => c.start !== null && place.properties.ref === 'start')
            .map((place) => toDrawing(place.geometry.coordinates)),
        ];

        // Which way a person sets off is read from here on: nearer, a bend is still underfoot.
        const aHalfMetreOff = (p: Metres) => size(minus(p, from)) >= 0.5;
        const own = step.line.map(toDrawing);
        const onRoute = (p: Metres) =>
          own.some((b, n) => {
            const a = own[n - 1];
            return a !== undefined && offLine(p, a, b) < ON_LINE;
          });
        // Two paths that cross where the person stands, with no junction: no map the checker takes.
        const over = lines.filter(
          (line) =>
            line.some((b, n) => n > 0 && offLine(from, line[n - 1] ?? b, b) < ON_LINE) &&
            size(minus(line[0] ?? from, from)) > 0.03 &&
            size(minus(line.at(-1) ?? from, from)) > 0.03,
        );
        if (over.length > 1) return;
        const walks = walksOut(lines, from).filter((walk) => walk.length > 5);
        // A walk that leaves the route in its first metre is another way out of where they stand.
        // The first steps are not compared: a start within centimetres of a junction is on each
        // of its lines, and back to it and on along the route is the route.
        const isRoute = (walk: Metres[]) => walk.slice(3, 11).every(onRoute);
        const right = walks.filter(isRoute);
        expect(right.length).toBeGreaterThan(0);
        // Going the right way, up to the turn the sentence ends at, it is so by the margin, from the
        // path and from the start's own point, however far ahead the person looks...
        const along = (walksOut([own], from)[0] ?? []).slice(0, FAR / STEP + 1);
        expect(along.length).toBeGreaterThan(5);
        for (const p of along.filter(aHalfMetreOff)) {
          for (const stand of stands)
            expect(isSo(said, stand, minus(p, from), thing, CLEAR)).toBe(true);
          // Of its rooms no wall is on the other hand, or out past what "ahead" and "behind" are;
          // and they do not stand in one.
          for (const stand of stands) {
            expect(rings.some((ring) => standsIn(stand, ring))).toBe(false);
            const off = walls.filter((wall) => {
              if (said === 'ahead of you' || said === 'behind you')
                return !isSo(said, stand, minus(p, from), wall, -0.01);
              const [f, w] = [minus(p, from), minus(wall, stand)];
              const left = f[0] * w[1] - f[1] * w[0];
              return said === 'on your left' ? left < -1e-6 : left > 1e-6;
            });
            expect(off).toEqual([]);
          }
        }
        // ...and the thing never comes to be on the other hand as they walk, bends and all.
        if (said === 'on your left' || said === 'on your right') {
          for (let n = 0; n + 5 < along.length; n += 1) {
            const at = along[n] ?? from;
            for (const part of [thing, ...walls])
              expect(isSo(AGAINST[said], at, minus(along[n + 5] ?? at, at), part)).toBe(false);
          }
        }
        for (const walk of walks.filter((w) => !isRoute(w))) {
          ways += 1;
          // Setting off any other way it is not, by the margin, however far ahead they look...
          for (const p of walk.filter(aHalfMetreOff)) {
            for (const stand of stands)
              for (const part of [thing, ...walls])
                expect(isSo(said, stand, minus(p, from), part, -CLEAR)).toBe(false);
          }
          // ...nor does it come to be as they walk on, facing half a metre ahead.
          // Where they turn back on themselves at a junction, half a metre on is where they are.
          if (said === 'on your left' || said === 'on your right') {
            for (let n = 0; n + 5 < walk.length; n += 1) {
              const at = walk[n] ?? from;
              const facing = minus(walk[n + 5] ?? at, at);
              if (size(facing) < 0.15) continue;
              for (const part of [thing, ...walls])
                expect(isSo(said, at, facing, part)).toBe(false);
            }
          }
        }
        judged += 1;
        sides[said] = (sides[said] ?? 0) + 1;
      }),
      { numRuns: 1500 },
    );
    // Mean 112 and 21, spread (standard deviation) 11 and 5, least 73 and 9, over 300 runs: far
    // from chance.
    expect(judged).toBeGreaterThan(60);
    expect(rooms).toBeGreaterThan(3);
    expect(ways).toBeGreaterThan(judged);
    expect(Object.keys(sides).sort()).toEqual([
      'ahead of you',
      'behind you',
      'on your left',
      'on your right',
    ]);
    // About a second alone; the limit is the clock's, on a machine that does other work too.
  }, 30_000);

  it('is the same turned, with left and right swapped mirrored, and without what is hidden', () => {
    let cues = 0;
    fc.assert(
      fc.property(setOffArb, fc.integer({ min: 1, max: 3 }), (c, quarters) => {
        const { map, request } = setOffMap(c);
        const moved = (move: Move) =>
          directions(moveMap(map, move), {
            ...request,
            from: moveEnd(request.from, move),
            to: moveEnd(request.to, move),
          })?.steps.map(said);
        const steps = directions(map, request)?.steps.map(said);
        if (steps === undefined) return;
        if (steps.some(({ text }) => CUE.test(text))) cues += 1;
        expect(moved(turns(quarters))).toEqual(steps);
        expect(moved(mirror)?.map(({ text, needsMap }) => [text, needsMap])).toEqual(
          steps.map(({ text, needsMap }) => [swapSides(text), needsMap]),
        );
        if (c.audience === 'all') return;
        const shown = structuredClone(map);
        shown.places.features = shown.places.features.filter(
          ({ properties }) => properties.audience === 'public',
        );
        shown.areas.features = shown.areas.features.filter(
          ({ properties }) => properties.audience === 'public',
        );
        shown.paths.features = shown.paths.features.filter(
          ({ properties }) => properties.audience === 'public',
        );
        expect(directions(shown, request)?.steps.map(said)).toEqual(steps);
      }),
      { numRuns: 800 },
    );
    // Mean 60, spread 8, least 41, over 300 runs.
    expect(cues).toBeGreaterThan(25);
  }, 30_000);
});
