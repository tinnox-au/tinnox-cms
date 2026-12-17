// Format 2 maps for tests: the builders, a small invented building, and the one way a test makes
// a checked map without the checker.
//
// The site is INVENTED, around the fixture origin of wayfinding.test-support.ts (longitude 135,
// latitude -30), with made-up names. No real map may enter the repository.
//
// This is a test-support file, so product code cannot import it (lint: "Product code does not
// import test code"). A step that needs more helpers adds a test-support file of its own
// instead of growing this one.
import {
  WayfindingMapV2Schema,
  type WayfindingAreaKindV2,
  type WayfindingAreaV2,
  type WayfindingBuildingV2,
  type WayfindingConnectorKind,
  type WayfindingConnectorV2,
  type WayfindingCoordinate,
  type WayfindingLevelV2,
  type WayfindingMapV2,
  type WayfindingPathV2,
  type WayfindingPlaceKindV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import { mintCheckedWayfindingMap, type CheckedWayfindingMap } from './wayfinding-checked.ts';
import { at } from './wayfinding.test-support.ts';

/** Metres east and north of the fixture origin. */
export type Metres = readonly [east: number, north: number];

const point = ([east, north]: Metres): WayfindingCoordinate => at(east, north);

/** A closed ring through `corners`, in metres. */
function ringOf(corners: readonly Metres[]): WayfindingCoordinate[] {
  const first = corners[0];
  if (first === undefined) throw new Error('a polygon needs corners');
  return [...corners.map(point), point(first)];
}

/** The four corners of a box, counter-clockwise from the south-west. */
export function box(west: number, south: number, east: number, north: number): Metres[] {
  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
  ];
}

export function levelV2(
  ref: string,
  ordinal: number,
  corners: readonly Metres[],
  properties: Partial<WayfindingLevelV2['properties']> = {},
): WayfindingLevelV2 {
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ringOf(corners)] },
    properties: {
      ref,
      ordinal,
      name: `Level ${ordinal}`,
      short_name: `L${ordinal}`,
      building: null,
      outdoor: false,
      audience: 'public',
      ...properties,
    },
  };
}

export function buildingV2(
  ref: string,
  corners: readonly Metres[],
  name: string | null = null,
): WayfindingBuildingV2 {
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ringOf(corners)] },
    properties: { ref, name, audience: 'public' },
  };
}

export function areaV2(
  ref: string,
  level: string,
  kind: WayfindingAreaKindV2,
  corners: readonly Metres[],
  properties: Partial<WayfindingAreaV2['properties']> = {},
): WayfindingAreaV2 {
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ringOf(corners)] },
    properties: { ref, level, kind, name: null, audience: 'public', ...properties },
  };
}

export function placeV2(
  ref: string,
  level: string,
  kind: WayfindingPlaceKindV2,
  name: string,
  where: Metres,
  properties: Partial<WayfindingPlaceV2['properties']> = {},
): WayfindingPlaceV2 {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: point(where) },
    properties: { ref, level, kind, name, code: null, audience: 'public', ...properties },
  };
}

/** A path for walking, step-free and two-way unless `properties` says otherwise. */
export function pathV2(
  level: string,
  points: readonly Metres[],
  properties: Partial<WayfindingPathV2['properties']> = {},
): WayfindingPathV2 {
  return {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: points.map(point) },
    properties: {
      ref: null,
      level,
      name: null,
      modes: 'walk',
      step_free: true,
      oneway: 'no',
      max_height_m: null,
      audience: 'public',
      ...properties,
    },
  };
}

/**
 * A connector with one point for each `[level, where]`, given from the lowest ordinal up. For
 * walking, both ways, and step-free when it is a lift, a ramp or an entrance, unless
 * `properties` says otherwise.
 */
export function connectorV2(
  ref: string,
  kind: WayfindingConnectorKind,
  joins: readonly (readonly [level: string, where: Metres])[],
  properties: Partial<WayfindingConnectorV2['properties']> = {},
): WayfindingConnectorV2 {
  return {
    type: 'Feature',
    geometry: { type: 'MultiPoint', coordinates: joins.map(([, where]) => point(where)) },
    properties: {
      ref,
      kind,
      name: null,
      levels: joins.map(([level]) => level),
      modes: 'walk',
      step_free: kind === 'lift' || kind === 'ramp' || kind === 'entrance',
      direction: 'both',
      max_height_m: null,
      audience: 'public',
      ...properties,
    },
  };
}

/** A document of the given features; a layer left out is empty. */
export function mapV2(layers: {
  levels: WayfindingLevelV2[];
  buildings?: WayfindingBuildingV2[];
  areas?: WayfindingAreaV2[];
  places: WayfindingPlaceV2[];
  paths: WayfindingPathV2[];
  connectors?: WayfindingConnectorV2[];
}): WayfindingMapV2 {
  const collection = <Feature>(features: Feature[] = []) => ({
    type: 'FeatureCollection' as const,
    features,
  });
  return {
    format: 2,
    levels: collection(layers.levels),
    buildings: collection(layers.buildings),
    areas: collection(layers.areas),
    places: collection(layers.places),
    paths: collection(layers.paths),
    connectors: collection(layers.connectors),
  };
}

/**
 * A checked map for a test, without the checker: the graph and the route finder take nothing
 * else, and their tests need maps the checker would refuse to build cases from one at a time.
 *
 * The document must still parse, so a test cannot route on a map that is not even a document.
 * Everything else the checker holds (wayfinding-checked.ts) is the TEST's to get right: ends
 * that meet on the identical coordinate, connector points on path ends. Tests of the checker
 * itself do not use this. The map given is not changed: the checked map holds a frozen copy.
 */
export function checkedForTest(map: WayfindingMapV2): CheckedWayfindingMap {
  return mintCheckedWayfindingMap(WayfindingMapV2Schema.parse(map));
}

// The invented building, in metres from the origin. Outdoors a road ends where a footpath
// starts; the footpath ends at the front door. Inside, two floors and a basement car park,
// joined by a lift and by stairs, with a hidden plant room off the ground floor. Cars reach the
// basement by a ramp from the road. A side door lets people out of the ground floor, never in.
//
//   outdoors ("ground")            ground floor ("g")           first floor ("l1")
//
//             W (-2,20) side exit   W ------- S (20,20) stairs            S (20,20) stairs
//            /                                |                           |
//   P ===== Q ------- D             D ------- H ------- L lift  E ------- H ------- L lift
//  (-100,0) (-20,0)  (0,0)        (0,0)     (20,0)    (40,0)  (0,0)     (20,0)    (40,0)
//     road  |  footpath  door                 :
//           |                                 X (20,-20)   hidden
//           R (-20,-30) ramp
//                                   basement ("b1"):  R ======= K (30,-10) ------- L lift
//                                                    ramp  aisle  bays     footway
const P: Metres = [-100, 0];
const Q: Metres = [-20, 0];
const D: Metres = [0, 0];
const H: Metres = [20, 0];
const L: Metres = [40, 0];
const S: Metres = [20, 20];
const X: Metres = [20, -20];
const W: Metres = [-2, 20];
const R: Metres = [-20, -30];
const K: Metres = [30, -10];

/** The index of each path of the building fixture in its layer. */
export const PATH_V2 = {
  road: 0,
  footpath: 1,
  groundDoorToHall: 2,
  groundHallToLift: 3,
  groundHallToStairs: 4,
  groundHallToPlant: 5,
  firstLiftToHall: 6,
  firstHallToStairs: 7,
  firstHallToEnd: 8,
  roadToRamp: 9,
  sideExitToRoad: 10,
  groundStairsToSideExit: 11,
  basementRampToBays: 12,
  basementBaysToLift: 13,
} as const;

/** The reference of each place of the building fixture. */
export const PLACE_V2 = {
  gate: 'main-gate',
  parking: 'visitor-parking',
  reception: 'reception',
  groundToilets: 'wc-g',
  plant: 'plant-room',
  room: '1.01',
  firstToilets: 'wc-1',
  basementParking: 'basement-parking',
} as const;

/** The reference of each connector of the building fixture. */
export const CONNECTOR_V2 = {
  frontDoor: 'front-door',
  lift: 'lift-a',
  stairs: 'stairs-a',
  /** For vehicles only, 2.1 m high: the one way a car changes level. */
  carRamp: 'car-ramp',
  /** One-way: out of the ground floor to the ground outside, never in. */
  sideExit: 'side-exit',
} as const;

/** The building fixture, built afresh on every call so that a test may change its copy. */
export function wayfindingV2Fixture(): WayfindingMapV2 {
  const footprint = box(-2, -25, 45, 25);
  return mapV2({
    levels: [
      levelV2('ground', 0, box(-120, -60, 60, 60), {
        name: 'Ground',
        short_name: 'G',
        outdoor: true,
      }),
      levelV2('g', 0, footprint, { name: 'Ground Floor', short_name: 'GF', building: 'main' }),
      levelV2('l1', 1, footprint, { name: 'Level 1', short_name: 'L1', building: 'main' }),
      levelV2('b1', -1, box(-25, -40, 45, 25), {
        name: 'Basement 1',
        short_name: 'B1',
        building: 'main',
      }),
    ],
    buildings: [buildingV2('main', footprint, 'Main Building')],
    areas: [
      areaV2('car-park', 'ground', 'parking', box(-60, 5, -25, 30), { name: 'Visitor Parking' }),
      areaV2('lobby', 'g', 'lobby', box(-2, -5, 45, 5)),
      areaV2('plant', 'g', 'room', box(15, -25, 30, -15), { audience: 'hidden' }),
      areaV2('r-1-01', 'l1', 'room', box(-2, 5, 10, 15), { name: 'Room 1.01' }),
      areaV2('bays', 'b1', 'parking', box(0, -25, 40, -5), { name: 'Basement Parking' }),
    ],
    places: [
      placeV2(PLACE_V2.gate, 'ground', 'gate', 'Main Gate', [-100, 5]),
      placeV2(PLACE_V2.parking, 'ground', 'parking', 'Visitor Parking', [-22, 6]),
      placeV2(PLACE_V2.reception, 'g', 'information', 'Reception', [10, 3]),
      placeV2(PLACE_V2.groundToilets, 'g', 'toilet', 'Toilets', [30, -3]),
      placeV2(PLACE_V2.plant, 'g', 'room', 'Plant Room', [22, -20], { audience: 'hidden' }),
      placeV2(PLACE_V2.room, 'l1', 'room', 'Room 1.01', [2, 3], { code: '1.01' }),
      placeV2(PLACE_V2.firstToilets, 'l1', 'toilet', 'Toilets', [30, -3]),
      placeV2(PLACE_V2.basementParking, 'b1', 'parking', 'Basement Parking', [30, -13]),
    ],
    paths: [
      pathV2('ground', [P, Q], { name: 'Entry Road', modes: 'vehicle' }),
      pathV2('ground', [Q, D]),
      pathV2('g', [D, H]),
      pathV2('g', [H, L]),
      pathV2('g', [H, S]),
      pathV2('g', [H, X], { audience: 'hidden' }),
      pathV2('l1', [L, H]),
      pathV2('l1', [H, S]),
      pathV2('l1', [H, D]),
      pathV2('ground', [Q, R], { name: 'Ramp Road', modes: 'vehicle' }),
      pathV2('ground', [W, Q]),
      pathV2('g', [S, W]),
      pathV2('b1', [R, K], { modes: 'vehicle', max_height_m: 2.1 }),
      pathV2('b1', [K, L]),
    ],
    connectors: [
      connectorV2(
        CONNECTOR_V2.frontDoor,
        'entrance',
        [
          ['ground', D],
          ['g', D],
        ],
        { name: 'Front Door' },
      ),
      connectorV2(
        CONNECTOR_V2.lift,
        'lift',
        [
          ['b1', L],
          ['g', L],
          ['l1', L],
        ],
        { name: 'Lift A' },
      ),
      connectorV2(CONNECTOR_V2.stairs, 'stairs', [
        ['g', S],
        ['l1', S],
      ]),
      connectorV2(
        CONNECTOR_V2.carRamp,
        'ramp',
        [
          ['b1', R],
          ['ground', R],
        ],
        { name: 'Car Park Ramp', modes: 'vehicle', max_height_m: 2.1 },
      ),
      // Listed ground floor first, so `forward` is out of the building.
      connectorV2(
        CONNECTOR_V2.sideExit,
        'entrance',
        [
          ['g', W],
          ['ground', W],
        ],
        { name: 'Side Exit', direction: 'forward' },
      ),
    ],
  });
}
