import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  parseWayfindingMapV2,
  type WayfindingCoordinate,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import {
  checkWayfindingMapV2,
  WAYFINDING_V2_CHECKS,
  WAYFINDING_V2_FAULT_CODES,
  WAYFINDING_V2_WARNING_CODES,
  type WayfindingCheckProfile,
  type WayfindingReachabilityV2,
} from './wayfinding-check-v2.ts';
import {
  WAYFINDING_PLACE_STAND_IN_M,
  type CheckedWayfindingMap,
  type DeepReadonly,
} from './wayfinding-checked.ts';
import { buildWayfindingGraphV2, type WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { deriveWayfindingPublicMap } from './wayfinding-public.ts';
import { findWayfindingRouteV2, type WayfindingProfileV2 } from './wayfinding-route-v2.ts';
import { buildMap, tidyArb, wildArb, type MapCase } from './wayfinding-maps.test-support.ts';
import { METRES_PER_LAT, METRES_PER_LON } from './wayfinding.test-support.ts';

// Every run draws a fresh seed (D11), and a failure prints the seed and the shrunk
// counterexample. A counterexample is committed below as a plain example test with its fix,
// never as a seed or path.
//
// WHAT IS HELD. The checker is the only thing between a document from outside and the route
// finder, which trusts a checked map without looking. So whatever the generator draws, a map
// the checker ACCEPTS must keep the guarantees of wayfinding-checked.ts, and that is looked at
// here by the slowest and plainest means, every pair of segments tried one by one, with code
// that shares nothing with the checker: its own test of two segments in whole numbers, and its
// own metres (the fixture's constants).
//
// The generator: one outdoor level and one floor of a building, each with junctions on a grid
// 30 m apart. A path runs between any two junctions of its level, so paths cross, lie on each
// other and pass through junctions that are not their ends; some have a bend pushed aside, and
// some an end moved off its junction by a little, less or more than the snap distance. Places
// lie anywhere, connectors on a junction of both levels, and any of them may be hidden. Most
// maps drawn so are refused; the second generator below draws maps that must be accepted.

// ---------------------------------------------------------------------------------------------
// The reference: plain, slow, and its own.

type Point = Readonly<WayfindingCoordinate>;
const units = (value: number) => Math.round(value * 1e7);
const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;

/** True when two segments share more than, at most, a common end point. In whole units. */
function touches(p0: Point, p1: Point, q0: Point, q1: Point): boolean {
  const [px, py, qx, qy] = [units(p0[0]), units(p0[1]), units(q0[0]), units(q0[1])];
  const [rx, ry] = [units(p1[0]) - px, units(p1[1]) - py];
  const [sx, sy] = [units(q1[0]) - qx, units(q1[1]) - qy];
  const [wx, wy] = [qx - px, qy - py];
  const denominator = cross(rx, ry, sx, sy);
  if (denominator !== 0) {
    const sign = Math.sign(denominator);
    const t = cross(wx, wy, sx, sy) * sign;
    const u = cross(wx, wy, rx, ry) * sign;
    const whole = Math.abs(denominator);
    if (t < 0 || t > whole || u < 0 || u > whole) return false;
    return !((t === 0 || t === whole) && (u === 0 || u === whole));
  }
  if (cross(wx, wy, rx, ry) !== 0) return false;
  const length = rx * rx + ry * ry;
  const from = wx * rx + wy * ry;
  const to = from + sx * rx + sy * ry;
  return Math.min(Math.max(from, to), length) - Math.max(Math.min(from, to), 0) > 0;
}

/** Metres from `p` to the segment `a`-`b`, by the fixture's own constants. */
function metresTo(p: Point, a: Point, b: Point): number {
  const xy = (point: Point) => [point[0] * METRES_PER_LON, point[1] * METRES_PER_LAT] as const;
  const [[px, py], [ax, ay], [bx, by]] = [xy(p), xy(a), xy(b)];
  const [dx, dy] = [bx - ax, by - ay];
  const squared = dx * dx + dy * dy;
  const t =
    squared === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / squared));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * How much of `a`-`b` lies along `c`-`d`, in metres: the part of it that runs beside `c`-`d`
 * (square to some point of it, not past its ends), when ALL of that part is within 4 cm of it;
 * otherwise 0. Found by walking `a`-`b` a quarter of a metre at a time. Two paths that part at a
 * fine angle are not along each other: the far end of the shorter is clear of the longer.
 */
function alongsideM(a: Point, b: Point, c: Point, d: Point): number {
  const xy = (point: Point) => [point[0] * METRES_PER_LON, point[1] * METRES_PER_LAT] as const;
  const [[cx, cy], [dx, dy]] = [xy(c), xy(d)];
  const squared = (dx - cx) ** 2 + (dy - cy) ** 2;
  const length = metresTo(a, b, b);
  const steps = Math.max(1, Math.ceil(length / 0.25));
  let beside = 0;
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    const point: Point = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    const [px, py] = xy(point);
    const along = ((px - cx) * (dx - cx) + (py - cy) * (dy - cy)) / squared;
    if (along < 0 || along > 1) continue;
    if (metresTo(point, c, d) > 0.04) return 0;
    beside += 1;
  }
  return Math.max(0, beside - 1) * (length / steps);
}

/**
 * The longest stretch of the path `points` that keeps within 0.45 m of the path `other`, in
 * metres, found by walking it a quarter of a metre at a time.
 */
function besideM(points: readonly Point[], other: readonly Point[]): number {
  let [run, longest] = [0, 0];
  points.slice(1).forEach((b, n) => {
    const a = points[n] ?? b;
    const length = metresTo(a, b, b);
    const steps = Math.max(1, Math.ceil(length / 0.25));
    for (let step = 0; step < steps; step += 1) {
      const t = step / steps;
      const point: Point = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      const gap = Math.min(...other.slice(1).map((d, m) => metresTo(point, other[m] ?? d, d)));
      run = gap <= 0.45 ? run + length / steps : 0;
      longest = Math.max(longest, run);
    }
  });
  return longest;
}

/** Every guarantee of a checked map that can be looked at from outside, tried pair by pair. */
function expectGuarantees(map: DeepReadonly<WayfindingMapV2>): void {
  // 1 and 2: it is a document, its coordinates are rounded, and no path repeats a coordinate.
  expect(parseWayfindingMapV2(JSON.parse(JSON.stringify(map))).ok).toBe(true);
  for (const { geometry } of map.paths.features) {
    geometry.coordinates.forEach((point, n) => {
      expect(units(point[0]) / 1e7).toBe(point[0]);
      expect(units(point[1]) / 1e7).toBe(point[1]);
      const before = geometry.coordinates[n - 1];
      if (before !== undefined) expect(same(before, point)).toBe(false);
    });
  }
  for (const level of map.levels.features) {
    const { ref, outdoor } = level.properties;
    const snapM = (outdoor ? WAYFINDING_V2_CHECKS.outdoor : WAYFINDING_V2_CHECKS.indoor).snapM;
    const paths = map.paths.features
      .map(({ geometry, properties }, index) => ({
        index,
        properties,
        points: geometry.coordinates,
      }))
      .filter(({ properties }) => properties.level === ref);
    const segments = paths.flatMap(({ index, points }) =>
      points
        .slice(1)
        .map((b, n) => ({ path: index, n, a: points[n] ?? b, b, last: points.length - 2 })),
    );
    const ends = paths.flatMap(({ index, points }) => [
      { path: index, point: points[0] ?? [0, 0] },
      { path: index, point: points[points.length - 1] ?? [0, 0] },
    ]);
    const isEndOf = (path: number, point: Point) =>
      ends.some((end) => end.path === path && same(end.point, point));

    // 5: no path starts and ends on one coordinate.
    for (const { points } of paths) {
      expect(same(points[0] ?? [0, 0], points[points.length - 1] ?? [1, 1])).toBe(false);
    }
    for (const [i, s] of segments.entries()) {
      for (const t of segments.slice(i + 1)) {
        // 5: two segments share nothing but, at most, a common end point...
        expect(touches(s.a, s.b, t.a, t.b), `paths ${s.path} and ${t.path} touch`).toBe(false);
        // 5: nor does the shorter of two lie along the longer: here for a metre, within 4 cm.
        if (!(s.path === t.path && Math.abs(s.n - t.n) === 1)) {
          const sShorter = metresTo(s.a, s.b, s.b) <= metresTo(t.a, t.b, t.b);
          const along = sShorter ? alongsideM(s.a, s.b, t.a, t.b) : alongsideM(t.a, t.b, s.a, s.b);
          expect(along, `paths ${s.path} and ${t.path} lie along each other`).toBeLessThan(1);
        }
        // ...and that only where both paths END, or where one path bends from one into the other.
        for (const point of [s.a, s.b]) {
          if (!same(point, t.a) && !same(point, t.b)) continue;
          const bendOfOne = s.path === t.path && Math.abs(s.n - t.n) === 1;
          expect(
            bendOfOne || (s.path !== t.path && isEndOf(s.path, point) && isEndOf(t.path, point)),
            `paths ${s.path} and ${t.path} share a point that is not an end of both`,
          ).toBe(true);
        }
      }
    }
    // 5: no two different paths run within 0.5 m of each other for more than 2 m: here within
    // 0.45 m for 2.5 m.
    for (const one of paths) {
      for (const other of paths) {
        if (one.index === other.index) continue;
        expect(
          besideM(one.points, other.points),
          `path ${one.index} runs beside path ${other.index}`,
        ).toBeLessThan(2.5);
      }
    }
    // 4: ends that are not one point are further apart than the snap distance; and 5: no end
    // lies within it of a path that does not end there. (1% for the difference in metres.)
    for (const [i, end] of ends.entries()) {
      for (const other of ends.slice(i + 1)) {
        if (same(end.point, other.point)) continue;
        expect(metresTo(end.point, other.point, other.point)).toBeGreaterThan(snapM * 0.99);
      }
      for (const segment of segments) {
        if (isEndOf(segment.path, end.point)) continue;
        expect(metresTo(end.point, segment.a, segment.b)).toBeGreaterThan(snapM * 0.99);
      }
    }
    // 6: every connector point of this level is the end of one of its paths.
    for (const { geometry, properties } of map.connectors.features) {
      properties.levels.forEach((joined, entry) => {
        const point = geometry.coordinates[entry];
        if (joined !== ref || point === undefined) return;
        expect(ends.some((end) => same(end.point, point))).toBe(true);
      });
    }
    // 7: every place of this level is within the distance of one of its paths.
    for (const { geometry, properties } of map.places.features) {
      if (properties.level !== ref) continue;
      const nearest = Math.min(
        ...segments.map(({ a, b }) => metresTo(geometry.coordinates, a, b)),
        Infinity,
      );
      expect(nearest).toBeLessThanOrEqual(WAYFINDING_V2_CHECKS.outdoor.placeFaultM * 1.01);
    }
  }
}

/** What an accepted or a refused map must be, whatever was drawn. */
function expectSound(map: WayfindingMapV2): void {
  const given = JSON.stringify(map);
  const result = checkWayfindingMapV2(map);
  // The document given is never changed.
  expect(JSON.stringify(map)).toBe(given);
  // The same map, the same answer.
  const again = checkWayfindingMapV2(JSON.parse(given));
  expect(JSON.stringify(again.ok ? again.warnings : again.faults)).toBe(
    JSON.stringify(result.ok ? result.warnings : result.faults),
  );
  const codes: readonly string[] = [...WAYFINDING_V2_FAULT_CODES, ...WAYFINDING_V2_WARNING_CODES];
  for (const finding of result.ok ? result.warnings : [...result.faults, ...result.warnings]) {
    expect(codes).toContain(finding.code);
    expect(finding.message.length).toBeGreaterThan(20);
  }
  if (!result.ok) {
    expect(result.faults.length).toBeGreaterThan(0);
    return;
  }
  expectGuarantees(result.checked.map);
  // 9: the public part is a map the checker accepts, with nothing hidden in it, and the
  // guarantees hold for it alone.
  const shown = deriveWayfindingPublicMap(result.checked);
  expect(JSON.stringify(shown)).not.toContain('hidden');
  const published = checkWayfindingMapV2(shown);
  if (!published.ok) throw new Error(published.faults.map(({ message }) => message).join(' | '));
  expectGuarantees(published.checked.map);
  expect(published.checked.map).toEqual(shown);
}

describe('whatever is drawn', () => {
  // 1,500 drawn maps, each checked at least three times: under a second alone, up to 3.6 s in a
  // full parallel run on CI, so it has its own bound.
  it(
    'a map the checker accepts keeps the guarantees of a checked map, and so does its public part',
    { timeout: 30_000 },
    () => {
      let accepted = 0;
      fc.assert(
        fc.property(wildArb, (drawn) => {
          const map = buildMap(drawn);
          expectSound(map);
          if (checkWayfindingMapV2(map).ok) accepted += 1;
        }),
        { numRuns: 1_500 },
      );
      // The generator draws both kinds: were every map refused, the property would hold nothing.
      // About 123 of the 1,500 are accepted (100 seeds on 19 Dec: 101 to 155, standard deviation
      // 10), so a floor of 100 failed about one run in a hundred (90 on main on 17 Dec); 50 is
      // seven deviations down.
      expect(accepted).toBeGreaterThan(50);
    },
  );

  it('the checker answers, and never throws, for a fixture damaged at random', () => {
    const base = JSON.stringify(
      buildMap({
        paths: [
          {
            level: 0,
            from: 0,
            to: 1,
            bend: null,
            nudge: [0, 0],
            modes: 'both',
            oneway: false,
            stepFree: true,
            hidden: false,
          },
          {
            level: 1,
            from: 1,
            to: 2,
            bend: 3,
            nudge: [0, 0],
            modes: 'walk',
            oneway: false,
            stepFree: true,
            hidden: false,
          },
        ],
        places: [{ level: 0, at: [2, 2], hidden: false }],
        connectors: [
          { node: 1, kind: 'entrance', direction: 'both', stepFree: true, hidden: false },
        ],
      }),
    );
    // A value anywhere in the document replaced by any JSON value.
    const damageArb = fc.record({
      path: fc.array(fc.nat({ max: 5 }), { minLength: 1, maxLength: 7 }),
      value: fc.jsonValue(),
    });
    fc.assert(
      fc.property(fc.array(damageArb, { minLength: 1, maxLength: 3 }), (damages) => {
        const map: unknown = JSON.parse(base);
        for (const { path, value } of damages) {
          let at: unknown = map;
          for (const [depth, step] of path.entries()) {
            if (typeof at !== 'object' || at === null) break;
            const keys = Object.keys(at);
            const key = keys[step % Math.max(1, keys.length)];
            if (key === undefined) break;
            const holder = at as Record<string, unknown>;
            if (depth === path.length - 1) holder[key] = value;
            else at = holder[key];
          }
        }
        const result = checkWayfindingMapV2(map);
        if (result.ok) expectGuarantees(result.checked.map);
        else expect(result.faults.length).toBeGreaterThan(0);
      }),
      { numRuns: 1_500 },
    );
  });
});

// ---------------------------------------------------------------------------------------------
// The checker's reachability against the route finder.

/** The route finder's profile for each of the checker's; a vehicle low enough for any clearance. */
const ROUTE_PROFILES: Record<WayfindingCheckProfile, WayfindingProfileV2> = {
  walk: { kind: 'walk' },
  step_free: { kind: 'step_free' },
  vehicle: { kind: 'vehicle', heightM: 0.01 },
};

/**
 * True when the place stands so near the stand-in limit that the checker, which keeps on the
 * cautious side of it (`standInMarginM`), may count it out while the route finder still
 * reaches it: the nearest path the traveller may use is within 5 cm of 3 m further than the
 * place's door. Worked out here from the document, pair by pair.
 */
function atTheLimit(
  map: DeepReadonly<WayfindingMapV2>,
  ref: string,
  profile: WayfindingCheckProfile,
  publicOnly: boolean,
): boolean {
  const place = map.places.features.find(({ properties }) => properties.ref === ref);
  if (place === undefined) return false;
  let [door, usable] = [Infinity, Infinity];
  for (const { geometry, properties } of map.paths.features) {
    if (properties.level !== place.properties.level) continue;
    const may =
      !(publicOnly && properties.audience === 'hidden') &&
      (profile === 'vehicle'
        ? properties.modes !== 'walk'
        : properties.modes !== 'vehicle' && (profile === 'walk' || properties.step_free));
    geometry.coordinates.slice(1).forEach((b, n) => {
      const gap = metresTo(place.geometry.coordinates, geometry.coordinates[n] ?? b, b);
      door = Math.min(door, gap);
      if (may) usable = Math.min(usable, gap);
    });
  }
  return Math.abs(usable - door - WAYFINDING_PLACE_STAND_IN_M) < 0.05;
}

/** How many questions were put to the route finder, and how many it answered with a route. */
interface Tally {
  asked: number;
  routes: number;
}

/**
 * Holds one report of the checker to the route finder's answers on `graph`: between any two
 * places the checker counts as reached there is a route, each way; and no other place has a
 * route both to and from them.
 */
function expectRoutesAgree(
  graph: WayfindingGraphV2,
  map: DeepReadonly<WayfindingMapV2>,
  report: WayfindingReachabilityV2,
  audience: 'all' | 'public',
  tally: Tally,
): void {
  const profile = ROUTE_PROFILES[report.profile];
  const routed = (from: string, to: string): boolean => {
    const answer = findWayfindingRouteV2(graph, {
      from: { kind: 'place', ref: from },
      to: { kind: 'place', ref: to },
      profile,
      audience,
    });
    tally.asked += 1;
    if (answer.kind === 'route') tally.routes += 1;
    return answer.kind === 'route';
  };
  const where = `${report.scope}/${report.profile} for ${audience}`;
  const reached = new Set(report.reached);
  for (const from of report.reached) {
    for (const to of report.reached) {
      if (from !== to) expect(routed(from, to), `${where}: ${from} to ${to}`).toBe(true);
    }
  }
  const [one] = report.reached;
  const [arriveOnly, leaveOnly] = [new Set(report.arriveOnly), new Set(report.leaveOnly)];
  const others = map.places.features
    .filter(({ properties }) => audience === 'all' || properties.audience === 'public')
    .map(({ properties }) => properties.ref)
    .filter((ref) => !reached.has(ref));
  for (const other of others) {
    if (one === undefined) {
      // Nobody is reached: no place can be stood at, and no route starts or ends anywhere.
      for (const peer of others) {
        if (peer !== other && !atTheLimit(map, other, report.profile, audience === 'public')) {
          expect(routed(other, peer), `${where}: nobody is counted, ${other} to ${peer}`).toBe(
            false,
          );
        }
      }
      continue;
    }
    if (
      atTheLimit(map, other, report.profile, audience === 'public') ||
      atTheLimit(map, one, report.profile, audience === 'public')
    ) {
      continue;
    }
    // By direction: a place routes lead to but not from, one they lead from but not to, and a
    // place with neither.
    expect(routed(one, other), `${where}: a route from ${one} to ${other}`).toBe(
      arriveOnly.has(other),
    );
    expect(routed(other, one), `${where}: a route from ${other} to ${one}`).toBe(
      leaveOnly.has(other),
    );
  }
}

/** Every report of an accepted map, held to the route finder on the whole map and on the phone's. */
function expectReachabilityAgrees(
  checked: CheckedWayfindingMap,
  reports: readonly WayfindingReachabilityV2[],
  tally: Tally,
): void {
  const whole = buildWayfindingGraphV2(checked);
  const shown = checkWayfindingMapV2(deriveWayfindingPublicMap(checked));
  if (!shown.ok) throw new Error('the public part of an accepted map was refused');
  const phone = buildWayfindingGraphV2(shown.checked);
  for (const report of reports) {
    if (report.scope === 'map') {
      expectRoutesAgree(whole, checked.map, report, 'all', tally);
    } else {
      // The public's routes: found on the whole map, and found on the phone's public map.
      expectRoutesAgree(whole, checked.map, report, 'public', tally);
      expectRoutesAgree(phone, shown.checked.map, report, 'public', tally);
    }
  }
}

describe('the route finder', () => {
  // The review compared the two by hand and found 350 disagreements in 3,690 public cases,
  // every one a public place whose door was hidden; such a map is now refused.
  // About 4,500 drawn maps and 85,000 route questions: 2 s alone on a laptop, several times
  // that in a full parallel run or on a slower CI runner, so it has its own bound.
  it(
    'answers as the checker reports: per profile, on the whole map and on its public part',
    { timeout: 30_000 },
    () => {
      const tally: Tally = { asked: 0, routes: 0 };
      let accepted = 0;
      const hold = (drawn: MapCase) => {
        const result = checkWayfindingMapV2(buildMap(drawn));
        if (!result.ok) return;
        accepted += 1;
        expectReachabilityAgrees(result.checked, result.reachability, tally);
      };
      fc.assert(fc.property(wildArb, hold), { numRuns: 3_000 });
      fc.assert(fc.property(tidyArb, hold), { numRuns: 1_500 });
      // A run checks about 1,740 accepted maps and asks the route finder about 85,000 questions,
      // nearly half of them answered with a route: enough of both for the comparison to mean
      // something. Three errors planted in the checker each fail it in every run: escalators
      // taken step-free, connector directions swapped, the stand-in limit doubled.
      expect(accepted).toBeGreaterThan(1_200);
      expect(tally.asked).toBeGreaterThan(50_000);
      expect(tally.routes).toBeGreaterThan(20_000);
      expect(tally.asked - tally.routes).toBeGreaterThan(20_000);
    },
  );
});

describe('a map drawn by the rules', () => {
  // 600 maps, every one accepted, each checked three times and its public part once: 2.5 s
  // alone, up to 8.1 s in a full parallel run on CI, past the unit project's 5 s default, so it
  // has its own bound.
  it(
    'is accepted, with its public part, whatever is hidden and whoever may use each street',
    { timeout: 30_000 },
    () => {
      fc.assert(
        fc.property(tidyArb, (drawn) => {
          const map = buildMap(drawn);
          const result = checkWayfindingMapV2(map);
          if (!result.ok) throw new Error(result.faults.map(({ message }) => message).join(' | '));
          expectSound(map);
        }),
        { numRuns: 600 },
      );
    },
  );
});
