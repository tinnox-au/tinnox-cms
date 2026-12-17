import {
  WAYFINDING_V2_PLACE_KINDS,
  wayfindingRefKey,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import type { CheckedWayfindingMap } from '@tinnox/domain';

// The levels and places of a checked (public) map as the page lists them: the level picker, the
// search, and the places by category. Everything is text, so it works with no map.

type PublicMap = CheckedWayfindingMap['map'];

/** "Dock 2" before "Dock 10", capitals and accents ignored. */
const byName = new Intl.Collator('en-AU', { numeric: true, sensitivity: 'base' });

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
 * The level the map opens on: an outdoor level of ordinal 0 (where a visitor arrives), else the
 * first with ordinal 0 (the lowest with access from the ground), else the lowest. `levels` is
 * never empty in a checked map.
 */
export function openingLevel(levels: readonly LevelEntry[]): LevelEntry | null {
  return (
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
}

/** Every place of the map, sorted by name (as people count) and then by reference. */
export function placeEntries(map: PublicMap, levels: readonly LevelEntry[]): readonly PlaceEntry[] {
  const labels = new Map(levels.map((level) => [wayfindingRefKey(level.ref), level.label]));
  return map.places.features
    .map(({ geometry, properties }): PlaceEntry => ({
      ref: properties.ref,
      name: properties.name,
      code: properties.code,
      kind: properties.kind,
      levelRef: properties.level,
      levelLabel: labels.get(wayfindingRefKey(properties.level)) ?? properties.level,
      lon: geometry.coordinates[0],
      lat: geometry.coordinates[1],
    }))
    .sort((a, b) => byName.compare(a.name, b.name) || byName.compare(a.ref, b.ref));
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
  { id: 'shops', heading: 'Shops and food', kinds: ['shop', 'food', 'cafe'] },
  { id: 'toilets', heading: 'Toilets', kinds: ['toilet', 'accessible_toilet'] },
  {
    id: 'moving',
    heading: 'Lifts, stairs and entrances',
    kinds: ['lift', 'stairs', 'escalator', 'entrance'],
  },
  { id: 'help', heading: 'Information and help', kinds: ['information', 'first_aid', 'aed'] },
  { id: 'services', heading: 'Services', kinds: ['atm', 'library', 'office', 'room'] },
  { id: 'safety', heading: 'Meeting points', kinds: ['assembly_point', 'kiosk'] },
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
    const members = places.filter((place) => category.kinds.includes(place.kind));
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

// ---------------------------------------------------------------------------------------------
// Search.

/** Letters and digits only, lower case, no accents, one space between words. */
export function normaliseSearch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The most places a search lists at once. */
export const SEARCH_LIMIT = 30;

export interface SearchResult {
  readonly matches: readonly PlaceEntry[];
  /** How many places matched, which may be more than are listed. */
  readonly total: number;
}

/** 0 is the best match. Every word of the query must be in the name or the code. */
function score(place: PlaceEntry, query: string, words: readonly string[]): number | null {
  const name = normaliseSearch(place.name);
  const code = place.code === null ? '' : normaliseSearch(place.code);
  const haystack = `${name} ${code}`;
  if (!words.every((word) => haystack.includes(word))) return null;
  if (code !== '' && code === query) return 0;
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.split(' ').some((part) => part.startsWith(words[0] ?? ''))) return 2;
  return 3;
}

/**
 * The places whose name or code contains every word of `query` (capitals, accents and
 * punctuation ignored), best matches first, then by name. An empty query matches nothing.
 */
export function searchPlaces(
  places: readonly PlaceEntry[],
  query: string,
  limit = SEARCH_LIMIT,
): SearchResult {
  const normal = normaliseSearch(query);
  if (normal === '') return { matches: [], total: 0 };
  const words = normal.split(' ');
  const scored = places.flatMap((place) => {
    const value = score(place, normal, words);
    return value === null ? [] : [{ place, value }];
  });
  scored.sort(
    (a, b) =>
      a.value - b.value ||
      byName.compare(a.place.name, b.place.name) ||
      byName.compare(a.place.ref, b.place.ref),
  );
  return { matches: scored.slice(0, limit).map((entry) => entry.place), total: scored.length };
}
