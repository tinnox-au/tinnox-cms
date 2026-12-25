import type { WayfindingKioskEnv } from '@tinnox/contracts';
import { isWide } from './wayfinding-layout.ts';

// Where everything of a touch session goes, in millimetres of the panel (CMS-118;
// docs/wayfinding-kiosk-design.md section 7). A finger is the same size at every panel, so the
// controls are sized on the glass and not by the screen. Pure arithmetic: no document, no text
// measured. Every figure of the note is here, once, so a figure that a check or the pilot moves
// is one line.

/** The figures of section 7. All but the last two in millimetres. */
export const KIOSK = {
  /** A key's side, where the controls can be wide and tall enough for it... */
  keyLarge: 19,
  /** ...and the least any control is, either way. */
  key: 15,
  /** The least height of the controls a session cannot do without, "Done" among them. */
  control: 20,
  /** A row of a list: a name, and its level under it. */
  row: 32,
  /** The rows of a list, in each column. */
  rows: 3,
  /** From this width the list has two columns. */
  twoColumns: 390,
  /** Between two controls. */
  gap: 3.2,
  /** Around the controls. */
  edge: 4,
  /** A capital letter's height, in every word of a session. */
  capital: 7.5,
  /** The controls' block is never narrower than this... */
  narrowest: 190,
  /** ...and never wider, so that nobody reaches across a wide panel. */
  widest: 600,
  /** The part of a wide box's width the controls take, when more than they need. */
  share: 0.45,
  /** The controls start this far above the lower edge of a panel that is `tall` or more... */
  lift: 45,
  tall: 350,
  /** ...and end no higher on it than this, or than `reachShort` on a lower panel. */
  reach: 300,
  reachShort: 250,
  /** The least room for the map: its height above the controls, its width beside them. */
  mapHeight: 110,
  mapWidth: 190,
  /** The least width of a code's pattern, and of one of its modules. */
  pattern: 60,
  module: 1,
  /** No control is smaller than this many CSS pixels, whatever the panel's size says. */
  leastPixels: 44,
  /** A capital's height in Liberation Sans, as a part of the font's size; DejaVu Sans's is more. */
  capitalPart: 1409 / 2048,
} as const;

/**
 * The size of a session's text, in millimetres. Linux draws a letter's height in whole pixels, so
 * a capital is the next whole number of them that is `KIOSK.capital` or more.
 */
export const kioskFont = (pxPerMm: number): number =>
  Math.ceil(KIOSK.capital * pxPerMm) / pxPerMm / KIOSK.capitalPart;

/** The line height of a session's text. */
export const KIOSK_LINE = 1.2;

export interface KioskRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The map item's box and where it is on the panel, in millimetres as the viewer sees them. */
export interface KioskBox extends Pick<
  WayfindingKioskEnv,
  'pxPerMm' | 'panelHeightMm' | 'boxAboveEdgeMm'
> {
  readonly widthMm: number;
  readonly heightMm: number;
}

export interface KioskLayout {
  /** The block the controls are in, its edge included. The same on Find and Route. */
  readonly controls: KioskRect;
  /** What is left to look at. */
  readonly map: KioskRect;
  /** The room over the controls when the map is beside them: null when it is above them. */
  readonly over: KioskRect | null;
  readonly columns: 1 | 2;
  readonly sizes: { readonly key: number; readonly control: number; readonly font: number };
}

/** The layout with keys of `keyMm`, or null when the box cannot take it. */
function layoutFor(box: KioskBox, keyMm: number): KioskLayout | null {
  const { widthMm: width, heightMm: height, pxPerMm, panelHeightMm, boxAboveEdgeMm: above } = box;
  const least = KIOSK.leastPixels / pxPerMm;
  const key = Math.max(keyMm, least);
  const control = Math.max(KIOSK.control, least);
  // Find, from the top: the letters, the list, its paging, four rows of keys. Route is as tall.
  const tall =
    2 * KIOSK.edge +
    2 * control +
    KIOSK.rows * KIOSK.row +
    4 * key +
    (2 + (KIOSK.rows - 1) + 1 + 3) * KIOSK.gap;
  const wide = Math.max(KIOSK.narrowest, 10 * key + 9 * KIOSK.gap + 2 * KIOSK.edge);
  const reach = panelHeightMm >= KIOSK.tall ? KIOSK.reach : KIOSK.reachShort;
  if (above + tall > reach) return null;
  const wanted = panelHeightMm >= KIOSK.tall ? Math.max(0, KIOSK.lift - above) : 0;

  const at = (beside: boolean): KioskLayout | null => {
    const spare = height - tall - (beside ? 0 : KIOSK.mapHeight);
    if (spare < 0) return null;
    const lift = Math.min(wanted, reach - above - tall, spare);
    const y = height - lift - tall;
    const w = beside
      ? Math.min(KIOSK.widest, Math.max(wide, width * KIOSK.share))
      : Math.min(KIOSK.widest, width);
    if (w < wide || (beside && width - w < KIOSK.mapWidth)) return null;
    const controls = { x: beside ? width - w : (width - w) / 2, y, w, h: tall };
    return {
      controls,
      map: beside ? { x: 0, y: 0, w: width - w, h: height } : { x: 0, y: 0, w: width, h: y },
      over: beside ? { x: controls.x, y: 0, w, h: y } : null,
      columns: w >= KIOSK.twoColumns ? 2 : 1,
      sizes: { key, control, font: kioskFont(pxPerMm) },
    };
  };
  // Wide as the resting view judges it, the other way when only that has room.
  const beside = isWide(width, height);
  return at(beside) ?? at(!beside);
}

/** The layout of a session in `box`, or null when no session fits it (section 6.3, 4 and 5). */
export function kioskLayout(box: KioskBox): KioskLayout | null {
  const sizes = [box.widthMm, box.heightMm, box.pxPerMm, box.panelHeightMm];
  if (!sizes.every((n) => Number.isFinite(n) && n > 0) || !(box.boxAboveEdgeMm >= 0)) return null;
  return layoutFor(box, KIOSK.keyLarge) ?? layoutFor(box, KIOSK.key);
}

/** `size`, in CSS pixels of the box, as `env` places it on the panel. */
export const kioskBox = (
  size: { readonly width: number; readonly height: number },
  env: Omit<KioskBox, 'widthMm' | 'heightMm'>,
): KioskBox => ({
  pxPerMm: env.pxPerMm,
  panelHeightMm: env.panelHeightMm,
  boxAboveEdgeMm: env.boxAboveEdgeMm,
  widthMm: size.width / env.pxPerMm,
  heightMm: size.height / env.pxPerMm,
});

/**
 * Whether a map item's box of `size` CSS pixels can take a session where it sits: the player asks
 * before it turns touch on (section 6.3, conditions 4 and 5).
 */
export function wayfindingKioskFits(
  size: { readonly width: number; readonly height: number },
  env: Omit<KioskBox, 'widthMm' | 'heightMm'>,
): boolean {
  return kioskLayout(kioskBox(size, env)) !== null;
}

export interface KioskCode {
  /** The code's square, its white edge included. */
  readonly square: KioskRect;
  readonly words: KioskRect;
  /** The map, clear of both. */
  readonly map: KioskRect;
}

/**
 * The place of a code of `modules` a side and its words, which take `lines(width)` lines in a
 * width (section 7.5): over the controls when they are beside the map and leave room there, else
 * in the lower right corner of the map. The map is fitted beside them, so that the code covers
 * nothing of the route; of the ways to do that, the one in which the map is drawn the largest:
 * `sizeIn` says how large it is in a room.
 */
export function placeCode(
  layout: KioskLayout,
  modules: number,
  pxPerMm: number,
  lines: (widthMm: number) => number,
  sizeIn: (room: KioskRect) => number,
): KioskCode {
  const { map, over, sizes } = layout;
  const space = KIOSK.edge;
  // Whole pixels, so that every module is as wide as the next.
  const module = Math.ceil(Math.max(KIOSK.module, KIOSK.pattern / modules) * pxPerMm) / pxPerMm;
  const side = (modules + 8) * module;
  const tall = (width: number): number => lines(width) * sizes.font * KIOSK_LINE;
  /** The code at the lower right of `area`, its words to its left. */
  const beside = (area: KioskRect): Omit<KioskCode, 'map'> => {
    const y = area.y + area.h - space - side;
    return {
      square: { x: area.x + area.w - space - side, y, w: side, h: side },
      words: { x: area.x + space, y, w: area.w - side - 3 * space, h: side },
    };
  };
  if (over !== null && over.h >= side + 2 * space) return { ...beside(over), map };

  const right = map.x + map.w - space;
  const bottom = map.y + map.h - space;
  const column = tall(side);
  const across = map.w - 2 * space;
  const strip = tall(across);
  const x = right - side;
  const ways: KioskCode[] = [
    // A strip under the map.
    { ...beside(map), map: { ...map, h: map.h - side - 2 * space } },
    // A column beside the map, the words under the code.
    {
      square: { x, y: bottom - column - side, w: side, h: side },
      words: { x, y: bottom - column, w: side, h: column },
      map: { ...map, w: map.w - side - 2 * space },
    },
    // The code beside the map, and the words in a line under both.
    {
      square: { x, y: bottom - strip - side, w: side, h: side },
      words: { x: map.x + space, y: bottom - strip, w: across, h: strip },
      map: { ...map, w: map.w - side - 2 * space, h: map.h - strip - 2 * space },
    },
  ];
  const drawn = ({ square, map: rest }: KioskCode): number =>
    square.y < map.y || rest.w <= 0 || rest.h <= 0 ? -1 : sizeIn(rest);
  return ways.reduce((best, way) => (drawn(way) > drawn(best) ? way : best));
}

/** A part of a step on a page: which step, its first line shown and how many. */
export interface StepPart {
  readonly step: number;
  readonly from: number;
  readonly lines: number;
}

/**
 * Cuts steps of so many `lines` each into pages of `room`: whole steps while they fit, with `gap`
 * between, and a step longer than a page goes on to the next. Always at least one page.
 */
export function stepPages(
  lines: readonly number[],
  size: { readonly room: number; readonly line: number; readonly gap: number },
): StepPart[][] {
  const most = Math.max(1, Math.floor(size.room / size.line));
  const pages: StepPart[][] = [];
  let page: StepPart[] = [];
  let used = 0;
  lines.forEach((count, step) => {
    let from = 0;
    while (from < count) {
      const left = count - from;
      const start = page.length === 0 ? 0 : used + size.gap;
      if (page.length > 0 && start + Math.min(left, most) * size.line > size.room) {
        pages.push(page);
        page = [];
        continue;
      }
      const shown = Math.min(left, most);
      page.push({ step, from, lines: shown });
      used = start + shown * size.line;
      from += shown;
    }
  });
  if (page.length > 0 || pages.length === 0) pages.push(page);
  return pages;
}
