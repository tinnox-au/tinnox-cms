/// <reference types="node" />
// Maps for the page's tests. The development map is read from dev-map/, the synthetic site the
// page loads in development (packages/domain/src/wayfinding-dev-map.test.ts holds it to the
// domain's fixture). Small maps for single cases are written here in metres east and north of
// an INVENTED origin at longitude 135, latitude -30. No real map belongs in the repository.
import { readFileSync } from 'node:fs';
import type {
  WayfindingCoordinate,
  WayfindingMap,
  WayfindingPlace,
  WayfindingPlaceKind,
  WayfindingRoad,
} from '@tinnox/contracts';
import { checkWayfindingImport, type CheckedWayfindingMap } from '@tinnox/domain';
import type { Fix } from './session.ts';
import { checkSite } from './site.ts';

const DEV_MAP = new URL('../../dev-map/', import.meta.url);

/** The raw text of a dev-map file, as the server sends it. */
export function devMapText(file: 'roads' | 'places' | 'areas'): string {
  return readFileSync(new URL(`${file}.geojson`, DEV_MAP), 'utf8');
}

/** The development map after the checker, which passes it with no faults. */
export function devMap(): WayfindingMap {
  const result = checkWayfindingImport({
    roads: JSON.parse(devMapText('roads')),
    places: JSON.parse(devMapText('places')),
    areas: JSON.parse(devMapText('areas')),
  });
  if (result.map === null) throw new Error('dev-map/ no longer passes the checker');
  return result.map;
}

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

export function road(
  points: WayfindingCoordinate[],
  oneway = false,
  maxHeightM: number | null = null,
): WayfindingRoad {
  return {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: points },
    properties: { name: null, oneway, max_height_m: maxHeightM },
  };
}

export function place(
  name: string,
  kind: WayfindingPlaceKind,
  point: WayfindingCoordinate,
): WayfindingPlace {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: point },
    properties: { name, kind },
  };
}

export function mapOf(roads: WayfindingRoad[], places: WayfindingPlace[]): WayfindingMap {
  return {
    roads: { type: 'FeatureCollection', features: roads },
    places: { type: 'FeatureCollection', features: places },
    areas: { type: 'FeatureCollection', features: [] },
  };
}

/**
 * One road 200 m long, drawn west to east from (0, 0) to (200, 0), one-way when asked, with
 * "West Dock" at its west end, "East Dock" at its east end, and the given extra places.
 */
export function lineSite(options: { oneway?: boolean; places?: WayfindingPlace[] } = {}) {
  return mapOf(
    [road([at(0, 0), at(200, 0)], options.oneway ?? false)],
    [
      place('West Dock', 'dock', at(0, 5)),
      place('East Dock', 'dock', at(200, 5)),
      ...(options.places ?? []),
    ],
  );
}

/** The public, checked map of a format 1 map (converted, checked, derived, checked again). */
export function checkedOf(map: WayfindingMap): CheckedWayfindingMap {
  const checked = checkSite({ kind: 'v1', roads: map.roads, places: map.places, areas: map.areas });
  if (!checked.ok) throw new Error(`the test map has faults: ${checked.faults.join('; ')}`);
  return checked.checked;
}

/** The development map, checked as the page checks it. */
export function devChecked(): CheckedWayfindingMap {
  return checkedOf(devMap());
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
