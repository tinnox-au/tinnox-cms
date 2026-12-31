import {
  isWayfindingEmergencyKind,
  wayfindingRefKey,
  type WayfindingCategoryV2,
  type WayfindingPathsNotice,
  type WayfindingPlaceKindV2,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import { svg } from './dom.ts';
import { qrPath } from './qr.ts';

// What the resting screen and the touch kiosk draw alike (wayfinding.ts, wayfinding-kiosk.ts):
// the colours, the symbols and the words for each kind and category, how a map's text reaches the
// page, and the code.

/** The colours: dark text on a light map, white text on a dark directory, all 7:1 or more. */
export const COLOURS = {
  ground: '#e6e8e3',
  floor: '#fbfbf8',
  floorEdge: '#7d8086',
  areaEdge: '#9a9ea4',
  path: '#c4c8c0',
  route: '#0a56c2',
  ink: '#111111',
  halo: '#ffffff',
  here: '#c8001e',
  panel: '#10243a',
  panelInk: '#ffffff',
  panelSoft: '#d3dce6',
  rule: '#3a5470',
} as const;

/**
 * The fills of the categories, the phone page's light palette
 * (apps/wayfinding-web/src/core/categories.ts), so that a shop is the same colour on the screen
 * and on the phone. A category is always named beside its fill in the directory.
 */
export const CATEGORY_FILLS: Readonly<Record<WayfindingCategoryV2, string>> = {
  fashion: '#cdbff0',
  food: '#f7c58a',
  health: '#a8dcd3',
  services: '#b9cfe8',
  leisure: '#f4b8cf',
  home: '#e6d7a8',
  technology: '#b7e0f2',
  groceries: '#c5e3b1',
  major: '#343947',
};

/** The phone page's words for each category, in English. */
export const CATEGORY_NAMES: Readonly<Record<WayfindingCategoryV2, string>> = {
  fashion: 'Fashion',
  food: 'Food and drink',
  health: 'Health and beauty',
  services: 'Services',
  leisure: 'Leisure and kids',
  home: 'Home',
  technology: 'Technology',
  groceries: 'Groceries',
  major: 'Department stores and supermarkets',
};

const DARK = '#262b33';
const BLUE = '#1d4f91';
const GREEN = '#14532d';

/** One symbol for each kind of place: a glyph in a shape, white on a dark fill. No two alike. */
interface SymbolLook {
  readonly glyph: string;
  readonly shape: 'circle' | 'square';
  readonly fill: string;
}

const SYMBOLS: Readonly<Record<WayfindingPlaceKindV2, SymbolLook>> = {
  room: { glyph: '', shape: 'circle', fill: DARK },
  shop: { glyph: '', shape: 'square', fill: DARK },
  food: { glyph: 'F', shape: 'circle', fill: DARK },
  cafe: { glyph: 'C', shape: 'circle', fill: DARK },
  entrance: { glyph: '→', shape: 'square', fill: BLUE },
  information: { glyph: 'i', shape: 'circle', fill: BLUE },
  toilet: { glyph: 'WC', shape: 'square', fill: BLUE },
  accessible_toilet: { glyph: '♿', shape: 'square', fill: BLUE },
  lift: { glyph: '⇅', shape: 'square', fill: BLUE },
  stairs: { glyph: 'S', shape: 'square', fill: BLUE },
  escalator: { glyph: 'E', shape: 'square', fill: BLUE },
  atm: { glyph: '$', shape: 'circle', fill: DARK },
  aed: { glyph: 'AED', shape: 'square', fill: GREEN },
  first_aid: { glyph: '+', shape: 'square', fill: GREEN },
  assembly_point: { glyph: 'A', shape: 'circle', fill: GREEN },
  library: { glyph: 'L', shape: 'circle', fill: DARK },
  parking: { glyph: 'P', shape: 'square', fill: BLUE },
  accessible_parking: { glyph: '♿', shape: 'circle', fill: BLUE },
  gate: { glyph: 'G', shape: 'square', fill: DARK },
  dock: { glyph: 'D', shape: 'square', fill: DARK },
  weighbridge: { glyph: 'W', shape: 'square', fill: DARK },
  office: { glyph: 'O', shape: 'circle', fill: DARK },
  kiosk: { glyph: 'K', shape: 'circle', fill: DARK },
};

/** A kind of place outside `SYMBOLS` (a view from another caller) gets this. */
const PLAIN_SYMBOL: SymbolLook = { glyph: '', shape: 'circle', fill: DARK };

/** The words for each kind of place, as a heading of the directory. */
export const KIND_NAMES: Readonly<Record<WayfindingPlaceKindV2, string>> = {
  room: 'Rooms',
  shop: 'Shops',
  food: 'Food',
  cafe: 'Cafés',
  entrance: 'Entrances',
  information: 'Information',
  toilet: 'Toilets',
  accessible_toilet: 'Accessible toilets',
  lift: 'Lifts',
  stairs: 'Stairs',
  escalator: 'Escalators',
  atm: 'ATMs',
  aed: 'Defibrillators',
  first_aid: 'First aid',
  assembly_point: 'Assembly points',
  library: 'Libraries',
  parking: 'Parking',
  accessible_parking: 'Accessible parking',
  gate: 'Gates',
  dock: 'Docks',
  weighbridge: 'Weighbridges',
  office: 'Offices',
  kiosk: 'Kiosks',
};

/** A name or a fill for a kind or a category the tables do not have. */
export const OTHER_NAME = 'Other places';
export const OTHER_FILL = '#d6d6d6';

/**
 * `table[key]` when the table has that key of its own, else `fallback`. The view's kinds and
 * categories are closed lists by type only: a key such as "constructor" must not reach what
 * every object inherits.
 */
export function lookup<T>(table: Readonly<Record<string, T>>, key: string, fallback: T): T {
  return Object.hasOwn(table, key) ? (table[key] ?? fallback) : fallback;
}

export const symbolOf = (kind: string): SymbolLook =>
  lookup<SymbolLook>(SYMBOLS, kind, PLAIN_SYMBOL);

/** A name longer than this many characters is cut, with an ellipsis; what still does not fit is clipped. */
export const NAME_MAX = 40;

/** An element holding map text: its own direction, isolated from what is beside it. */
export function isolated<E extends HTMLElement>(el: E, text: string): E {
  el.textContent = text;
  el.setAttribute('dir', 'auto');
  el.style.setProperty('unicode-bidi', 'isolate');
  return el;
}

export const num = (n: number): string => String(Math.round(n * 10) / 10);
export const same = (a: string, b: string): boolean => wayfindingRefKey(a) === wayfindingRefKey(b);

/** At most `max` characters (code points), with an ellipsis when cut. */
export function cut(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…`;
}

/** A small symbol of a kind of place, as the map draws it, for a heading of the directory. */
export function symbolMark(kind: string, side: number): SVGSVGElement {
  const look = symbolOf(kind);
  const mark = svg('svg', {
    viewBox: '-10 -10 20 20',
    width: num(side),
    height: num(side),
    'aria-hidden': 'true',
  });
  mark.dataset['wayfinding'] = 'symbol';
  const paint = { fill: look.fill, stroke: COLOURS.panelInk, 'stroke-width': '1.5' };
  mark.append(
    look.shape === 'circle'
      ? svg('circle', { cx: '0', cy: '0', r: '9', ...paint })
      : svg('rect', { x: '-9', y: '-9', width: '18', height: '18', rx: '2', ...paint }),
  );
  if (look.glyph !== '') {
    const glyph = svg('text', {
      x: '0',
      y: '0',
      fill: COLOURS.halo,
      'font-size': look.glyph.length > 2 ? '6' : '11',
      'font-weight': '700',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    });
    glyph.textContent = look.glyph;
    mark.append(glyph);
  }
  return mark;
}

/**
 * `content` as a QR code and nothing else, and how many modules it has a side. Black on white with
 * a 4-module quiet zone, as the QR app draws it: inverted codes do not scan.
 */
export function codePicture(content: string): { picture: SVGSVGElement; modules: number } {
  const { size, d } = qrPath(content);
  const outer = String(size + 8);
  const picture = svg('svg', {
    viewBox: `-4 -4 ${outer} ${outer}`,
    'shape-rendering': 'crispEdges',
    'aria-hidden': 'true',
  });
  picture.dataset['wayfinding'] = 'code';
  picture.append(
    svg('rect', { x: '-4', y: '-4', width: outer, height: outer, fill: '#ffffff' }),
    svg('path', { d, fill: '#000000' }),
  );
  return { picture, modules: size };
}

/** What the screen knows of closed paths, after a sentence of its own that there is no route. */
export const PATHS_KNOWN: Readonly<Record<WayfindingPathsNotice, string>> = {
  some_closed: 'Some paths are closed for now.',
  may_not_know: 'This screen may not know which paths are closed. Follow the signs.',
};
/** The same on its own. Neither says that a route is safe. */
export const PATHS_LINE: Readonly<Record<WayfindingPathsNotice, string>> = {
  some_closed: `${PATHS_KNOWN.some_closed} Follow the signs.`,
  may_not_know: PATHS_KNOWN.may_not_know,
};

/** The place `ref` of the map when it is an emergency one. */
export const emergencyPlace = (map: WayfindingScreenView, ref: string) =>
  map.levels
    .flatMap((level) => level.places)
    .find((place) => isWayfindingEmergencyKind(place.kind) && same(place.ref, ref));
