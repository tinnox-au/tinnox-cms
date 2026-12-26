import {
  WAYFINDING_EMERGENCY_HEADING,
  WAYFINDING_EMERGENCY_KINDS,
  WAYFINDING_V2_PLACE_KINDS,
  wayfindingEmergencyLabel,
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
import { distanceToEdgeM, pointInPolygon, type Rings } from './geometry.ts';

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
  /** The building's name, when the level is in a named building. */
  readonly buildingName: string | null;
  /** The reference of the building the level belongs to, or null for the ground of the site. */
  readonly buildingRef: string | null;
  /** What the page calls it: the name, with its building when another level has the same name. */
  readonly label: string;
}

/** The levels in ordinal order (lowest first), then by name, then by reference. */
export function levelEntries(map: PublicMap): readonly LevelEntry[] {
  const buildings = new Map(
    map.buildings.features.map(({ properties }) => [properties.ref, properties.name]),
  );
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
  // A name two levels share gets its building, then its short name, then its reference, until
  // no two levels have the same label: the picker must tell them apart.
  const count = (labels: readonly string[]) => {
    const seen = new Map<string, number>();
    for (const label of labels)
      seen.set(label.toLowerCase(), (seen.get(label.toLowerCase()) ?? 0) + 1);
    return (label: string) => (seen.get(label.toLowerCase()) ?? 0) > 1;
  };
  const named = raw.map((level) => level.name);
  const shared = count(named);
  const withBuilding = raw.map((level, n) =>
    shared(named[n] ?? '') && level.buildingName !== null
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

/**
 * The levels as the level picker stacks them: the levels of buildings highest first, as they
 * stand, then the outdoor levels (in the order of `levels`).
 */
export function pickerLevels(levels: readonly LevelEntry[]): readonly LevelEntry[] {
  return [
    ...levels.filter((level) => !level.outdoor).reverse(),
    ...levels.filter((level) => level.outdoor),
  ];
}

/**
 * The level the map opens on, when nothing else decides it: a building's level of ordinal 0 (its
 * ground floor: the outdoor level of a shopping centre shows only roads and the building's empty
 * block), else an outdoor level of ordinal 0 (a truck yard, with no building), else the first
 * with ordinal 0, else the lowest. `levels` is never empty in a checked map. A route's first
 * step, and the position, still move the map to their own level (session.ts).
 */
export function openingLevel(levels: readonly LevelEntry[]): LevelEntry | null {
  return (
    levels.find((level) => level.ordinal === 0 && !level.outdoor && level.buildingRef !== null) ??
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

/** Every place of the map, sorted by name (as people count) and then by reference. */
export function placeEntries(map: PublicMap, levels: readonly LevelEntry[]): readonly PlaceEntry[] {
  const labels = new Map(levels.map((level) => [wayfindingRefKey(level.ref), level.label]));
  const areas = categorisedAreas(map);
  return map.places.features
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
    .sort((a, b) => byName.compare(a.name, b.name) || byName.compare(a.ref, b.ref));
}

/**
 * The line under a place's name: what an emergency place is, its level, its category's name, and
 * its code.
 */
export function placeDetail(place: PlaceEntry): string {
  return [
    wayfindingEmergencyLabel(place),
    place.levelLabel,
    place.category === null ? null : CATEGORY_NAMES[place.category],
    place.code,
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
