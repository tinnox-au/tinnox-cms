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

export interface Shop {
  readonly rings: readonly (readonly Spot[])[];
  readonly box: Rect;
}

/** The kinds whose place is often their door, on the corridor. */
const AT_THEIR_DOOR: readonly string[] = ['shop', 'food', 'cafe', 'room', 'office', 'library'];
/** How far outside its shop such a place may stand, in metres: the phone page's SHOP_DOOR_M. */
const DOOR_M = 3;

/** The level's shops and rooms, in the drawing's pixels. */
export function shopsOf(level: WayfindingScreenLevel, at: At): Shop[] {
  return level.areas
    .filter(({ kind }) => kind === 'shop' || kind === 'room')
    .map((area) => {
      const rings = area.rings.map((ring) => ring.map(at));
      let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of rings.flat()) {
        [left, right] = [Math.min(left, x), Math.max(right, x)];
        [top, bottom] = [Math.min(top, y), Math.max(bottom, y)];
      }
      return { rings, box: { x: left, y: top, w: right - left, h: bottom - top } };
    });
}

/** Each wall of a shop, from corner to corner. */
const wallsOf = ({ rings }: Shop): (readonly [Spot, Spot])[] =>
  rings.flatMap((ring) =>
    ring.map((from, n) => [from, ring[(n + 1) % ring.length] ?? from] as const),
  );

function holds(shop: Shop, [x, y]: Spot): boolean {
  let inside = false;
  for (const [[ax, ay], [bx, by]] of wallsOf(shop)) {
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

const wallIn = (rect: Rect, shop: Shop): boolean =>
  wallsOf(shop).some(([from, to]) => crosses(rect, from, to, 0));

/** Whether all of `rect` is in the shop. */
export const isWithin = (rect: Rect, shop: Shop): boolean =>
  holds(shop, [rect.x, rect.y]) && !wallIn(rect, shop);

/** Whether any of `rect` is over the shop. */
export const isOver = (rect: Rect, shop: Shop): boolean =>
  overlaps(rect, shop.box) && (holds(shop, [rect.x, rect.y]) || wallIn(rect, shop));

function wallDistance(shop: Shop, [x, y]: Spot): number {
  return Math.min(
    ...wallsOf(shop).map(([[ax, ay], [bx, by]]) => {
      const [dx, dy] = [bx - ax, by - ay];
      const along =
        dx === 0 && dy === 0 ? 0 : ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy);
      const t = Math.max(0, Math.min(1, along));
      return Math.hypot(x - ax - t * dx, y - ay - t * dy);
    }),
  );
}

/** The shop a place at `spot` is of: the smallest it stands in, or the one whose door it is. */
export function shopAt(
  shops: readonly Shop[],
  place: Place,
  spot: Spot,
  pixelsPerMetre: number,
): Shop | null {
  const door = AT_THEIR_DOOR.includes(place.kind) ? DOOR_M * pixelsPerMetre : 0;
  const [x, y] = spot;
  const near = shops.filter(({ box }) =>
    overlaps(box, { x: x - door, y: y - door, w: 2 * door, h: 2 * door }),
  );
  const size = ({ box }: Shop): number => box.w * box.h;
  const [inside] = near.filter((shop) => holds(shop, spot)).sort((a, b) => size(a) - size(b));
  if (inside !== undefined) return inside;
  const [closest] = near
    .map((shop) => ({ shop, far: wallDistance(shop, spot) }))
    .filter(({ far }) => far <= door)
    .sort((a, b) => a.far - b.far);
  return closest?.shop ?? null;
}
