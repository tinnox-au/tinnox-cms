import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type {
  WayfindingConnectorDirection,
  WayfindingConnectorKind,
  WayfindingCoordinate,
  WayfindingMapV2,
  WayfindingModes,
  WayfindingPathOneway,
  WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import { checkWayfindingMapV2 } from './wayfinding-check-v2.ts';
import type { DeepReadonly } from './wayfinding-checked.ts';
import { describeWayfindingRouteV2, type WayfindingStepV2 } from './wayfinding-directions-v2.ts';
import { buildWayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import {
  findWayfindingRouteV2,
  type WayfindingEndV2,
  type WayfindingProfileV2,
  type WayfindingRouteRequestV2,
  type WayfindingRouteV2,
} from './wayfinding-route-v2.ts';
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

// An independent judge of the route engine (plan record 14.47). It shares nothing with the
// reference of wayfinding-route-v2.property.test.ts but the contract:
// - the maps are small sites drawn at random (one to four levels of the ground and two
//   buildings, a jittered grid of junctions, paths with bends, one-way paths and turnstiles,
//   clearances, hidden features, all six kinds of connector) and every one is accepted by the
//   REAL checker, `checkWayfindingMapV2`, never minted for the test: a map it refuses is not used;
// - the judge reads the checked DOCUMENT, never the graph: it measures by the haversine formula,
//   restates the plan's costs (section 5.4), and finds the best way by trying every way that
//   visits no point twice, cut off only when already slower than the best found. No Dijkstra,
//   no estimate, no heap;
// - a route the engine gives is walked against the document, rule by rule;
// - the directions are held to the line: left and right of each turn and of the arrival by the
//   cross product on the route's own coordinates, up and down by the ordinals, every name the
//   feature's own and never a hidden one's on a public route, and the steps add up.
//
// A case within a hair of a threshold (two paths as near, an end a centimetre from a junction, a
// stand-in at 3 m) is not compared: the two may round it differently.
//
// Every run draws fresh seeds (D11): one seed makes one map and its eight requests, and a
// failure prints it with the request. WAYFINDING_JUDGE_MAPS asks for more maps than the 100 of
// an ordinary run; the comparison of the record ran 6,000.

const MAPS = Number(process.env['WAYFINDING_JUDGE_MAPS'] ?? 100);
const REQUESTS = 8;

/** A seeded generator (mulberry32): the seed is fast-check's, so a failure can be run again. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Document = DeepReadonly<WayfindingMapV2>;
type Point = Readonly<WayfindingCoordinate>;

const PLACE_KINDS: readonly WayfindingPlaceKindV2[] = [
  'room',
  'shop',
  'toilet',
  'lift',
  'aed',
  'information',
  'cafe',
  'office',
  'gate',
];
const CONNECTOR_KINDS: readonly WayfindingConnectorKind[] = [
  'lift',
  'lift',
  'stairs',
  'stairs',
  'escalator',
  'ramp',
  'travelator',
  'entrance',
  'entrance',
];
const HEIGHTS = [2.1, 2.5, 3.2] as const;
const SIDE = 3;

/** A site drawn at random, and its paths' and places' references for the requests. */
function drawMap(r: () => number): WayfindingMapV2 {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)] as T;
  const outline = box(-80, -80, 200, 200);
  const levels = [
    { ref: 'ground', ordinal: 0, building: null as string | null, outdoor: true, hidden: false },
  ];
  if (r() < 0.8) {
    const floors = 1 + Math.floor(r() * 2.4);
    for (let f = 0; f < floors; f += 1) {
      levels.push({
        ref: `b${String(f)}`,
        ordinal: f,
        building: 'main',
        outdoor: false,
        hidden: f > 0 && r() < 0.1,
      });
    }
  }
  if (r() < 0.25) {
    levels.push({ ref: 'a0', ordinal: 0, building: 'annex', outdoor: false, hidden: false });
  }
  const spacing = 18 + r() * 22;
  const junctions = levels.map(() =>
    Array.from({ length: SIDE * SIDE }, (_, j): Metres => [
      (j % SIDE) * spacing + (r() - 0.5) * 6,
      Math.floor(j / SIDE) * spacing + (r() - 0.5) * 6,
    ]),
  );
  const paths: ReturnType<typeof pathV2>[] = [];
  const pathPoints: { level: number; points: Metres[]; hidden: boolean }[] = [];
  const endsAt = levels.map(() => new Set<number>());
  levels.forEach((level, li) => {
    const edges: [number, number][] = [];
    for (let j = 0; j < SIDE * SIDE; j += 1) {
      const [right, up] = [j % SIDE < SIDE - 1, j + SIDE < SIDE * SIDE];
      if (right) edges.push([j, j + 1]);
      if (up) edges.push([j, j + SIDE]);
      if (right && up && r() < 0.5) edges.push(r() < 0.5 ? [j, j + SIDE + 1] : [j + 1, j + SIDE]);
    }
    for (const [a, b] of edges) {
      if (r() > 0.78) continue;
      const [from, to] = r() < 0.5 ? [a, b] : [b, a];
      const [A, B] = [junctions[li]![from]!, junctions[li]![to]!];
      const length = Math.hypot(B[0] - A[0], B[1] - A[1]);
      const bends = r() < 0.4 ? 1 + Math.floor(r() * 2) : 0;
      const points: Metres[] = [A];
      for (let k = 1; k <= bends; k += 1) {
        const [f, aside] = [k / (bends + 1), (r() - 0.5) * 5];
        points.push([
          A[0] + f * (B[0] - A[0]) - (aside * (B[1] - A[1])) / length,
          A[1] + f * (B[1] - A[1]) + (aside * (B[0] - A[0])) / length,
        ]);
      }
      points.push(B);
      const modes: WayfindingModes = level.outdoor
        ? pick(['walk', 'both', 'both', 'vehicle'])
        : pick(['walk', 'walk', 'walk', 'both', 'vehicle']);
      const oneway: WayfindingPathOneway =
        r() < 0.7
          ? 'no'
          : modes === 'walk'
            ? 'all'
            : modes === 'vehicle'
              ? 'vehicles'
              : pick(['vehicles', 'all']);
      const hidden = level.hidden || r() < 0.08;
      paths.push(
        pathV2(level.ref, points, {
          ref: r() < 0.5 ? `p-${String(paths.length)}` : null,
          name: r() < 0.3 ? pick(['North Walk', 'Mill Lane', 'Ring Road']) : null,
          modes,
          step_free: r() < 0.8,
          oneway,
          max_height_m: r() < 0.7 ? null : pick(HEIGHTS),
          audience: hidden ? 'hidden' : 'public',
        }),
      );
      pathPoints.push({ level: li, points, hidden });
      endsAt[li]!.add(from).add(to);
    }
  });
  const connectors: ReturnType<typeof connectorV2>[] = [];
  for (let t = levels.length > 1 ? 1 + Math.floor(r() * 4) : 0; t > 0; t -= 1) {
    const kind = pick(CONNECTOR_KINDS);
    const all = levels.map((_, n) => n);
    let chosen: number[];
    if (kind === 'entrance') {
      const one = pick(all);
      const others = all.filter((n) => levels[n]!.building !== levels[one]!.building);
      if (others.length === 0) continue;
      chosen = [one, pick(others)];
    } else {
      const order = all.map((n) => [r(), n] as const).sort((x, y) => x[0] - y[0]);
      chosen = order.slice(0, kind === 'lift' || kind === 'stairs' ? 3 : 2).map(([, n]) => n);
      if (r() < 0.5) chosen = chosen.slice(0, 2);
    }
    if (chosen.length < 2) continue;
    chosen.sort((x, y) => levels[x]!.ordinal - levels[y]!.ordinal || x - y);
    const shared = [...Array(SIDE * SIDE).keys()].filter((j) =>
      chosen.every((li) => endsAt[li]!.has(j)),
    );
    if (shared.length === 0) continue;
    const j = pick(shared);
    const easy = kind !== 'stairs' && kind !== 'escalator';
    const modes: WayfindingModes =
      kind === 'ramp' || kind === 'entrance' ? pick(['walk', 'both', 'vehicle']) : 'walk';
    const direction: WayfindingConnectorDirection = pick([
      'both',
      'both',
      'both',
      'forward',
      'backward',
    ]);
    connectors.push(
      connectorV2(
        `c-${String(connectors.length)}`,
        kind,
        chosen.map((li) => [levels[li]!.ref, junctions[li]![j]!] as const),
        {
          name: r() < 0.4 ? `Way ${String.fromCharCode(65 + connectors.length)}` : null,
          modes,
          // Often against its kind: stairs marked step-free are stairs still.
          step_free: r() < 0.7 ? easy : !easy,
          direction,
          max_height_m: r() < 0.8 ? null : pick(HEIGHTS),
          audience: r() < 0.08 ? 'hidden' : 'public',
        },
      ),
    );
  }
  const places: ReturnType<typeof placeV2>[] = [];
  for (let n = 3 + Math.floor(r() * 5); n > 0 && pathPoints.length > 0; n -= 1) {
    const path = pick(pathPoints);
    const segment = Math.floor(r() * (path.points.length - 1));
    const [A, B] = [path.points[segment]!, path.points[segment + 1]!];
    const f = r() < 0.15 ? Math.round(r()) : r();
    const aside = r() < 0.2 ? 0 : (r() - 0.5) * 12;
    const length = Math.hypot(B[0] - A[0], B[1] - A[1]);
    places.push(
      placeV2(
        `pl-${String(places.length)}`,
        levels[path.level]!.ref,
        pick(PLACE_KINDS),
        `Place ${String(places.length)}`,
        [
          A[0] + f * (B[0] - A[0]) - (aside * (B[1] - A[1])) / length,
          A[1] + f * (B[1] - A[1]) + (aside * (B[0] - A[0])) / length,
        ],
        { audience: path.hidden || r() < 0.1 ? 'hidden' : 'public' },
      ),
    );
  }
  return mapV2({
    levels: levels.map((level) =>
      levelV2(level.ref, level.ordinal, outline, {
        name: `Floor ${level.ref}`,
        building: level.building,
        outdoor: level.outdoor,
        audience: level.hidden ? 'hidden' : 'public',
      }),
    ),
    buildings: [...new Set(levels.flatMap((level) => level.building ?? []))].map((ref) =>
      buildingV2(ref, outline, ref === 'main' ? 'Main Building' : null),
    ),
    places,
    paths,
    connectors,
  });
}

function drawRequest(r: () => number, map: Document): WayfindingRouteRequestV2 {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)] as T;
  const end = (): WayfindingEndV2 => {
    if (r() < 0.65)
      return {
        kind: 'place',
        ref: r() < 0.03 ? 'nowhere' : pick(map.places.features).properties.ref,
      };
    const path = pick(map.paths.features);
    const [lon, lat] = pick(path.geometry.coordinates);
    const off = r() < 0.1 ? 8e-4 : 1.2e-4;
    return {
      kind: 'position',
      level: path.properties.level,
      lon: lon + (r() - 0.5) * off,
      lat: lat + (r() - 0.5) * off,
      accuracyM: r() < 0.3 ? r() * 60 : null,
    };
  };
  const profile: WayfindingProfileV2 = pick([
    { kind: 'walk' },
    { kind: 'walk' },
    { kind: 'step_free' },
    { kind: 'step_free' },
    // A vehicle exactly as high as a clearance does not pass under it.
    { kind: 'vehicle', heightM: pick([1.8, 2.1, 2.5, 3]) },
  ]);
  return {
    from: end(),
    to: end(),
    profile,
    closed: {
      paths:
        r() < 0.3
          ? map.paths.features.flatMap(({ properties }) =>
              properties.ref !== null && r() < 0.15 ? [properties.ref] : [],
            )
          : [],
      connectors:
        r() < 0.35
          ? map.connectors.features.flatMap(({ properties }) => (r() < 0.4 ? [properties.ref] : []))
          : [],
    },
    audience: r() < 0.5 ? 'all' : 'public',
  };
}

// ---------------------------------------------------------------------------------------------
// The judge.

const EARTH_M = 6_371_008.8;
const RAD = Math.PI / 180;

function haversineM(a: Point, b: Point): number {
  const [la, lb] = [a[1] * RAD, b[1] * RAD];
  const h =
    Math.sin((lb - la) / 2) ** 2 +
    Math.cos(la) * Math.cos(lb) * Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(h));
}

/** The nearest point of the segment a-b to p, in a plane about the segment's own latitude. */
function nearestOn(p: Point, a: Point, b: Point): { t: number; distance: number; point: Point } {
  const k = Math.cos(((a[1] + b[1]) / 2) * RAD);
  const [dx, dy] = [(b[0] - a[0]) * k, b[1] - a[1]];
  const along = ((p[0] - a[0]) * k * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  const t = Math.max(0, Math.min(1, along));
  const point: Point = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  return { t, distance: haversineM(p, point), point };
}

/** The plan's costs (section 5.4), restated: seconds, and metres a second. */
const COST = {
  walkMps: 1.2,
  vehicleMps: 15 / 3.6,
  liftWaitS: 30,
  perLevelS: { lift: 6, stairs: 15, escalator: 20, travelator: 20 },
  rampWalkS: 30,
  rampVehicleS: 15,
  entranceS: 5,
} as const;

/** Whom the document's rules admit, for one request. */
function rulesOf(map: Document, request: WayfindingRouteRequestV2) {
  const { profile } = request;
  const everyone = request.audience === 'all';
  const vehicle = profile.kind === 'vehicle';
  const listed = (list: readonly string[] | ReadonlySet<string> | undefined) =>
    new Set([...(list ?? [])].map((ref) => ref.toLowerCase()));
  const closedPaths = listed(request.closed?.paths);
  const closedConnectors = listed(request.closed?.connectors);
  const levels = new Map(map.levels.features.map(({ properties }) => [properties.ref, properties]));
  const level = (ref: string) => {
    const found = levels.get(ref);
    if (found === undefined) throw new Error(`no level ${ref}`);
    return found;
  };
  const seen = (audience: string) => everyone || audience === 'public';
  const takes = (modes: WayfindingModes) => (vehicle ? modes !== 'walk' : modes !== 'vehicle');
  const clears = (height: number | null) =>
    profile.kind !== 'vehicle' || height === null || height > profile.heightM;
  type PathProperties = Document['paths']['features'][number]['properties'];
  type ConnectorProperties = Document['connectors']['features'][number]['properties'];
  return {
    vehicle,
    pace: vehicle ? COST.vehicleMps : COST.walkMps,
    level,
    seen,
    pathOpen: (path: PathProperties) =>
      seen(path.audience) &&
      !(path.ref !== null && closedPaths.has(path.ref.toLowerCase())) &&
      takes(path.modes) &&
      (profile.kind !== 'step_free' || path.step_free) &&
      clears(path.max_height_m),
    pathBack: (path: PathProperties) =>
      path.oneway === 'no' || (path.oneway === 'vehicles' && !vehicle),
    /** Why a ride from the connector's point `i` to its point `j` is not allowed, or null. */
    rideRefused(connector: ConnectorProperties, i: number, j: number): string | null {
      if (i < 0 || j < 0 || i === j) return 'a ride between levels the connector does not join';
      if (closedConnectors.has(connector.ref.toLowerCase())) return 'a closed connector';
      if (
        !seen(connector.audience) ||
        !seen(level(connector.levels[i]!).audience) ||
        !seen(level(connector.levels[j]!).audience)
      ) {
        return 'a hidden connector or level';
      }
      if (!takes(connector.modes)) return 'a connector of the wrong mode';
      if (!clears(connector.max_height_m)) return 'too low a connector';
      if (
        profile.kind === 'step_free' &&
        (!connector.step_free || connector.kind === 'stairs' || connector.kind === 'escalator')
      ) {
        return 'steps on a step-free route';
      }
      if (connector.direction === 'forward' ? j < i : connector.direction === 'backward' && j > i) {
        return "against a connector's direction";
      }
      return null;
    },
    rideSeconds(connector: ConnectorProperties, i: number, j: number, across: number): number {
      const floors = Math.max(
        1,
        Math.abs(level(connector.levels[j]!).ordinal - level(connector.levels[i]!).ordinal),
      );
      const { kind } = connector;
      const up =
        kind === 'entrance'
          ? COST.entranceS
          : kind === 'ramp'
            ? (vehicle ? COST.rampVehicleS : COST.rampWalkS) * floors
            : COST.perLevelS[kind] * floors + (kind === 'lift' ? COST.liftWaitS : 0);
      return up + across / (vehicle ? COST.vehicleMps : COST.walkMps);
    },
  };
}

interface Stand {
  readonly path: number;
  readonly along: number;
  readonly total: number;
  /** The junction, when the end stands on one. */
  readonly node: string | null;
  readonly level: string;
}
type Judged =
  | { readonly kind: 'route'; readonly seconds: number }
  | { readonly kind: 'none'; readonly reason: string }
  | { readonly kind: 'unsure' };

/** Within this of a threshold, or of another path, the judge does not say. */
const HAIR_M = 2e-3;

function judge(map: Document, request: WayfindingRouteRequestV2): Judged {
  const rules = rulesOf(map, request);
  const paths = map.paths.features;
  const key = (level: string, point: Point) => `${level}|${String(point[0])},${String(point[1])}`;
  const alongOf = paths.map(({ geometry }) => {
    const along = [0];
    geometry.coordinates.forEach((point, n) => {
      if (n > 0) along.push(along[n - 1]! + haversineM(geometry.coordinates[n - 1]!, point));
    });
    return along;
  });
  const first = (n: number) => paths[n]!.geometry.coordinates[0]!;
  const last = (n: number) => paths[n]!.geometry.coordinates.at(-1)!;

  /** Each path of a level that `open` keeps, with its nearest point to `at`; nearest first. */
  const hits = (level: string, at: Point, open: boolean) =>
    paths
      .flatMap((path, n) => {
        if (path.properties.level !== level || (open && !rules.pathOpen(path.properties)))
          return [];
        const points = path.geometry.coordinates;
        let best = { distance: Infinity, along: 0, point: points[0]! };
        for (let k = 0; k + 1 < points.length; k += 1) {
          const { t, distance, point } = nearestOn(at, points[k]!, points[k + 1]!);
          const along = alongOf[n]![k]! + t * (alongOf[n]![k + 1]! - alongOf[n]![k]!);
          if (distance < best.distance) best = { distance, along, point };
        }
        return [{ path: n, ...best }];
      })
      .sort((a, b) => a.distance - b.distance);
  const standOn = (level: string, found: ReturnType<typeof hits>): Stand | 'unsure' => {
    const [nearest, next] = found;
    if (nearest === undefined) return 'unsure';
    const total = alongOf[nearest.path]!.at(-1)!;
    const [atStart, atEnd] = [nearest.along < 1e-4, total - nearest.along < 1e-4];
    if (!atStart && !atEnd && (nearest.along < 0.03 || total - nearest.along < 0.03))
      return 'unsure';
    const junction = atStart ? first(nearest.path) : atEnd ? last(nearest.path) : null;
    // Another path as near is the same answer only where both are this one junction.
    for (const other of next === undefined ? [] : found.slice(1)) {
      if (other.distance - nearest.distance >= HAIR_M) break;
      if (junction === null || haversineM(other.point, junction) > 1e-3) return 'unsure';
    }
    return {
      path: nearest.path,
      along: atStart ? 0 : atEnd ? total : nearest.along,
      total,
      node: junction === null ? null : key(level, junction),
      level,
    };
  };
  const stand = (end: WayfindingEndV2): Stand | 'unsure' | { readonly reason: string } => {
    if (end.kind === 'place') {
      const place = map.places.features.find(
        ({ properties }) => properties.ref.toLowerCase() === end.ref.toLowerCase(),
      );
      if (place === undefined || !rules.seen(place.properties.audience)) {
        return { reason: 'unknown_place' };
      }
      const { level } = place.properties;
      const [door] = hits(level, place.geometry.coordinates, false);
      const usable = hits(level, place.geometry.coordinates, true);
      if (door === undefined || usable[0] === undefined) return { reason: 'no_route' };
      // The path at the door, or one no more than 3 m further that this traveller may use.
      const over = usable[0].distance - (door.distance + 3);
      if (Math.abs(over) < HAIR_M) return 'unsure';
      return over > 0 ? { reason: 'no_route' } : standOn(level, usable);
    }
    const level = map.levels.features.find(
      ({ properties }) => properties.ref.toLowerCase() === end.level.toLowerCase(),
    );
    if (level === undefined || !rules.seen(level.properties.audience)) {
      return { reason: 'unknown_level' };
    }
    const usable = hits(level.properties.ref, [end.lon, end.lat], true);
    // Within 30 m, or within the fix's own accuracy up to 50 m.
    const reach = Math.max(Math.min(end.accuracyM ?? 0, 50), 30);
    if (usable[0] === undefined) return { reason: 'off_map' };
    if (Math.abs(usable[0].distance - reach) < HAIR_M) return 'unsure';
    return usable[0].distance > reach
      ? { reason: 'off_map' }
      : standOn(level.properties.ref, usable);
  };
  const start = stand(request.from);
  if (start === 'unsure') return { kind: 'unsure' };
  if ('reason' in start) return { kind: 'none', reason: start.reason };
  const end = stand(request.to);
  if (end === 'unsure') return { kind: 'unsure' };
  if ('reason' in end) return { kind: 'none', reason: end.reason };

  const ways = new Map<string, { to: string; seconds: number }[]>();
  const way = (from: string, to: string, seconds: number) => {
    ways.set(from, [...(ways.get(from) ?? []), { to, seconds }]);
  };
  paths.forEach(({ properties }, n) => {
    if (!rules.pathOpen(properties)) return;
    const [a, b] = [key(properties.level, first(n)), key(properties.level, last(n))];
    const seconds = alongOf[n]!.at(-1)! / rules.pace;
    way(a, b, seconds);
    if (rules.pathBack(properties)) way(b, a, seconds);
  });
  for (const { properties, geometry } of map.connectors.features) {
    properties.levels.forEach((from, i) => {
      properties.levels.forEach((to, j) => {
        if (rules.rideRefused(properties, i, j) !== null) return;
        const [a, b] = [geometry.coordinates[i]!, geometry.coordinates[j]!];
        way(key(from, a), key(to, b), rules.rideSeconds(properties, i, j, haversineM(a, b)));
      });
    });
  }
  const [startPath, endPath] = [paths[start.path]!.properties, paths[end.path]!.properties];
  const [S, E] = [start.node ?? '#start', end.node ?? '#end'];
  if (start.node === null) {
    way(S, key(start.level, last(start.path)), (start.total - start.along) / rules.pace);
    if (rules.pathBack(startPath))
      way(S, key(start.level, first(start.path)), start.along / rules.pace);
  }
  if (end.node === null) {
    way(key(end.level, first(end.path)), E, end.along / rules.pace);
    if (rules.pathBack(endPath))
      way(key(end.level, last(end.path)), E, (end.total - end.along) / rules.pace);
  }
  const onOnePath = start.node === null && end.node === null && start.path === end.path;
  if (onOnePath && (end.along >= start.along || rules.pathBack(startPath))) {
    way(S, E, Math.abs(end.along - start.along) / rules.pace);
  }
  // Every way that visits no point twice, cut off only when already slower than the best.
  let best = Infinity;
  let tried = 0;
  const visited = new Set<string>();
  const walk = (at: string, seconds: number): void => {
    tried += 1;
    if (at === E) {
      best = Math.min(best, seconds);
      return;
    }
    visited.add(at);
    for (const next of ways.get(at) ?? []) {
      if (!visited.has(next.to) && seconds + next.seconds <= best)
        walk(next.to, seconds + next.seconds);
    }
    visited.delete(at);
  };
  walk(S, 0);
  if (tried > 3_000_000) return { kind: 'unsure' };
  return best === Infinity
    ? { kind: 'none', reason: 'no_route' }
    : { kind: 'route', seconds: best };
}

/** What a route of the engine breaks, by the document's rules; empty when nothing. */
function broken(
  map: Document,
  request: WayfindingRouteRequestV2,
  route: WayfindingRouteV2,
): string[] {
  const rules = rulesOf(map, request);
  const faults: string[] = [];
  let seconds = 0;
  route.legs.forEach((leg, n) => {
    if (!rules.seen(rules.level(leg.level.ref).audience)) faults.push('a hidden level');
    let at: Point = leg.coordinates[0]!;
    for (const piece of leg.pieces) {
      const path = map.paths.features[piece.path]!;
      if (path.properties.level !== leg.level.ref) faults.push('a path of another level');
      if (!rules.pathOpen(path.properties)) faults.push('a path this traveller may not use');
      if (!piece.forward && !rules.pathBack(path.properties)) faults.push('against a one-way path');
      const [from, to] = [piece.coordinates[0]!, piece.coordinates.at(-1)!];
      if (from[0] !== at[0] || from[1] !== at[1]) faults.push('pieces that do not join');
      at = to;
      const points = path.geometry.coordinates;
      for (const point of piece.coordinates) {
        const off = Math.min(
          ...points.slice(1).map((b, k) => nearestOn(point, points[k]!, b).distance),
        );
        if (off > 0.01) faults.push('a piece off its path');
      }
      const length = piece.coordinates
        .slice(1)
        .reduce((sum, point, k) => sum + haversineM(piece.coordinates[k]!, point), 0);
      if (Math.abs(length - piece.lengthM) > 1e-3 + 1e-4 * length) faults.push("a piece's length");
      seconds += length / rules.pace;
    }
    const change = route.changes[n];
    if (change === undefined) return;
    const connector = map.connectors.features[change.connector]!;
    const { levels } = connector.properties;
    const [i, j] = [levels.indexOf(change.from.ref), levels.indexOf(change.to.ref)];
    const refused = rules.rideRefused(connector.properties, i, j);
    if (refused !== null) faults.push(refused);
    const from = connector.geometry.coordinates[i];
    if (from !== undefined && (from[0] !== at[0] || from[1] !== at[1])) {
      faults.push('a ride not from where the leg ended');
    }
    seconds += change.timeS;
  });
  if (Math.abs(seconds - route.timeS) > 1e-3 + 1e-4 * seconds)
    faults.push('a time that is not its parts');
  return faults;
}

// ---------------------------------------------------------------------------------------------
// The directions against the line.

/** The point `metres` back (or on) along a line from its vertex `from`, clipped to its ends. */
function alongLine(line: readonly Point[], from: number, metres: number, on: boolean): Point {
  let [at, left] = [from, metres];
  for (let next = on ? at + 1 : at - 1; next >= 0 && next < line.length; next += on ? 1 : -1) {
    const length = haversineM(line[at]!, line[next]!);
    if (length >= left) {
      const t = length === 0 ? 0 : left / length;
      const [a, b] = [line[at]!, line[next]!];
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    }
    left -= length;
    at = next;
  }
  return line[at]!;
}

/** The turn at `b` on the way from `a` to `c`, in degrees: positive is to the left. */
function turnAt(a: Point, b: Point, c: Point): number {
  const k = Math.cos(b[1] * RAD);
  const [ux, uy, vx, vy] = [(b[0] - a[0]) * k, b[1] - a[1], (c[0] - b[0]) * k, c[1] - b[1]];
  return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy) / RAD;
}

function misdirected(
  map: Document,
  route: WayfindingRouteV2,
  steps: readonly WayfindingStepV2[],
): string[] {
  const faults: string[] = [];
  const total = steps.reduce((sum, step) => sum + step.distanceM, 0);
  if (Math.abs(total - route.lengthM) > 1e-6 * Math.max(1, route.lengthM))
    faults.push('steps that do not add up');
  if (steps.at(-1)?.kind !== 'arrive') faults.push('no arrival');
  const changes = steps.filter((step) => step.change !== null);
  if (changes.length !== route.changes.length) faults.push('a change with no step');
  const layer = {
    place: 'places',
    landmark: 'places',
    connector: 'connectors',
    level: 'levels',
    building: 'buildings',
    path: 'paths',
  } as const;
  for (const step of steps) {
    for (const name of step.names) {
      const feature = map[layer[name.role]].features.find(
        ({ properties }) => properties.ref !== null && properties.ref === name.ref,
      );
      if (name.ref !== null && feature?.properties.name !== name.name)
        faults.push(`a name that is not the feature's: ${name.name}`);
      if (route.audience === 'public' && feature?.properties.audience === 'hidden')
        faults.push(`a hidden ${name.role} named: ${name.name}`);
    }
    const change = step.change === null ? undefined : route.changes[step.change];
    if (change !== undefined) {
      if (/ up /.test(step.text) && !(change.ordinalChange > 0))
        faults.push(`up, wrongly: ${step.text}`);
      if (/ down /.test(step.text) && !(change.ordinalChange < 0))
        faults.push(`down, wrongly: ${step.text}`);
      if (step.text.includes('outside') !== (step.kind === 'door' && change.to.outdoor))
        faults.push(`outside, wrongly: ${step.text}`);
    }
    if (
      step.kind === 'turn' &&
      step.turn !== null &&
      /(left|right)$/.test(step.turn) &&
      !step.turn.startsWith('keep')
    ) {
      const line = route.legs[step.leg]!.coordinates;
      const at = line.findIndex(
        (point) => point[0] === step.point[0] && point[1] === step.point[1],
      );
      if (at < 0) {
        faults.push('a turn off the line');
        continue;
      }
      // The line's own turn over 1.5 m and over 4 m either side: both against the word is a fault.
      const turns = [1.5, 4].map((m) =>
        turnAt(alongLine(line, at, m, false), line[at]!, alongLine(line, at, m, true)),
      );
      if (turns.every((turn) => Math.abs(turn) > 25 && turn > 0 !== step.turn?.endsWith('left')))
        faults.push(
          `${step.text} where the line turns ${turns.map((turn) => turn.toFixed(0)).join(' and ')} degrees to the left`,
        );
    }
    if (step.kind === 'arrive' && (step.side === 'left' || step.side === 'right')) {
      const line = route.legs.at(-1)!.coordinates;
      // Never looking back past the last turn said on this leg.
      const turned = steps.findLast(
        (other) => other.kind === 'turn' && other.leg === route.legs.length - 1,
      );
      const room = turned?.distanceM ?? Infinity;
      if (room < 0.2) continue;
      const angles = [1, 3].map((m) =>
        turnAt(
          alongLine(line, line.length - 1, Math.min(m, room), false),
          line.at(-1)!,
          route.end.asked,
        ),
      );
      if (
        angles.every(
          (angle) =>
            Math.abs(angle) > 40 && Math.abs(angle) < 140 && angle > 0 !== (step.side === 'left'),
        )
      )
        faults.push(
          `${step.text} where the place is ${angles.map((angle) => angle.toFixed(0)).join(' and ')} degrees to the left`,
        );
    }
  }
  return faults;
}

describe('the route engine against an independent judge', () => {
  it('answers as an exhaustive search of the checked document does, and says the way the line goes', () => {
    const judged = { routes: 0, refusals: 0, maps: 0 };
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0x7fffffff }), (seed) => {
        const r = seeded(seed);
        const checked = checkWayfindingMapV2(drawMap(r));
        // A drawing the checker refuses (a place whose door is hidden, a duplicate path) is no map.
        if (!checked.ok) return;
        judged.maps += 1;
        const map = checked.checked.map;
        const graph = buildWayfindingGraphV2(checked.checked);
        for (let n = 0; n < REQUESTS; n += 1) {
          const request = drawRequest(r, map);
          const told = `request ${String(n)}: ${JSON.stringify(request)}`;
          const expected = judge(map, request);
          if (expected.kind === 'unsure') continue;
          const answer = findWayfindingRouteV2(graph, request);
          if (expected.kind === 'none') {
            expect(answer, told).toMatchObject({ kind: 'none', reason: expected.reason });
            judged.refusals += 1;
            continue;
          }
          if (answer.kind !== 'route')
            throw new Error(`no route where one takes ${String(expected.seconds)} s; ${told}`);
          expect(broken(map, request, answer), told).toEqual([]);
          // To a centimetre at walking pace, and a ten-thousandth: the two measure metres differently.
          expect(Math.abs(answer.timeS - expected.seconds), told).toBeLessThan(
            0.01 + 1e-4 * expected.seconds,
          );
          expect(misdirected(map, answer, describeWayfindingRouteV2(answer, graph)), told).toEqual(
            [],
          );
          judged.routes += 1;
        }
      }),
      { numRuns: MAPS },
    );
    // Self-check: the drawing makes maps the checker accepts, and routes on them. A hundred
    // seeds give about 88 maps, 200 routes and 494 refusals; in 150 runs never fewer than 79,
    // 150 and 430, so half the seeds is a floor that chance does not reach.
    expect(judged.maps).toBeGreaterThan(MAPS / 2);
    expect(judged.routes).toBeGreaterThan(MAPS / 2);
    expect(judged.refusals).toBeGreaterThan(MAPS / 2);
  });
});
