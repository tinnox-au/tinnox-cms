import {
  isWayfindingEmergencyKind,
  WAYFINDING_EMERGENCY_HEADING,
  WAYFINDING_EMERGENCY_KINDS,
  WAYFINDING_EMERGENCY_NOTE,
  wayfindingEmergencyLabel,
  wayfindingRefKey,
  type WayfindingCategoryV2,
  type WayfindingDirectoryRow,
  type WayfindingPlaceKindV2,
  type WayfindingScreen,
  type WayfindingScreenLevel,
  type WayfindingScreenPoint,
  type WayfindingScreenRoute,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import { div, px, setStyles, svg } from './dom.ts';
import { qrPath } from './qr.ts';
import { FONT, type AppView } from './render.ts';

// The wayfinding screen (CMS-117; docs/wayfinding-plan.md section 6.5, step 3.2): a level of a
// map, turned so that what is ahead of the viewer is at the top (plan section 3.5), with the
// "You are here" mark, the level's name, a directory that pages through itself, and the code.
// It draws the plain view `prepareWayfindingScreenV2` of @tinnox/domain worked out, and an
// optional level and route (the touch kiosk of phase 4, plan section 6.9).
//
// Every string of the view is the map maker's text. It reaches the page as a text node
// (`textContent`) and nothing else: never markup, an attribute name, an id, a URL or a CSS
// value. Each name has an element of its own, isolated for direction (`dir="auto"` and
// `unicode-bidi: isolate`), so a name cannot reorder the text beside it, and cut to its label
// or its row, so it cannot run over them. The code is drawn as a QR code and is nothing else:
// never a link, never fetched. No network, no style attribute, no HTML strings (package header).

export interface WayfindingEnv {
  readonly reducedMotion: boolean;
}

/** What to show besides the resting view: another level, and a route to draw (phase 4). */
export interface WayfindingShow {
  /** A level of the view, by reference; the level of "You are here" when absent or unknown. */
  readonly level?: string | null;
  readonly route?: WayfindingScreenRoute | null;
}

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

const AREA_FILLS: Readonly<Record<string, string>> = {
  corridor: '#ffffff',
  lobby: '#ffffff',
  room: '#e3e6ea',
  shop: '#e3e6ea',
  toilet: '#d4e3f5',
  stairs: '#d8d8d8',
  lift: '#d8d8d8',
  escalator: '#d8d8d8',
  building: '#d3d3cf',
  yard: '#eaf0e0',
  parking: '#e2e2de',
  other: '#ebebeb',
};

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

const symbolOf = (kind: string): SymbolLook => lookup<SymbolLook>(SYMBOLS, kind, PLAIN_SYMBOL);

/** The way to set off, in words, for each step of 45 degrees clockwise from ahead. */
const ARROW_WORDS = [
  'ahead',
  'ahead right',
  'right',
  'behind right',
  'behind',
  'behind left',
  'left',
  'ahead left',
] as const;

/**
 * Map text longer than this many characters is cut, with an ellipsis: a label on the map, and a
 * name in the directory or the level's name. What still does not fit its box is clipped there.
 */
const LABEL_MAX = 24;
export const NAME_MAX = 40;
/** A page of the directory stays up this long, and this much more for each row it shows. */
const PAGE_BASE_MS = 3000;
const PAGE_PER_ROW_MS = 1200;
const FADE_MS = 400;

const CANNOT_SHOW = 'This map cannot be shown.';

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

/** The plain state for a map that cannot be shown. */
export function cannotShow(root: HTMLElement): void {
  setStyles(root, { display: 'flex', 'align-items': 'center', 'justify-content': 'center' });
  root.append(div({ 'font-size': '5vmin', 'font-weight': '700', padding: '1em' }, CANNOT_SHOW));
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Whether a line `thick` wide from `a` to `b` comes over `rect` (its corners taken as square). */
function crosses(
  rect: Rect,
  a: readonly [number, number],
  b: readonly [number, number],
  thick: number,
): boolean {
  // The part of the way, from 0 to 1, that is over the box across and also down.
  let [from, to] = [0, 1];
  for (const [start, end, low, size] of [
    [a[0], b[0], rect.x - thick / 2, rect.w + thick],
    [a[1], b[1], rect.y - thick / 2, rect.h + thick],
  ] as const) {
    if (start === end) {
      if (start <= low || start >= low + size) return false;
      continue;
    }
    const ends = [(low - start) / (end - start), (low + size - start) / (end - start)];
    from = Math.max(from, Math.min(...ends));
    to = Math.min(to, Math.max(...ends));
  }
  return from < to;
}

/** Which places are labelled first when labels would overlap: shops, then destinations. */
function labelRank(place: WayfindingScreenLevel['places'][number]): number {
  if (place.category !== null) return 0;
  return symbolOf(place.kind).glyph === '' || place.kind === 'information' ? 1 : 2;
}

/** Half the side of an emergency place's symbol, in hundredths of the box's shorter side. */
const SIGN = 2.1;
/** The most emergency symbols of a level that are kept off one another: a map may have thousands. */
const SIGNS_APART = 100;

/** An emergency place and where its symbol goes: `spot` is its own place, or the nearest free. */
interface Sign {
  readonly place: WayfindingScreenLevel['places'][number];
  readonly from: readonly [number, number];
  readonly spot: [number, number];
}

/**
 * The emergency places of a level, in their kinds' order, each symbol where nothing of `firm` and
 * no other of them is under it: at its own place, or as little beside it as that takes.
 * Where none is free near by (dozens at one spot) it stays at its own place, over the others.
 */
function signsOf(
  level: WayfindingScreenLevel,
  at: (point: WayfindingScreenPoint) => [number, number],
  firm: readonly Rect[],
  { width, height, u }: { width: number; height: number; u: number },
): Sign[] {
  const half = (SIGN + 0.2) * u;
  const taken = [...firm];
  const rectAt = ([x, y]: readonly [number, number]): Rect => ({
    x: x - half,
    y: y - half,
    w: 2 * half,
    h: 2 * half,
  });
  return WAYFINDING_EMERGENCY_KINDS.flatMap((kind) =>
    level.places.filter((place) => place.kind === kind),
  ).map((place, index) => {
    const from = at(place.at);
    if (index >= SIGNS_APART) return { place, from, spot: from };
    let spot = from;
    const free = ([x, y]: readonly [number, number]): boolean =>
      x >= half &&
      x <= width - half &&
      y >= half &&
      y <= height - half &&
      !taken.some((other) => overlaps(rectAt([x, y]), other));
    search: for (let ring = 0; ring <= 12; ring += 1) {
      for (let step = 0; step < (ring === 0 ? 1 : 16); step += 1) {
        const [far, turn] = [(ring * half) / 2, (step * Math.PI) / 8];
        const next: [number, number] = [
          from[0] + far * Math.cos(turn),
          from[1] + far * Math.sin(turn),
        ];
        if (!free(next)) continue;
        spot = next;
        break search;
      }
    }
    taken.push(rectAt(spot));
    return { place, from, spot };
  });
}

/** The route's line, in hundredths of the box's shorter side. */
const ROUTE_WIDTH = 1.4;

const HERE_LABEL = 'You are here';

/** A doorway, in the same square: a change between two levels of one height goes neither way. */
const DOORWAY = 'M-6 7V-7H6V7H3.2V-4.2H-3.2V7Z';

/** An arrow up, in a square of 20 by 20 about 0, 0; turned over, it is an arrow down. */
const ARROW_UP = 'M0 -7L6 0H2.2V7H-2.2V0H-6Z';

/** Turned by the viewer's direction, y down: the bearing `facingDegrees` points to the top. */
export function turnFor(
  view: WayfindingScreenView,
): (point: WayfindingScreenPoint) => [number, number] {
  const angle = (view.facingDegrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return ([x, y]) => [x * cos - y * sin, -(x * sin + y * cos)];
}

/**
 * Draws `level` into `map`, sized `width` by `height`, `u` being 1% of the screen's short side,
 * and the part of `route` that is on it: its line from end to end, a mark where it leaves for
 * another level or comes from one, with that level's short name, and a pin where it ends, on the
 * place `destination` when the level has it. Returns the route's lines in the order travelled.
 *
 * With `widthOf`, which measures a text of a size, the labels keep inside the box and the bold ones
 * clear of one another. The resting view has none: its labels' widths are reckoned.
 */
export function drawMap(
  map: SVGSVGElement,
  view: WayfindingScreenView,
  level: WayfindingScreenLevel,
  route: WayfindingScreenRoute | null,
  box: { width: number; height: number; top: number; u: number },
  destination: string | null = null,
  widthOf: ((text: string, size: number, bold: boolean) => number) | null = null,
): SVGPolylineElement[] {
  const { width, height, top, u } = box;
  map.setAttribute('viewBox', `0 0 ${num(width)} ${num(height)}`);
  const turn = turnFor(view);
  const hereOnLevel = same(view.here.level, level.ref);
  const allLegs = route?.legs ?? [];
  const legs = allLegs
    .map((leg, index) => ({ ...leg, before: allLegs[index - 1], after: allLegs[index + 1] }))
    .filter((leg) => same(leg.level, level.ref));
  const all: WayfindingScreenPoint[] = [
    ...level.outline.flat(),
    ...level.areas.flatMap((area) => area.rings.flat()),
    ...level.paths.flat(),
    ...level.places.map((place) => place.at),
    ...legs.flatMap((leg) => leg.points),
    ...(hereOnLevel ? [view.here.at] : []),
  ];
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const point of all) {
    const [x, y] = turn(point);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  if (!Number.isFinite(minX)) [minX, minY, maxX, maxY] = [0, 0, 1, 1];
  const pad = 4 * u;
  const room = { w: Math.max(1, width - 2 * pad), h: Math.max(1, height - top - 2 * pad) };
  const scale = Math.min(room.w / Math.max(1, maxX - minX), room.h / Math.max(1, maxY - minY));
  const dx = pad + (room.w - (maxX - minX) * scale) / 2 - minX * scale;
  const dy = top + pad + (room.h - (maxY - minY) * scale) / 2 - minY * scale;
  const at = (point: WayfindingScreenPoint): [number, number] => {
    const [x, y] = turn(point);
    return [x * scale + dx, y * scale + dy];
  };
  const line = (points: readonly WayfindingScreenPoint[]): string =>
    points.map((point) => at(point).map(num).join(',')).join(' ');
  const shape = (rings: readonly (readonly WayfindingScreenPoint[])[]): string =>
    rings
      .map((ring) => `M${ring.map((point) => at(point).map(num).join(' ')).join('L')}Z`)
      .join('');

  map.replaceChildren(
    svg('path', {
      d: shape(level.outline),
      fill: COLOURS.floor,
      stroke: COLOURS.floorEdge,
      'stroke-width': num(0.3 * u),
      'fill-rule': 'evenodd',
    }),
  );
  for (const area of level.areas) {
    map.append(
      svg('path', {
        d: shape(area.rings),
        fill:
          area.category === null
            ? lookup(AREA_FILLS, area.kind, COLOURS.floor)
            : lookup(CATEGORY_FILLS, area.category, OTHER_FILL),
        stroke: COLOURS.areaEdge,
        'stroke-width': num(0.15 * u),
        'fill-rule': 'evenodd',
      }),
    );
  }
  for (const path of level.paths) {
    map.append(
      svg('polyline', {
        points: line(path),
        fill: 'none',
        stroke: COLOURS.path,
        'stroke-width': num(0.5 * u),
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
    );
  }
  const stroke = (points: string, colour: string, thick: number): SVGPolylineElement =>
    svg('polyline', {
      points,
      fill: 'none',
      stroke: colour,
      'stroke-width': num(thick * u),
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });
  // A white edge under the whole route first, so that the line stands out from any fill.
  const lines = legs.map((leg) => stroke(line(leg.points), COLOURS.route, ROUTE_WIDTH));
  for (const drawn of lines) drawn.dataset['wayfinding'] = 'route';
  map.append(...legs.map((leg) => stroke(line(leg.points), COLOURS.halo, 2.6)), ...lines);

  // Labels avoid every symbol and every label placed before them.
  const placed: Rect[] = [];
  const drawSymbol = (
    place: WayfindingScreenLevel['places'][number],
    [x, y]: readonly [number, number],
    r: number,
  ): SVGElement => {
    const symbol = symbolOf(place.kind);
    placed.push({ x: x - r, y: y - r, w: 2 * r, h: 2 * r });
    const mark =
      symbol.shape === 'circle'
        ? svg('circle', { cx: num(x), cy: num(y), r: num(r) })
        : svg('rect', {
            x: num(x - r),
            y: num(y - r),
            width: num(2 * r),
            height: num(2 * r),
            rx: num(0.3 * u),
          });
    mark.setAttribute('fill', symbol.fill);
    mark.setAttribute('stroke', COLOURS.halo);
    mark.setAttribute('stroke-width', num(0.3 * u));
    mark.dataset['wayfinding'] = 'place';
    map.append(mark);
    if (symbol.glyph !== '') {
      const glyph = svg('text', {
        x: num(x),
        y: num(y),
        fill: COLOURS.halo,
        'font-size': num((symbol.glyph.length > 2 ? 1.1 : 1.9) * u),
        'font-weight': '700',
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
        'aria-hidden': 'true',
      });
      glyph.textContent = symbol.glyph;
      map.append(glyph);
    }
    return mark;
  };
  for (const place of level.places) {
    if (isWayfindingEmergencyKind(place.kind)) continue;
    drawSymbol(place, at(place.at), symbolOf(place.kind).glyph === '' ? 1 * u : 1.7 * u);
  }

  // The route's marks: over the symbols, under the labels, which keep clear of them.
  const marks: { at: [number, number]; words: string; name: string; gap: number }[] = [];
  /** What no bold label may cover: these marks, "You are here", and the bold labels before it. */
  const firm: Rect[] = [];
  const target =
    destination === null ? undefined : level.places.find((p) => same(p.ref, destination));
  for (const leg of legs) {
    const [first, last] = [leg.points[0], leg.points.at(-1)];
    if (first === undefined || last === undefined) continue;
    const [start, end] = [at(first), at(last)];
    const moved = Math.hypot(end[0] - start[0], end[1] - start[1]) > 4 * u;
    for (const [other, point, leaves] of [
      [leg.before, start, false],
      [leg.after, end, true],
    ] as const) {
      const to = other && view.levels.find((l) => same(l.ref, other.level));
      // A change straight after another has one mark, the way on.
      if (to === undefined || (!leaves && leg.after !== undefined && !moved)) continue;
      const [x, y] = point;
      const r = 2.2 * u;
      // Above zero for the way up, as it is walked; zero through a door.
      const rise = (to.ordinal - level.ordinal) * (leaves ? 1 : -1);
      const mark = svg('rect', {
        x: num(x - r),
        y: num(y - r),
        width: num(2 * r),
        height: num(2 * r),
        rx: num(0.4 * u),
        fill: leaves ? COLOURS.route : COLOURS.halo,
        stroke: leaves ? COLOURS.halo : COLOURS.route,
        'stroke-width': num(0.5 * u),
      });
      mark.dataset['wayfinding'] = leaves ? 'leave' : 'arrive';
      const arrow = svg('path', {
        d: rise === 0 ? DOORWAY : ARROW_UP,
        fill: leaves ? COLOURS.halo : COLOURS.route,
        transform: `translate(${num(x)} ${num(y)}) scale(${String(r / 10)} ${String((rise < 0 ? -r : r) / 10)})`,
      });
      map.append(mark, arrow);
      firm.push({ x: x - r, y: y - r, w: 2 * r, h: 2 * r });
      placed.push(...firm.slice(-1));
      const words = !leaves ? 'From ' : rise === 0 ? 'To ' : rise > 0 ? 'Up to ' : 'Down to ';
      marks.push({ at: point, words, name: to.shortName, gap: r + 0.6 * u });
    }
    if (leg.after === undefined) {
      const [x, y] = target === undefined ? end : at(target.at);
      const r = 2.4 * u;
      const pin = svg('path', {
        // A drop whose point is on the place: a shape no other mark has.
        d: `M${num(x)} ${num(y)}L${num(x - 0.86 * r)} ${num(y - 1.6 * r)}A${num(r)} ${num(r)} 0 1 1 ${num(x + 0.86 * r)} ${num(y - 1.6 * r)}Z`,
        fill: COLOURS.route,
        stroke: COLOURS.halo,
        'stroke-width': num(0.5 * u),
      });
      pin.dataset['wayfinding'] = 'end';
      map.append(
        pin,
        svg('circle', { cx: num(x), cy: num(y - 2.1 * r), r: num(0.4 * r), fill: COLOURS.halo }),
      );
      firm.push({ x: x - r, y: y - 3.1 * r, w: 2 * r, h: 3.1 * r });
      placed.push(...firm.slice(-1));
    }
  }

  const way = legs.flatMap(({ points }) =>
    points.slice(1).map((point, n) => [at(points[n] ?? point), at(point)] as const),
  );

  // Labels: one each, beside its symbol (right, left, below, above); skipped when it would cover
  // another or a symbol, and its symbol still shows. "You are here" is always drawn. Widths are
  // estimated, not measured, so no label costs a layout. Where they are measured, a bold label
  // keeps off the marks, the other bold labels and the route's line, on the side that hides the
  // fewest symbols; with no such side it may cover a symbol or the line.
  const label = (
    text: string,
    [x, y]: readonly [number, number],
    style: {
      size: number;
      bold: boolean;
      gap: number;
      above?: number;
      always: boolean;
      /** An emergency place's name: it may cover a symbol that is none rather than be left out. */
      sign?: boolean;
      name?: string;
    },
  ): void => {
    const { size, gap, above = gap } = style;
    const name = style.name ?? '';
    const w =
      widthOf === null
        ? Array.from(text + name).length * size * 0.58
        : widthOf(text + name, size, style.bold) + 0.45 * u;
    const h = size * 1.2;
    const sides = [
      { anchor: 'start', tx: x + gap, ty: y, rect: { x: x + gap, y: y - h / 2, w, h } },
      { anchor: 'end', tx: x - gap, ty: y, rect: { x: x - gap - w, y: y - h / 2, w, h } },
      { anchor: 'middle', tx: x, ty: y + gap + h / 2, rect: { x: x - w / 2, y: y + gap, w, h } },
      {
        anchor: 'middle',
        tx: x,
        ty: y - above - h / 2,
        rect: { x: x - w / 2, y: y - above - h, w, h },
      },
    ];
    if (widthOf !== null && style.always) {
      for (const side of sides) {
        const by = Math.max(0, Math.min(side.rect.x, width - w)) - side.rect.x;
        side.tx += by;
        side.rect.x += by;
      }
    }
    const inside = sides.filter(
      ({ rect }) => rect.x >= 0 && rect.x + w <= width && rect.y >= 0 && rect.y + h <= height,
    );
    const covered = (rect: Rect, others: readonly Rect[]): number =>
      others.filter((other) => overlaps(rect, other)).length;
    const clearOf = (others: readonly Rect[]) =>
      inside.find(({ rect }) => covered(rect, others) === 0);
    /** The side that covers the fewest symbols and names, and nothing of `firm`. */
    const leastOver = (): (typeof sides)[number] | undefined =>
      inside
        .filter(({ rect }) => covered(rect, firm) === 0)
        .sort((one, two) => covered(one.rect, placed) - covered(two.rect, placed))[0];
    const offTheLine = (): (typeof sides)[number] | undefined =>
      inside
        .filter(({ rect }) => covered(rect, firm) === 0)
        .filter(({ rect }) => !way.some(([a, b]) => crosses(rect, a, b, ROUTE_WIDTH * u)))
        .sort((one, two) => covered(one.rect, placed) - covered(two.rect, placed))[0];
    const side =
      (style.always && widthOf !== null ? offTheLine() : undefined) ??
      clearOf(placed) ??
      (style.sign === true ? leastOver() : undefined) ??
      (style.always && widthOf !== null ? clearOf(firm) : undefined) ??
      (style.always && (widthOf === null || text === HERE_LABEL) ? sides[2] : undefined);
    if (side === undefined) return;
    placed.push(side.rect);
    if (style.always || style.sign === true) firm.push(side.rect);
    const el = svg('text', {
      x: num(side.tx),
      y: num(side.ty),
      fill: COLOURS.ink,
      stroke: COLOURS.halo,
      'stroke-width': num(0.45 * u),
      'paint-order': 'stroke',
      'stroke-linejoin': 'round',
      'font-size': num(size),
      'font-weight': style.bold ? '800' : '600',
      'text-anchor': side.anchor,
      'dominant-baseline': 'central',
    });
    el.textContent = text;
    if (name !== '') {
      // A level's name after words of ours, isolated so that it cannot reorder them.
      const part = svg('tspan', {});
      part.style.setProperty('unicode-bidi', 'isolate');
      part.textContent = name;
      el.append(part);
    }
    map.append(el);
  };
  const ring = 2.6 * u;
  let wedge: SVGPathElement | null = null;
  if (hereOnLevel) {
    const [x, y] = at(view.here.at);
    // The way the viewer faces is the top of the screen: a wedge from the mark towards it.
    wedge = svg('path', {
      d: `M${num(x - 1.6 * u)} ${num(y - ring)}L${num(x)} ${num(y - ring - 3 * u)}L${num(x + 1.6 * u)} ${num(y - ring)}Z`,
      fill: COLOURS.here,
      stroke: COLOURS.halo,
      'stroke-width': num(0.3 * u),
    });
    map.append(wedge);
    const mark = svg('circle', {
      cx: num(x),
      cy: num(y),
      r: num(ring),
      fill: COLOURS.here,
      stroke: COLOURS.halo,
      'stroke-width': num(0.7 * u),
    });
    mark.dataset['wayfinding'] = 'here';
    map.append(mark);
    firm.push({ x: x - ring, y: y - ring - 3 * u, w: 2 * ring, h: 2 * ring + 3 * u });
    placed.push(...firm.slice(-1));
  }
  // The emergency symbols: their places are settled before any name, and they are drawn after all.
  const signs = signsOf(level, at, firm, { width, height, u });
  for (const { spot } of signs) {
    const r = SIGN * u;
    firm.push({ x: spot[0] - r, y: spot[1] - r, w: 2 * r, h: 2 * r });
    placed.push(...firm.slice(-1));
  }
  if (hereOnLevel) {
    label(HERE_LABEL, at(view.here.at), {
      size: 3.4 * u,
      bold: true,
      gap: ring + u,
      // In a session over the wedge too, which leaves the words one side more.
      above: ring + (widthOf === null ? 1 : 3.4) * u,
      always: true,
    });
  }
  if (target !== undefined) {
    // Beside an emergency place's symbol, which stands clear of the pin; else beside the place.
    const sign = signs.find(({ place }) => place === target);
    label(cut(target.name, LABEL_MAX), sign?.spot ?? at(target.at), {
      size: 3.4 * u,
      bold: true,
      gap: 2.6 * u,
      always: true,
    });
  }
  for (const { at: point, words, name, gap } of marks) {
    label(words, point, { size: 3.4 * u, bold: true, gap, always: true, name });
  }
  const unnamed = (place: WayfindingScreenLevel['places'][number]): boolean =>
    !(hereOnLevel && same(place.ref, view.here.ref)) && place !== target;
  for (const { place, spot } of signs.slice(0, SIGNS_APART)) {
    if (!unnamed(place)) continue;
    label(cut(place.name, LABEL_MAX), spot, {
      size: 2.6 * u,
      bold: true,
      gap: (SIGN + 0.6) * u,
      always: false,
      sign: true,
    });
  }
  const ranked = [...level.places]
    .filter((place) => unnamed(place) && !isWayfindingEmergencyKind(place.kind))
    .sort((a, b) => labelRank(a) - labelRank(b));
  for (const place of ranked) {
    const r = symbolOf(place.kind).glyph === '' ? 1 * u : 1.7 * u;
    label(cut(place.name, LABEL_MAX), at(place.at), {
      size: 2.6 * u,
      bold: false,
      gap: r + 0.6 * u,
      always: false,
    });
  }
  // A line from each that is moved far to where it is: under "You are here", which a line across
  // it would turn into another sign, and none so short that the symbol is as good as at its place.
  for (const { from, spot } of signs) {
    if (Math.hypot(spot[0] - from[0], spot[1] - from[1]) < 2 * ring + 3 * u) continue;
    const points = [from, spot].map((point) => point.map(num).join(',')).join(' ');
    const tie = stroke(points, symbolOf('aed').fill, 0.5);
    tie.dataset['wayfinding'] = 'tie';
    const edge = stroke(points, COLOURS.halo, 1.1);
    if (wedge === null) map.append(edge, tie);
    else wedge.before(edge, tie);
  }
  // Last, so that nothing is over them; the first kind on top where they are too many to part.
  for (const { place, spot } of signs.toReversed()) {
    drawSymbol(place, spot, SIGN * u).dataset['emergency'] = place.kind;
  }
  return lines;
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

/** One row of the directory. An emergency place also says what it is, by its symbol and in words. */
function directoryRow(
  row: WayfindingDirectoryRow,
  levelName: string,
  sizes: { row: number; detail: number; u: number },
): HTMLDivElement {
  const { u } = sizes;
  const el = div({
    display: 'grid',
    'grid-template-columns': 'minmax(0, 1fr) auto auto',
    'column-gap': px(1.5 * u),
    'align-items': 'center',
    padding: `${px(0.5 * u)} 0`,
    'border-bottom': `${px(Math.max(1, 0.15 * u))} solid ${COLOURS.rule}`,
  });
  el.dataset['wayfinding'] = 'row';
  const text = div({ 'min-width': '0' });
  const nowrap = { 'white-space': 'nowrap', overflow: 'hidden' };
  const name = isolated(
    div({ ...nowrap, 'font-size': px(sizes.row), 'font-weight': '700' }),
    cut(row.name, NAME_MAX),
  );
  name.dataset['wayfinding'] = 'name';
  const detail = div({ ...nowrap, 'font-size': px(sizes.detail), color: COLOURS.panelSoft });
  detail.dataset['wayfinding'] = 'detail';
  const what = wayfindingEmergencyLabel(row);
  if (what !== null) detail.append(document.createTextNode(`${what} · `));
  const level = isolated(document.createElement('span'), cut(levelName, NAME_MAX));
  detail.append(level);
  text.append(name, detail);
  if (row.walkMinutes !== null && row.stepFreeMinutes !== row.walkMinutes) {
    const more =
      row.stepFreeMinutes === null
        ? 'No step-free route'
        : `Step-free ${String(row.stepFreeMinutes)} min`;
    // On a line of its own under what an emergency place is, which leaves it no room.
    if (what === null) detail.append(document.createTextNode(` · ${more}`));
    else
      text.append(
        div({ ...nowrap, 'font-size': px(sizes.detail), color: COLOURS.panelSoft }, more),
      );
  }
  if (isWayfindingEmergencyKind(row.kind)) {
    // Only the level's name gives way: the words beside it keep their width.
    setStyles(detail, { display: 'flex', 'white-space': 'pre' });
    setStyles(level, { 'min-width': '0', overflow: 'hidden' });
    el.style.setProperty('grid-template-columns', 'auto minmax(0, 1fr) auto auto');
    el.append(symbolMark(row.kind, 4.6 * u));
  }
  el.append(text);
  if (row.walkMinutes !== null && row.arrowDegrees !== null) {
    const step = ((Math.round(row.arrowDegrees / 45) % 8) + 8) % 8;
    const arrow = svg('svg', {
      viewBox: '-10 -10 20 20',
      width: num(4 * u),
      height: num(4 * u),
      role: 'img',
      'aria-label': ARROW_WORDS[step] ?? 'ahead',
    });
    arrow.dataset['wayfinding'] = 'arrow';
    arrow.append(
      svg('path', {
        d: 'M0 -9L7 -1H2.5V9H-2.5V-1H-7Z',
        fill: COLOURS.panelInk,
        transform: `rotate(${String(step * 45)})`,
      }),
    );
    el.append(arrow);
  } else {
    el.append(div({}));
  }
  const time = div(
    { 'font-size': px(sizes.row), 'font-weight': '700', 'white-space': 'nowrap' },
    row.walkMinutes === null ? 'No route' : `${String(row.walkMinutes)} min`,
  );
  time.dataset['wayfinding'] = 'time';
  el.append(time);
  return el;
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
 * The heading of a group of rows: a category with its swatch and its name, or, for places with
 * no category, a kind with its symbol and its name. Never a colour or a symbol alone. The
 * emergency places have one of their own, with what a visitor must know of them under it.
 */
function groupHeading(row: WayfindingDirectoryRow, size: number, u: number): HTMLDivElement {
  const el = div({
    display: 'flex',
    'align-items': 'center',
    gap: px(u),
    padding: `${px(0.9 * u)} 0 ${px(0.2 * u)}`,
    'font-size': px(size),
    'font-weight': '800',
  });
  if (isWayfindingEmergencyKind(row.kind)) {
    el.dataset['wayfinding'] = 'emergency';
    const words = div({ 'min-width': '0' });
    words.append(
      WAYFINDING_EMERGENCY_HEADING,
      div({ 'font-size': px(2.4 * u), 'font-weight': '600' }, WAYFINDING_EMERGENCY_NOTE),
    );
    el.append(words);
    return el;
  }
  if (row.category === null) {
    el.dataset['wayfinding'] = 'kind';
    el.append(
      symbolMark(row.kind, 2.8 * u),
      document.createTextNode(lookup(KIND_NAMES, row.kind, OTHER_NAME)),
    );
    return el;
  }
  el.dataset['wayfinding'] = 'category';
  const swatch = div({
    width: px(2.6 * u),
    height: px(2.6 * u),
    flex: 'none',
    'background-color': lookup(CATEGORY_FILLS, row.category, OTHER_FILL),
    border: `${px(Math.max(1, 0.25 * u))} solid ${COLOURS.panelInk}`,
    'box-sizing': 'border-box',
  });
  swatch.dataset['wayfinding'] = 'swatch';
  el.append(swatch, document.createTextNode(lookup(CATEGORY_NAMES, row.category, OTHER_NAME)));
  return el;
}

/**
 * What rows share a heading: being an emergency place, their category, or for those with none,
 * their kind.
 */
const groupOf = (row: WayfindingDirectoryRow): string =>
  isWayfindingEmergencyKind(row.kind) ? 'emergency' : (row.category ?? `kind ${row.kind}`);

/** A row to measure a heading by when the directory has none. */
const SAMPLE_ROW: WayfindingDirectoryRow = {
  ref: 'sample',
  name: '',
  kind: 'shop',
  category: 'fashion',
  level: '',
  walkMinutes: null,
  stepFreeMinutes: null,
  arrowDegrees: null,
};

/** A drawn wayfinding screen, and whether it is the map or the plain state standing in for it. */
export interface WayfindingAppView extends AppView {
  /** False when the plain state is shown, a fault of the drawing included. Settled with `ready`. */
  readonly drawn: boolean;
}

/** The most of its height the map gives to a directory too low for one row. */
const MAP_GIVES = 0.15;

/** A page of the directory: the rows it shows, and whether each opens with its heading. */
type Page = { row: number; heading: boolean }[];

/**
 * Draws a wayfinding screen into a new root element that fills its container (which must be
 * positioned), sized from its own box. A screen that cannot be shown says so, and only that.
 */
export function renderWayfinding(
  screen: WayfindingScreen,
  env: WayfindingEnv,
  show: WayfindingShow = {},
): WayfindingAppView {
  const root = div({
    position: 'absolute',
    inset: '0',
    overflow: 'hidden',
    'background-color': COLOURS.ground,
    color: COLOURS.ink,
    'font-family': FONT,
    'line-height': '1.2',
    'font-variant-numeric': 'tabular-nums',
  });
  const hereLevel = screen.ok
    ? screen.view.levels.find((l) => same(l.ref, screen.view.here.level))
    : undefined;
  if (!screen.ok || hereLevel === undefined) {
    cannotShow(root);
    return {
      element: root,
      drawn: false,
      ready: Promise.resolve(),
      dispose: () => undefined,
      setPage: () => undefined,
    };
  }
  try {
    return drawScreen(root, screen.view, hereLevel, env, show);
  } catch {
    // A fault of the drawing itself (a code too long for a QR code, say): the plain state.
    root.replaceChildren();
    cannotShow(root);
    return {
      element: root,
      drawn: false,
      ready: Promise.resolve(),
      dispose: () => undefined,
      setPage: () => undefined,
    };
  }
}

/** The screen itself, once the view has the level of "You are here". May throw while it builds. */
function drawScreen(
  root: HTMLDivElement,
  view: WayfindingScreenView,
  hereLevel: WayfindingScreenLevel,
  env: WayfindingEnv,
  show: WayfindingShow,
): WayfindingAppView {
  const requested = show.level ?? null;
  const level =
    (requested === null ? undefined : view.levels.find((l) => same(l.ref, requested))) ?? hereLevel;
  const levelNames = new Map(view.levels.map((l) => [wayfindingRefKey(l.ref), l.name]));

  const mapBox = div({ position: 'absolute', overflow: 'hidden' });
  const map = svg('svg', { preserveAspectRatio: 'xMidYMid meet' });
  map.dataset['wayfinding'] = 'map';
  setStyles(map, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    display: 'block',
  });
  const title = isolated(
    div({
      position: 'absolute',
      'font-weight': '800',
      'white-space': 'nowrap',
      overflow: 'hidden',
      'background-color': COLOURS.halo,
      'border-radius': '0.2em',
      'box-sizing': 'border-box',
    }),
    cut(level.name, NAME_MAX),
  );
  title.dataset['wayfinding'] = 'level';
  mapBox.append(map, title);

  const panel = div({
    position: 'absolute',
    display: 'flex',
    'flex-direction': 'column',
    'box-sizing': 'border-box',
    'background-color': COLOURS.panel,
    color: COLOURS.panelInk,
  });
  panel.dataset['wayfinding'] = 'directory';
  const heading = div({ 'font-weight': '800', flex: 'none' }, 'Directory');
  const list = div({ flex: '1', 'min-height': '0', overflow: 'hidden' });
  // Its line is kept when it is empty, so the list's height does not change with it.
  const pageMark = div({
    flex: 'none',
    color: COLOURS.panelSoft,
    'text-align': 'end',
    'min-height': '1.2em',
  });
  pageMark.dataset['wayfinding'] = 'page';
  const foot = div({ flex: 'none', display: 'flex', 'align-items': 'center' });
  panel.append(heading, list, pageMark);
  const elsewhere = view.code === null ? 'not listed' : 'on the map on your phone';
  if (view.directoryNotListed > 0) {
    panel.append(
      div(
        { flex: 'none', color: COLOURS.panelSoft },
        `${String(view.directoryNotListed)} more ${view.directoryNotListed === 1 ? 'place' : 'places'} ${elsewhere}`,
      ),
    );
  }
  let code: SVGSVGElement | null = null;
  if (view.code !== null) {
    code = codePicture(view.code).picture;
    setStyles(code, { flex: 'none', display: 'block' });
    foot.append(code, div({ 'font-weight': '700' }, 'Scan for the way on your phone'));
    panel.append(foot);
  }
  root.append(mapBox, panel);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let fade: Animation | null = null;
  let disposed = false;
  let drawn = true;

  /** `give`: the height the map, above the directory, leaves to a list too low for one row. */
  function layout(width: number, height: number, give = 0): void {
    clearTimeout(timer);
    fade?.cancel();
    const u = Math.min(width, height) / 100;
    const wide = width >= 1.15 * height;
    const mapW = wide ? Math.round(width * 0.62) : width;
    const ownMapH = wide ? height : Math.round(height * 0.58);
    const mapH = ownMapH - give;
    setStyles(mapBox, { left: '0', top: '0', width: px(mapW), height: px(mapH) });
    setStyles(panel, {
      left: px(wide ? mapW : 0),
      top: px(wide ? 0 : mapH),
      width: px(wide ? width - mapW : width),
      height: px(wide ? height : height - mapH),
      padding: px(3 * u),
      gap: px(u),
    });
    const titleSize = 4.5 * u;
    setStyles(title, {
      left: px(2 * u),
      top: px(2 * u),
      'max-width': px(mapW - 4 * u),
      'font-size': px(titleSize),
      padding: `${px(0.3 * u)} ${px(1.2 * u)}`,
    });
    heading.style.setProperty('font-size', px(4 * u));
    pageMark.style.setProperty('font-size', px(2.6 * u));
    if (code !== null) {
      const innerW = (wide ? width - mapW : width) - 6 * u;
      // Of the directory's own height: the code does not grow with what the map gives.
      const side = Math.min(0.4 * innerW, 0.22 * (wide ? height : height - ownMapH));
      setStyles(code, { width: px(side), height: px(side) });
      setStyles(foot, { gap: px(2 * u), 'font-size': px(2.8 * u) });
    }
    const sizes = { row: 3.2 * u, detail: 2.4 * u, u };
    const rows = view.directory.map((row) =>
      directoryRow(row, levelNames.get(wayfindingRefKey(row.level)) ?? '', sizes),
    );
    if (view.emergencyNotListed !== undefined) {
      // With the last of those listed, so that no page parts them.
      const last = view.directory.findLastIndex((row) => isWayfindingEmergencyKind(row.kind));
      const rest = div(
        { padding: `${px(0.5 * u)} 0`, 'font-size': px(sizes.detail), color: COLOURS.panelSoft },
        `${String(view.emergencyNotListed)} more emergency ${view.emergencyNotListed === 1 ? 'place' : 'places'} ${elsewhere}`,
      );
      rest.dataset['wayfinding'] = 'emergency-rest';
      const lastRow = rows[last];
      if (lastRow !== undefined) {
        const both = div({});
        both.append(lastRow, rest);
        rows[last] = both;
      }
    }
    // Measured once, in a column, then cut into pages that fit the list's height.
    // A heading is one line, but for the emergency places', which has a sentence under it.
    const isEmergency = (row: WayfindingDirectoryRow) => isWayfindingEmergencyKind(row.kind);
    const [plain, emergency] = [
      view.directory.find((row) => !isEmergency(row)) ?? SAMPLE_ROW,
      view.directory.find(isEmergency),
    ].map((row) => row && groupHeading(row, 2.8 * u, u));
    list.replaceChildren(...[plain, emergency].filter((el) => el !== undefined), ...rows);
    const headingHeights = [plain?.offsetHeight ?? 0, emergency?.offsetHeight ?? 0] as const;
    const heights = rows.map((el) => el.offsetHeight);
    const room = list.clientHeight;
    // A page shows at least one row, under its heading. Where the list is too low for that (a
    // square screen with a code, and an emergency place that says three lines), the map above
    // gives the height: a row cut at the foot would lose the words it was made taller for.
    const tallest = Math.max(
      0,
      ...view.directory.map(
        (row, index) => headingHeights[isEmergency(row) ? 1 : 0] + (heights[index] ?? 0),
      ),
    );
    if (!wide && give === 0 && tallest > room && tallest - room <= MAP_GIVES * ownMapH) {
      layout(width, height, Math.ceil(tallest - room));
      return;
    }
    drawMap(map, view, level, show.route ?? null, {
      width: mapW,
      height: mapH,
      top: 2 * u + titleSize * 1.2 + 0.6 * u,
      u,
    });
    const pages: Page[] = [];
    let page: Page = [];
    let used = 0;
    let last: string | null = null;
    view.directory.forEach((row, index) => {
      const rowH = heights[index] ?? 0;
      const headingH = headingHeights[isEmergency(row) ? 1 : 0];
      let opens = groupOf(row) !== last;
      if (page.length > 0 && used + (opens ? headingH : 0) + rowH > room) {
        pages.push(page);
        page = [];
        used = 0;
        opens = true;
      }
      page.push({ row: index, heading: opens });
      used += (opens ? headingH : 0) + rowH;
      last = groupOf(row);
    });
    if (page.length > 0) pages.push(page);

    const showPage = (n: number, animate: boolean): void => {
      const shown = pages[n] ?? [];
      list.replaceChildren(
        ...shown.flatMap(({ row, heading: opens }) => {
          const el = rows[row];
          const entry = view.directory[row];
          if (el === undefined || entry === undefined) return [];
          return opens ? [groupHeading(entry, 2.8 * u, u), el] : [el];
        }),
      );
      pageMark.textContent = pages.length > 1 ? `${String(n + 1)} / ${String(pages.length)}` : '';
      if (animate && !env.reducedMotion) {
        fade = list.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: FADE_MS,
          easing: 'ease-out',
        });
      }
      if (pages.length > 1) {
        timer = setTimeout(
          () => {
            if (!disposed) showPage((n + 1) % pages.length, true);
          },
          PAGE_BASE_MS + PAGE_PER_ROW_MS * shown.length,
        );
      }
    };
    if (pages.length === 0) {
      list.replaceChildren(
        div({ color: COLOURS.panelSoft, 'font-size': px(sizes.row) }, 'No places are listed.'),
      );
      pageMark.textContent = '';
      return;
    }
    showPage(0, false);
  }

  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => (resolveReady = resolve));
  const observer = new ResizeObserver(() => {
    const { clientWidth, clientHeight } = root;
    if (clientWidth === 0 || clientHeight === 0 || disposed) return;
    try {
      layout(clientWidth, clientHeight);
    } catch {
      // A fault while laying out: stop, and show the plain state rather than half a screen.
      disposed = true;
      drawn = false;
      clearTimeout(timer);
      fade?.cancel();
      observer.disconnect();
      root.replaceChildren();
      cannotShow(root);
    }
    resolveReady();
  });
  observer.observe(root);

  return {
    element: root,
    get drawn() {
      return drawn;
    },
    ready,
    dispose() {
      disposed = true;
      clearTimeout(timer);
      fade?.cancel();
      observer.disconnect();
    },
    // The directory's own paging is the screen's; the portal's page control is for the Directory app.
    setPage: () => undefined,
  };
}
