/// <reference types="node" />
// Maps for the page's tests, all in the map format. The yard (test-site/yard.json) is an invented
// site of roads alone: one outdoor level, paths for vehicles, nothing to walk on. Small maps for
// single cases are written here the same way, in metres east and north of an INVENTED origin at
// longitude 135, latitude -30. No real map belongs in the repository.
import { readFileSync } from 'node:fs';
import type {
  WayfindingCoordinate,
  WayfindingMapV2,
  WayfindingPathV2,
  WayfindingPlaceV2,
} from '@tinnox/contracts';
import type { CheckedWayfindingMap } from '@tinnox/domain';
import type { Fix } from './session.ts';
import { checkSite } from './site.ts';

/** Metres in one degree of latitude, and of longitude at latitude -30 (the tests' own constants). */
const PER_LAT = 111_194.93;
const PER_LON = PER_LAT * Math.cos((30 * Math.PI) / 180);

/** The coordinate `east` and `north` metres from the invented origin, to 7 decimals. */
export function at(east: number, north: number): WayfindingCoordinate {
  const round = (value: number) => Math.round(value * 1e7) / 1e7;
  return [round(135 + east / PER_LON), round(-30 + north / PER_LAT)];
}

/** Metres between two coordinates near the origin, by the tests' own constants. */
export function metresBetween(a: WayfindingCoordinate, b: WayfindingCoordinate): number {
  return Math.hypot((a[0] - b[0]) * PER_LON, (a[1] - b[1]) * PER_LAT);
}

/** A fix `east` and `north` metres from the origin. */
export function fixAt(east: number, north: number, time: number, accuracyM = 5): Fix {
  const [lon, lat] = at(east, north);
  return { lon, lat, accuracyM, at: time };
}

/** The one level of a map of roads: outdoors, on the ground, in no building. */
const GROUND = 'ground';

/** A road: a path for vehicles on the one level, two-way unless `oneway`. */
export function road(
  points: WayfindingCoordinate[],
  oneway = false,
  maxHeightM: number | null = null,
): WayfindingPathV2 {
  return {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: points },
    properties: {
      ref: null,
      level: GROUND,
      name: null,
      modes: 'vehicle',
      step_free: true,
      oneway: oneway ? 'vehicles' : 'no',
      max_height_m: maxHeightM,
      audience: 'public',
    },
  };
}

/** A place on that level, referred to by its name in small letters: "East Dock" is `east-dock`. */
export function place(
  name: string,
  kind: WayfindingPlaceV2['properties']['kind'],
  point: WayfindingCoordinate,
): WayfindingPlaceV2 {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: point },
    properties: {
      ref: name.toLowerCase().replaceAll(' ', '-'),
      level: GROUND,
      kind,
      name,
      code: null,
      audience: 'public',
    },
  };
}

/** A map of these roads and places: one level, whose outline is 50 m beyond the outermost point. */
export function mapOf(roads: WayfindingPathV2[], places: WayfindingPlaceV2[]): WayfindingMapV2 {
  const points = [
    ...roads.flatMap(({ geometry }) => geometry.coordinates),
    ...places.map(({ geometry }) => geometry.coordinates),
  ];
  const lons = points.map(([lon]) => lon);
  const lats = points.map(([, lat]) => lat);
  const round = (value: number) => Math.round(value * 1e7) / 1e7;
  const [west, east] = [Math.min(...lons) - 50 / PER_LON, Math.max(...lons) + 50 / PER_LON].map(
    round,
  ) as [number, number];
  const [south, north] = [Math.min(...lats) - 50 / PER_LAT, Math.max(...lats) + 50 / PER_LAT].map(
    round,
  ) as [number, number];
  const none = { type: 'FeatureCollection' as const, features: [] };
  return {
    format: 2,
    levels: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [west, south],
                [east, south],
                [east, north],
                [west, north],
                [west, south],
              ],
            ],
          },
          properties: {
            ref: GROUND,
            ordinal: 0,
            name: 'Ground',
            short_name: 'G',
            building: null,
            outdoor: true,
            audience: 'public',
          },
        },
      ],
    },
    buildings: none,
    areas: none,
    places: { type: 'FeatureCollection', features: places },
    paths: { type: 'FeatureCollection', features: roads },
    connectors: none,
  };
}

/**
 * One road 200 m long, drawn west to east from (0, 0) to (200, 0), one-way when asked, with
 * "West Dock" at its west end, "East Dock" at its east end, and the given extra places.
 */
export function lineSite(options: { oneway?: boolean; places?: WayfindingPlaceV2[] } = {}) {
  return mapOf(
    [road([at(0, 0), at(200, 0)], options.oneway ?? false)],
    [
      place('West Dock', 'dock', at(0, 5)),
      place('East Dock', 'dock', at(200, 5)),
      ...(options.places ?? []),
    ],
  );
}

/** The public, checked map of a document, as the page checks it. */
export function checkedOf(document: unknown): CheckedWayfindingMap {
  const checked = checkSite({ kind: 'v2', document });
  if (!checked.ok) throw new Error(`the test map has faults: ${checked.faults.join('; ')}`);
  return checked.checked;
}

// The yard: the invented site of roads that was the page's first development map.
const YARD = new URL('../../test-site/yard.json', import.meta.url);

/** The yard, checked as the page checks it. */
export function devChecked(): CheckedWayfindingMap {
  return checkedOf(JSON.parse(readFileSync(YARD, 'utf8')));
}

// A copy of the demo centre as it was before the look step, kept for the tests: they name its
// shops and count its features, and the demo itself (dev-map-v2/, held by
// scripts/lib/wayfinding-demo-site.test.ts) is free to change without them.
const SHOPPING_CENTRE = new URL('../../test-site/shopping-centre.json', import.meta.url);

/** The raw format 2 document of the shopping centre test site. */
export function shoppingCentreDocument(): unknown {
  return JSON.parse(readFileSync(SHOPPING_CENTRE, 'utf8'));
}

/** The shopping centre test site, checked as the page checks it (its public part). */
export function shoppingCentre(): CheckedWayfindingMap {
  const checked = checkSite({ kind: 'v2', document: shoppingCentreDocument() });
  if (!checked.ok) throw new Error('test-site/shopping-centre.json no longer passes the checker');
  return checked.checked;
}

/** The reference of the place called `name` (the first, in the map's order). */
export function refOf(map: CheckedWayfindingMap, name: string): string {
  const found = map.map.places.features.find(({ properties }) => properties.name === name);
  if (found === undefined) throw new Error(`the test map has no place called ${name}`);
  return found.properties.ref;
}
