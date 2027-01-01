import type { WayfindingScreenLevel, WayfindingScreenPoint } from '@tinnox/contracts';

// Shapes of the map's drawing, in its own pixels: boxes and lines that meet, and the shops and
// rooms of a level with the one a place is of. A name is kept inside its own shop and off the
// others (wayfinding-labels.ts).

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

export const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Whether a line `thick` wide from `a` to `b` comes over `rect` (its corners taken as square). */
export function crosses(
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

/** Boxes, found by where they are: a map may have thousands, each asked about by every name. */
export interface Grid<T> {
  add(item: T): void;
  /** Those that overlap `rect`. */
  over(rect: Rect): T[];
  /** Whether `test` holds for one of them. */
  some(rect: Rect, test?: (item: T) => boolean): boolean;
}

export function gridOf<T>(cell: number, boxOf: (item: T) => Rect): Grid<T> {
  const cells = new Map<number, T[]>();
  const keysOf = ({ x, y, w, h }: Rect): number[] => {
    const keys: number[] = [];
    for (let col = Math.floor(x / cell); col <= Math.floor((x + w) / cell); col += 1) {
      for (let row = Math.floor(y / cell); row <= Math.floor((y + h) / cell); row += 1) {
        // Two cells far apart may share a key: `over` asks each box itself.
        keys.push(col * 10_000 + row);
      }
    }
    return keys;
  };
  return {
    add(item) {
      for (const key of keysOf(boxOf(item))) {
        const those = cells.get(key);
        if (those === undefined) cells.set(key, [item]);
        else those.push(item);
      }
    },
    over(rect) {
      const near = new Set(keysOf(rect).flatMap((key) => cells.get(key) ?? []));
      return [...near].filter((item) => overlaps(rect, boxOf(item)));
    },
    some: (rect, test = () => true) =>
      keysOf(rect).some((key) =>
        cells.get(key)?.some((item) => overlaps(rect, boxOf(item)) && test(item)),
      ),
  };
}

type Wall = readonly [from: Spot, to: Spot];

export interface Shop {
  readonly box: Rect;
  /** The walls with a part between two heights, each at least once; at one height, once. */
  wallsAt(top: number, bottom: number): readonly Wall[];
}

/** The kinds whose place is often their door, on the corridor. */
const AT_THEIR_DOOR: readonly string[] = ['shop', 'food', 'cafe', 'room', 'office', 'library'];
/** How far outside its shop such a place may stand, in metres: the phone page's SHOP_DOOR_M. */
const DOOR_M = 3;
/** For a few areas in metres. */
const CELL_M = 10;

function shopOf(rings: readonly (readonly Spot[])[]): Shop {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of rings.flat()) {
    [left, right] = [Math.min(left, x), Math.max(right, x)];
    [top, bottom] = [Math.min(top, y), Math.max(bottom, y)];
  }
  const walls = rings.flatMap((ring) =>
    ring.map((from, n): Wall => [from, ring[(n + 1) % ring.length] ?? from]),
  );
  // In bands from the top down, for a shop of very many corners: an ordinary one has one band.
  const count = Math.max(1, Math.min(64, Math.floor(walls.length / 16)));
  const bandOf = (y: number): number =>
    Math.max(0, Math.min(count - 1, Math.floor(((y - top) / (bottom - top || 1)) * count)));
  const bands = Array.from({ length: count }, (): Wall[] => []);
  for (const wall of count === 1 ? [] : walls) {
    const [from, to] = [bandOf(wall[0][1]), bandOf(wall[1][1])];
    for (let n = Math.min(from, to); n <= Math.max(from, to); n += 1) bands[n]?.push(wall);
  }
  return {
    box: { x: left, y: top, w: right - left, h: bottom - top },
    wallsAt: (from, to) => (count === 1 ? walls : bands.slice(bandOf(from), bandOf(to) + 1).flat()),
  };
}

const isShop = ({ kind }: { readonly kind: string }) => kind === 'shop' || kind === 'room';

/** The level's shops and rooms, in the drawing's pixels; `cell` is about a name's size. */
export function shopsOf(level: WayfindingScreenLevel, at: At, cell: number): Grid<Shop> {
  const shops = gridOf<Shop>(cell, ({ box }) => box);
  for (const area of level.areas) {
    if (isShop(area)) shops.add(shopOf(area.rings.map((ring) => ring.map(at))));
  }
  return shops;
}

function holds(shop: Shop, [x, y]: Spot): boolean {
  let inside = false;
  for (const [[ax, ay], [bx, by]] of shop.wallsAt(y, y)) {
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

const wallIn = (rect: Rect, shop: Shop): boolean =>
  shop.wallsAt(rect.y, rect.y + rect.h).some(([from, to]) => crosses(rect, from, to, 0));

/** Whether all of `rect` is in the shop. */
export const isWithin = (rect: Rect, shop: Shop): boolean =>
  overlaps(rect, shop.box) && holds(shop, [rect.x, rect.y]) && !wallIn(rect, shop);

/** Whether any of `rect` is over the shop. */
export const isOver = (rect: Rect, shop: Shop): boolean =>
  overlaps(rect, shop.box) && (holds(shop, [rect.x, rect.y]) || wallIn(rect, shop));

export const sizeOf = ({ box }: Shop): number => box.w * box.h;

/** How far the nearest wall is, of those less than `most` above or below. */
function wallDistance(shop: Shop, [x, y]: Spot, most: number): number {
  let least = Infinity;
  for (const [[ax, ay], [bx, by]] of shop.wallsAt(y - most, y + most)) {
    const [dx, dy] = [bx - ax, by - ay];
    const along = dx === 0 && dy === 0 ? 0 : ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy);
    const t = Math.max(0, Math.min(1, along));
    least = Math.min(least, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return least;
}

/** The shop a place at `spot` is of: the smallest it stands in, or the one whose door it is. */
export function shopAt<Its extends Shop>(
  shops: Grid<Its>,
  place: Pick<Place, 'kind'>,
  spot: Spot,
  pixelsPerMetre: number,
): Its | null {
  const door = AT_THEIR_DOOR.includes(place.kind) ? DOOR_M * pixelsPerMetre : 0;
  const near = shops.over(squareAt(spot, door));
  const [inside] = near.filter((shop) => holds(shop, spot)).sort((a, b) => sizeOf(a) - sizeOf(b));
  if (inside !== undefined) return inside;
  const [closest] = near
    .map((shop) => ({ shop, far: wallDistance(shop, spot, door) }))
    .filter(({ far }) => far <= door)
    .sort((a, b) => a.far - b.far);
  return closest?.shop ?? null;
}

/**
 * Which of `areas` a place's name is kept in on a screen, for who changes the map: what `shopAt`
 * finds in the drawing, worked out in the map's own metres.
 */
export function wayfindingScreenShops<
  Area extends Pick<WayfindingScreenLevel['areas'][number], 'kind' | 'rings'>,
>(areas: readonly Area[]): (place: Pick<Place, 'kind' | 'at'>) => Area | null {
  // As on the picture, where down is more.
  const at: At = ([x, y]) => [x, -y];
  const shops = gridOf<Shop & { readonly area: Area }>(CELL_M, ({ box }) => box);
  for (const area of areas) {
    if (isShop(area)) shops.add({ ...shopOf(area.rings.map((ring) => ring.map(at))), area });
  }
  return (place) => shopAt(shops, place, at(place.at), 1)?.area ?? null;
}
