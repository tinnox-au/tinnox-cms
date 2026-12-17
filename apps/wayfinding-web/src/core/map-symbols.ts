import type { WayfindingPlaceKindV2 } from '@tinnox/contracts';

// What the map puts at each place, decided without the DOM so it is unit-tested in Node:
// a shop's badge (a logo, or the name's initials) with its name under it, or an amenity's dark
// round symbol. src/ui/map-view.ts builds the markers from these. Nothing here names an address:
// a glyph is a few SVG shapes or a short text, drawn by the page itself.

/** One shape of a glyph, in a 24 by 24 box, drawn in the marker's text colour. */
export type GlyphShape =
  | { readonly tag: 'path'; readonly d: string; readonly fill?: boolean }
  | { readonly tag: 'circle'; readonly cx: number; readonly cy: number; readonly r: number };

export interface AmenitySymbol {
  /** Short text in the circle, when there is no glyph. */
  readonly text: string | null;
  readonly glyph: readonly GlyphShape[] | null;
  /** The symbol shows from this zoom; parking spaces sit close together, so later. */
  readonly minZoom: number;
  /** The place's name shows under the symbol from NAME_ZOOM_AMENITY: an entrance, a gate. */
  readonly named: boolean;
}

const WHEELCHAIR: readonly GlyphShape[] = [
  { tag: 'circle', cx: 11, cy: 4, r: 2.2 },
  { tag: 'path', d: 'M10 8v6h6l2.5 5' },
  { tag: 'path', d: 'M10 10h5' },
  { tag: 'path', d: 'M7.5 11.5a5.5 5.5 0 1 0 8.5 6' },
];
const STAIRS: readonly GlyphShape[] = [{ tag: 'path', d: 'M3 19h5v-4.5h4.5V10H17V5.5h4' }];
const ESCALATOR: readonly GlyphShape[] = [
  { tag: 'path', d: 'M3 18h4.5L16 7h5' },
  { tag: 'path', d: 'M14 4h4v4' },
];
const CROSS: readonly GlyphShape[] = [{ tag: 'path', d: 'M12 5v14M5 12h14' }];
const ENTRANCE: readonly GlyphShape[] = [
  { tag: 'path', d: 'M3 12h10M9.5 8l4 4-4 4' },
  { tag: 'path', d: 'M15 4.5h5v15h-5' },
];
const INFORMATION: readonly GlyphShape[] = [
  { tag: 'circle', cx: 12, cy: 5.5, r: 1.8 },
  { tag: 'path', d: 'M12 10v9M9.5 10H12M9.5 19h5' },
];

const symbol = (
  text: string | null,
  glyph: readonly GlyphShape[] | null,
  minZoom = AMENITY_ZOOM,
  named = false,
): AmenitySymbol => ({ text, glyph, minZoom, named });

/** Amenity symbols show from this zoom: about a floor of a shopping centre on a phone. */
export const AMENITY_ZOOM = 18;
/** The names of named amenities (entrances, gates) show from this zoom. */
export const NAME_ZOOM_AMENITY = 19;
/** Parking spaces, a few metres apart, show from this zoom. */
const SPACE_ZOOM = 20;

/**
 * The symbol of each place kind that is an amenity rather than a shop. A kind missing here is
 * drawn as a shop: a logo or initials, and its name.
 */
export const AMENITY_SYMBOLS: Readonly<Partial<Record<WayfindingPlaceKindV2, AmenitySymbol>>> = {
  toilet: symbol('WC', null),
  accessible_toilet: symbol(null, WHEELCHAIR),
  lift: symbol('Lift', null),
  stairs: symbol(null, STAIRS),
  escalator: symbol(null, ESCALATOR),
  information: symbol(null, INFORMATION, AMENITY_ZOOM, true),
  atm: symbol('ATM', null),
  aed: symbol('AED', null),
  first_aid: symbol(null, CROSS),
  entrance: symbol(null, ENTRANCE, AMENITY_ZOOM, true),
  assembly_point: symbol('AP', null, AMENITY_ZOOM, true),
  parking: symbol('P', null, SPACE_ZOOM),
  accessible_parking: symbol(null, WHEELCHAIR, SPACE_ZOOM),
  gate: symbol('Gate', null, AMENITY_ZOOM - 1, true),
  dock: symbol('Dock', null, AMENITY_ZOOM - 1, true),
  weighbridge: symbol('WB', null, AMENITY_ZOOM - 1, true),
};

/** The amenity symbol of a place kind, or null for a shop, a café, a room and the like. */
export function amenitySymbol(kind: WayfindingPlaceKindV2): AmenitySymbol | null {
  return AMENITY_SYMBOLS[kind] ?? null;
}

/**
 * Up to two letters for a badge with no logo: the first letters of the first two words
 * ("Bean Theory" → "BT"), or the first two letters of a single word ("Loom" → "Lo"). Words
 * that start with no letter or digit ("&") are skipped; code points, not UTF-16 halves.
 */
export function initialsOf(name: string): string {
  const words = name
    .split(/\s+/u)
    .map((word) => Array.from(word))
    .filter((letters) => letters.length > 0 && /[\p{L}\p{N}]/u.test(letters[0] ?? ''));
  const [first, second] = words;
  if (first === undefined) return Array.from(name.trim())[0] ?? '?';
  if (second !== undefined) {
    return `${first[0] ?? ''}${second[0] ?? ''}`.toLocaleUpperCase('en-AU');
  }
  const head = (first[0] ?? '').toLocaleUpperCase('en-AU');
  const next = first[1];
  return next === undefined || !/[\p{L}\p{N}]/u.test(next)
    ? head
    : `${head}${next.toLocaleLowerCase('en-AU')}`;
}

/** What a shop's marker shows at a zoom: nothing, the badge, or the badge and the name. */
export type LabelDetail = 'none' | 'badge' | 'full';

/** A shop's badge shows when the shop is at least this wide on screen, its name from the next. */
export const BADGE_MIN_PX = 40;
export const NAME_MIN_PX = 64;
/** For a place in no area (a kiosk in a corridor): by zoom. */
export const BADGE_ZOOM = 18;
export const NAME_ZOOM = 19.5;

/** Metres one CSS pixel covers at a zoom and latitude (MapLibre's 512-pixel tiles). */
export function metresPerPixel(zoom: number, latitude: number): number {
  return (40_075_016.686 * Math.cos((latitude * Math.PI) / 180)) / (512 * 2 ** zoom);
}

/**
 * What a shop's marker shows. `widthM` and `heightM` are the size of the area the place lies in,
 * east to west and south to north (null when it lies in none); the badge needs room both ways.
 * src/ui/map-view.ts then measures the name, and hides it when it does not fit in the shop. The name hides first, then the badge, so labels never pile up
 * when the map is zoomed out. A start or a destination (`marked`) always shows in full.
 */
export function labelDetail(
  zoom: number,
  latitude: number,
  widthM: number | null,
  heightM: number | null,
  marked: boolean,
): LabelDetail {
  if (marked) return 'full';
  if (widthM === null) return zoom >= NAME_ZOOM ? 'full' : zoom >= BADGE_ZOOM ? 'badge' : 'none';
  const perPixel = metresPerPixel(zoom, latitude);
  const wide = widthM / perPixel;
  const high = (heightM ?? widthM) / perPixel;
  if (Math.min(wide, high) < BADGE_MIN_PX) return 'none';
  return wide >= NAME_MIN_PX ? 'full' : 'badge';
}

/** What an amenity's marker shows: the same three steps, by zoom only. */
export function amenityDetail(symbol: AmenitySymbol, zoom: number, marked: boolean): LabelDetail {
  if (marked) return 'full';
  if (zoom < symbol.minZoom) return 'none';
  return symbol.named && zoom >= NAME_ZOOM_AMENITY ? 'full' : 'badge';
}
