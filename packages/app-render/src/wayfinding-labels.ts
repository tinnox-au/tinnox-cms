import { WAYFINDING_EMERGENCY_KINDS, type WayfindingScreenLevel } from '@tinnox/contracts';
import { svg } from './dom.ts';
import { COLOURS, num } from './wayfinding-look.ts';
import {
  crosses,
  gridOf,
  isOver,
  isWithin,
  overlaps,
  sizeOf,
  squareAt,
  type At,
  type Grid,
  type Place,
  type Rect,
  type Shop,
  type Spot,
} from './wayfinding-shapes.ts';

// Where the map's names and its emergency symbols go: how wide a name is, which side of its place
// it stands on, what it may cover, and which are left out. All in the drawing's own pixels, `u`
// being 1% of the screen's short side. What the rest of the map looks like is wayfinding-map.ts.

/** The width in pixels of a text of a size. */
export type WidthOf = (text: string, size: number, bold: boolean) => number;

/** Measures in the drawing's own font, for names that are on no page yet; null with no canvas. */
export function widthsIn(fontFamily: string): WidthOf | null {
  const pen = document.createElement('canvas').getContext('2d');
  let last = '';
  return (
    pen &&
    ((text, size, bold) => {
      const font = `${bold ? '800' : '600'} ${String(size)}px ${fontFamily}`;
      if (font !== last) pen.font = last = font;
      return pen.measureText(text).width;
    })
  );
}

/** The route's line, in hundredths of the box's shorter side. */
export const ROUTE_WIDTH = 1.4;

export const HERE_LABEL = 'You are here';

/** The size of a place's name on the map, and the smaller ones it is given to stay in its shop. */
export const NAME = 2.6;
const NAME_SIZES = [NAME, 2.4, 2.2, 2];
const NAME_LINES = 3;

/** The cells that shops, symbols and names are found by, in hundredths: a few to a name. */
export const CELL = 8;

/** A way to write a name: its lines, and the width of the longest. */
interface Written {
  readonly lines: readonly string[];
  readonly w: number;
}

/** The ways to write a name on one line, then on two and on three, each as even as it can be. */
function waysOf(name: string, widthOf: (text: string) => number): Written[] {
  const words = name.split(' ').filter((word) => word !== '');
  const widths = words.map(widthOf);
  const space = widthOf(' ');
  const from = (start: number, count: number): Written => {
    let best: Written = { lines: [], w: Infinity };
    for (
      let end = count === 1 ? words.length : start + 1;
      end <= words.length - count + 1;
      end += 1
    ) {
      const own = widths.slice(start, end).reduce((sum, width) => sum + width + space, -space);
      const rest: Written = count === 1 ? { lines: [], w: 0 } : from(end, count - 1);
      const w = Math.max(own, rest.w);
      if (w < best.w) best = { lines: [words.slice(start, end).join(' '), ...rest.lines], w };
    }
    return best;
  };
  return Array.from({ length: Math.min(NAME_LINES, words.length) }, (_, n) => from(0, n + 1));
}

interface LabelStyle {
  readonly size: number;
  readonly bold: boolean;
  /** From the place to the name; `above` when it is another over the place. */
  readonly gap: number;
  readonly above?: number;
  readonly always: boolean;
  /** An emergency place's name: it may cover a symbol that is none rather than be left out. */
  readonly sign?: boolean;
  /** A level's name after words of ours. */
  readonly name?: string;
}

export interface MapLabels {
  /** What no bold name may cover: the route's marks, "You are here" and the bold names so far. */
  readonly firm: readonly Rect[];
  /** A symbol is here: names keep off it where another side is free. */
  keepOff(rect: Rect): void;
  /** The same for one of `firm`. */
  keepClear(rect: Rect): void;
  /** Writes a name beside `spot`, or leaves it out. */
  write(text: string, spot: Spot, style: LabelStyle): void;
  /**
   * Writes a place's name beside `spot` on up to three lines: inside `shop`, its own, and smaller
   * where that takes it; with none, where it is over no shop. False when it goes nowhere so.
   */
  writeClear(name: string, spot: Spot, gap: number, shop: Shop | null, bold?: boolean): boolean;
}

/**
 * The names of one drawing of a map, written into `map` in the order they are asked for. One each,
 * beside its symbol (right, left, below, above); skipped when it would cover another or a symbol,
 * and its symbol still shows. "You are here" is always drawn. `way` is the route's line, piece by
 * piece.
 *
 * With no `widthOf` the widths are estimated, not measured, so no name costs a layout. Where they
 * are measured, a bold name keeps off the marks, the other bold names and the route's line, on the
 * side that hides the fewest symbols; with no such side it may cover a symbol or the line.
 */
export function mapLabels(
  map: SVGSVGElement,
  { width, height, u }: { width: number; height: number; u: number },
  way: readonly (readonly [Spot, Spot])[],
  widthOf: WidthOf | null,
  shops: Grid<Shop>,
  measure: WidthOf,
): MapLabels {
  /** Every symbol and every name so far. */
  const placed = gridOf<Rect>(CELL * u, (rect) => rect);
  const firm: Rect[] = [];
  const coveredFirm = (rect: Rect): number => firm.filter((other) => overlaps(rect, other)).length;
  const coveredAny = (rect: Rect): number => placed.over(rect).length;
  const onTheLine = (rect: Rect): boolean =>
    way.some(([a, b]) => crosses(rect, a, b, ROUTE_WIDTH * u));

  /** Where the name goes; undefined when it is left out. */
  const sideFor = (text: string, w: number, h: number, [x, y]: Spot, style: LabelStyle) => {
    const { gap, above = gap } = style;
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
    const measured = style.always && widthOf !== null;
    if (measured) {
      for (const side of sides) {
        const by = Math.max(0, Math.min(side.rect.x, width - w)) - side.rect.x;
        side.tx += by;
        side.rect.x += by;
      }
    }
    const inside = sides.filter(
      ({ rect }) => rect.x >= 0 && rect.x + w <= width && rect.y >= 0 && rect.y + h <= height,
    );
    const clearOf = (covered: (rect: Rect) => number) => {
      const clear = inside.filter(({ rect }) => covered(rect) === 0);
      // Over no shop where there is such a side; these names are never left out for one.
      return clear.find(({ rect }) => !shops.some(rect, (shop) => isOver(rect, shop))) ?? clear[0];
    };
    /** Of the sides that cover nothing of `firm`, the one over the fewest symbols and names. */
    const leastOver = (ways: typeof inside) =>
      ways
        .filter(({ rect }) => coveredFirm(rect) === 0)
        .sort((one, two) => coveredAny(one.rect) - coveredAny(two.rect))[0];
    return (
      (measured ? leastOver(inside.filter(({ rect }) => !onTheLine(rect))) : undefined) ??
      clearOf(coveredAny) ??
      (style.sign === true ? leastOver(inside) : undefined) ??
      (measured ? clearOf(coveredFirm) : undefined) ??
      (style.always && (widthOf === null || text === HERE_LABEL) ? sides[2] : undefined)
    );
  };

  const nameAt = (
    { tx, ty, anchor }: { tx: number; ty: number; anchor: string },
    size: number,
    bold: boolean,
  ): SVGTextElement =>
    svg('text', {
      x: num(tx),
      y: num(ty),
      fill: COLOURS.ink,
      stroke: COLOURS.halo,
      'stroke-width': num(0.45 * u),
      'paint-order': 'stroke',
      'stroke-linejoin': 'round',
      'font-size': num(size),
      'font-weight': bold ? '800' : '600',
      'text-anchor': anchor,
      'dominant-baseline': 'central',
    });

  function writeClear(
    name: string,
    [x, y]: Spot,
    gap: number,
    shop: Shop | null,
    bold = false,
  ): boolean {
    // Measured at each size: a font may be wider, for its size, where it is small.
    const waysAt = (size: number) => waysOf(name, (text) => measure(text, size, bold));
    const first = waysAt(NAME * u);
    const halo = 0.45 * u;
    /** From `start`, or as little beside it as keeps `length`, and its edge, between two walls. */
    const slid = (start: number, length: number, wall: number, room: number): number => {
      const edge = Math.max(0, Math.min(halo, (room - length) / 2));
      return Math.max(wall + edge, Math.min(start, wall + room - edge - length));
    };

    /** Whether a name there is in its own shop and in none that stands inside that; or in none. */
    const isClear = (rect: Rect): boolean =>
      (shop === null || isWithin(rect, shop)) &&
      !shops.some(
        rect,
        (other) => (shop === null || sizeOf(other) < sizeOf(shop)) && isOver(rect, other),
      );

    const put = (size: number, { lines, w }: Written): boolean => {
      const h = lines.length * 1.2 * size;
      if (shop !== null && (w > shop.box.w || h > shop.box.h)) return false;
      let [left, top] = [x - w / 2, y - h / 2];
      if (shop !== null) {
        left = slid(left, w, shop.box.x, shop.box.w);
        top = slid(top, h, shop.box.y, shop.box.h);
      }
      const side = [
        { anchor: 'start', tx: x + gap, rect: { x: x + gap, y: top, w, h } },
        { anchor: 'end', tx: x - gap, rect: { x: x - gap - w, y: top, w, h } },
        { anchor: 'middle', tx: left + w / 2, rect: { x: left, y: y + gap, w, h } },
        { anchor: 'middle', tx: left + w / 2, rect: { x: left, y: y - gap - h, w, h } },
      ].find(
        ({ rect }) =>
          rect.x >= halo &&
          rect.x + w <= width - halo &&
          rect.y >= 0 &&
          rect.y + h <= height &&
          !placed.some(rect) &&
          isClear(rect),
      );
      if (side === undefined) return false;
      placed.add(side.rect);
      if (bold) firm.push(side.rect);
      const line1 = side.rect.y + 0.6 * size;
      const el = nameAt({ ...side, ty: line1 }, size, bold);
      if (lines.length === 1) el.textContent = name;
      else {
        el.append(
          ...lines.flatMap((line, n) => {
            const part = svg('tspan', { x: num(side.tx), y: num(line1 + n * 1.2 * size) });
            part.textContent = line;
            if (n === 0) return [part];
            // The name still reads as it is, with a space of no width between its lines.
            const space = svg('tspan', { 'font-size': '0' });
            space.textContent = ' ';
            return [space, part];
          }),
        );
      }
      map.append(el);
      return true;
    };

    for (const size of shop === null ? [NAME] : NAME_SIZES) {
      const ways = size === NAME ? first : waysAt(size * u);
      if (ways.some((way) => put(size * u, way))) return true;
    }
    return false;
  }

  return {
    firm,
    keepOff: (rect) => void placed.add(rect),
    keepClear: (rect) => {
      firm.push(rect);
      placed.add(rect);
    },
    write(text, spot, style) {
      if (style.sign === true && writeClear(text, spot, style.gap, null, true)) return;
      const { size, bold, name = '' } = style;
      const w = measure(text + name, size, bold) + 0.45 * u;
      const side = sideFor(text, w, size * 1.2, spot, style);
      if (side === undefined) return;
      placed.add(side.rect);
      if (style.always || style.sign === true) firm.push(side.rect);
      const el = nameAt(side, size, bold);
      el.textContent = text;
      if (name !== '') {
        // Isolated, so that it cannot reorder our words.
        const part = svg('tspan', {});
        part.style.setProperty('unicode-bidi', 'isolate');
        part.textContent = name;
        el.append(part);
      }
      map.append(el);
    },
    writeClear,
  };
}

/**
 * The spot nearest to `from` where a symbol of `half` a side is over nothing of `taken`, at most
 * `rings` half-steps away; `from` itself where there is none.
 */
export function freeSpot(
  from: Spot,
  half: number,
  rings: number,
  taken: readonly Rect[],
  { width, height }: { width: number; height: number },
): Spot {
  const free = ([x, y]: Spot): boolean =>
    x >= half &&
    x <= width - half &&
    y >= half &&
    y <= height - half &&
    !taken.some((other) => overlaps(squareAt([x, y], half), other));
  for (let ring = 0; ring <= rings; ring += 1) {
    for (let step = 0; step < (ring === 0 ? 1 : 16); step += 1) {
      const [far, turn] = [(ring * half) / 2, (step * Math.PI) / 8];
      const next: Spot = [from[0] + far * Math.cos(turn), from[1] + far * Math.sin(turn)];
      if (free(next)) return next;
    }
  }
  return from;
}

/** Half the side of an emergency place's symbol, in hundredths of the box's shorter side. */
export const SIGN = 2.1;
/** The most emergency symbols of a level that are kept off one another: a map may have thousands. */
export const SIGNS_APART = 100;

/** An emergency place and where its symbol goes: `spot` is its own place, or the nearest free. */
export interface Sign {
  readonly place: Place;
  readonly from: Spot;
  readonly spot: Spot;
}

/**
 * The emergency places of a level, in their kinds' order, each symbol where nothing of `firm` and
 * no other of them is under it: at its own place, or as little beside it as that takes.
 * Where none is free near by (dozens at one spot) it stays at its own place, over the others.
 */
export function signsOf(
  level: WayfindingScreenLevel,
  at: At,
  firm: readonly Rect[],
  { width, height, u }: { width: number; height: number; u: number },
): Sign[] {
  const half = (SIGN + 0.2) * u;
  const taken = [...firm];
  return WAYFINDING_EMERGENCY_KINDS.flatMap((kind) =>
    level.places.filter((place) => place.kind === kind),
  ).map((place, index) => {
    const from = at(place.at);
    if (index >= SIGNS_APART) return { place, from, spot: from };
    const spot = freeSpot(from, half, 12, taken, { width, height });
    taken.push(squareAt(spot, half));
    return { place, from, spot };
  });
}
