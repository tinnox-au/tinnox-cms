import {
  WAYFINDING_EMERGENCY_KINDS,
  type WayfindingScreenLevel,
  type WayfindingScreenPoint,
} from '@tinnox/contracts';
import { svg } from './dom.ts';
import { COLOURS, num } from './wayfinding-look.ts';

// Where the map's names and its emergency symbols go: how wide a name is, which side of its place
// it stands on, what it may cover, and which are left out. All in the drawing's own pixels, `u`
// being 1% of the screen's short side. What the rest of the map looks like is wayfinding-map.ts.

export type Spot = readonly [x: number, y: number];
export type Place = WayfindingScreenLevel['places'][number];
/** Where a point of the map is in the drawing. */
export type At = (point: WayfindingScreenPoint) => [number, number];

export interface Rect {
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

/** The square of `half` a side about `spot`. */
export const squareAt = ([x, y]: Spot, half: number): Rect => ({
  x: x - half,
  y: y - half,
  w: 2 * half,
  h: 2 * half,
});

/** The width in pixels of a text of a size. */
export type WidthOf = (text: string, size: number, bold: boolean) => number;

/** Measures in the drawing's own font, for names that are on no page yet; null with no canvas. */
export function widthsIn(fontFamily: string): WidthOf | null {
  const pen = document.createElement('canvas').getContext('2d');
  return (
    pen &&
    ((text, size, bold) => {
      pen.font = `${bold ? '800' : '600'} ${String(size)}px ${fontFamily}`;
      return pen.measureText(text).width;
    })
  );
}

/** The route's line, in hundredths of the box's shorter side. */
export const ROUTE_WIDTH = 1.4;

export const HERE_LABEL = 'You are here';

export interface LabelStyle {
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
): MapLabels {
  /** Every symbol and every name so far. */
  const placed: Rect[] = [];
  const firm: Rect[] = [];
  const covered = (rect: Rect, others: readonly Rect[]): number =>
    others.filter((other) => overlaps(rect, other)).length;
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
    const clearOf = (others: readonly Rect[]) =>
      inside.find(({ rect }) => covered(rect, others) === 0);
    /** Of the sides that cover nothing of `firm`, the one over the fewest symbols and names. */
    const leastOver = (ways: typeof inside) =>
      ways
        .filter(({ rect }) => covered(rect, firm) === 0)
        .sort((one, two) => covered(one.rect, placed) - covered(two.rect, placed))[0];
    return (
      (measured ? leastOver(inside.filter(({ rect }) => !onTheLine(rect))) : undefined) ??
      clearOf(placed) ??
      (style.sign === true ? leastOver(inside) : undefined) ??
      (measured ? clearOf(firm) : undefined) ??
      (style.always && (widthOf === null || text === HERE_LABEL) ? sides[2] : undefined)
    );
  };

  return {
    firm,
    keepOff: (rect) => void placed.push(rect),
    keepClear: (rect) => {
      firm.push(rect);
      placed.push(rect);
    },
    write(text, spot, style) {
      const { size, bold, name = '' } = style;
      const w =
        widthOf === null
          ? Array.from(text + name).length * size * 0.58
          : widthOf(text + name, size, bold) + 0.45 * u;
      const side = sideFor(text, w, size * 1.2, spot, style);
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
        'font-weight': bold ? '800' : '600',
        'text-anchor': side.anchor,
        'dominant-baseline': 'central',
      });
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
  };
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
  const free = ([x, y]: Spot): boolean =>
    x >= half &&
    x <= width - half &&
    y >= half &&
    y <= height - half &&
    !taken.some((other) => overlaps(squareAt([x, y], half), other));
  const nearestFree = (from: Spot): Spot => {
    for (let ring = 0; ring <= 12; ring += 1) {
      for (let step = 0; step < (ring === 0 ? 1 : 16); step += 1) {
        const [far, turn] = [(ring * half) / 2, (step * Math.PI) / 8];
        const next: Spot = [from[0] + far * Math.cos(turn), from[1] + far * Math.sin(turn)];
        if (free(next)) return next;
      }
    }
    return from;
  };
  return WAYFINDING_EMERGENCY_KINDS.flatMap((kind) =>
    level.places.filter((place) => place.kind === kind),
  ).map((place, index) => {
    const from = at(place.at);
    if (index >= SIGNS_APART) return { place, from, spot: from };
    const spot = nearestFree(from);
    taken.push(squareAt(spot, half));
    return { place, from, spot };
  });
}
