import {
  WAYFINDING_EMERGENCY_HEADING,
  WAYFINDING_EMERGENCY_KINDS,
  WAYFINDING_V2_PLACE_KINDS,
  isWayfindingEmergencyKind,
  wayfindingEmergencyLabel,
  wayfindingPlaceNameKey,
  wayfindingRefKey,
  type WayfindingCategoryV2,
  type WayfindingCoordinate,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import {
  wayfindingByName as byName,
  wayfindingEmergencyPlaces,
  type CheckedWayfindingMap,
} from '@tinnox/domain';
import { CATEGORY_NAMES, CATEGORY_ORDER } from './categories.ts';
import {
  boundsOf,
  distanceBetweenM,
  distanceToEdgeM,
  pointInPolygon,
  type Bounds,
  type Rings,
} from './geometry.ts';

// The levels and places of a checked (public) map as the page lists them: the level picker and
// the places by category. The search over them is the domain's (wayfinding-search.ts). Everything is text, so it works with no map.

type PublicMap = CheckedWayfindingMap['map'];

export interface LevelEntry {
  readonly ref: string;
  readonly name: string;
  /** "G", "L2": shown beside the name as a hint. */
  readonly shortName: string;
  readonly ordinal: number;
  readonly outdoor: boolean;
  /** The heading's name, supplied for unnamed buildings on a map with several buildings. */
  readonly buildingName: string | null;
  /** The reference of the building the level belongs to, or null for the ground of the site. */
  readonly buildingRef: string | null;
  /** What the page calls it, including its building on a map of several buildings. */
  readonly label: string;
}

/** The numeric sort can tie on distinct references such as "hall-1" and "hall-01". */
function byRef(a: string, b: string): number {
  return byName.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** The levels in ordinal order (lowest first), then by name, then by reference. */
export function levelEntries(map: PublicMap): readonly LevelEntry[] {
  const used = new Set(map.levels.features.map(({ properties }) => properties.building));
  const buildings = new Map(
    map.buildings.features
      .filter(({ properties }) => used.has(properties.ref))
      .map(({ properties }) => [properties.ref, properties.name]),
  );
  if (buildings.size > 1) {
    const unnamed = [...buildings]
      .flatMap(([ref, name]) => (name === null ? [ref] : []))
      .sort(byRef);
    unnamed.forEach((ref, index) => {
      buildings.set(
        ref,
        unnamed.length === 1 ? 'Unnamed building' : `Unnamed building ${index + 1}`,
      );
    });
  }
  const raw = map.levels.features.map(({ properties }) => ({
    ref: properties.ref,
    name: properties.name,
    shortName: properties.short_name,
    ordinal: properties.ordinal,
    outdoor: properties.outdoor,
    buildingRef: properties.building,
    buildingName:
      properties.building === null ? null : (buildings.get(properties.building) ?? null),
  }));
  // With one building only a shared name gets its building. Break any remaining ties with
  // the short name, then the reference.
  const count = (labels: readonly string[]) => {
    const seen = new Map<string, number>();
    for (const label of labels)
      seen.set(label.toLowerCase(), (seen.get(label.toLowerCase()) ?? 0) + 1);
    return (label: string) => (seen.get(label.toLowerCase()) ?? 0) > 1;
  };
  const named = raw.map((level) => level.name);
  const shared = count(named);
  const withBuilding = raw.map((level, n) =>
    (buildings.size > 1 || shared(named[n] ?? '')) && level.buildingName !== null
      ? `${level.name}, ${level.buildingName}`
      : level.name,
  );
  const stillShared = count(withBuilding);
  const withShort = raw.map((level, n) =>
    stillShared(withBuilding[n] ?? '')
      ? `${withBuilding[n]} (${level.shortName})`
      : (withBuilding[n] ?? ''),
  );
  const lastShared = count(withShort);
  return raw
    .map((level, n): LevelEntry => ({
      ...level,
      label: lastShared(withShort[n] ?? '')
        ? `${withShort[n]} (${level.ref})`
        : (withShort[n] ?? ''),
    }))
    .sort(
      (a, b) =>
        a.ordinal - b.ordinal || byName.compare(a.name, b.name) || byName.compare(a.ref, b.ref),
    );
}

/** The original stack: indoors highest first, then outdoors in the order of `levels`. */
function stack(levels: readonly LevelEntry[]): LevelEntry[] {
  return [
    ...levels.filter((level) => !level.outdoor).reverse(),
    ...levels.filter((level) => level.outdoor),
  ];
}

/**
 * One flat list, or one stack per building followed by the levels that belong to none.
 * Only the new arrays are reversed. The order of the site's levels decides the GPS level.
 */
export function pickerGroups(levels: readonly LevelEntry[]) {
  const buildings = grouped(levels, (level) => level.buildingRef);
  const other = buildings.get(null);
  buildings.delete(null);
  if (buildings.size < 2) return [{ name: null, levels: stack(levels) }];
  const groups = [...buildings.values()]
    .sort(
      ([a], [b]) =>
        byName.compare(a.buildingName ?? '', b.buildingName ?? '') ||
        byRef(a.buildingRef ?? '', b.buildingRef ?? ''),
    )
    .map((floors) => ({ name: floors[0].buildingName, levels: floors.reverse() }));
  if (other) groups.push({ name: null, levels: stack(other) });
  return groups;
}

export function pickerLevels(levels: readonly LevelEntry[]): readonly LevelEntry[] {
  return pickerGroups(levels).flatMap((group) => group.levels);
}

/**
 * Open on the first building in the picker with an indoor ground floor (ordinal 0).
 * Otherwise prefer an outdoor level of ordinal 0 (a truck yard), then any ordinal 0, then the
 * lowest. A route's first step and the position still show their own level (session.ts).
 */
export function openingLevel(levels: readonly LevelEntry[]): LevelEntry | null {
  return (
    pickerLevels(levels).find(
      (level) => level.ordinal === 0 && !level.outdoor && level.buildingRef !== null,
    ) ??
    levels.find((level) => level.ordinal === 0 && level.outdoor) ??
    levels.find((level) => level.ordinal === 0) ??
    levels[0] ??
    null
  );
}

export interface PlaceEntry {
  readonly ref: string;
  readonly name: string;
  readonly code: string | null;
  readonly kind: WayfindingPlaceKindV2;
  readonly levelRef: string;
  readonly levelLabel: string;
  readonly lon: number;
  readonly lat: number;
  /**
   * What the place trades in (plan 5.2.1): its own `category`, else, for a shop, food or a café,
   * that of the area it stands in or at the door of (`categoryFromAreas`); null when neither has one.
   */
  readonly category: WayfindingCategoryV2 | null;
  /** A nearby place that tells this row apart from another otherwise listed just like it. */
  readonly landmark?: string;
}

/** The areas with a category, by level: what a place with none of its own takes its category from. */
function categorisedAreas(
  map: PublicMap,
): ReadonlyMap<string, readonly { rings: Rings; category: WayfindingCategoryV2 }[]> {
  const byLevel = new Map<string, { rings: Rings; category: WayfindingCategoryV2 }[]>();
  for (const { geometry, properties } of map.areas.features) {
    if (properties.category === undefined) continue;
    const key = wayfindingRefKey(properties.level);
    const list = byLevel.get(key) ?? [];
    list.push({ rings: geometry.coordinates, category: properties.category });
    byLevel.set(key, list);
  }
  return byLevel;
}

/**
 * How far outside its shop a place may stand and still take the shop's category: a map maker
 * puts a shop's place at its door, on the corridor, a step outside the shape.
 */
export const SHOPFRONT_M = 3;

/** The kinds that trade: only these take a category from the area they stand in or by. */
const TRADING_KINDS: readonly WayfindingPlaceKindV2[] = ['shop', 'food', 'cafe'];

/**
 * A place's category when it has none of its own: for a shop, food or a café, that of the area it
 * stands in, else of the nearest within `SHOPFRONT_M` of it; null otherwise.
 */
function categoryFromAreas(
  kind: WayfindingPlaceKindV2,
  point: Readonly<WayfindingCoordinate>,
  areas: readonly { rings: Rings; category: WayfindingCategoryV2 }[] | undefined,
): WayfindingCategoryV2 | null {
  if (areas === undefined || !TRADING_KINDS.includes(kind)) return null;
  const inside = areas.find((area) => pointInPolygon(point, area.rings));
  if (inside !== undefined) return inside.category;
  let nearest: { category: WayfindingCategoryV2; metres: number } | null = null;
  for (const area of areas) {
    const metres = distanceToEdgeM(point, area.rings);
    if (metres <= SHOPFRONT_M && (nearest === null || metres < nearest.metres)) {
      nearest = { category: area.category, metres };
    }
  }
  return nearest?.category ?? null;
}

const LANDMARK_KINDS: readonly WayfindingPlaceKindV2[] = [
  'shop',
  'food',
  'cafe',
  'library',
  'information',
  'room',
  'office',
  'entrance',
  'gate',
  'dock',
  'weighbridge',
];
const LANDMARK_M = 50;
const MAX_TWINS = 20;

const placeOrder = (a: PlaceEntry, b: PlaceEntry) =>
  byName.compare(a.name, b.name) || byName.compare(a.ref, b.ref);

function comesFirst(a: PlaceEntry, b: PlaceEntry): boolean {
  // The list's numeric sort can tie even on different references, e.g. "room-1" and "room-01".
  const order = placeOrder(a, b);
  return order === 0 ? a.ref < b.ref : order < 0;
}

function grouped<T, K>(entries: readonly T[], keyOf: (entry: T) => K) {
  const groups = new Map<K, [T, ...T[]]>();
  for (const entry of entries) {
    const key = keyOf(entry);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [entry]);
    else group.push(entry);
  }
  return groups;
}

type LandmarkTree =
  { box: Bounds; places: PlaceEntry[] } | { box: Bounds; low: LandmarkTree; high: LandmarkTree };

/** Split a level's landmarks at the median until each box holds only a few to measure. */
function landmarkTree(places: PlaceEntry[]): LandmarkTree | null {
  const box = boundsOf(places.map<WayfindingCoordinate>((p) => [p.lon, p.lat]));
  if (box === null) return null;
  if (places.length <= 8) return { box, places };
  const [[west, south], [east, north]] = box;
  if (west === east && south === north) {
    // All landmarks at one point always tie. Keep only the winner.
    return { box, places: [places.reduce((a, b) => (comesFirst(a, b) ? a : b))] };
  }
  const axis = east - west > north - south ? 'lon' : 'lat';
  places.sort((a, b) => a[axis] - b[axis]);
  const mid = Math.floor(places.length / 2);
  const low = landmarkTree(places.slice(0, mid));
  const high = landmarkTree(places.slice(mid));
  return low === null || high === null ? null : { box, low, high };
}

function nearestLandmark(
  tree: LandmarkTree,
  twin: PlaceEntry,
  metresPerDegree: { lon: number; lat: number },
): PlaceEntry | null {
  const here: WayfindingCoordinate = [twin.lon, twin.lat];
  let best: PlaceEntry | null = null;
  let limit = LANDMARK_M;

  // A lower bound on the distance to any place in this box.
  function gap([[west, south], [east, north]]: Bounds) {
    const dx = Math.max(west - twin.lon, 0, twin.lon - east);
    const dy = Math.max(south - twin.lat, 0, twin.lat - north);
    return Math.hypot(dx * metresPerDegree.lon, dy * metresPerDegree.lat);
  }

  function visit(node: LandmarkTree) {
    if ('places' in node) {
      for (const place of node.places) {
        const metres = distanceBetweenM(here, [place.lon, place.lat]);
        if (metres < limit || (metres === limit && (best === null || comesFirst(place, best)))) {
          best = place;
          limit = metres;
        }
      }
      return;
    }
    // Try the nearer box first. Only look in the other if it could beat or tie the best.
    const low = gap(node.low.box);
    const high = gap(node.high.box);
    if (Math.min(low, high) <= limit) visit(low <= high ? node.low : node.high);
    if (Math.max(low, high) <= limit) visit(low <= high ? node.high : node.low);
  }
  visit(tree);
  return best;
}

function withLandmarks(places: readonly PlaceEntry[]): readonly PlaceEntry[] {
  const hinted = new Map<PlaceEntry, PlaceEntry>();
  for (const level of grouped(places, (p) => p.levelRef).values()) {
    // Names that look the same on the page are the same name here.
    const names = grouped(level, (p) => wayfindingPlaceNameKey(p.name));
    if (names.size === level.length) continue;
    const landmarks: PlaceEntry[] = [];
    const twins: PlaceEntry[][] = [];
    for (const named of names.values()) {
      // Uniqueness counts every public kind, even those we never name as a landmark.
      if (named.length === 1) {
        const [only] = named;
        if (LANDMARK_KINDS.includes(only.kind)) landmarks.push(only);
        continue;
      }
      for (const group of grouped(named, placeDetail).values()) {
        if (group.length < 2 || group.length > MAX_TWINS) continue;
        const ordinary = group.filter((p) => !isWayfindingEmergencyKind(p.kind));
        if (ordinary.length > 0) twins.push(ordinary);
      }
    }
    if (twins.length === 0) continue;
    const tree = landmarkTree(landmarks);
    if (tree === null) continue;
    // A degree of longitude is shortest at the level's greatest absolute latitude. Round
    // down so a box can never be ruled out by round-off. Only the exact distances decide.
    const maxLatitude = level.reduce((max, p) => Math.max(max, Math.abs(p.lat)), 0);
    const metresPerDegree = {
      lon: Math.floor(distanceBetweenM([0, maxLatitude], [1, maxLatitude])),
      lat: distanceBetweenM([0, 0], [0, 1]),
    };
    for (const group of twins) {
      // A shared nearest landmark distinguishes none of the places that chose it.
      const chosen = new Map<PlaceEntry, PlaceEntry | null>();
      for (const twin of group) {
        const mark = nearestLandmark(tree, twin, metresPerDegree);
        if (mark !== null) chosen.set(mark, chosen.has(mark) ? null : twin);
      }
      for (const [mark, twin] of chosen) {
        if (twin !== null) hinted.set(twin, { ...twin, landmark: mark.name });
      }
    }
  }
  return hinted.size === 0 ? places : places.map((place) => hinted.get(place) ?? place);
}

/** Every place of the map, sorted by name (as people count) and then by reference. */
export function placeEntries(map: PublicMap, levels: readonly LevelEntry[]): readonly PlaceEntry[] {
  const labels = new Map(levels.map((level) => [wayfindingRefKey(level.ref), level.label]));
  const areas = categorisedAreas(map);
  const places = map.places.features
    .map(({ geometry, properties }): PlaceEntry => {
      const point = geometry.coordinates;
      const level = wayfindingRefKey(properties.level);
      const category =
        properties.category ?? categoryFromAreas(properties.kind, point, areas.get(level));
      return {
        ref: properties.ref,
        name: properties.name,
        code: properties.code,
        kind: properties.kind,
        levelRef: properties.level,
        levelLabel: labels.get(level) ?? properties.level,
        lon: point[0],
        lat: point[1],
        category,
      };
    })
    .sort(placeOrder);
  return withLandmarks(places);
}

/**
 * The line under a place's name: what an emergency place is, its level, its category's name, and
 * its code, then a landmark when needed to tell it apart.
 */
export function placeDetail(place: PlaceEntry): string {
  return [
    wayfindingEmergencyLabel(place),
    place.levelLabel,
    place.category === null ? null : CATEGORY_NAMES[place.category],
    place.code,
    place.landmark === undefined ? null : `near ${place.landmark}`,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');
}

export interface CategoryChoice {
  readonly category: WayfindingCategoryV2;
  readonly name: string;
  readonly places: readonly PlaceEntry[];
}

/**
 * The categories of the map's look (plan 5.2.1) that have a place among `places`, in
 * `CATEGORY_ORDER`, each with its places in the order given. Empty for a map with no categories
 * (a campus, a truck yard): the picker then shows no category buttons.
 */
export function categoryChoices(places: readonly PlaceEntry[]): readonly CategoryChoice[] {
  return CATEGORY_ORDER.flatMap((category) => {
    const members = places.filter((place) => place.category === category);
    return members.length === 0
      ? []
      : [{ category, name: CATEGORY_NAMES[category], places: members }];
  });
}

/**
 * The places a person can ask to go to: every place but the kiosks, which are where a visitor
 * starts. (A kiosk is still a start.)
 */
export function destinationEntries(places: readonly PlaceEntry[]): readonly PlaceEntry[] {
  return places.filter((place) => place.kind !== 'kiosk');
}

// ---------------------------------------------------------------------------------------------
// Categories: the place kinds, grouped plainly.

export interface PlaceCategory {
  readonly id: string;
  readonly heading: string;
  readonly kinds: readonly WayfindingPlaceKindV2[];
}

/** Every place kind is in exactly one category (the unit test holds it). */
export const PLACE_CATEGORIES: readonly PlaceCategory[] = [
  { id: 'emergency', heading: WAYFINDING_EMERGENCY_HEADING, kinds: WAYFINDING_EMERGENCY_KINDS },
  { id: 'shops', heading: 'Shops and food', kinds: ['shop', 'food', 'cafe'] },
  { id: 'toilets', heading: 'Toilets', kinds: ['toilet', 'accessible_toilet'] },
  {
    id: 'moving',
    heading: 'Lifts, stairs and entrances',
    kinds: ['lift', 'stairs', 'escalator', 'entrance'],
  },
  { id: 'help', heading: 'Information and help', kinds: ['information'] },
  { id: 'services', heading: 'Services', kinds: ['atm', 'library', 'office', 'room'] },
  { id: 'safety', heading: 'Meeting points', kinds: ['kiosk'] },
  { id: 'parking', heading: 'Parking', kinds: ['parking', 'accessible_parking'] },
  { id: 'site', heading: 'Gates, docks and weighbridges', kinds: ['gate', 'dock', 'weighbridge'] },
];

export interface CategoryGroup {
  readonly id: string;
  readonly heading: string;
  readonly places: readonly PlaceEntry[];
}

/** The categories that have a place among `places`, in the order of PLACE_CATEGORIES. */
export function categoryGroups(places: readonly PlaceEntry[]): readonly CategoryGroup[] {
  return PLACE_CATEGORIES.flatMap((category) => {
    const members =
      category.id === 'emergency'
        ? wayfindingEmergencyPlaces(places)
        : places.filter((place) => category.kinds.includes(place.kind));
    return members.length === 0
      ? []
      : [{ id: category.id, heading: category.heading, places: members }];
  });
}

/** A kind no category lists would never be shown by category: the unit test names it. */
export function uncategorisedKinds(): readonly WayfindingPlaceKindV2[] {
  const listed = PLACE_CATEGORIES.flatMap((category) => category.kinds);
  return WAYFINDING_V2_PLACE_KINDS.filter((kind) => !listed.includes(kind));
}
