import { WAYFINDING_EMERGENCY_KINDS, type WayfindingPlaceKindV2 } from '@tinnox/contracts';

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
  aed: symbol('AED', null, 0, true),
  first_aid: symbol(null, CROSS, 0, true),
  entrance: symbol(null, ENTRANCE, AMENITY_ZOOM, true),
  assembly_point: symbol('AP', null, 0, true),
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

/** A shop's badge shows when the shop is at least this wide and deep on screen. */
export const BADGE_MIN_PX = 40;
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
 * Where the badge fits, the answer is 'full': src/ui/map-view.ts then measures the name, and
 * hides it only when it does not fit in the shop (nameFits). The name hides first, then the badge, so labels never pile up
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
  // With room for the badge, the name is tried: src/ui/map-view.ts measures it and keeps it
  // only when it fits (nameFits).
  return Math.min(wide, high) < BADGE_MIN_PX ? 'none' : 'full';
}

/** A level with no more places than this is sparse: a yard with a gate, a dock and an office. */
export const SPARSE_LEVEL_PLACES = 12;

/**
 * The detail on a level of `placeCount` places. The zoom rules above are sized for a floor of
 * shops; a yard some hundreds of metres across opens zoomed far out of them, and would show no
 * gate or dock at all. So on a sparse level a marker the zoom would hide shows its symbol, and
 * `declutter` keeps any two from overlapping.
 */
export function detailOnLevel(detail: LabelDetail, placeCount: number): LabelDetail {
  return detail === 'none' && placeCount <= SPARSE_LEVEL_PLACES ? 'badge' : detail;
}

/** A label as the page measured it: its name's box, and the whole label's height. */
export interface MeasuredLabel {
  /** The name's content width (its longest word, when one is wider than its box). */
  readonly scrollWidth: number;
  /** The width the name was given. */
  readonly clientWidth: number;
  /** The label's height: badge, gap and name. */
  readonly height: number;
}

/**
 * True when a shop's name fits in its shop: no word wider than the room it was given (a pixel
 * of rounding allowed) and the label, badge and name, no taller than the shop's room.
 */
export function nameFits(label: MeasuredLabel, roomHeightPx: number): boolean {
  return label.scrollWidth <= label.clientWidth + 1 && label.height <= roomHeightPx;
}

/**
 * Amenity kinds from the one shown first to the one shown last when two symbols would overlap;
 * the other shows on zooming in, when they come apart. A kind not listed comes after these.
 */
export const AMENITY_PRIORITY: readonly WayfindingPlaceKindV2[] = [
  // Never hidden by another: `placeSigns` parts these first (docs/wayfinding-plan.md 14.45).
  ...WAYFINDING_EMERGENCY_KINDS,
  'information',
  'entrance',
  'lift',
  'escalator',
  'stairs',
  'accessible_toilet',
  'toilet',
  'atm',
  'gate',
  'dock',
  'weighbridge',
  'accessible_parking',
  'parking',
];

/** A symbol on screen: where it is, in pixels, and its rank (lower shows first). */
export interface Spot {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly rank: number;
}

/** Symbols closer than this, centre to centre, would overlap (28 px each, and a gap). */
export const SYMBOL_GAP_PX = 32;

/** The rank of an amenity: a start or a destination first, then by AMENITY_PRIORITY. */
export function amenityRank(kind: WayfindingPlaceKindV2, marked: boolean): number {
  if (marked) return -1;
  const index = AMENITY_PRIORITY.indexOf(kind);
  return index < 0 ? AMENITY_PRIORITY.length : index;
}

/**
 * The symbols to hide so that none overlaps another: taken by rank (then by id, so the answer
 * never depends on the order given), each kept unless it is within `gapPx` of one already kept.
 * `signs` are the emergency symbols, which stand already.
 */
export function declutter(
  spots: readonly Spot[],
  gapPx = SYMBOL_GAP_PX,
  signs: readonly Spot[] = [],
): Set<string> {
  const hidden = new Set<string>();
  const kept: Spot[] = [...signs];
  const ordered = [...spots].sort(
    (a, b) => a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  for (const spot of ordered) {
    if (kept.some((other) => Math.hypot(other.x - spot.x, other.y - spot.y) < gapPx)) {
      hidden.add(spot.id);
    } else {
      kept.push(spot);
    }
  }
  return hidden;
}

/** Emergency symbols keep this far apart, centre to centre: "AED" is the widest, 40 px. */
export const SIGN_GAP_PX = 44;
/** The most a symbol is moved off its place, in pixels, before it waits for a closer zoom. */
const SIGN_MOVE_PX = 48;

/**
 * Where the emergency symbols stand: each at its own place, or as little beside it as keeps it
 * off the ones before it (by rank) and off `others`, the start's and the destination's marks; and
 * off `covered`, where a part of the page over the map would hide it, if there is such a spot.
 * One with no such spot near by (dozens on one screen of a campus) is left out of the answer: it
 * shows on zooming in, when they come apart.
 */
export function placeSigns(
  signs: readonly Spot[],
  others: readonly Spot[] = [],
  covered: readonly LabelBox[] = [],
): readonly Spot[] {
  const kept: Spot[] = [];
  const ordered = [...signs].sort(
    (a, b) => a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const moves = [0, SIGN_MOVE_PX / 2, SIGN_MOVE_PX].flatMap((far) =>
    Array.from({ length: far === 0 ? 1 : 16 }, (_, n) => [
      far * Math.cos((n * Math.PI) / 8),
      far * Math.sin((n * Math.PI) / 8),
    ]),
  );
  for (const sign of ordered) {
    const spots = moves
      .map(([dx = 0, dy = 0]) => ({ ...sign, x: sign.x + dx, y: sign.y + dy }))
      .filter((spot) =>
        [...others, ...kept].every(
          (other) =>
            other.id === sign.id || Math.hypot(other.x - spot.x, other.y - spot.y) >= SIGN_GAP_PX,
        ),
      );
    const free =
      spots.find((spot) => !covered.some((box) => boxesMeet(signBox(spot), box))) ?? spots[0];
    if (free !== undefined) kept.push(free);
  }
  return kept;
}

/** What a symbol about `spot` takes: SIGN_GAP_PX wide, and as high as any symbol is. */
const signBox = ({ x, y }: Spot): LabelBox => ({
  left: x - SIGN_GAP_PX / 2,
  top: y - SYMBOL_GAP_PX / 2,
  right: x + SIGN_GAP_PX / 2,
  bottom: y + SYMBOL_GAP_PX / 2,
});

/** What a drawn label covers, in pixels of the map. */
export interface LabelBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export function boxesMeet(a: LabelBox, b: LabelBox): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** A tap this close to a marker's middle, in pixels, is a tap on it (a 44 px target). */
export const TAP_REACH_PX = 22;

/**
 * The marker a tap at (x, y) lands on: the nearest within `reachPx`, the lower rank, then the
 * lower id, when two are as near. Null when the tap is on none.
 */
export function spotAt(
  spots: readonly Spot[],
  x: number,
  y: number,
  reachPx = TAP_REACH_PX,
): string | null {
  let best: Spot | null = null;
  let bestAway = reachPx;
  for (const spot of spots) {
    const away = Math.hypot(spot.x - x, spot.y - y);
    if (away > bestAway) continue;
    const better =
      best === null ||
      away < bestAway ||
      spot.rank < best.rank ||
      (spot.rank === best.rank && spot.id < best.id);
    if (better) {
      best = spot;
      bestAway = away;
    }
  }
  return best?.id ?? null;
}

/** What an amenity's marker shows: the same three steps, by zoom only. */
export function amenityDetail(symbol: AmenitySymbol, zoom: number, marked: boolean): LabelDetail {
  if (marked) return 'full';
  if (zoom < symbol.minZoom) return 'none';
  // An emergency symbol, which shows at every zoom, has its name at every zoom as well.
  return symbol.named && (symbol.minZoom === 0 || zoom >= NAME_ZOOM_AMENITY) ? 'full' : 'badge';
}
