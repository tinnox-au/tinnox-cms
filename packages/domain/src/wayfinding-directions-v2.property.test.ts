import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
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
  type WayfindingRouteRequestV2,
  type WayfindingRouteV2,
} from './wayfinding-route-v2.ts';
import {
  describeWayfindingRouteV2,
  WAYFINDING_V2_DIRECTIONS,
  WAYFINDING_V2_STEP_KINDS,
  type WayfindingStepV2,
} from './wayfinding-directions-v2.ts';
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

  it('mirroring the map left to right swaps every left and right, and nothing else', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const map = mapFor(c);
        const request = requestFor(c);
        const before = directions(map, request);
        const after = directions(moveMap(map, mirror), {
          ...request,
          from: moveEnd(request.from, mirror),
          to: moveEnd(request.to, mirror),
        });
        expect(after === null).toBe(before === null);
        if (before === null || after === null) return;
        expect(after.steps.map(said)).toEqual(
          before.steps.map((step) => ({
            ...said(step),
            text: swapSides(step.text),
            turn: swapTurn(step.turn),
            side: swapSide(step.side),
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

  it('reversing the direction a path is drawn in changes no step', () => {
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
        expect(after.steps.map(said)).toEqual(before.steps.map(said));
        expectSameGeometry(before.steps, after.steps, (p) => [p[0], p[1]]);
      }),
    );
  });

  // One junction, drawn at any angle: a straight way in, a straight way out, up to three straight
  // side ways. Its turn is worked out here again, from the angles alone, by the rules
  // wayfinding-directions-v2.ts states, and must be the one said; mirrored, the sides swap.
  // Angles within a degree of a threshold are not compared: the map keeps coordinates to the
  // centimetre, which moves an angle over 30 m by up to a few hundredths of a degree.
  it('says the turn at a junction that its angles give, and its mirror image mirrored', () => {
    const d = WAYFINDING_V2_DIRECTIONS;
    const norm = (angle: number) => {
      let a = angle % 360;
      if (a > 180) a -= 360;
      if (a <= -180) a += 360;
      return a;
    };
    const near = (value: number, thresholds: readonly number[]) =>
      thresholds.some((threshold) => Math.abs(Math.abs(value) - threshold) < 1);
    const starArb = fc.record({
      inDeg: fc.integer({ min: 0, max: 3599 }).map((n) => n / 10),
      turnDeg: fc.integer({ min: -1799, max: 1800 }).map((n) => n / 10),
      branchDeg: fc.array(
        fc.integer({ min: -1799, max: 1800 }).map((n) => n / 10),
        { maxLength: 3 },
      ),
    });
    fc.assert(
      fc.property(starArb, ({ inDeg, turnDeg, branchDeg }) => {
        const turn = norm(turnDeg);
        // Side ways relative to the way out, and never along the way in or another side way.
        const branches = branchDeg.filter(
          (b, n) =>
            Math.abs(norm(b - 180)) > 5 &&
            Math.abs(b) > 1 &&
            branchDeg.slice(0, n).every((other) => Math.abs(norm(b - other)) > 5),
        );
        if (near(turn, [d.straightBelowDeg, d.slightBelowDeg, d.sharpFromDeg, d.aroundFromDeg]))
          return;
        if (Math.abs(norm(turn - 180)) < 5) return;
        if (branches.some((b) => near(b, [d.forkDeg]) || Math.abs(norm(turn + b - 180)) < 5))
          return;
        const J: Metres = [0, 0];
        const unit = (deg: number, length: number): Metres => {
          const r = (deg * Math.PI) / 180;
          return [
            Math.round(length * Math.cos(r) * 100) / 100,
            Math.round(length * Math.sin(r) * 100) / 100,
          ];
        };
        const A = unit(inDeg + 180, 40);
        const outDeg = inDeg + turn;
        const B = unit(outDeg, 40);
        // At the fixture's latitude, where its builders draw metres true both ways.
        const map = mapV2({
          levels: [levelV2('f', 0, box(-60, -60, 60, 60))],
          places: [
            placeV2('a', 'f', 'room', 'Start', A),
            placeV2('b', 'f', 'room', 'End', unit(outDeg, 42)),
          ],
          paths: [
            pathV2('f', [A, J], { ref: 'in' }),
            pathV2('f', [J, B], { ref: 'out' }),
            ...branches.map((b, n) =>
              pathV2('f', [J, unit(outDeg + b, 30)], { ref: `side${String(n)}` }),
            ),
          ],
        });
        // The reference. `b` is how far a side way is from the way out, to its left.
        const close = branches.filter((b) => Math.abs(b) < d.forkDeg);
        const size = Math.abs(turn);
        const classOf = (a: number) =>
          Math.abs(a) < d.straightBelowDeg
            ? null
            : Math.abs(a) >= d.aroundFromDeg
              ? 'around'
              : `${Math.abs(a) < d.slightBelowDeg ? 'slight_' : Math.abs(a) >= d.sharpFromDeg ? 'sharp_' : ''}${a > 0 ? 'left' : 'right'}`;
        const expected =
          branches.length === 0
            ? size >= d.slightBelowDeg
              ? classOf(turn)
              : null
            : close.length > 0 && size < d.slightBelowDeg
              ? close.every((b) => b < 0)
                ? 'keep_left'
                : close.every((b) => b > 0)
                  ? 'keep_right'
                  : 'keep_middle'
              : classOf(turn);
        const request = {
          from: { kind: 'place', ref: 'a' },
          to: { kind: 'place', ref: 'b' },
          profile: { kind: 'walk' },
        } as const;
        const before = directions(map, request);
        const after = directions(moveMap(map, mirror), request);
        if (before === null || after === null) throw new Error('a star always routes');
        const turnsOf = (steps: readonly WayfindingStepV2[]) =>
          steps.filter((step) => step.kind === 'turn').map((step) => step.turn);
        expect(turnsOf(before.steps)).toEqual(expected === null ? [] : [expected]);
        expect(turnsOf(after.steps)).toEqual(expected === null ? [] : [swapTurn(expected)]);
      }),
      { numRuns: 500 },
    );
  });
});
