/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  measureWayfindingV2,
  parseWayfindingMapV2,
  WAYFINDING_V2_LIMITS,
  WAYFINDING_VERSION_MAX_WARNING_CODES,
  WAYFINDING_WARNING_CODE_PATTERN,
  type WayfindingMapV2,
  type WayfindingPathV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import {
  checkWayfindingMapV2,
  WAYFINDING_V2_CHECKS,
  WAYFINDING_V2_FAULT_CODES,
  WAYFINDING_V2_WARNING_CODES,
  type WayfindingCheckV2Result,
  type WayfindingFaultCodeV2,
  type WayfindingFaultV2,
  type WayfindingWarningCodeV2,
  type WayfindingWarningV2,
} from './wayfinding-check-v2.ts';
import {
  crowdedSite,
  gridSiteAtTheLimits,
  hubSite,
  scribbleSite,
  sizeOf,
} from './wayfinding-check-v2.test-support.ts';
import {
  assertCheckedWayfindingMap,
  CheckedWayfindingMap,
  WAYFINDING_PLACE_SNAP_M,
} from './wayfinding-checked.ts';
import { buildWayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { deriveWayfindingPublicMap } from './wayfinding-public.ts';
import { findWayfindingRouteV2 } from './wayfinding-route-v2.ts';
import {
  areaV2,
  box,
  buildingV2,
  CONNECTOR_V2,
  connectorV2,
  levelV2,
  mapV2,
  PATH_V2,
  pathV2,
  PLACE_V2,
  placeV2,
  wayfindingV2Fixture,
  type Metres,
} from './wayfinding-v2.test-support.ts';
import { walkToRoom, westernFixture } from './wayfinding-west.test-support.ts';
import { at, metresBetween } from './wayfinding.test-support.ts';
import { WORKED_TEST_TIMEOUT_MS, workedMs } from './worked-ms.test-support.ts';

// The maps here are INVENTED, in metres around the fixture origin (longitude 135, latitude -30).

/** One outdoor level a kilometre across, with `paths` and `places` (one office by default). */
function yard(paths: WayfindingPathV2[], places?: WayfindingPlaceV2[]): WayfindingMapV2 {
  return mapV2({
    levels: [
      levelV2('ground', 0, box(-600, -600, 600, 600), {
        name: 'Ground',
        short_name: 'G',
        outdoor: true,
      }),
    ],
    places: places ?? [placeV2('office', 'ground', 'office', 'Office', [1, 1])],
    paths,
  });
}

/** One floor of a building, with `paths` and one office. */
function floor(paths: WayfindingPathV2[]): WayfindingMapV2 {
  return mapV2({
    levels: [levelV2('g', 0, box(-100, -100, 200, 200), { building: 'main' })],
    buildings: [buildingV2('main', box(-100, -100, 200, 200))],
    places: [placeV2('office', 'g', 'office', 'Office', [1, 1])],
    paths: paths.map((path) => ({ ...path, properties: { ...path.properties, level: 'g' } })),
  });
}

const walk = (...points: Metres[]) => pathV2('ground', points);

function refused(result: WayfindingCheckV2Result): readonly WayfindingFaultV2[] {
  if (result.ok) throw new Error('the map was accepted');
  return result.faults;
}

function accepted(result: WayfindingCheckV2Result): Extract<WayfindingCheckV2Result, { ok: true }> {
  if (!result.ok) {
    throw new Error(
      `the map was refused: ${result.faults.map(({ message }) => message).join(' | ')}`,
    );
  }
  return result;
}

const faultsOf = (map: unknown) => refused(checkWayfindingMapV2(map));
const faultCodes = (map: unknown) => faultsOf(map).map(({ code }) => code);
const warningsOf = (map: unknown) => accepted(checkWayfindingMapV2(map)).warnings;
const warningCodes = (map: unknown) => warningsOf(map).map(({ code }) => code);

/** The one finding of `code`. */
function only<Finding extends { code: string }>(
  findings: readonly Finding[],
  code: string,
): Finding {
  const found = findings.filter((finding) => finding.code === code);
  if (found.length !== 1) {
    throw new Error(
      `${found.length} findings of ${code} among ${findings.map((f) => f.code).join()}`,
    );
  }
  return found[0] as Finding;
}

/** How far a finding points from `where`, in metres. */
function away(finding: { at: { lon: number; lat: number } | null }, where: Metres): number {
  if (finding.at === null) throw new Error('the finding points nowhere');
  return metresBetween([finding.at.lon, finding.at.lat], at(where[0], where[1]));
}

describe('the building fixture', () => {
  it('passes the checker with no fault and no warning, and comes back as it went in', () => {
    const result = accepted(checkWayfindingMapV2(wayfindingV2Fixture()));
    expect(result.warnings).toEqual([]);
    expect(result.checked.map).toEqual(wayfindingV2Fixture());
    expect(CheckedWayfindingMap.is(result.checked)).toBe(true);
    expect(() => {
      assertCheckedWayfindingMap(result.checked);
    }).not.toThrow();
  });

  it('reports who reaches what: the whole map, then its public part', () => {
    const { reachability } = accepted(checkWayfindingMapV2(wayfindingV2Fixture()));
    const counts = reachability.map(({ reached, arriveOnly, leaveOnly, ...count }) => {
      expect(reached).toHaveLength(count.connected);
      expect([...arriveOnly, ...leaveOnly]).toEqual([]);
      return count;
    });
    expect(reachability[2]?.reached).toEqual([
      PLACE_V2.gate,
      PLACE_V2.parking,
      PLACE_V2.basementParking,
    ]);
    expect(counts).toEqual([
      // The gate stands on a road for vehicles only, 80 m from the footpath.
      { scope: 'map', profile: 'walk', places: 7, connected: 7 },
      { scope: 'map', profile: 'step_free', places: 7, connected: 7 },
      // The gate, the visitor parking and the basement parking.
      { scope: 'map', profile: 'vehicle', places: 3, connected: 3 },
      // Without the plant room.
      { scope: 'public', profile: 'walk', places: 6, connected: 6 },
      { scope: 'public', profile: 'step_free', places: 6, connected: 6 },
      { scope: 'public', profile: 'vehicle', places: 3, connected: 3 },
    ]);
  });

  it('is left as it was given: not changed, and not frozen', () => {
    const map = wayfindingV2Fixture();
    const result = accepted(checkWayfindingMapV2(map));
    expect(map).toEqual(wayfindingV2Fixture());
    expect(result.checked.map).not.toBe(map);
    expect(Object.isFrozen(map)).toBe(false);
    expect(Object.isFrozen(map.paths.features[0]?.geometry.coordinates)).toBe(false);
    expect(Object.isFrozen(result.checked.map.paths.features[0]?.geometry.coordinates)).toBe(true);
  });

  it('gives a map that passes again: what a phone is sent is what the server checked', () => {
    const { checked } = accepted(checkWayfindingMapV2(wayfindingV2Fixture()));
    const again = accepted(checkWayfindingMapV2(JSON.parse(JSON.stringify(checked.map))));
    expect(again.checked.map).toEqual(checked.map);
    expect(again.warnings).toEqual([]);
  });

  it('gives the same route and directions with the whole site west of Greenwich', () => {
    const site = westernFixture();
    expect(measureWayfindingV2(site).east).toBeLessThan(0);
    const east = accepted(checkWayfindingMapV2(wayfindingV2Fixture()));
    const west = accepted(checkWayfindingMapV2(site));
    expect(west.warnings).toEqual([]);

    const original = walkToRoom(east.checked);
    const moved = walkToRoom(west.checked);
    expect(moved.legs).toEqual(original.legs);
    expect(moved.connectors).toEqual(original.connectors);
    expect(moved.lengthM).toBeCloseTo(original.lengthM, 6);
    expect(moved.timeS).toBeCloseTo(original.timeS, 6);
    expect(moved.directions).toEqual(original.directions);
  });

  it('passes anywhere on the globe a map may lie', () => {
    // The same building at latitude 60 north and longitude 100 west, at latitude 70, and on
    // the equator near longitude 180.
    for (const [lon, lat] of [
      [-235, 90],
      [-235, 100],
      [44, 30],
    ] as const) {
      const moved = wayfindingV2Fixture();
      const shift = (point: [number, number]) => {
        point[0] = Math.round((point[0] + lon) * 1e7) / 1e7;
        point[1] = Math.round((point[1] + lat) * 1e7) / 1e7;
      };
      for (const layer of [moved.levels, moved.buildings, moved.areas]) {
        for (const { geometry } of layer.features) geometry.coordinates.flat().forEach(shift);
      }
      for (const { geometry } of moved.places.features) shift(geometry.coordinates);
      for (const layer of [moved.paths, moved.connectors]) {
        for (const { geometry } of layer.features) geometry.coordinates.forEach(shift);
      }
      const result = accepted(checkWayfindingMapV2(moved));
      expect(result.warnings).toEqual([]);
    }
  });
});

describe('what the checker reads', () => {
  it.each([
    ['nothing', null],
    ['text', '{"format":2}'],
    ['a list', []],
    ['an empty object', {}],
    ['a format 1 map', { roads: {}, places: {}, areas: {} }],
  ])('refuses %s as not a document', (_, value) => {
    const faults = faultsOf(value);
    expect(faults.length).toBeGreaterThan(0);
    expect(new Set(faults.map(({ code }) => code))).toEqual(new Set(['not_a_document']));
    expect(faults[0]?.message).toMatch(/^This is not a format 2 map: /);
  });

  it('names the layer and the feature of a problem, and never quotes its reference', () => {
    const map = wayfindingV2Fixture();
    const loose: { properties: Record<string, unknown> } = map.paths.features[3] as never;
    loose.properties.oneway = 'sometimes';
    const fault = only(faultsOf(map), 'not_a_document');
    expect(fault).toMatchObject({
      scope: 'map',
      layer: 'paths',
      featureIndex: 3,
      featureRef: null,
      at: null,
      profile: null,
    });
    expect(fault.message).toMatch(/in path 4 \(properties\.oneway\), /);
  });

  it('refuses a third coordinate, a coordinate past the latitude limit and a member it does not know', () => {
    const height = wayfindingV2Fixture();
    (
      height.places.features[0] as { geometry: { coordinates: number[] } }
    ).geometry.coordinates.push(12);
    expect(only(faultsOf(height), 'not_a_document')).toMatchObject({
      layer: 'places',
      featureIndex: 0,
    });

    const polar = wayfindingV2Fixture();
    (polar.paths.features[0] as { geometry: { coordinates: number[][] } }).geometry.coordinates[0] =
      [135, 85.5];
    expect(only(faultsOf(polar), 'not_a_document')).toMatchObject({
      layer: 'paths',
      featureIndex: 0,
    });

    const extra = { ...wayfindingV2Fixture(), crs: { type: 'name' } };
    expect(only(faultsOf(extra), 'not_a_document').message).toMatch(/a map has no member "crs"/);
  });

  it('takes no member from a prototype, and keeps a hostile member name out of the message', () => {
    const polluted: unknown = JSON.parse(
      JSON.stringify(wayfindingV2Fixture()).replace('{"format":2,', '{"__proto__":{"format":2},'),
    );
    expect(faultCodes(polluted)).toContain('not_a_document');
    expect(Object.prototype).not.toHaveProperty('format');

    // A name with a right-to-left override, a line break and a zero-width space in it.
    const hostile = { ...wayfindingV2Fixture(), ['gro‮und\n​']: 1 };
    const fault = only(faultsOf(hostile), 'not_a_document');
    expect(fault.message).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    expect(fault.message).toMatch(/ground/);
  });

  it('stops at a few problems, however many the document has', () => {
    const map = wayfindingV2Fixture();
    const bad: unknown[] = Array.from({ length: 19_000 }, () => ({ type: 'Feature', geometry: 7 }));
    const started = workedMs();
    const faults = faultsOf({ ...map, areas: { type: 'FeatureCollection', features: bad } });
    expect(workedMs() - started).toBeLessThan(1_000);
    expect(faults).toHaveLength(51);
    expect(faults[50]).toMatchObject({ code: 'more_faults_not_listed', layer: null });
    expect(faults[50]?.message).toMatch(/read no further than these 50 problems/);
  });

  it('reads a document only through the bounded parser, and makes a checked map in one place', () => {
    const source = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
    const checker = source('./wayfinding-check-v2.ts');
    for (const file of [
      checker,
      source('./wayfinding-public.ts'),
      source('./wayfinding-crossings.ts'),
    ]) {
      // The schema lists every problem of a hostile document; only the parser stops at a few.
      expect(file).not.toMatch(/WayfindingMapV2Schema|safeParse|\.parse\(/);
    }
    expect(checker.match(/parseWayfindingMapV2\(/g)).toHaveLength(1);
    expect(checker.match(/mintCheckedWayfindingMap\(/g)).toHaveLength(1);
    expect(source('./wayfinding-public.ts')).not.toMatch(/mintCheckedWayfindingMap/);
  });
});

describe('what the checker normalises without a word', () => {
  it('rounds coordinates to 7 decimals', () => {
    const map = yard([walk([0, 0], [100, 0])]);
    const [start] = map.paths.features[0]?.geometry.coordinates ?? [];
    if (start === undefined) throw new Error('the path has points');
    start[0] += 0.000_000_012;
    start[1] -= 0.000_000_049;
    const place = map.places.features[0]?.geometry.coordinates;
    if (place === undefined) throw new Error('the map has a place');
    place[0] += 0.000_000_04;
    const { checked } = accepted(checkWayfindingMapV2(map));
    const decimals = (value: number) => (String(value).split('.')[1] ?? '').length;
    for (const point of [
      ...(checked.map.paths.features[0]?.geometry.coordinates ?? []),
      checked.map.places.features[0]?.geometry.coordinates ?? [0, 0],
    ]) {
      expect(decimals(point[0])).toBeLessThanOrEqual(7);
      expect(decimals(point[1])).toBeLessThanOrEqual(7);
    }
    expect(checked.map.paths.features[0]?.geometry.coordinates[0]).toEqual(at(0, 0));
    // The document given keeps its own digits.
    expect(map.paths.features[0]?.geometry.coordinates[0]).not.toEqual(at(0, 0));
  });

  it('drops a coordinate that repeats the one before it, in a path and in an outline', () => {
    const map = yard([walk([0, 0], [0, 0], [50, 0], [50, 0], [100, 0])]);
    map.areas.features.push(areaV2('shed', 'ground', 'building', box(10, 10, 20, 20)));
    const ring = map.areas.features[0]?.geometry.coordinates[0];
    if (ring === undefined) throw new Error('the area has a ring');
    ring.splice(1, 0, at(10, 10));
    const { checked } = accepted(checkWayfindingMapV2(map));
    expect(checked.map.paths.features[0]?.geometry.coordinates).toEqual([
      at(0, 0),
      at(50, 0),
      at(100, 0),
    ]);
    expect(checked.map.areas.features[0]?.geometry.coordinates[0]).toHaveLength(5);
    expect(parseWayfindingMapV2(JSON.parse(JSON.stringify(checked.map))).ok).toBe(true);
  });

  it('joins two ends only when the document wrote the same digits for both', () => {
    // 0.4 cm apart: both round to the same coordinate, and were never snapped together.
    const map = yard([walk([0, 0], [100, 0]), walk([100, 0], [100, 80])]);
    const end = map.paths.features[1]?.geometry.coordinates[0];
    if (end === undefined) throw new Error('the path has points');
    end[0] += 0.000_000_04;
    const fault = only(faultsOf(map), 'unsnapped_ends');
    expect(fault).toMatchObject({ layer: 'paths', featureIndex: 1 });
    expect(fault.message).toMatch(
      /^Path 2 and path 1 end less than 0\.01 m apart: their end coordinates round to the same point but were written with different digits/,
    );
    expect(away(fault, [100, 0])).toBeLessThan(0.02);
    // Written alike, with as many digits as one likes, they join.
    const snapped = yard([walk([0, 0], [100, 0]), walk([100, 0], [100, 80])]);
    for (const n of [0, 1]) {
      const point = snapped.paths.features[n]?.geometry.coordinates[n === 0 ? 1 : 0];
      if (point !== undefined) point[0] += 0.000_000_04;
    }
    expect(warningCodes(snapped)).toEqual([]);
  });
});

/** A map that has exactly one fault, of one code, and what the fault says. */
interface FaultCase {
  readonly map: () => unknown;
  readonly layer: WayfindingFaultV2['layer'];
  readonly featureIndex: number | null;
  readonly featureRef?: string | null;
  readonly scope?: 'map' | 'public';
  /** Where the fault points, in metres from the origin; null for nowhere. */
  readonly at: Metres | null;
  readonly says: RegExp;
  /** Faults in all, when the one of this code is not alone. */
  readonly faults?: number;
}

const road = (...points: Metres[]) => walk(...points);

const FAULTS: Record<WayfindingFaultCodeV2, FaultCase> = {
  not_a_document: {
    map: () => ({ ...wayfindingV2Fixture(), format: 1 }),
    layer: null,
    featureIndex: null,
    at: null,
    says: /^This is not a format 2 map: in the map \(format\), the format of this kind of map is 2\. Export the map again/,
  },
  path_too_short: {
    map: () =>
      yard([
        road([0, 0], [100, 0]),
        pathV2(
          'ground',
          [
            [40, 40],
            [40, 40],
          ],
          { ref: 'stub' },
        ),
      ]),
    layer: 'paths',
    featureIndex: 1,
    featureRef: 'stub',
    at: [40, 40],
    says: /^Path 2 "stub" has fewer than two different points, so it has no length\. Delete it, or draw it again/,
  },
  ring_too_few_points: {
    map: () => {
      const map = yard([road([0, 0], [100, 0])]);
      map.areas.features.push(
        areaV2('shed', 'ground', 'building', [
          [10, 10],
          [10, 10],
          [20, 10],
        ]),
      );
      return map;
    },
    layer: 'areas',
    featureIndex: 0,
    featureRef: 'shed',
    at: [10, 10],
    says: /^The outline of area 1 "shed" has fewer than three different corners, so it encloses nothing/,
  },
  site_too_large: {
    map: () =>
      yard(
        [road([0, 0], [100, 0])],
        [
          placeV2('office', 'ground', 'office', 'Office', [1, 1]),
          placeV2('far-dock', 'ground', 'dock', 'Far Dock', [30_000, 0]),
        ],
      ),
    layer: 'places',
    featureIndex: 1,
    featureRef: 'far-dock',
    at: [30_000, 0],
    says: /^The map is 30\.6 km wide and 1\.2 km tall; one site is at most 20 km across\. The point furthest from the rest belongs to place 2 "far-dock": if it was drawn there by mistake, delete or move it\. .* Nothing else was checked\.$/,
  },
  path_is_loop: {
    map: () => yard([road([0, 0], [100, 0]), road([100, 0], [150, 50], [200, 0], [100, 0])]),
    layer: 'paths',
    featureIndex: 1,
    at: [100, 0],
    says: /^Path 2 starts and ends at the same point \(a closed loop\)\. Split it into two or more paths/,
  },
  unsnapped_ends: {
    map: () => yard([road([0, 0], [100, 0]), road([101, 0], [101, 100])]),
    layer: 'paths',
    featureIndex: 0,
    at: [100, 0],
    says: /^Path 1 and path 2 end 1\.00 m apart on level "ground" without joining, so a route cannot pass from one to the other\. If they should meet, move one end onto the other with snapping on, so that both have the same coordinate; if they should not, move the ends at least 2 m apart\.$/,
  },
  unsplit_junction: {
    map: () =>
      yard([
        road([0, 0], [100, 0]),
        pathV2(
          'ground',
          [
            [50, 0],
            [50, 80],
          ],
          { ref: 'side' },
        ),
      ]),
    layer: 'paths',
    featureIndex: 0,
    at: [50, 0],
    says: /^Path 2 "side" ends on path 1, but path 1 is not split there, so a route cannot turn from one onto the other: paths join only where both end on the same coordinate\. Split path 1 here, so that it becomes two paths that end at this point, and snap the end of path 2 "side" to the same point\.$/,
  },
  shared_interior_vertex: {
    map: () => yard([road([0, 0], [50, 50], [100, 0]), road([0, 100], [50, 50], [100, 100])]),
    layer: 'paths',
    featureIndex: 1,
    at: [50, 50],
    says: /^Path 2 and path 1 share a bend point here, but neither path ends there, so a route cannot turn from one onto the other\. If they join here, split both paths at this point/,
  },
  overlapping_paths: {
    map: () =>
      yard([
        pathV2(
          'ground',
          [
            [0, 0],
            [100, 0],
          ],
          { modes: 'both', oneway: 'vehicles' },
        ),
        pathV2(
          'ground',
          [
            [100, 0],
            [0, 0],
          ],
          { modes: 'both' },
        ),
      ]),
    layer: 'paths',
    featureIndex: 1,
    at: [50, 0],
    says: /^Path 2 and path 1 are drawn over the same stretch here \(100\.0 m of it\), so a route may take either line, and a path marked one-way can then be taken against its direction along the other line\. Draw each stretch once\./,
  },
  duplicate_path: {
    map: () =>
      yard([
        pathV2(
          'ground',
          [
            [-50, 0],
            [50, 0],
          ],
          { oneway: 'all' },
        ),
        road([50, 0], [49, 0.2], [-49, 0.2], [-50, 0]),
      ]),
    layer: 'paths',
    featureIndex: 1,
    at: [49, 0.2],
    says: /^Path 2 and path 1 join the same two junctions and run side by side, never more than 0\.20 m apart \(the snap distance of this level is 2 m\), so a route may take either, and a path marked one-way can then be taken against its direction along the other\. If one is a copy of the other, delete it\. If they are two real ways, draw them where they are on the ground: more than 2 m apart somewhere along the way\.$/,
  },
  path_doubles_back: {
    map: () => yard([road([0, 0], [100, 0], [40, 0])]),
    layer: 'paths',
    featureIndex: 0,
    at: [70, 0],
    says: /^Path 1 doubles back over itself here \(60\.0 m of it\): it is drawn along the same stretch twice/,
  },
  paths_cross: {
    map: () => yard([road([0, 0], [100, 0]), road([50, -50], [50, 50])]),
    layer: 'paths',
    featureIndex: 0,
    at: [50, 0],
    says: /^Path 1 and path 2 cross here without a junction, so a route cannot turn from one onto the other: paths join only where both end on the same coordinate\. If people can turn here, split both paths at this point so that all the pieces end on the same coordinate\. If one passes over the other, as on a bridge, it belongs on a level of its own, joined to this one by connectors\.$/,
  },
  path_crosses_itself: {
    map: () => yard([road([0, 0], [100, 0], [100, 50], [50, 50], [50, -50])]),
    layer: 'paths',
    featureIndex: 0,
    at: [50, 0],
    says: /^Path 1 crosses itself here without a junction, so a route cannot turn at this point\. Split the path at this point/,
  },
  too_crowded_to_check: {
    map: () => crowdedSite(),
    layer: null,
    featureIndex: null,
    at: null,
    says: /^The map has too many paths drawn close together to be checked: .* Delete the paths drawn over each other or scribbled in one spot, and check the map again\.$/,
  },
  connector_off_path_end: {
    map: () => {
      const map = wayfindingV2Fixture();
      // The lift's point on the first floor, a metre north of the end of the path to it.
      const lift = map.connectors.features[1]?.geometry.coordinates;
      if (lift !== undefined) lift[2] = at(40, 1);
      return map;
    },
    layer: 'connectors',
    featureIndex: 1,
    featureRef: CONNECTOR_V2.lift,
    at: [40, 1],
    says: /^The point of connector 2 "lift-a" on level "l1" is 1\.00 m from path 7, the nearest path of that level, and on no path's end\. A route changes level only where a path ends on the connector's point: end a path of level "l1" on this point with snapping on, so that both have the same coordinate, or move the point onto the end of a path\.$/,
  },
  place_far_from_path: {
    map: () =>
      yard(
        [road([0, 0], [100, 0])],
        [
          placeV2('office', 'ground', 'office', 'Office', [1, 1]),
          placeV2('shed', 'ground', 'office', 'Shed', [50, 51]),
        ],
      ),
    layer: 'places',
    featureIndex: 1,
    featureRef: 'shed',
    at: [50, 51],
    says: /^Place 2 "shed" is more than 50 m from every path of its level, "ground"\. A route starts and ends on the path nearest to the place, so a place with no path within 50 m cannot be reached: draw the path that leads to it, or move the place next to a path\.$/,
  },
  place_door_hidden: {
    map: () =>
      yard(
        [
          road([0, 0], [100, 0]),
          pathV2(
            'ground',
            [
              [0, 20],
              [100, 20],
            ],
            { audience: 'hidden' },
          ),
        ],
        [
          placeV2('office', 'ground', 'office', 'Office', [1, 1]),
          placeV2('shop', 'ground', 'shop', 'Shop', [50, 19]),
        ],
      ),
    layer: 'places',
    featureIndex: 1,
    featureRef: 'shop',
    at: [50, 19],
    says: /^Place 2 "shop" is public, but the path nearest to it \(path 2, 1\.00 m away\) is hidden; the nearest public path \(path 1\) is 19\.00 m from the place, 18\.00 m further\./,
  },
  nothing_public: {
    map: () => {
      const map = yard([road([0, 0], [100, 0])]);
      for (const place of map.places.features) place.properties.audience = 'hidden';
      return map;
    },
    layer: null,
    featureIndex: null,
    at: null,
    says: /^The map has no public level, no public place or no public path, so nothing of it could be published\./,
  },
  more_faults_not_listed: {
    // 120 side paths that all end on the middle of one long path.
    map: () =>
      yard([
        road([0, 0], [600, 0]),
        ...Array.from({ length: 120 }, (_, n) =>
          road([2 + n * 4, 0], [2 + n * 4, 30 + (n % 2) * 5]),
        ),
      ]),
    layer: null,
    featureIndex: null,
    at: null,
    says: /^More than 100 faults of the kind "unsplit_junction" were found; only the first 100 are listed\. Fix those and check the map again\.$/,
    faults: 101,
  },
};

describe('faults: each refuses the map', () => {
  it('has a case for every fault code', () => {
    expect(Object.keys(FAULTS).sort()).toEqual([...WAYFINDING_V2_FAULT_CODES].sort());
  });

  it.each(WAYFINDING_V2_FAULT_CODES)('%s', (code) => {
    const expected = FAULTS[code];
    const result = checkWayfindingMapV2(expected.map());
    const faults = refused(result);
    expect(faults.map((fault) => fault.code)).toHaveLength(expected.faults ?? 1);
    const fault = only(faults, code);
    expect(fault).toMatchObject({
      scope: expected.scope ?? 'map',
      layer: expected.layer,
      featureIndex: expected.featureIndex,
      featureRef: expected.featureRef ?? null,
      profile: null,
    });
    expect(fault.message).toMatch(expected.says);
    if (expected.at === null) expect(fault.at).toBeNull();
    else expect(away(fault, expected.at)).toBeLessThan(0.02);
  });
});

describe('the site', () => {
  it('measures the site in metres: 19.9 km across passes, 20.1 km does not', () => {
    const across = (metres: number) =>
      yard(
        [road([0, 0], [100, 0])],
        [
          placeV2('office', 'ground', 'office', 'Office', [1, 1]),
          placeV2('east', 'ground', 'office', 'East', [metres - 600, 0]),
        ],
      );
    const wide = across(19_900);
    wide.paths.features.push(road([19_200, 0], [19_300, 0]));
    expect(faultCodes(across(20_100))).toEqual(['site_too_large']);
    expect(accepted(checkWayfindingMapV2(wide)).checked.map.places.features).toHaveLength(2);
  });

  it('tells a site that is too tall as it tells one that is too wide', () => {
    const map = yard([road([0, 0], [100, 0])]);
    map.areas.features.push(areaV2('far', 'ground', 'yard', box(0, 25_000, 10, 25_010)));
    const fault = only(faultsOf(map), 'site_too_large');
    expect(fault).toMatchObject({ layer: 'areas', featureIndex: 0, featureRef: 'far' });
    expect(fault.message).toMatch(/^The map is 1\.2 km wide and 25\.6 km tall/);
  });
});

describe('the paths of a level', () => {
  it('lets paths meet where both end, and several at one junction', () => {
    const map = yard([
      road([0, 0], [100, 0]),
      road([100, 0], [200, 0]),
      road([100, 0], [100, 100]),
      road([100, -100], [100, 0]),
      road([100, 0], [180, 80]),
    ]);
    expect(accepted(checkWayfindingMapV2(map)).warnings).toEqual([]);
  });

  it('refuses a T-junction drawn without splitting the path that runs through', () => {
    // On the middle, on a bend, and 1.5 m short of the middle: none of them is a junction.
    const through = () => road([0, 0], [50, 0], [100, 0]);
    expect(
      only(faultsOf(yard([through(), road([25, 0], [25, 80])])), 'unsplit_junction').message,
    ).toMatch(/^Path 2 ends on path 1, but path 1 is not split there/);
    expect(
      only(faultsOf(yard([through(), road([50, 0], [50, 80])])), 'unsplit_junction').message,
    ).toMatch(/^Path 2 ends on path 1, but path 1 is not split there/);
    const short = only(faultsOf(yard([through(), road([25, 1.5], [25, 80])])), 'unsplit_junction');
    expect(short.message).toMatch(
      /^Path 2 ends 1\.50 m from the middle of path 1 without joining it/,
    );
    expect(short).toMatchObject({ layer: 'paths', featureIndex: 0 });
    expect(away(short, [25, 0])).toBeLessThan(0.02);
    // Whichever of the two comes first in the layer.
    expect(faultCodes(yard([road([25, 0], [25, 80]), through()]))).toEqual(['unsplit_junction']);
    // Split, it is a junction.
    expect(
      warningCodes(yard([road([0, 0], [25, 0]), road([25, 0], [100, 0]), road([25, 0], [25, 80])])),
    ).toEqual([]);
  });

  it('finds an end beside a long diagonal path, wherever along it', () => {
    for (const along of [0.03, 0.31, 0.5, 0.77, 0.98]) {
      const [x, y] = [along * 900, along * 700];
      // 1.9 m to the side of the diagonal, and 2.1 m.
      const beside = (gap: number): Metres => [
        x + (gap * 700) / Math.hypot(900, 700),
        y - (gap * 900) / Math.hypot(900, 700),
      ];
      const end = beside(1.9);
      const near = yard([
        road([-450, -350], [450, 350]),
        road([end[0] - 450, end[1] - 350], [end[0] - 450 + 60, end[1] - 350 - 80]),
      ]);
      expect(faultCodes(near)).toEqual(['unsplit_junction']);
      const far = beside(2.1);
      const clear = yard([
        road([-450, -350], [450, 350]),
        road([far[0] - 450, far[1] - 350], [far[0] - 450 + 60, far[1] - 350 - 80]),
      ]);
      // Clear of it by 10 cm: accepted, with a word about the dead end and the two pieces.
      expect(warningCodes(clear)).toEqual(['dead_end_near_path', 'network_in_pieces']);
    }
  });

  it('tells a path that ends on, or near, its own middle', () => {
    const on = only(
      faultsOf(yard([road([0, 0], [100, 0], [100, 50], [50, 50], [50, 0])])),
      'unsplit_junction',
    );
    expect(on.message).toMatch(/^Path 1 ends on its own middle, so a route cannot turn there/);
    expect(away(on, [50, 0])).toBeLessThan(0.02);
    const near = only(
      faultsOf(yard([road([0, 0], [100, 0], [100, 50], [50, 50], [50, 1.2])])),
      'unsplit_junction',
    );
    expect(near.message).toMatch(/^Path 1 ends 1\.20 m from its own middle/);
    // And one that starts on a later bend of its own.
    expect(faultCodes(yard([road([0, 0], [100, 0], [100, 50], [0, 0], [-50, 50])]))).toEqual([
      'unsplit_junction',
    ]);
  });

  it('tells ends that nearly meet once for each pair, and a short path once', () => {
    const three = yard([
      road([0, 0], [100, 0]),
      road([101, 0], [200, 0]),
      road([100.5, 1], [100.5, 100]),
    ]);
    expect(faultCodes(three)).toEqual(['unsnapped_ends', 'unsnapped_ends', 'unsnapped_ends']);
    // A path 1.5 m long between two junctions: one fault, about the path.
    const short = yard([
      road([0, 0], [100, 0]),
      road([100, 0], [101.5, 0]),
      road([101.5, 0], [200, 0]),
    ]);
    const fault = only(faultsOf(short), 'unsnapped_ends');
    expect(fault).toMatchObject({ layer: 'paths', featureIndex: 1 });
    expect(fault.message).toMatch(
      /^The two ends of path 2 are only 1\.50 m apart\. Ends closer than 2 m on this level are read as a snapping mistake/,
    );
    expect(faultsOf(short)).toHaveLength(1);
    // A hook whose ends come back within the snap distance of each other.
    expect(faultCodes(yard([road([0, 0], [50, 0], [50, 50], [0, 50], [0, 1.5])]))).toEqual([
      'unsnapped_ends',
    ]);
  });

  it('accepts ends further apart than the snap distance, with a warning for the dead ends', () => {
    const map = yard([road([0, 0], [100, 0]), road([102.5, 0], [200, 0])]);
    // Two dead ends that face each other: one warning for the pair.
    expect(warningCodes(map)).toEqual(['dead_end_near_path', 'network_in_pieces']);
  });

  it('measures in metres, never in degrees', () => {
    // At latitude -30 a degree of longitude is 87% of one of latitude: 0.00002 degrees are
    // 1.9 m east to west and 2.2 m north to south.
    const [lon, lat] = at(100, 0);
    const eastward = yard([road([0, 0], [100, 0]), road([150, 0], [200, 0])]);
    const start = eastward.paths.features[1]?.geometry.coordinates;
    if (start !== undefined) start[0] = [lon + 0.000_02, lat];
    expect(faultCodes(eastward)).toEqual(['unsnapped_ends']);
    const northward = yard([road([0, 0], [100, 0]), road([100, 50], [100, 100])]);
    const up = northward.paths.features[1]?.geometry.coordinates;
    if (up !== undefined) up[0] = [lon, lat + 0.000_02];
    expect(warningCodes(northward)).toContain('dead_end_near_path');
  });

  it('holds a floor to finer distances than the ground outdoors', () => {
    // Doors a metre apart: fine indoors, a snapping mistake on a site drawn from the air.
    const doors = [
      road([0, 0], [20, 0]),
      road([20, 0], [40, 0]),
      road([20, 0], [20, 3]),
      road([10, 1], [10, 3]),
    ];
    expect(faultCodes(yard(doors))).toEqual(['unsplit_junction']);
    expect(warningCodes(floor(doors))).toEqual(['dead_end_near_path', 'network_in_pieces']);
    // 0.3 m is a mistake indoors too, and a path 0.4 m long is too short for a floor.
    expect(faultCodes(floor([road([0, 0], [20, 0]), road([20.3, 0], [40, 0])]))).toEqual([
      'unsnapped_ends',
    ]);
    const stub = only(
      faultsOf(floor([road([0, 0], [20, 0]), road([20, 0], [20, 0.4])])),
      'unsnapped_ends',
    );
    expect(stub.message).toMatch(/Ends closer than 0\.5 m on this level/);
    expect(warningCodes(floor([road([0, 0], [20, 0]), road([20, 0], [20, 0.6])]))).toEqual([]);
  });

  it('joins nothing across levels: the same coordinate on two floors is two points', () => {
    const map = wayfindingV2Fixture();
    // A path of the first floor through the point where a path of the ground floor ends.
    map.paths.features.push(
      pathV2('l1', [
        [-2, 10],
        [-2, 20],
        [-2, 24],
      ]),
    );
    expect(accepted(checkWayfindingMapV2(map)).checked.map.paths.features).toHaveLength(15);
    // On the ground floor the same path is a bend on a junction.
    const same = wayfindingV2Fixture();
    same.paths.features.push(
      pathV2('g', [
        [-2, 10],
        [-2, 20],
        [-2, 24],
      ]),
    );
    expect(faultCodes(same)).toContain('unsplit_junction');
  });
});

describe('bends', () => {
  it('accepts a path with bends close to the junction it joins', () => {
    const map = yard([
      road([0, 0], [100, 0]),
      road([100, 0], [100.8, 0.8], [101, 2], [101, 100]),
      road([100, 0], [200, 0]),
    ]);
    expect(warningCodes(map)).toEqual([]);
  });

  it('accepts bends of two paths that are close because the paths leave one junction', () => {
    const map = yard([
      road([0, 0], [5, 0.8], [100, 20]),
      road([0, 0], [5, -0.8], [100, -20]),
      road([-50, 0], [0, 0]),
    ]);
    expect(warningCodes(map)).toEqual([]);
  });

  it('tells bends of paths that share no junction, and two paths that leave one side by side', () => {
    const apart = yard([
      road([0, 0], [50, 49.5], [100, 0]),
      road([0, 100], [50, 50.5], [100, 100]),
    ]);
    const fault = only(faultsOf(apart), 'shared_interior_vertex');
    expect(fault.message).toMatch(
      /^Path 1 and path 2 have bend points 1\.00 m apart here, but neither path ends there/,
    );
    expect(away(fault, [50, 49.5])).toBeLessThan(0.02);
    // Bends that close beyond the clearance of a junction the paths share: the two left the
    // junction side by side, which is told as one way drawn twice.
    const beyond = yard([
      road([0, 0], [15, 0.8], [100, 20]),
      road([0, 0], [15, -0.8], [100, -20]),
      road([-50, 0], [0, 0]),
    ]);
    expect(faultCodes(beyond)).toEqual(['duplicate_path']);
  });

  it('tells identical bends of two paths even beside the junction they share', () => {
    const map = yard([
      road([0, 0], [3, 3], [100, 20]),
      road([0, 0], [3, 3], [100, -20]),
      road([-50, 0], [0, 0]),
    ]);
    expect(faultCodes(map)).toContain('overlapping_paths');
    const crossing = yard([
      road([0, 0], [3, 3], [100, 20]),
      road([20, -30], [3, 3], [-20, 40]),
      road([-50, 0], [0, 0]),
    ]);
    expect(faultCodes(crossing)).toEqual(['shared_interior_vertex']);
  });

  it('refuses a bend that lies on another path, and warns of one that lies beside it', () => {
    const on = only(
      faultsOf(yard([road([0, 0], [100, 0]), road([30, 40], [50, 0], [70, 40])])),
      'paths_cross',
    );
    expect(on.message).toMatch(
      /^Path 2 and path 1 touch here without a junction \(a bend of path 2 lies on path 1\)/,
    );
    expect(on).toMatchObject({ layer: 'paths', featureIndex: 1 });
    expect(away(on, [50, 0])).toBeLessThan(0.02);
    // Beside it: accepted, with a word about the bend (and about the two pieces).
    expect(warningCodes(yard([road([0, 0], [100, 0]), road([30, 40], [50, 1], [70, 40])]))).toEqual(
      ['paths_nearly_touch', 'network_in_pieces'],
    );
    expect(
      warningCodes(yard([road([0, 0], [100, 0]), road([30, 40], [50, 2.5], [70, 40])])),
    ).toEqual(['network_in_pieces']);
  });

  it('refuses a path through one point twice', () => {
    const fault = only(
      faultsOf(yard([road([0, 0], [50, 50], [100, 0], [100, 100], [50, 50], [0, 100])])),
      'path_crosses_itself',
    );
    expect(fault.message).toMatch(/^Path 1 passes through one point twice here without a junction/);
    expect(away(fault, [50, 50])).toBeLessThan(0.02);
  });
});

describe('paths drawn over the same stretch', () => {
  const base = () => road([0, 0], [100, 0]);

  it.each<[string, WayfindingPathV2]>([
    ['a copy', road([0, 0], [100, 0])],
    ['a copy drawn the other way', road([100, 0], [0, 0])],
    ['a copy with an extra bend on the line', road([0, 0], [37, 0], [100, 0])],
    ['a copy a hair to the side (3 cm at its bend)', road([0, 0], [50, 0.03], [100, 0])],
    ['a path that shares part of the line', road([40, 0], [100, 0])],
    ['a path along the line that runs on past its end', road([100, 0], [60, 0])],
    [
      'a path that leaves the junction along the line, then turns away',
      road([0, 0], [30, 0.02], [60, 40]),
    ],
  ])('refuses %s', (_, copy) => {
    const faults = faultsOf(yard([base(), copy]));
    expect(faults.map(({ code }) => code)).toEqual(['overlapping_paths']);
    expect(faults[0]).toMatchObject({ layer: 'paths', featureIndex: 1 });
    expect(faults[0]?.message).toMatch(/^Path 2 and path 1 are drawn over the same stretch here/);
  });

  it('says how much is drawn twice, and where', () => {
    const fault = only(faultsOf(yard([base(), road([40, 0], [100, 0])])), 'overlapping_paths');
    expect(fault.message).toMatch(/\(60\.0 m of it\), so a route may take either line\. Draw/);
    expect(away(fault, [70, 0])).toBeLessThan(0.02);
  });

  it('accepts two different ways between the same two junctions, and paths end to end on one line', () => {
    expect(warningCodes(yard([base(), road([0, 0], [50, 30], [100, 0])]))).toEqual([]);
    expect(warningCodes(yard([base(), road([100, 0], [200, 0])]))).toEqual([]);
  });

  it('refuses a copy drawn beside a path, between the same two junctions', () => {
    // 10 cm to the side is not over the same stretch, and it is no other way either.
    const beside = only(
      faultsOf(yard([base(), road([0, 0], [50, 0.1], [100, 0])])),
      'duplicate_path',
    );
    expect(beside).toMatchObject({ layer: 'paths', featureIndex: 1 });
    expect(beside.message).toMatch(
      /never more than 0\.10 m apart \(the snap distance of this level is 2 m\), so a route may take either\. If one is a copy/,
    );
    expect(away(beside, [50, 0.1])).toBeLessThan(0.02);
    // The reviewer's case: a turnstile lane, and a two-way path 20 cm beside it the other way.
    const turnstile = yard([
      pathV2(
        'ground',
        [
          [-50, 0],
          [50, 0],
        ],
        { oneway: 'all' },
      ),
      road([50, 0], [49, 0.2], [-49, 0.2], [-50, 0]),
    ]);
    expect(faultCodes(turnstile)).toEqual(['duplicate_path']);
    // Whatever their direction: two two-way paths, and a copy with many bends.
    expect(
      faultCodes(yard([base(), road([100, 0], [75, 1.5], [50, -1.5], [25, 1.9], [0, 0])])),
    ).toEqual(['duplicate_path']);
    // A way that leaves the junction at an angle and parts from the other by more than the snap
    // distance is another way.
    expect(warningCodes(yard([base(), road([0, 0], [5, 2.1], [95, 2.1], [100, 0])]))).toEqual([]);
    // On a floor the snap distance is 0.5 m: 0.4 m beside is a copy, 0.6 m is a second way.
    expect(faultCodes(floor([base(), road([0, 0], [50, 0.4], [100, 0])]))).toEqual([
      'duplicate_path',
    ]);
    expect(faultCodes(floor([base(), road([0, 0], [50, 0.4], [100, 0])]))).toHaveLength(1);
    expect(warningCodes(floor([base(), road([0, 0], [1, 0.6], [99, 0.6], [100, 0])]))).toEqual([]);
  });

  it('refuses two paths that run side by side, whatever junctions they end at', () => {
    // The reviewer's map: a turnstile lane, a stub at each end of it, and between the stubs' far
    // ends a two-way path 20 cm beside the lane for 98 m. The copy joins neither of the lane's
    // junctions, and the route finder walked it against the turnstile.
    const lane = pathV2(
      'ground',
      [
        [-50, 0],
        [50, 0],
      ],
      { oneway: 'all' },
    );
    const stubs = [road([50, 0], [50, 1]), road([-50, 0], [-50, 1])];
    const copy = (gap: number) => road([50, 1], [49, gap], [-49, gap], [-50, 1]);
    for (const level of [floor, yard]) {
      const fault = only(faultsOf(level([lane, ...stubs, copy(0.2)])), 'duplicate_path');
      expect(fault).toMatchObject({ layer: 'paths', featureIndex: 3, scope: 'map' });
      expect(fault.message).toMatch(
        /^Path 4 and path 1 run within 0\.5 m of each other for 99\.0 m here, so a route may take either, and a path marked one-way can then be taken against its direction along the other\. Two paths are two ways only where they are apart\. If one is a copy of the other, delete it\. If they are two real ways, draw them where they are on the ground, more than 0\.5 m apart, and let them meet at a junction: two paths may leave a junction side by side for 2 m and no further\.$/,
      );
      expect(away(fault, [0, 0.2])).toBeLessThan(0.3);
    }
    // 0.45 m beside is one way drawn twice; 0.6 m beside is a way of its own, on a floor.
    expect(faultCodes(floor([lane, ...stubs, copy(0.45)]))).toEqual(['duplicate_path']);
    expect(accepted(checkWayfindingMapV2(floor([lane, ...stubs, copy(0.6)]))).warnings).toEqual([]);
    // A copy in two pieces, and a copy beside a lane that is itself in two pieces.
    const halves = [road([50, 1], [49, 0.2], [0, 0.2]), road([0, 0.2], [-49, 0.2], [-50, 1])];
    expect(new Set(faultCodes(floor([lane, ...stubs, ...halves])))).toEqual(
      new Set(['duplicate_path']),
    );
    const split = [
      pathV2(
        'ground',
        [
          [-50, 0],
          [0, 0],
        ],
        { oneway: 'all' },
      ),
      pathV2(
        'ground',
        [
          [0, 0],
          [50, 0],
        ],
        { oneway: 'all' },
      ),
    ];
    expect(new Set(faultCodes(floor([...split, ...stubs, copy(0.2)])))).toEqual(
      new Set(['duplicate_path']),
    );
  });

  it('measures how far two paths keep within half a metre: 2 m is the most', () => {
    // On a floor, a path a metre beside another that comes within 0.4 m of it for `dip` metres.
    const dipping = (dip: number) =>
      floor([
        road([-20, 0], [20, 0]),
        road(
          [-20, 1],
          [-dip / 2 - 1, 1],
          [-dip / 2, 0.4],
          [dip / 2, 0.4],
          [dip / 2 + 1, 1],
          [20, 1],
        ),
        road([-20, 0], [-20, 1]),
        road([20, 0], [20, 1]),
      ]);
    // 1 m of it, and a little on each slope: under 2 m. The bends beside the path are told.
    expect(new Set(warningCodes(dipping(1)))).toEqual(new Set(['paths_nearly_touch']));
    const long = only(faultsOf(dipping(2.5)), 'duplicate_path');
    expect(long.message).toMatch(
      /^Path 2 and path 1 run within 0\.5 m of each other for 2\.\d m here/,
    );
    // Two paths that part at a junction: at 20 degrees they are within 0.5 m for 1.5 m, at 10
    // degrees for 2.9 m.
    const fork = (degrees: number) => {
      const turn = (degrees * Math.PI) / 180;
      return yard([
        road([-50, 0], [0, 0]),
        road([0, 0], [60, 0]),
        road([0, 0], [60 * Math.cos(turn), 60 * Math.sin(turn)]),
      ]);
    };
    expect(faultCodes(fork(10))).toEqual(['duplicate_path']);
    expect(only(faultsOf(fork(10)), 'duplicate_path').message).toMatch(/for 2\.9 m here/);
    expect(accepted(checkWayfindingMapV2(fork(20))).reachability).toHaveLength(6);
    // Paths that meet end to end, or at a right angle, share only their junction.
    expect(
      warningCodes(yard([road([0, 0], [50, 0]), road([50, 0], [100, 0]), road([50, 0], [50, 40])])),
    ).toEqual([]);
  });

  it('finds a path that doubles back over itself, exactly or a hair to the side', () => {
    const exact = only(
      faultsOf(yard([road([0, 0], [100, 0], [40, 0], [40, 50])])),
      'path_doubles_back',
    );
    expect(exact).toMatchObject({ layer: 'paths', featureIndex: 0 });
    const hair = only(
      faultsOf(yard([road([0, 0], [100, 0], [40, 0.03], [40, 50])])),
      'path_doubles_back',
    );
    expect(hair.message).toMatch(/^Path 1 doubles back over itself here \(60\.0 m of it\)/);
    // Out, round a loop and back along its own first stretch.
    const loop = road([0, 0], [100, 0], [100, 50], [150, 50], [150, 0.02], [60, 0.02], [60, -40]);
    expect(faultCodes(yard([loop]))).toEqual(['path_doubles_back']);
    // Back past its own start, which is a junction another path was drawn to first.
    const past = yard([road([0, -50], [0, 0]), road([0, 0], [100, 0], [-30, 0.03], [-30, 50])]);
    expect(only(faultsOf(past), 'path_doubles_back')).toMatchObject({ featureIndex: 1 });
    // A hairpin is a turn, not a doubling back: 3 m wide, and 20 cm wide.
    expect(warningCodes(yard([road([0, 0], [100, 0], [100, 3], [50, 3.5], [50, 50])]))).toEqual([]);
    expect(warningCodes(yard([road([0, 0], [100, 0], [100, 0.2], [50, 0.2], [50, 50])]))).toEqual(
      [],
    );
  });
});

describe('crossings', () => {
  it('refuses two paths that cross, wherever each lies in the layer', () => {
    const paths = [road([0, 0], [100, 0]), road([200, 200], [300, 200]), road([50, -50], [50, 50])];
    const fault = only(faultsOf(yard(paths)), 'paths_cross');
    expect(fault).toMatchObject({ layer: 'paths', featureIndex: 0 });
    expect(fault.message).toMatch(/^Path 1 and path 3 cross here without a junction/);
    expect(away(fault, [50, 0])).toBeLessThan(0.02);
  });

  it('refuses upright and level paths that cross, and a crossing 3 m from an end', () => {
    expect(faultCodes(yard([road([50, -50], [50, 50]), road([0, 0], [100, 0])]))).toEqual([
      'paths_cross',
    ]);
    expect(faultCodes(yard([road([0, 0], [100, 0]), road([97, -50], [97, 50])]))).toEqual([
      'paths_cross',
    ]);
    // A centimetre from the end, the pair is told by its end: an end that nearly meets a path.
    expect(faultCodes(yard([road([0, 0], [100, 0]), road([99.99, -50], [99.99, 50])]))).toEqual([
      'unsplit_junction',
    ]);
  });

  it('accepts a crossroads drawn as four paths that end on one point', () => {
    const map = yard([
      road([0, 0], [50, 0]),
      road([50, 0], [100, 0]),
      road([50, -50], [50, 0]),
      road([50, 0], [50, 50]),
    ]);
    expect(warningCodes(map)).toEqual([]);
  });

  it('tells one fault for a pair of paths, the gravest', () => {
    // The two cross twice and a stretch of one lies on the other: told as drawn over each other.
    const faults = faultsOf(
      yard([road([0, 0], [100, 0]), road([20, -20], [20, 20], [40, 0], [80, 0], [90, -30])]),
    );
    expect(faults.map(({ code }) => code)).toEqual(['overlapping_paths']);
  });

  it('lists a hundred crossings and says that there are more', () => {
    const rungs = Array.from({ length: 150 }, (_, n) =>
      road([4 + n * 4, -20 - (n % 2)], [4 + n * 4, 20]),
    );
    const faults = faultsOf(yard([road([0, 0], [700, 0]), ...rungs]));
    expect(faults.filter(({ code }) => code === 'paths_cross')).toHaveLength(
      WAYFINDING_V2_CHECKS.maxListedPerCheck,
    );
    expect(faults.at(-1)?.code).toBe('more_faults_not_listed');
  });
});

describe('connectors', () => {
  it('holds each point of a connector to the end of a path of its own level', () => {
    // On the middle of a path of its level.
    const middle = wayfindingV2Fixture();
    const stairs = middle.connectors.features[2]?.geometry.coordinates;
    if (stairs !== undefined) stairs[0] = at(20, 10);
    const onMiddle = only(faultsOf(middle), 'connector_off_path_end');
    expect(onMiddle).toMatchObject({
      layer: 'connectors',
      featureIndex: 2,
      featureRef: CONNECTOR_V2.stairs,
    });
    expect(onMiddle.message).toMatch(
      /^The point of connector 3 "stairs-a" on level "g" lies on the middle of path 5, not on its end: split path 5 there\./,
    );

    // On the end of a path of another level only: the front door's indoor point moved to where
    // only the outdoor road ends.
    const other = wayfindingV2Fixture();
    const door = other.connectors.features[0]?.geometry.coordinates;
    if (door !== undefined) door[1] = at(-20, 0);
    const wrongLevel = only(faultsOf(other), 'connector_off_path_end');
    expect(wrongLevel.message).toMatch(/on level "g" has no path of that level within 15 m\./);

    // Nowhere near a path.
    const lost = wayfindingV2Fixture();
    const ramp = lost.connectors.features[3]?.geometry.coordinates;
    if (ramp !== undefined) ramp[0] = at(-20, 80);
    expect(only(faultsOf(lost), 'connector_off_path_end').message).toMatch(
      /on level "b1" has no path of that level within 15 m\./,
    );
  });

  it('holds a connector point to the digits of the path end it lies on', () => {
    const map = wayfindingV2Fixture();
    const lift = map.connectors.features[1]?.geometry.coordinates[0];
    if (lift !== undefined) lift[0] += 0.000_000_03;
    const fault = only(faultsOf(map), 'connector_off_path_end');
    expect(fault.message).toMatch(
      /on level "b1" rounds to the end of path 14 but was written with different digits/,
    );
  });

  it('tells a bend under a connector point', () => {
    const map = wayfindingV2Fixture();
    map.paths.features.push(
      pathV2('l1', [
        [60, 0],
        [50, 10],
        [60, 20],
      ]),
    );
    map.connectors.features.push(
      connectorV2('stairs-b', 'stairs', [
        ['g', [40, 0]],
        ['l1', [50, 10]],
      ]),
    );
    expect(only(faultsOf(map), 'connector_off_path_end').message).toMatch(
      /lies on the middle of path 15, not on its end/,
    );
  });

  it('lets a lift stop where several paths end, and two connectors share a point', () => {
    const map = wayfindingV2Fixture();
    map.connectors.features.push(
      connectorV2('lift-b', 'lift', [
        ['g', [40, 0]],
        ['l1', [40, 0]],
      ]),
    );
    expect(warningCodes(map)).toEqual([]);
  });
});

describe('places', () => {
  it('measures a place to the nearest point of the nearest path of its own level', () => {
    const paths = [road([0, 0], [100, 0]), road([100, 0], [200, 100])];
    const office = (where: Metres) => [placeV2('office', 'ground', 'office', 'Office', where)];
    expect(warningCodes(yard(paths, office([50, 19])))).toEqual([]);
    const off = only(warningsOf(yard(paths, office([50, 30]))), 'place_off_path');
    expect(off).toMatchObject({
      layer: 'places',
      featureIndex: 0,
      featureRef: 'office',
      scope: 'map',
    });
    expect(off.message).toMatch(
      /^Place 1 "office" is 30 m from the nearest path \(path 1\)\. A route will end on that path, 30 m short of the place\./,
    );
    // 40 m from the diagonal path, measured square to it.
    const beside: Metres = [150 + 40 / Math.SQRT2, 50 - 40 / Math.SQRT2];
    expect(only(warningsOf(yard(paths, office(beside))), 'place_off_path').message).toMatch(
      /is 40 m from the nearest path \(path 2\)/,
    );
    expect(faultCodes(yard(paths, office([50, 50.5])))).toEqual(['place_far_from_path']);
    expect(warningCodes(yard(paths, office([50, 49.5])))).toEqual(['place_off_path']);
  });

  it('refuses a place whose level has no path, however near a path of another level is', () => {
    const map = wayfindingV2Fixture();
    map.levels.features.push(levelV2('roof', 2, box(-2, -25, 45, 25), { building: 'main' }));
    map.places.features.push(placeV2('terrace', 'roof', 'cafe', 'Terrace', [20, 0]));
    const fault = only(faultsOf(map), 'place_far_from_path');
    expect(fault.message).toMatch(/^Place 9 "terrace" is on level "roof", which has no path\./);
  });

  it('holds the distance the route finder snaps by', () => {
    expect(WAYFINDING_V2_CHECKS.outdoor.placeFaultM).toBe(WAYFINDING_PLACE_SNAP_M);
    expect(WAYFINDING_PLACE_SNAP_M).toBeLessThanOrEqual(50);
  });
});

/** Two floors joined by `connectors`: a hall on each, an office on the ground and a library upstairs. */
function twoFloors(connectors: WayfindingMapV2['connectors']['features']): WayfindingMapV2 {
  const footprint = box(-10, -30, 60, 30);
  return mapV2({
    levels: [
      levelV2('g', 0, footprint, { name: 'Ground Floor', short_name: 'G', building: 'main' }),
      levelV2('l1', 1, footprint, { name: 'Level 1', short_name: 'L1', building: 'main' }),
    ],
    buildings: [buildingV2('main', footprint)],
    places: [
      placeV2('office', 'g', 'office', 'Office', [10, 2]),
      placeV2('library', 'l1', 'library', 'Library', [10, 2]),
    ],
    paths: [
      pathV2('g', [
        [0, 0],
        [20, 0],
      ]),
      pathV2('g', [
        [20, 0],
        [40, 0],
      ]),
      pathV2('g', [
        [20, 0],
        [20, 20],
      ]),
      pathV2('l1', [
        [0, 0],
        [20, 0],
      ]),
      pathV2('l1', [
        [20, 0],
        [40, 0],
      ]),
      pathV2('l1', [
        [20, 0],
        [20, 20],
      ]),
    ],
    connectors,
  });
}

const liftAt40 = (properties = {}) =>
  connectorV2(
    'lift',
    'lift',
    [
      ['g', [40, 0]],
      ['l1', [40, 0]],
    ],
    properties,
  );
const stairsAt20 = (properties = {}) =>
  connectorV2(
    'stairs',
    'stairs',
    [
      ['g', [20, 20]],
      ['l1', [20, 20]],
    ],
    properties,
  );

describe('reachability, for each profile and by direction', () => {
  it('follows a one-way road: a dock behind one drawn the wrong way is told', () => {
    // Gate - junction two-way; the dock road is one-way for vehicles, drawn FROM the dock.
    const site = (dockRoad: WayfindingPathV2) =>
      yard(
        [
          pathV2(
            'ground',
            [
              [0, 0],
              [100, 0],
            ],
            { modes: 'both' },
          ),
          pathV2(
            'ground',
            [
              [100, 0],
              [100, 100],
            ],
            { modes: 'both' },
          ),
          dockRoad,
        ],
        [
          placeV2('gate', 'ground', 'gate', 'Main Gate', [0, 3]),
          placeV2('office', 'ground', 'office', 'Office', [100, 97]),
          placeV2('dock-3', 'ground', 'dock', 'Dock 3', [197, 3]),
        ],
      );
    const outOnly = site(
      pathV2(
        'ground',
        [
          [200, 0],
          [100, 0],
        ],
        { modes: 'both', oneway: 'vehicles' },
      ),
    );
    const result = accepted(checkWayfindingMapV2(outOnly));
    const warning = only(result.warnings, 'place_unreachable');
    expect(warning).toMatchObject({
      scope: 'map',
      layer: 'places',
      featureIndex: 2,
      featureRef: 'dock-3',
      profile: 'vehicle',
    });
    expect(warning.message).toMatch(
      /^No route for a vehicle leads to "Dock 3", Ground \(place 3 "dock-3"\) from the other places, though routes lead away from it\. Check the direction of the one-way paths and of the connectors around it\.$/,
    );
    expect(away(warning, [197, 3])).toBeLessThan(0.02);
    expect(result.reachability[2]).toMatchObject({ arriveOnly: [], leaveOnly: ['dock-3'] });
    expect(result.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'vehicle',
        places: 3,
        connected: 2,
      }),
    );
    // On foot the road is taken either way.
    expect(result.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'walk',
        places: 3,
        connected: 3,
      }),
    );

    // Drawn towards the dock, a truck gets in and never out.
    const inOnly = site(
      pathV2(
        'ground',
        [
          [100, 0],
          [200, 0],
        ],
        { modes: 'both', oneway: 'vehicles' },
      ),
    );
    expect(only(warningsOf(inOnly), 'place_unreachable').message).toMatch(
      /^No route for a vehicle leads away from "Dock 3", Ground \(place 3 "dock-3"\) to the other places, though routes reach it\./,
    );
    // Two-way, nothing is told.
    expect(
      warningCodes(
        site(
          pathV2(
            'ground',
            [
              [100, 0],
              [200, 0],
            ],
            { modes: 'both' },
          ),
        ),
      ),
    ).toEqual([]);
  });

  it('follows a path that is one-way for everyone, on foot too', () => {
    const map = yard(
      [
        road([0, 0], [100, 0]),
        pathV2(
          'ground',
          [
            [100, 0],
            [200, 0],
          ],
          { oneway: 'all' },
        ),
      ],
      [
        placeV2('office', 'ground', 'office', 'Office', [1, 1]),
        placeV2('exit', 'ground', 'office', 'Way Out', [200, 3]),
      ],
    );
    const warnings = warningsOf(map).filter(({ code }) => code === 'place_unreachable');
    // Told on foot; step-free only tells what is fine on foot.
    expect(warnings.map(({ profile, featureRef }) => [profile, featureRef])).toEqual([
      ['walk', 'exit'],
    ]);
    expect(warnings[0]?.message).toMatch(
      /^No route on foot leads away from "Way Out", Ground \(place 2 "exit"\)/,
    );
  });

  it('lets a gate be the way in only, or the way out only', () => {
    const map = yard(
      [
        pathV2(
          'ground',
          [
            [0, 0],
            [100, 0],
          ],
          { modes: 'vehicle', oneway: 'vehicles' },
        ),
        pathV2(
          'ground',
          [
            [100, 0],
            [100, 100],
          ],
          { modes: 'vehicle' },
        ),
        pathV2(
          'ground',
          [
            [100, 0],
            [200, 0],
          ],
          { modes: 'vehicle', oneway: 'vehicles' },
        ),
      ],
      [
        placeV2('in', 'ground', 'gate', 'Gate In', [0, 3]),
        placeV2('dock', 'ground', 'dock', 'Dock', [100, 97]),
        placeV2('out', 'ground', 'gate', 'Gate Out', [200, 3]),
      ],
    );
    const result = accepted(checkWayfindingMapV2(map));
    // Nothing about the gates, and nothing about walking: a depot of gates and docks has
    // nowhere to walk to.
    expect(result.warnings).toEqual([]);
    // With an office in it, that no path can be walked is told once for each walking profile.
    map.places.features.push(placeV2('office', 'ground', 'office', 'Office', [100, 50]));
    expect(warningsOf(map).map(({ code, profile }) => [code, profile])).toEqual([
      ['profile_has_no_paths', 'walk'],
      ['profile_has_no_paths', 'step_free'],
    ]);
    expect(result.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'vehicle',
        places: 3,
        connected: 1,
      }),
    );
    // No path of the map can be walked: nothing is said of walking.
    expect(result.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'walk',
        places: 0,
        connected: 0,
      }),
    );
  });

  it("follows a connector's direction: an escalator up, and no way down", () => {
    const up = twoFloors([
      connectorV2(
        'escalator',
        'escalator',
        [
          ['g', [40, 0]],
          ['l1', [40, 0]],
        ],
        { direction: 'forward' },
      ),
    ]);
    const warnings = warningsOf(up);
    expect(warnings.map(({ code, profile, featureRef }) => [code, profile, featureRef])).toEqual([
      ['place_unreachable', 'walk', 'library'],
    ]);
    expect(warnings[0]?.message).toMatch(
      /^No route on foot leads away from "Library", Level 1 \(place 2 "library"\)/,
    );
    const down = twoFloors([
      connectorV2(
        'escalator',
        'escalator',
        [
          ['g', [40, 0]],
          ['l1', [40, 0]],
        ],
        { direction: 'backward' },
      ),
    ]);
    expect(warningsOf(down)[0]?.message).toMatch(/^No route on foot leads to "Library", Level 1/);
    // One up and one down: nothing to tell on foot.
    const both = twoFloors([
      connectorV2(
        'up',
        'escalator',
        [
          ['g', [40, 0]],
          ['l1', [40, 0]],
        ],
        { direction: 'forward' },
      ),
      connectorV2(
        'down',
        'escalator',
        [
          ['g', [20, 20]],
          ['l1', [20, 20]],
        ],
        { direction: 'backward' },
      ),
    ]);
    expect(warningsOf(both).map(({ profile }) => profile)).toEqual(['step_free']);
  });

  it("follows a connector's modes: a ramp for vehicles takes nobody on foot", () => {
    const map = twoFloors([
      connectorV2(
        'ramp',
        'ramp',
        [
          ['g', [40, 0]],
          ['l1', [40, 0]],
        ],
        { modes: 'vehicle' },
      ),
    ]);
    const warning = only(
      warningsOf(map).filter(({ profile }) => profile === 'walk'),
      'place_unreachable',
    );
    expect(warning.message).toMatch(
      /^No route on foot joins "Library", Level 1 \(place 2 "library"\) to the other places\. Check that the paths around it end on the same coordinates/,
    );
    // The ramp still joins the floors, for vehicles: the network is in one piece.
    expect(warningCodes(map)).not.toContain('network_in_pieces');
  });

  it('gives the step-free profile its own report: stairs alone reach no upper floor', () => {
    const stairs = twoFloors([stairsAt20()]);
    const result = accepted(checkWayfindingMapV2(stairs));
    const warning = only(result.warnings, 'place_unreachable');
    expect(warning).toMatchObject({
      profile: 'step_free',
      featureRef: 'library',
      layer: 'places',
      featureIndex: 1,
    });
    expect(warning.message).toMatch(
      /^No step-free route joins "Library", Level 1 \(place 2 "library"\) to the other places\./,
    );
    expect(result.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'walk',
        places: 2,
        connected: 2,
      }),
    );
    expect(result.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'step_free',
        places: 2,
        connected: 1,
      }),
    );
    // With a lift, none.
    expect(warningCodes(twoFloors([stairsAt20(), liftAt40()]))).toEqual([]);
    // A lift marked not step-free does not count, and is itself worth a look.
    expect(warningCodes(twoFloors([liftAt40({ step_free: false })])).sort()).toEqual([
      'connector_step_free_unusual',
      'place_unreachable',
    ]);
  });

  it('tells a path that is not step-free on the only way', () => {
    const map = twoFloors([liftAt40()]);
    const hall = map.paths.features[4];
    if (hall !== undefined) hall.properties.step_free = false;
    const warning = only(warningsOf(map), 'place_unreachable');
    expect(warning).toMatchObject({ profile: 'step_free', featureRef: 'library' });
  });

  it('stands a place at its door, the nearest path, or on a path no more than 3 m further', () => {
    // A road for vehicles along y = 0 and a footpath along y = `footpath`, joined at each end
    // by a path for both. The office is 2 m from the road: the road is its door.
    const site = (footpath: number, places: WayfindingPlaceV2[]) =>
      yard(
        [
          pathV2(
            'ground',
            [
              [0, 0],
              [200, 0],
            ],
            { modes: 'vehicle' },
          ),
          pathV2('ground', [
            [0, footpath],
            [200, footpath],
          ]),
          pathV2(
            'ground',
            [
              [0, 0],
              [0, footpath],
            ],
            { modes: 'both' },
          ),
          pathV2(
            'ground',
            [
              [200, 0],
              [200, footpath],
            ],
            { modes: 'both' },
          ),
        ],
        places,
      );
    const office = placeV2('office', 'ground', 'office', 'Office', [50, 2]);
    // The footpath 4.9 m from the office: 2.9 m further than the door, so it stands in.
    const beside = accepted(checkWayfindingMapV2(site(6.9, [office])));
    expect(beside.warnings).toEqual([]);
    expect(beside.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'walk',
        places: 1,
        connected: 1,
      }),
    );
    // 5.1 m from the office: 3.1 m further. Nobody on foot is routed to the office.
    const apart = accepted(checkWayfindingMapV2(site(7.1, [office])));
    const told = only(apart.warnings, 'place_unreachable');
    expect(told).toMatchObject({ profile: 'walk', layer: 'places', featureIndex: 0, scope: 'map' });
    expect(told.message).toMatch(
      /^No route on foot reaches "Office", Ground \(place 1 "office"\): the path nearest to it \(path 1\) is for vehicles only, and no path for walking lies within 3 m more of it\. A route ends at the path nearest to a place: correct the "modes" and "step_free" of that path, draw the path that leads to the place, or move the place beside it\.$/,
    );
    expect(apart.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'walk',
        places: 0,
        connected: 0,
      }),
    );
    expect(apart.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'vehicle',
        places: 1,
        connected: 1,
      }),
    );
    // A gate on the road is not somewhere to walk to: nothing is told.
    expect(warningCodes(site(30, [placeV2('gate', 'ground', 'gate', 'Gate', [50, 2])]))).toEqual(
      [],
    );
  });

  it('tells a dock whose door is a footpath, and a place whose door has steps', () => {
    // The dock is 2 m from the footpath and 12 m from the road: no vehicle is routed to it.
    const yardWithDock = yard(
      [
        pathV2(
          'ground',
          [
            [0, 0],
            [200, 0],
          ],
          { modes: 'vehicle' },
        ),
        pathV2('ground', [
          [0, 10],
          [200, 10],
        ]),
        pathV2(
          'ground',
          [
            [0, 0],
            [0, 10],
          ],
          { modes: 'both' },
        ),
        pathV2(
          'ground',
          [
            [200, 0],
            [200, 10],
          ],
          { modes: 'both' },
        ),
      ],
      [
        placeV2('office', 'ground', 'office', 'Office', [100, 11]),
        placeV2('dock', 'ground', 'dock', 'Dock 1', [50, 12]),
      ],
    );
    const dock = only(warningsOf(yardWithDock), 'place_unreachable');
    expect(dock).toMatchObject({ profile: 'vehicle', featureRef: 'dock', featureIndex: 1 });
    expect(dock.message).toMatch(
      /^No route for a vehicle reaches "Dock 1", Ground \(place 2 "dock"\): the path nearest to it \(path 2\) is for walking only, and no path for vehicles lies within 3 m more of it\./,
    );
    // An office there is nobody's destination by vehicle: nothing is told.
    const offices = yardWithDock;
    const second = offices.places.features[1];
    if (second !== undefined) second.properties.kind = 'office';
    expect(warningCodes(offices)).toEqual([]);

    // A path with steps past the library's door; the step-free corridor 10 m away.
    const steps = yard(
      [
        pathV2(
          'ground',
          [
            [0, 0],
            [200, 0],
          ],
          { step_free: false },
        ),
        pathV2('ground', [
          [0, 10],
          [200, 10],
        ]),
        pathV2('ground', [
          [0, 0],
          [0, 10],
        ]),
        pathV2('ground', [
          [200, 0],
          [200, 10],
        ]),
      ],
      [
        placeV2('office', 'ground', 'office', 'Office', [100, 11]),
        placeV2('library', 'ground', 'library', 'Library', [50, -2]),
      ],
    );
    const result = accepted(checkWayfindingMapV2(steps));
    const library = only(result.warnings, 'place_unreachable');
    expect(library).toMatchObject({ profile: 'step_free', featureRef: 'library' });
    expect(library.message).toMatch(
      /^No step-free route reaches "Library", Ground \(place 2 "library"\): the path nearest to it \(path 1\) is not step-free, and no path that is step-free lies within 3 m more of it\./,
    );
    expect(result.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'walk',
        places: 2,
        connected: 2,
      }),
    );
    expect(result.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'step_free',
        places: 1,
        connected: 1,
      }),
    );
  });

  it('never takes stairs or an escalator step-free, whatever their flag says', () => {
    for (const kind of ['stairs', 'escalator'] as const) {
      const map = twoFloors([
        connectorV2(
          kind,
          kind,
          [
            ['g', [20, 20]],
            ['l1', [20, 20]],
          ],
          { step_free: true },
        ),
      ]);
      const warnings = warningsOf(map);
      expect(warnings.map(({ code }) => code).sort()).toEqual([
        'connector_step_free_unusual',
        'place_unreachable',
      ]);
      expect(only(warnings, 'place_unreachable')).toMatchObject({
        profile: 'step_free',
        featureRef: 'library',
      });
    }
    // A travelator and a ramp are taken by their flag.
    const flat = twoFloors([
      connectorV2(
        'travelator',
        'travelator',
        [
          ['g', [20, 20]],
          ['l1', [20, 20]],
        ],
        { step_free: true },
      ),
    ]);
    expect(warningCodes(flat)).toEqual([]);
  });

  it('counts what is reachable only through hidden paths as unreachable in public', () => {
    // The corridor to the library runs through a hidden stretch.
    const map = yard(
      [
        road([0, 0], [100, 0]),
        pathV2(
          'ground',
          [
            [100, 0],
            [200, 0],
          ],
          { audience: 'hidden' },
        ),
        road([200, 0], [300, 0]),
      ],
      [
        placeV2('office', 'ground', 'office', 'Office', [1, 1]),
        placeV2('cafe', 'ground', 'cafe', 'Cafe', [50, 2]),
        placeV2('library', 'ground', 'library', 'Library', [298, 2]),
      ],
    );
    const result = accepted(checkWayfindingMapV2(map));
    const told = result.warnings.filter(({ code }) => code === 'place_unreachable');
    expect(
      told.map(({ scope, profile, featureRef, featureIndex }) => [
        scope,
        profile,
        featureRef,
        featureIndex,
      ]),
    ).toEqual([['public', 'walk', 'library', 2]]);
    expect(told[0]?.message).toMatch(
      /^In the public map, with the hidden features left out: No route on foot joins "Library", Ground \(place 3 "library"\) to the other places\. .* The whole map has such a route: it runs through hidden paths or connectors\. Make them public, or hide the place\.$/,
    );
    expect(result.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'walk',
        places: 3,
        connected: 3,
      }),
    );
    expect(result.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'public',
        profile: 'walk',
        places: 3,
        connected: 2,
      }),
    );
  });

  it('does not tell twice, in public, what the whole map is told', () => {
    const map = twoFloors([stairsAt20()]);
    map.places.features.push(
      placeV2('store', 'g', 'room', 'Cleaning', [38, 2], { audience: 'hidden' }),
    );
    const told = warningsOf(map).filter(({ code }) => code === 'place_unreachable');
    expect(told.map(({ scope, profile }) => [scope, profile])).toEqual([['map', 'step_free']]);
  });
});

describe('the door of a public place', () => {
  /** A shop at the origin and an office, with `paths`; the office stands on the first path. */
  const shopAmong = (paths: WayfindingPathV2[]) =>
    yard(paths, [
      placeV2('office', 'ground', 'office', 'Office', [-30, 20]),
      placeV2('shop', 'ground', 'shop', 'Shop', [0, 0]),
    ]);
  const hiddenPath = (...points: Metres[]) => pathV2('ground', points, { audience: 'hidden' });
  const spine = [road([-30, 20], [-20, 20]), road([-20, 20], [20, 20])];

  it('refuses a public place whose nearest path is hidden', () => {
    // A staff corridor a metre behind the shop; the public corridor is 20 m away.
    const map = shopAmong([...spine, hiddenPath([-15, 1], [15, 1]), road([-20, 20], [-20, -10])]);
    const faults = faultsOf(map);
    const fault = only(faults, 'place_door_hidden');
    expect(faults).toHaveLength(1);
    expect(fault).toMatchObject({
      scope: 'map',
      layer: 'places',
      featureIndex: 1,
      featureRef: 'shop',
      profile: null,
    });
    expect(fault.message).toMatch(
      /^Place 2 "shop" is public, but the path nearest to it \(path 3, 1\.00 m away\) is hidden; the nearest public path \(path \d\) is 20\.00 m from the place, 19\.00 m further\. A route ends at the path nearest to a place, its door: with a hidden door the public gets no route to this place on the whole map, and a phone, which holds only the public map, would end the route at another path, short of the place\. Move the place to its public door, beside the public path visitors arrive by, or hide the place\.$/,
    );
    expect(away(fault, [0, 0])).toBeLessThan(0.02);
  });

  it('refuses it however near a public path is, unless one is as near as the door', () => {
    // A public path 2.5 m further than the hidden door would stand in on the whole map; the
    // phone would take it for the door, and allow another 3 m from there.
    const within = shopAmong([
      ...spine,
      hiddenPath([-15, 1], [15, 1]),
      road([-20, 20], [-20, -3.5]),
      road([-20, -3.5], [20, -3.5]),
    ]);
    expect(faultCodes(within)).toEqual(['place_door_hidden']);
    // The reviewer's case: hidden door at 5 m, a public path with steps at 7 m, a public
    // step-free path at 9.5 m. The whole map allowed 8 m and found no step-free route; the
    // phone's door was the path at 7 m, so it allowed 10 m and routed.
    const steps = shopAmong([
      ...spine,
      hiddenPath([-15, 5], [15, 5]),
      road([-20, 20], [-20, -7]),
      pathV2(
        'ground',
        [
          [-20, -7],
          [20, -7],
        ],
        { step_free: false },
      ),
      road([-20, -7], [-20, -9.5]),
      road([-20, -9.5], [20, -9.5]),
    ]);
    expect(faultCodes(steps)).toEqual(['place_door_hidden']);
    expect(only(faultsOf(steps), 'place_door_hidden').message).toMatch(
      /the path nearest to it \(path 3, 5\.00 m away\) is hidden; the nearest public path \(path 5\) is 7\.0\d m from the place/,
    );
  });

  it('names the door the route finder takes, where paths are as near but for a micrometre', () => {
    // From the Gate c is the nearest, b 0.64 micrometres further and a 1.4: as near as c is b
    // alone, and by reference it is before c.
    const { map } = JSON.parse(
      readFileSync(new URL('../test/wayfinding-cases/near-ties.json', import.meta.url), 'utf8'),
    ) as { map: WayfindingMapV2 };
    const hidden = map.paths.features.map((path) => ({
      ...path,
      properties: {
        ...path.properties,
        audience: ['a', 'b', 'c'].includes(path.properties.ref ?? '')
          ? ('hidden' as const)
          : path.properties.audience,
      },
    }));
    for (const features of [hidden, [...hidden].reverse()]) {
      const faults = faultsOf({ ...map, paths: { ...map.paths, features } });
      expect(faults.find(({ featureRef }) => featureRef === 'gate')?.message).toMatch(
        /the path nearest to it \(path \d "b", 11\.83 m away\) is hidden/,
      );
    }
  });

  it('accepts a public path as near as the hidden one, and a hidden place at a hidden door', () => {
    // The place stands on the junction where a public path and a hidden one both end.
    const junction = yard(
      [road([0, 0], [100, 0]), hiddenPath([100, 0], [100, 50])],
      [
        placeV2('office', 'ground', 'office', 'Office', [1, 1]),
        placeV2('desk', 'ground', 'information', 'Desk', [100, 0]),
      ],
    );
    expect(warningCodes(junction)).toEqual([]);
    const hiddenShop = shopAmong([
      ...spine,
      hiddenPath([-15, 1], [15, 1]),
      hiddenPath([-20, 20], [-15, 1]),
    ]);
    const shop = hiddenShop.places.features[1];
    if (shop !== undefined) shop.properties.audience = 'hidden';
    expect(warningCodes(hiddenShop)).toEqual([]);
  });

  it('gives the public part the door the whole map has: the phone and the server agree', () => {
    // Every public place of an accepted map stands at the same path in its public part.
    const map = shopAmong([
      ...spine,
      road([-20, 20], [-20, 1]),
      road([-20, 1], [15, 1]),
      hiddenPath([15, 1], [15, -8]),
      hiddenPath([15, -8], [-15, -8]),
    ]);
    const result = accepted(checkWayfindingMapV2(map));
    const whole = buildWayfindingGraphV2(result.checked);
    const shown = accepted(checkWayfindingMapV2(deriveWayfindingPublicMap(result.checked)));
    const phone = buildWayfindingGraphV2(shown.checked);
    for (const graph of [whole, phone]) {
      const route = findWayfindingRouteV2(graph, {
        from: { kind: 'place', ref: 'office' },
        to: { kind: 'place', ref: 'shop' },
        profile: { kind: 'walk' },
      });
      if (route.kind !== 'route') throw new Error(`no route: ${route.reason}`);
      expect(route.end.offPathM).toBeCloseTo(1, 1);
      expect(metresBetween(route.end.point, at(0, 1))).toBeLessThan(0.02);
    }
  });
});

describe('the public part', () => {
  it('is the map without what is hidden, and passes the checker itself', () => {
    const { checked } = accepted(checkWayfindingMapV2(wayfindingV2Fixture()));
    const shown = deriveWayfindingPublicMap(checked);
    expect(shown.areas.features.map(({ properties }) => properties.ref)).toEqual([
      'car-park',
      'lobby',
      'r-1-01',
      'bays',
    ]);
    expect(shown.places.features.map(({ properties }) => properties.ref)).not.toContain(
      PLACE_V2.plant,
    );
    expect(shown.paths.features).toHaveLength(13);
    expect(shown.connectors.features).toHaveLength(5);
    expect(JSON.stringify(shown)).not.toMatch(/hidden|plant/i);
    const again = accepted(checkWayfindingMapV2(shown));
    expect(again.warnings).toEqual([]);
    expect(again.checked.map).toEqual(shown);
    // The public part of a public map is the map.
    expect(deriveWayfindingPublicMap(again.checked)).toEqual(shown);
  });

  it('is a document of its own: not frozen, sharing nothing with the checked map', () => {
    const { checked } = accepted(checkWayfindingMapV2(wayfindingV2Fixture()));
    const shown = deriveWayfindingPublicMap(checked);
    const path = shown.paths.features[0];
    if (path === undefined) throw new Error('the public map has paths');
    path.properties.name = 'Changed';
    path.geometry.coordinates[0] = [0, 0];
    expect(checked.map.paths.features[0]?.properties.name).toBe('Entry Road');
    expect(deriveWayfindingPublicMap(checked).paths.features[0]?.properties.name).toBe(
      'Entry Road',
    );
  });

  it('takes the hidden levels off a public connector, and drops one left with a single level', () => {
    const map = wayfindingV2Fixture();
    // The basement becomes staff parking: the level and everything on it hidden.
    for (const layer of [map.levels, map.areas, map.places, map.paths]) {
      for (const { properties } of layer.features) {
        if (('level' in properties ? properties.level : properties.ref) === 'b1')
          properties.audience = 'hidden';
      }
    }
    const result = accepted(checkWayfindingMapV2(map));
    const shown = deriveWayfindingPublicMap(result.checked);
    const lift = shown.connectors.features.find(
      ({ properties }) => properties.ref === CONNECTOR_V2.lift,
    );
    expect(lift?.properties.levels).toEqual(['g', 'l1']);
    expect(lift?.geometry.coordinates).toEqual([at(40, 0), at(40, 0)]);
    // The car ramp joined the basement to the ground: one public level is left, so it goes.
    expect(shown.connectors.features.map(({ properties }) => properties.ref)).toEqual([
      CONNECTOR_V2.frontDoor,
      CONNECTOR_V2.lift,
      CONNECTOR_V2.stairs,
      CONNECTOR_V2.sideExit,
    ]);
    expect(shown.levels.features.map(({ properties }) => properties.ref)).toEqual([
      'ground',
      'g',
      'l1',
    ]);
    expect(JSON.stringify(shown)).not.toMatch(/b1|Basement|car-ramp/);
    expect(accepted(checkWayfindingMapV2(shown)).warnings).toEqual([]);
    // The whole map is told that the ramp is not published.
    const warning = only(result.warnings, 'connector_not_published');
    expect(warning).toMatchObject({
      layer: 'connectors',
      featureIndex: 3,
      featureRef: CONNECTOR_V2.carRamp,
    });
    expect(warning.message).toMatch(
      /^Connector 4 "car-ramp" is public but joins only one public level, so it is left out of the public map\./,
    );
  });

  it('refuses a map whose public connector is left on a hidden path', () => {
    const map = wayfindingV2Fixture();
    // The ground-floor path to the lift is hidden: in public the lift's point there dangles.
    const toLift = map.paths.features[PATH_V2.groundHallToLift];
    if (toLift !== undefined) toLift.properties.audience = 'hidden';
    // The toilets' door is that path: they are hidden with it.
    const toilets = map.places.features[3];
    if (toilets !== undefined) toilets.properties.audience = 'hidden';
    const faults = faultsOf(map);
    const fault = only(faults, 'connector_off_path_end');
    expect(fault).toMatchObject({
      scope: 'public',
      layer: 'connectors',
      // Its position in the map that was given, not in the public part.
      featureIndex: 1,
      featureRef: CONNECTOR_V2.lift,
    });
    expect(fault.message).toMatch(
      /^In the public map, with the hidden features left out: The point of connector 2 "lift-a" on level "g" has no path of that level within 15 m\./,
    );
    expect(faults).toHaveLength(1);
  });

  it('says once that a place is far from its path, when the public part has the same path', () => {
    const map = yard(
      [
        road([0, 0], [100, 0]),
        pathV2(
          'ground',
          [
            [100, 0],
            [100, 100],
          ],
          { audience: 'hidden' },
        ),
      ],
      [placeV2('office', 'ground', 'office', 'Office', [50, 30])],
    );
    expect(warningsOf(map).map(({ code, scope }) => [code, scope])).toEqual([
      ['place_off_path', 'map'],
    ]);
  });

  it('counts positions in the map that was given, whatever was left out before a feature', () => {
    const map = wayfindingV2Fixture();
    // A hidden staff staircase listed first, and the ground-floor path to the lift hidden.
    map.connectors.features.unshift(
      connectorV2(
        'stairs-staff',
        'stairs',
        [
          ['g', [20, 20]],
          ['l1', [20, 20]],
        ],
        { audience: 'hidden' },
      ),
    );
    const toLift = map.paths.features[PATH_V2.groundHallToLift];
    if (toLift !== undefined) toLift.properties.audience = 'hidden';
    const toilets = map.places.features[3];
    if (toilets !== undefined) toilets.properties.audience = 'hidden';
    const fault = only(faultsOf(map), 'connector_off_path_end');
    // The lift is the third connector of the map, and the second of its public part.
    expect(fault).toMatchObject({
      scope: 'public',
      featureIndex: 2,
      featureRef: CONNECTOR_V2.lift,
    });
    expect(fault.message).toMatch(/The point of connector 3 "lift-a" on level "g"/);
  });

  it('refuses to derive from anything but a checked map', () => {
    const forged = { map: wayfindingV2Fixture() } as unknown as CheckedWayfindingMap;
    expect(() => deriveWayfindingPublicMap(forged)).toThrow(/Not a checked wayfinding map/);
  });
});

/** A map that is accepted with one warning of one code. */
const WARNINGS: Record<
  WayfindingWarningCodeV2,
  {
    map: () => WayfindingMapV2;
    layer: WayfindingWarningV2['layer'];
    featureIndex: number | null;
    at: Metres | null;
    says: RegExp;
    warnings?: number;
  }
> = {
  paths_nearly_touch: {
    map: () => yard([road([0, 0], [100, 0]), road([30, 40], [50, 1], [70, 40])]),
    layer: 'paths',
    featureIndex: 1,
    at: [50, 1],
    says: /^A bend of path 2 lies 1\.00 m from path 1 without touching it \(within 2 m\), and a route cannot turn from one onto the other there\./,
    // The two paths are two pieces.
    warnings: 2,
  },
  dead_end_near_path: {
    map: () => yard([road([0, 0], [100, 0]), road([50, 60], [50, 5])]),
    layer: 'paths',
    featureIndex: 1,
    at: [50, 5],
    says: /^Path 2 stops 5\.00 m short of path 1 and joins nothing there, so a route cannot pass from one to the other\. If they should meet, extend the path and split path 1 where it arrives/,
    // The office is on the first path: the second is a piece of its own.
    warnings: 2,
  },
  network_in_pieces: {
    map: () => yard([road([0, 0], [100, 0]), road([100, 0], [200, 0]), road([0, 300], [100, 300])]),
    layer: 'paths',
    featureIndex: 2,
    at: [0, 300],
    says: /^The paths are in 2 separate pieces that no path or connector joins, so a route cannot go from one piece to another\. The smallest piece has 1 path, path 3 among them\./,
  },
  connector_step_free_unusual: {
    map: () => twoFloors([liftAt40(), stairsAt20({ step_free: true })]),
    layer: 'connectors',
    featureIndex: 1,
    at: [20, 20],
    says: /^Connector 2 "stairs" is stairs marked step-free\. No step-free route takes stairs or an escalator, whatever this says: set "step_free" to false, or, if a wheelchair really can take it, change its kind to a ramp or a lift\.$/,
  },
  connector_points_apart: {
    map: () => {
      const map = twoFloors([
        connectorV2('lift', 'lift', [
          ['g', [40, 0]],
          ['l1', [20, 20]],
        ]),
      ]);
      return map;
    },
    layer: 'connectors',
    featureIndex: 0,
    at: [40, 0],
    says: /^The points of connector 1 "lift", a lift, lie 28 m apart on its levels; a lift goes straight up\./,
  },
  connector_not_published: {
    map: () => {
      const map = twoFloors([liftAt40()]);
      for (const layer of [map.levels, map.places, map.paths]) {
        for (const { properties } of layer.features) {
          if (('level' in properties ? properties.level : properties.ref) === 'l1')
            properties.audience = 'hidden';
        }
      }
      return map;
    },
    layer: 'connectors',
    featureIndex: 0,
    at: [40, 0],
    says: /^Connector 1 "lift" is public but joins only one public level, so it is left out of the public map\. Mark it hidden, or make the levels it joins public\.$/,
  },
  low_clearance: {
    map: () =>
      yard([
        pathV2(
          'ground',
          [
            [0, 0],
            [100, 0],
          ],
          { modes: 'both', max_height_m: 0.5 },
        ),
      ]),
    layer: 'paths',
    featureIndex: 0,
    at: [0, 0],
    says: /^Path 1 takes vehicles under a clearance of 0\.5 m: no vehicle that tall or taller is routed that way, which is nearly every vehicle\. If the number is a slip, correct "max_height_m" \(in metres\); if nothing is over it, leave it empty; if it really is that low, set its "modes" to "walk"\.$/,
  },
  profile_has_no_paths: {
    map: () =>
      yard([
        pathV2(
          'ground',
          [
            [0, 0],
            [100, 0],
          ],
          { step_free: false },
        ),
      ]),
    layer: null,
    featureIndex: null,
    at: null,
    says: /^No path of the map is step-free, so no step-free route is given to any place\. Set "step_free" to true on the paths a wheelchair can take\.$/,
  },
  level_ordinals_skip: {
    map: () => {
      const map = twoFloors([liftAt40()]);
      const upper = map.levels.features[1];
      if (upper !== undefined) upper.properties.ordinal = 2;
      return map;
    },
    layer: 'levels',
    featureIndex: 1,
    at: null,
    says: /^The levels of building "main" have the ordinals 0, 2: a number is skipped before level 2 "l1"\./,
  },
  place_off_path: {
    map: () =>
      yard([road([0, 0], [100, 0])], [placeV2('office', 'ground', 'office', 'Office', [50, 35])]),
    layer: 'places',
    featureIndex: 0,
    at: [50, 35],
    says: /^Place 1 "office" is 35 m from the nearest path \(path 1\)\./,
  },
  sensitive_name_public: {
    map: () =>
      yard(
        [road([0, 0], [100, 0])],
        [
          placeV2('office', 'ground', 'office', 'Office', [1, 1]),
          placeV2('r12', 'ground', 'room', 'Server Room', [50, 2]),
        ],
      ),
    layer: 'places',
    featureIndex: 1,
    at: [50, 2],
    says: /^Place 2 "r12" is named "Server Room" and is public: the word "server" suggests a room that visitors should not be shown\. If it should stay private, set its "audience" to "hidden", with the paths that lead only to it\.$/,
  },
  hidden_place_room_public: {
    map: () => {
      const map = yard(
        [road([0, 0], [100, 0])],
        [
          placeV2('office', 'ground', 'office', 'Office', [1, 1]),
          placeV2('r12', 'ground', 'room', 'Quiet Room', [50, 2], { audience: 'hidden' }),
        ],
      );
      map.areas.features.push(
        areaV2('a1', 'ground', 'room', box(45, 1, 55, 10), { name: 'Quiet Room' }),
      );
      return map;
    },
    layer: 'areas',
    featureIndex: 0,
    at: null,
    says: /^Area 1 "a1" is named "Quiet Room" and is public, but place 2 "r12" of the same name on its level is hidden, so visitors still see the room and its name\./,
  },
  place_unreachable: {
    map: () =>
      yard(
        [road([0, 0], [100, 0]), road([100, 0], [200, 0]), road([0, 300], [100, 300])],
        [
          placeV2('office', 'ground', 'office', 'Office', [1, 1]),
          placeV2('cafe', 'ground', 'cafe', 'Cafe', [150, 2]),
          placeV2('shed', 'ground', 'office', 'Shed', [50, 302]),
        ],
      ),
    layer: 'places',
    featureIndex: 2,
    at: [50, 302],
    says: /^No route on foot joins "Shed", Ground \(place 3 "shed"\) to the other places\./,
    // And the pieces of the network.
    warnings: 2,
  },
  more_warnings_not_listed: {
    // 120 stubs that each stop 5 m short of one long path, every one joined to a second path.
    map: () =>
      yard([
        road([0, 0], [500, 0]),
        road([0, 60], [0, 0]),
        ...Array.from({ length: 120 }, (_, n) => road([n * 4, 60], [4 + n * 4, 60])),
        ...Array.from({ length: 120 }, (_, n) => road([4 + n * 4, 60], [4 + n * 4, 5 + (n % 2)])),
      ]),
    layer: null,
    featureIndex: null,
    at: null,
    says: /^More than 100 warnings of the kind "dead_end_near_path" were found; only the first 100 are listed\./,
    warnings: 101,
  },
};

describe('warnings: each is shown and the map is accepted', () => {
  it('has a case for every warning code', () => {
    expect(Object.keys(WARNINGS).sort()).toEqual([...WAYFINDING_V2_WARNING_CODES].sort());
  });

  // A map version's row keeps the codes of its warnings (wayfinding_map_version.warning_codes,
  // migration 0027), each once, and the database holds their shape and their number.
  it('has only codes a version row can keep, and no more than one row holds', () => {
    for (const code of WAYFINDING_V2_WARNING_CODES) {
      expect(code).toMatch(WAYFINDING_WARNING_CODE_PATTERN);
    }
    expect(new Set(WAYFINDING_V2_WARNING_CODES).size).toBe(WAYFINDING_V2_WARNING_CODES.length);
    expect(WAYFINDING_V2_WARNING_CODES.length).toBeLessThanOrEqual(
      WAYFINDING_VERSION_MAX_WARNING_CODES,
    );
  });

  it.each(WAYFINDING_V2_WARNING_CODES)('%s', (code) => {
    const expected = WARNINGS[code];
    const { warnings } = accepted(checkWayfindingMapV2(expected.map()));
    expect(warnings.map((warning) => warning.code)).toHaveLength(expected.warnings ?? 1);
    const warning = only(warnings, code);
    expect(warning).toMatchObject({ layer: expected.layer, featureIndex: expected.featureIndex });
    expect(warning.message).toMatch(expected.says);
    if (expected.at === null) expect(warning.at).toBeNull();
    else expect(away(warning, expected.at)).toBeLessThan(0.02);
  });

  it('nudges about a sensitive name on a public place or area, never on a shop or a hidden room', () => {
    const named = (
      name: string,
      kind: 'room' | 'shop',
      audience: 'public' | 'hidden' = 'public',
    ) => {
      const map = yard(
        [road([0, 0], [100, 0])],
        [
          placeV2('office', 'ground', 'office', 'Office', [1, 1]),
          placeV2('r12', 'ground', kind, name, [50, 2], { audience }),
        ],
      );
      return warningCodes(map);
    };
    for (const name of [
      'Comms Room',
      'SECURITY',
      'CCTV',
      'Cash Office',
      'The Safe',
      'Plant',
      'Switch Room',
      'Store',
      'Main Switchboard',
    ]) {
      expect(named(name, 'room'), name).toEqual(['sensitive_name_public']);
    }
    for (const name of ['Safeway Lounge', 'Planting Shed', 'Restore Point', 'Reception']) {
      expect(named(name, 'room'), name).toEqual([]);
    }
    expect(named('The Book Store', 'shop')).toEqual([]);
    expect(named('Server Room', 'room', 'hidden')).toEqual([]);
    const area = yard([road([0, 0], [100, 0])]);
    area.areas.features.push(
      areaV2('a1', 'ground', 'room', box(10, 10, 20, 20), { name: 'Plant Room' }),
    );
    expect(only(warningsOf(area), 'sensitive_name_public')).toMatchObject({
      layer: 'areas',
      featureIndex: 0,
      at: null,
    });
  });

  it('expects a lift and a ramp to be step-free, stairs and an escalator not', () => {
    const flags = (connector: ReturnType<typeof liftAt40>) =>
      warningCodes(twoFloors([liftAt40(), connector])).filter(
        (code) => code === 'connector_step_free_unusual',
      );
    const at20 = (kind: 'ramp' | 'escalator' | 'travelator', stepFree: boolean) =>
      connectorV2(
        'second',
        kind,
        [
          ['g', [20, 20]],
          ['l1', [20, 20]],
        ],
        { step_free: stepFree },
      );
    expect(flags(at20('ramp', false))).toHaveLength(1);
    expect(flags(at20('ramp', true))).toHaveLength(0);
    expect(flags(at20('escalator', true))).toHaveLength(1);
    expect(flags(at20('escalator', false))).toHaveLength(0);
    expect(flags(at20('travelator', true))).toHaveLength(0);
    expect(flags(at20('travelator', false))).toHaveLength(0);
  });
});

describe('the review of step 1.2', () => {
  it("stands a place on the junction when its nearest point of a path is the path's end", () => {
    // A two-way path to a junction, and a one-way lane on from it to a dead end. The lane's
    // reference sorts first, so it is the kiosk's door; the kiosk's nearest point of it is the
    // junction, where the route finder stands it, free to leave by the two-way path.
    const site = (kiosk: Metres) =>
      yard(
        [
          road([0, 0], [100, 0]),
          pathV2(
            'ground',
            [
              [100, 0],
              [200, 0],
            ],
            { ref: 'a-lane', oneway: 'all' },
          ),
        ],
        [
          placeV2('office', 'ground', 'office', 'Office', [1, 1]),
          placeV2('kiosk', 'ground', 'kiosk', 'Kiosk', kiosk),
        ],
      );
    const atJunction = accepted(checkWayfindingMapV2(site([100, 3])));
    expect(atJunction.warnings).toEqual([]);
    const graph = buildWayfindingGraphV2(atJunction.checked);
    const back = findWayfindingRouteV2(graph, {
      from: { kind: 'place', ref: 'kiosk' },
      to: { kind: 'place', ref: 'office' },
      profile: { kind: 'walk' },
    });
    expect(back.kind).toBe('route');
    // Half a metre along the lane it stands on the lane, and can only go on to the dead end.
    const along = only(warningsOf(site([100.5, 3])), 'place_unreachable');
    expect(along.message).toMatch(/^No route on foot leads away from "Kiosk"/);
  });

  it('says once when a profile may use no path at all', () => {
    // No vehicle path, and a dock: no truck is routed anywhere.
    const dock = yard(
      [road([0, 0], [100, 0])],
      [
        placeV2('office', 'ground', 'office', 'Office', [1, 1]),
        placeV2('dock', 'ground', 'dock', 'Dock 1', [50, 2]),
      ],
    );
    const result = accepted(checkWayfindingMapV2(dock));
    const told = only(result.warnings, 'profile_has_no_paths');
    expect(told).toMatchObject({ profile: 'vehicle', layer: null, featureIndex: null, at: null });
    expect(told.message).toMatch(
      /^No path of the map takes vehicles, though the map has a place vehicles go to, so no route for a vehicle is given to any place\. Set the "modes" of the roads to "vehicle" or "both"\.$/,
    );
    expect(result.reachability).toContainEqual({
      scope: 'map',
      profile: 'vehicle',
      places: 0,
      connected: 0,
      reached: [],
      arriveOnly: [],
      leaveOnly: [],
    });
    // Without a place vehicles go to, a map with no road is a map for walking: nothing is said.
    expect(warningCodes(yard([road([0, 0], [100, 0])]))).toEqual([]);
    // In the public part alone: the one step-free path of the map is hidden. (The whole map is
    // told of the office too: its door has steps, and the step-free path is 99 m away.)
    const hiddenWay = yard(
      [
        pathV2(
          'ground',
          [
            [0, 0],
            [100, 0],
          ],
          { step_free: false },
        ),
        pathV2(
          'ground',
          [
            [100, 0],
            [200, 0],
          ],
          { audience: 'hidden' },
        ),
      ],
      [placeV2('office', 'ground', 'office', 'Office', [1, 1])],
    );
    expect(warningsOf(hiddenWay).map(({ code, scope, profile }) => [code, scope, profile])).toEqual(
      [
        ['place_unreachable', 'map', 'step_free'],
        ['profile_has_no_paths', 'public', 'step_free'],
      ],
    );
  });

  it('warns of a clearance under 1.5 m where vehicles go, on a path and on a connector', () => {
    const clearance = (height: number | null, modes: 'walk' | 'vehicle' | 'both') =>
      warningCodes(
        yard([
          pathV2(
            'ground',
            [
              [0, 0],
              [100, 0],
            ],
            { modes: 'both' },
          ),
          pathV2(
            'ground',
            [
              [100, 0],
              [200, 0],
            ],
            { modes, max_height_m: height },
          ),
        ]),
      );
    expect(clearance(0.5, 'vehicle')).toEqual(['low_clearance']);
    expect(clearance(1.49, 'both')).toEqual(['low_clearance']);
    // A car park's 1.8 m is what it says.
    expect(clearance(1.5, 'both')).toEqual([]);
    expect(clearance(1.8, 'both')).toEqual([]);
    expect(clearance(null, 'vehicle')).toEqual([]);
    // Nobody drives under it: a low doorway on a footpath is no trap for a truck.
    expect(clearance(0.5, 'walk')).toEqual([]);
    const map = wayfindingV2Fixture();
    const ramp = map.connectors.features[3];
    if (ramp !== undefined) ramp.properties.max_height_m = 0.21;
    const told = only(warningsOf(map), 'low_clearance');
    expect(told).toMatchObject({
      layer: 'connectors',
      featureIndex: 3,
      featureRef: CONNECTOR_V2.carRamp,
    });
    expect(told.message).toMatch(
      /^Connector 4 "car-ramp" takes vehicles under a clearance of 0\.21 m/,
    );
  });

  it('holds a place on a floor to nearer distances than one outdoors', () => {
    const room = (level: 'g' | 'ground', where: Metres) => {
      const paths = [road([0, 0], [100, 0])];
      const map = level === 'g' ? floor(paths) : yard(paths);
      map.places.features.push(placeV2('room', level, 'room', 'Room 1', where));
      return map;
    };
    expect(WAYFINDING_V2_CHECKS.indoor).toMatchObject({
      placeWarnM: 5,
      placeFaultM: 15,
      snapM: 0.5,
    });
    expect(WAYFINDING_V2_CHECKS.outdoor).toMatchObject({
      placeWarnM: 20,
      placeFaultM: 50,
      snapM: 2,
    });
    expect(warningCodes(room('g', [50, 4.5]))).toEqual([]);
    const off = only(warningsOf(room('g', [50, 6])), 'place_off_path');
    expect(off.message).toMatch(/^Place 2 "room" is 6 m from the nearest path/);
    const far = only(faultsOf(room('g', [50, 16])), 'place_far_from_path');
    expect(far.message).toMatch(
      /^Place 2 "room" is more than 15 m from every path of its level, "g"\. A route starts and ends on the path nearest to the place, so a place with no path within 15 m on a floor of a building cannot be reached/,
    );
    // Outdoors the same distances pass without a word.
    expect(warningCodes(room('ground', [50, 16]))).toEqual([]);
  });

  it('says nothing of doors that stop short of each other along one corridor', () => {
    // A corridor split at four doors a metre apart, each with a stub into its room.
    const doors = [3, 4, 5, 6];
    const corridor = [0, ...doors, 10]
      .slice(1)
      .map((x, n) => road([[0, ...doors, 10][n] ?? 0, 0], [x, 0]));
    const stubs = doors.map((x) => road([x, 0], [x, 1.5]));
    expect(warningCodes(floor([...corridor, ...stubs]))).toEqual([]);
    // A stub that stops short of another corridor, a long way round, is still told: once.
    const other = [road([0, 3], [10, 3]), road([10, 3], [10, 0])];
    const told = warningsOf(floor([...corridor, ...stubs, ...other])).filter(
      ({ code }) => code === 'dead_end_near_path',
    );
    expect(told.map(({ featureIndex }) => featureIndex)).toEqual([5, 6, 7, 8]);
    expect(told[0]?.message).toMatch(
      /^Path 6 stops 1\.50 m short of path 10 and joins nothing there/,
    );
  });

  it('reads the names of every layer for a word that suggests a private room', () => {
    const map = wayfindingV2Fixture();
    const [level, building, path, connector] = [
      map.levels.features[2],
      map.buildings.features[0],
      map.paths.features[PATH_V2.firstHallToEnd],
      map.connectors.features[1],
    ];
    if (level !== undefined) level.properties.name = 'Plant Level';
    if (building !== undefined) building.properties.name = 'Security Lodge';
    if (path !== undefined) path.properties.name = 'Server Room Corridor';
    if (connector !== undefined) connector.properties.name = 'Cash Office Lift';
    const told = warningsOf(map).filter(({ code }) => code === 'sensitive_name_public');
    expect(told.map(({ layer, featureIndex }) => [layer, featureIndex])).toEqual([
      ['levels', 2],
      ['buildings', 0],
      ['paths', PATH_V2.firstHallToEnd],
      ['connectors', 1],
    ]);
    expect(told[2]?.message).toMatch(
      /^Path 9 is named "Server Room Corridor" and is public: the word "server"/,
    );
    // The hidden path to the plant room may be called what it is.
    const hidden = wayfindingV2Fixture();
    const toPlant = hidden.paths.features[PATH_V2.groundHallToPlant];
    if (toPlant !== undefined) toPlant.properties.name = 'Plant Room Corridor';
    expect(warningCodes(hidden)).toEqual([]);
  });

  it('measures from the centre the graph measures from, whatever lies far away', () => {
    // A building 19 km north moves the centre of the map; the graph has the same one.
    const far = wayfindingV2Fixture();
    far.buildings.features.push(buildingV2('depot', box(-5, 19_000, 5, 19_010)));
    const { checked } = accepted(checkWayfindingMapV2(far));
    const graph = buildWayfindingGraphV2(checked);
    const lats = [...checked.map.buildings.features, ...checked.map.levels.features].flatMap(
      ({ geometry }) => geometry.coordinates.flat().map((point) => point[1]),
    );
    expect(graph.origin.lat).toBe((Math.min(...lats) + Math.max(...lats)) / 2);
    expect(graph.origin.lat).toBeGreaterThan(-29.95);
  });

  it('keeps on the cautious side of the stand-in limit: what it counts as reachable is', () => {
    // The office's door is a road for vehicles 10 m east of it; a footpath runs `gap` m further
    // east. Around 3 m the checker may warn of a place the route finder still reaches, never
    // the other way round; away from the limit the two agree. With a building 19 km north, as
    // in the review, where a second centre could make a distance differ by centimetres.
    let [reachable, routed] = [0, 0];
    for (let step = -60; step <= 60; step += 1) {
      const x = 13 + step * 0.01;
      const map = yard(
        [
          pathV2(
            'ground',
            [
              [10, -50],
              [10, 50],
            ],
            { modes: 'vehicle' },
          ),
          road([x, -50], [x, 50]),
          pathV2(
            'ground',
            [
              [x, 50],
              [10, 50],
            ],
            { modes: 'both' },
          ),
          pathV2(
            'ground',
            [
              [x, -50],
              [10, -50],
            ],
            { modes: 'both' },
          ),
        ],
        [
          placeV2('shop', 'ground', 'shop', 'Shop', [0, 0]),
          placeV2('office', 'ground', 'office', 'Office', [20, 0]),
        ],
      );
      map.buildings.features.push(buildingV2('depot', box(-5, 19_000, 5, 19_010)));
      const result = accepted(checkWayfindingMapV2(map));
      const counted = result.reachability[0]?.reached.includes('shop') === true;
      const route = findWayfindingRouteV2(buildWayfindingGraphV2(result.checked), {
        from: { kind: 'place', ref: 'office' },
        to: { kind: 'place', ref: 'shop' },
        profile: { kind: 'walk' },
        audience: 'all',
      });
      if (counted) reachable += 1;
      if (route.kind === 'route') routed += 1;
      // Never counted as reachable where no route is given.
      if (counted) expect(route.kind, `at ${x.toFixed(2)} m`).toBe('route');
      if (step <= -15) expect(counted, `at ${x.toFixed(2)} m`).toBe(true);
      if (step >= 5) expect(route.kind, `at ${x.toFixed(2)} m`).toBe('none');
    }
    expect(reachable).toBeGreaterThan(40);
    expect(routed).toBeGreaterThanOrEqual(reachable);
  });
});

describe('the checker at the limits of the format', { timeout: WORKED_TEST_TIMEOUT_MS }, () => {
  /** Checks `map` and says how long it took, in milliseconds. */
  function timed(map: WayfindingMapV2): { result: WayfindingCheckV2Result; elapsed: number } {
    const started = workedMs();
    const result = checkWayfindingMapV2(map);
    return { result, elapsed: workedMs() - started };
  }

  it('checks a valid site of 20,000 features and 100,000 coordinates in well under 3 seconds', () => {
    const map = gridSiteAtTheLimits();
    expect(sizeOf(map)).toEqual({
      features: WAYFINDING_V2_LIMITS.maxFeatures,
      coordinates: WAYFINDING_V2_LIMITS.maxCoordinates,
    });
    const { result, elapsed } = timed(map);
    const ok = accepted(result);
    expect(ok.warnings).toEqual([]);
    expect(ok.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'walk',
        places: 987,
        connected: 987,
      }),
    );
    expect(ok.reachability).toContainEqual(
      expect.objectContaining({
        scope: 'public',
        profile: 'vehicle',
        places: 987,
        connected: 987,
      }),
    );
    expect(elapsed).toBeLessThan(3_000);
  });

  it('checks the same site with a hidden part, the public part checked as well, in well under 3 seconds', () => {
    const map = gridSiteAtTheLimits();
    // A dead-end street and the office on it are hidden.
    const street = map.paths.features.at(-1);
    if (street !== undefined) street.properties.audience = 'hidden';
    const { result, elapsed } = timed(map);
    expect(accepted(result).reachability).toHaveLength(6);
    expect(elapsed).toBeLessThan(3_000);
  });

  it('answers a hub of 19,990 paths from one junction in well under 3 seconds', () => {
    // Stage 1A took 6.7 s for a hub at its own limits of 500 roads and 5,000 coordinates.
    // Spokes that many leave the junction side by side for over a kilometre: the map is
    // refused, each spoke with the next one, and the answer is as quick as an acceptance.
    const map = hubSite(19_990);
    expect(sizeOf(map)).toEqual({ features: 19_992, coordinates: 99_956 });
    const { result, elapsed } = timed(map);
    const faults = refused(result);
    expect(new Set(faults.map(({ code }) => code))).toEqual(
      new Set(['duplicate_path', 'more_faults_not_listed']),
    );
    expect(faults.filter(({ code }) => code === 'duplicate_path')).toHaveLength(100);
    expect(elapsed).toBeLessThan(3_000);
  });

  it('accepts a hub whose paths leave the junction 15 degrees apart, and finds its wrong path', () => {
    expect(accepted(checkWayfindingMapV2(hubSite(24))).warnings).toEqual([]);
    const map = hubSite(8);
    // A path across one spoke, far from the hub.
    map.paths.features.push(
      pathV2('ground', [
        [7_400, -40],
        [7_400, 40],
      ]),
    );
    expect(new Set(faultCodes(map))).toEqual(new Set(['paths_cross']));
    // And a path drawn through the hub itself, 3 km each way between two spokes: told as the
    // path the spokes end on, once or twice, not once for each spoke.
    const through = hubSite(8);
    const [hubLon, hubLat] = at(0, 0);
    const angle = (2 * Math.PI * 2.5) / 8;
    const [east, north] = at(3_000 * Math.cos(angle), 3_000 * Math.sin(angle));
    const whole = (degrees: number) => Math.round(degrees * 1e7) / 1e7;
    through.paths.features.push(
      pathV2('ground', [
        [0, 0],
        [1, 1],
      ]),
    );
    const drawn = through.paths.features[8];
    if (drawn === undefined) throw new Error('the path was added');
    // Its two ends mirror each other about the hub, to the last digit: it passes through it.
    drawn.geometry.coordinates = [
      [whole(2 * hubLon - east), whole(2 * hubLat - north)],
      [east, north],
    ];
    const told = faultsOf(through);
    expect(new Set(told.map(({ code }) => code))).toEqual(new Set(['unsplit_junction']));
    expect(told.length).toBeLessThanOrEqual(2);
    for (const fault of told) {
      expect(fault).toMatchObject({ layer: 'paths', featureIndex: 8 });
      expect(fault.message).toMatch(/ends on path 9, but path 9 is not split there/);
      expect(away(fault, [0, 0])).toBeLessThan(0.02);
    }
  });

  it.each([
    ['every vertex within a metre of every other', 1],
    ['every path crossing the whole site', 19_000],
  ])('answers within 3 seconds with %s', (_, spread) => {
    const map = scribbleSite(19_998, spread);
    expect(sizeOf(map)).toEqual({ features: 20_000, coordinates: 99_996 });
    const { result, elapsed } = timed(map);
    const faults = refused(result);
    // A capped list of each kind, and a note that there is more.
    expect(faults.length).toBeLessThan(
      WAYFINDING_V2_FAULT_CODES.length * (WAYFINDING_V2_CHECKS.maxListedPerCheck + 1),
    );
    expect(faults.map(({ code }) => code)).toContain('more_faults_not_listed');
    expect(elapsed).toBeLessThan(3_000);
  });

  it('refuses a map too crowded to check within its budget of work, in well under 3 seconds', () => {
    const map = crowdedSite();
    expect(sizeOf(map)).toEqual({ features: 20_000, coordinates: 79_998 });
    const { result, elapsed } = timed(map);
    expect(refused(result).map(({ code }) => code)).toEqual(['too_crowded_to_check']);
    expect(elapsed).toBeLessThan(3_000);
  });

  it('checks thirty levels, each as wide as a site, without a grid of its own size for each', () => {
    const levels = Array.from({ length: WAYFINDING_V2_LIMITS.maxLevels }, (_, n) =>
      levelV2(`level-${n}`, n, box(-9_900, -9_900, 9_900, 9_900), { building: 'tower' }),
    );
    const map = mapV2({
      levels,
      buildings: [buildingV2('tower', box(-9_900, -9_900, 9_900, 9_900))],
      places: levels.map((_, n) =>
        placeV2(`desk-${n}`, `level-${n}`, 'office', `Desk ${n}`, [1, 1]),
      ),
      paths: levels.flatMap((_, n) => [
        pathV2(`level-${n}`, [
          [-9_800, 0],
          [0, 0],
        ]),
        pathV2(`level-${n}`, [
          [0, 0],
          [9_800, 0],
        ]),
        pathV2(`level-${n}`, [
          [0, -9_800],
          [0, 0],
        ]),
        pathV2(`level-${n}`, [
          [0, 0],
          [0, 9_800],
        ]),
      ]),
      connectors: [
        connectorV2(
          'lift',
          'lift',
          levels.map((_, n) => [`level-${n}`, [0, 0]] as const),
        ),
      ],
    });
    const { result, elapsed } = timed(map);
    expect(accepted(result).reachability).toContainEqual(
      expect.objectContaining({
        scope: 'map',
        profile: 'step_free',
        places: 30,
        connected: 30,
      }),
    );
    expect(elapsed).toBeLessThan(3_000);
  });
});
