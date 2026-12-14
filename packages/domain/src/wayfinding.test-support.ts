// The synthetic site every wayfinding test starts from, and the helpers that damage it.
//
// The site is INVENTED: a yard about 300 m across around longitude 135.0, latitude -30.0, with
// made-up names. No real map may enter the repository. The same map, as three .geojson files the
// way QGIS exports them, is apps/wayfinding-web/dev-map/ (the phone page's map in development);
// wayfinding-dev-map.test.ts fails when the two differ.
//
// The fixture is written in metres east and north of its origin and converted here with its own
// constants, not with the code under test.
import type {
  WayfindingArea,
  WayfindingAreaKind,
  WayfindingCoordinate,
  WayfindingMap,
  WayfindingPlace,
  WayfindingPlaceKind,
  WayfindingRoad,
} from '@tinnox/contracts';

export const FIXTURE_ORIGIN = { lon: 135, lat: -30 } as const;
/** Metres in one degree of latitude, and in one degree of longitude at the fixture's latitude. */
export const METRES_PER_LAT = 111_194.93;
export const METRES_PER_LON = METRES_PER_LAT * Math.cos((30 * Math.PI) / 180);

/** The coordinate `east` and `north` metres from the fixture's origin, to 7 decimals (about 1 cm). */
export function at(east: number, north: number): WayfindingCoordinate {
  const round = (value: number) => Math.round(value * 1e7) / 1e7;
  return [
    round(FIXTURE_ORIGIN.lon + east / METRES_PER_LON),
    round(FIXTURE_ORIGIN.lat + north / METRES_PER_LAT),
  ];
}

/** Metres between two coordinates near the fixture, by the fixture's own constants. */
export function metresBetween(a: WayfindingCoordinate, b: WayfindingCoordinate): number {
  return Math.hypot((a[0] - b[0]) * METRES_PER_LON, (a[1] - b[1]) * METRES_PER_LAT);
}

/** The length of a run of coordinates near the fixture, in metres. */
export function lengthOf(points: readonly WayfindingCoordinate[]): number {
  return points
    .slice(1)
    .reduce((sum, point, n) => sum + metresBetween(points[n] ?? point, point), 0);
}

export function road(
  points: WayfindingCoordinate[],
  properties: Partial<WayfindingRoad['properties']> = {},
): WayfindingRoad {
  return {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: points },
    properties: { name: null, oneway: false, max_height_m: null, ...properties },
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

export function area(
  name: string | null,
  kind: WayfindingAreaKind,
  corners: WayfindingCoordinate[],
): WayfindingArea {
  const first = corners[0];
  if (first === undefined) throw new Error('an area needs corners');
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [[...corners, [first[0], first[1]]]] },
    properties: { name, kind },
  };
}

/** A map of the given roads and places, with no areas. */
export function mapOf(roads: WayfindingRoad[], places: WayfindingPlace[]): WayfindingMap {
  return {
    roads: { type: 'FeatureCollection', features: roads },
    places: { type: 'FeatureCollection', features: places },
    areas: { type: 'FeatureCollection', features: [] },
  };
}

// The junctions and dead ends of the yard, in metres from the origin:
//
//        F ----5---- E ----4<--- D --8-- H      4 is one-way, drawn D to E (westbound)
//        |           |           |              7 has max_height_m (a covered way)
//        6           7           3              8 and 9 are dead ends, and so is 0 at the gate
//        |           |           |              loops: A-B-E-F and B-C-D-E
//  G -0- A ----1---- B ----2---- C
//                                |
//                                9
//                                J
const G = [-150, 0] as const;
const A = [-100, 0] as const;
const B = [0, 0] as const;
const C = [100, 0] as const;
const D = [100, 100] as const;
const E = [0, 100] as const;
const F = [-100, 100] as const;
const H = [150, 130] as const;
const J = [100, -80] as const;

/** The index of each road of the fixture in its file. */
export const ROAD = {
  gate: 0,
  southWest: 1,
  southEast: 2,
  east: 3,
  northOneWay: 4,
  northWest: 5,
  west: 6,
  middle: 7,
  workshop: 8,
  dock: 9,
} as const;

/** The index of each place of the fixture in its file. */
export const PLACE = {
  gate: 0,
  dock: 1,
  parking: 2,
  kiosk: 3,
  weighbridge: 4,
  office: 5,
} as const;

/** The length of the East Road, which bends, in metres. */
export const EAST_ROAD_M = 2 * Math.hypot(10, 50);
/** The length of the dock road, which bends, in metres. */
export const DOCK_ROAD_M = 2 * Math.hypot(4, 40);

/** The fixture map, built afresh on every call so that a test may change its copy. */
export function wayfindingFixture(): WayfindingMap {
  const line = (...points: (readonly [number, number])[]) => points.map(([x, y]) => at(x, y));
  return {
    roads: {
      type: 'FeatureCollection',
      features: [
        road(line(G, A), { name: 'Gate Road' }),
        road(line(A, B), { name: 'South Road' }),
        road(line(B, C), { name: 'South Road' }),
        road(line(C, [110, 50], D), { name: 'East Road' }),
        road(line(D, E), { name: 'North Road', oneway: true }),
        road(line(E, F), { name: 'North Road' }),
        road(line(F, A), { name: 'West Road' }),
        road(line(B, E), { name: 'Middle Road', max_height_m: 4.2 }),
        road(line(D, [130, 110], H), { name: 'Workshop Lane' }),
        road(line(C, [104, -40], J)),
      ],
    },
    places: {
      type: 'FeatureCollection',
      features: [
        place('Main Gate', 'gate', at(-150, 6)),
        // Past the dead end J of its road, so that its point on the road is J itself.
        place('Dock 1', 'dock', at(106, -84)),
        place('Truck Parking', 'parking', at(-50, 110)),
        place('Driver Kiosk', 'kiosk', at(-108, 8)),
        place('Weighbridge', 'weighbridge', at(50, -6)),
        place('Site Office', 'office', at(154, 136)),
      ],
    },
    areas: {
      type: 'FeatureCollection',
      features: [
        area('Warehouse A', 'building', [at(15, 15), at(85, 15), at(85, 85), at(15, 85)]),
        area('Truck Park', 'parking', [at(-90, 105), at(-10, 105), at(-10, 140), at(-90, 140)]),
        area(null, 'yard', [at(-160, -95), at(165, -95), at(165, 145), at(-160, 145)]),
      ],
    },
  };
}

/** A feature as an import may hold it: anything at all in its geometry and properties. */
export interface LooseFeature {
  type: string;
  id?: unknown;
  geometry: { type: string; coordinates: unknown } | null;
  properties: Record<string, unknown> | null;
}

export interface LooseCollection {
  type: string;
  name?: string;
  crs?: unknown;
  features: LooseFeature[];
}

export interface LooseImport {
  roads: LooseCollection;
  places: LooseCollection;
  areas: LooseCollection;
}

/** `map` as an import: a copy that a test may damage in ways the map's own type forbids. */
export function loose(map: WayfindingMap): LooseImport {
  return JSON.parse(JSON.stringify(map)) as LooseImport;
}

/** The fixture as an import, damaged by `damage`. */
export function damaged(damage: (map: LooseImport) => void): LooseImport {
  const map = loose(wayfindingFixture());
  damage(map);
  return map;
}

/** Feature `index` of a loose collection; fails the test when there is none. */
export function featureOf(collection: LooseCollection, index: number): LooseFeature {
  const feature = collection.features[index];
  if (feature === undefined) throw new Error(`the fixture has no feature ${index}`);
  return feature;
}

/** A feature's properties; fails the test when they are null. */
export function propertiesOf(collection: LooseCollection, index: number): Record<string, unknown> {
  const { properties } = featureOf(collection, index);
  if (properties === null) throw new Error(`feature ${index} has no properties`);
  return properties;
}

/** A feature's geometry; fails the test when it is null. */
export function geometryOf(
  collection: LooseCollection,
  index: number,
): { type: string; coordinates: unknown } {
  const { geometry } = featureOf(collection, index);
  if (geometry === null) throw new Error(`feature ${index} has no geometry`);
  return geometry;
}

/** A loose road from points in metres, added to the import. Returns its index. */
export function addRoad(
  map: LooseImport,
  points: (readonly [number, number])[],
  properties: Record<string, unknown> = {},
): number {
  map.roads.features.push({
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: points.map(([x, y]) => at(x, y)) },
    properties: { name: null, oneway: false, max_height_m: null, ...properties },
  });
  return map.roads.features.length - 1;
}
