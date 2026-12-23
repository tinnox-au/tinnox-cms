// Where the segments of one level touch, found exactly and in O(n log n) whatever is drawn.
//
// The format 2 checker promises that the paths of a level meet only at shared ends
// (wayfinding-checked.ts, guarantee 5). Two things make that promise hard to keep by comparing
// segments near each other: a map from outside may put every segment near every other, and a
// crossing decided with rounded numbers is decided wrongly now and then. So:
//
// - The arithmetic is exact. A coordinate of a map is a whole number of 1e-7 degrees, and a
//   site is small enough that the products below stay under 2^53, so "is this point left of,
//   right of or on this line" is answered without rounding. Whether two segments cross does not
//   depend on the projection, so no metres are needed here.
// - The search is a plane sweep (Shamos and Hoey): the segments are visited from west to east,
//   those the sweep line cuts are kept in order from south to north, and only neighbours in
//   that order are compared. The order is kept in an AVL tree, never a structure whose balance
//   depends on luck: a hostile map cannot make it slow.
//
// A contact is anything two segments share except a common end point: they cross, an end of
// one lies on the middle of the other (a touch), or they run along the same line for a stretch
// (an overlap). A common end point is not a contact here; who may share one is the checker's
// rule, made on the coordinates themselves.
//
// When a contact is found, one of its two segments is taken out of the sweep, and the sweep
// goes on. So the list is not every contact of the map: it is empty exactly when the map has
// none, every entry of it is a real contact, and a map free of the segments taken out has none.
//
// Not exported from the package index: the checker's own.

export type SegmentContactKind = 'cross' | 'touch' | 'overlap';

export interface SegmentContact {
  readonly kind: SegmentContactKind;
  /** The two segments, each named by the index of its first vertex. */
  readonly first: number;
  readonly second: number;
  /** For a touch, the vertex that lies on the middle of the other segment; otherwise -1. */
  readonly vertex: number;
  /** Where: the crossing, the touching vertex, or the middle of the shared stretch. */
  readonly x: number;
  readonly y: number;
}

type Numbers = ArrayLike<number>;

function at(list: Numbers, index: number): number {
  return list[index] ?? 0;
}

/** Above zero when `c` is left of the line from `a` to `b`, below when right, zero when on it. */
function side(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/** True when `p`, known to be on the line through `a` and `b`, lies between them. */
function between(ax: number, ay: number, bx: number, by: number, px: number, py: number): boolean {
  return (
    px >= Math.min(ax, bx) &&
    px <= Math.max(ax, bx) &&
    py >= Math.min(ay, by) &&
    py <= Math.max(ay, by)
  );
}

/** True when the first point comes before the second from west to east, then south to north. */
function before(x0: number, y0: number, x1: number, y1: number): boolean {
  return x0 < x1 || (x0 === x1 && y0 < y1);
}

/**
 * The contact of two segments, or null when they share nothing but, at most, a common end
 * point. Segment `a` runs from vertex `a` to vertex `a + 1` of `xs` and `ys`, and `b` likewise.
 *
 * Exact when the coordinates are whole numbers and the product of the largest difference in x
 * and the largest in y is under 2^52.
 */
export function segmentContact(
  xs: Numbers,
  ys: Numbers,
  a: number,
  b: number,
): SegmentContact | null {
  const [ax, ay, bx, by] = [at(xs, a), at(ys, a), at(xs, a + 1), at(ys, a + 1)];
  const [cx, cy, dx, dy] = [at(xs, b), at(ys, b), at(xs, b + 1), at(ys, b + 1)];
  const c = side(ax, ay, bx, by, cx, cy);
  const d = side(ax, ay, bx, by, dx, dy);
  if (c === 0 && d === 0) {
    // On one line. The stretch they share runs from the later of the two starts to the earlier
    // of the two ends, each segment read from west to east (south to north when it is upright).
    const aForward = before(ax, ay, bx, by);
    const [aLowX, aLowY, aHighX, aHighY] = aForward ? [ax, ay, bx, by] : [bx, by, ax, ay];
    const bForward = before(cx, cy, dx, dy);
    const [bLowX, bLowY, bHighX, bHighY] = bForward ? [cx, cy, dx, dy] : [dx, dy, cx, cy];
    const [fromX, fromY] = before(aLowX, aLowY, bLowX, bLowY) ? [bLowX, bLowY] : [aLowX, aLowY];
    const [toX, toY] = before(aHighX, aHighY, bHighX, bHighY) ? [aHighX, aHighY] : [bHighX, bHighY];
    if (!before(fromX, fromY, toX, toY)) return null;
    return {
      kind: 'overlap',
      first: a,
      second: b,
      vertex: -1,
      x: (fromX + toX) / 2,
      y: (fromY + toY) / 2,
    };
  }
  const e = side(cx, cy, dx, dy, ax, ay);
  const f = side(cx, cy, dx, dy, bx, by);
  const apart = (p: number, q: number) => (p > 0 && q < 0) || (p < 0 && q > 0);
  if (apart(c, d) && apart(e, f)) {
    const along = e / (e - f);
    return {
      kind: 'cross',
      first: a,
      second: b,
      vertex: -1,
      x: ax + along * (bx - ax),
      y: ay + along * (by - ay),
    };
  }
  const touch = (vertex: number, x: number, y: number): SegmentContact => ({
    kind: 'touch',
    first: a,
    second: b,
    vertex,
    x,
    y,
  });
  const same = (px: number, py: number, qx: number, qy: number) => px === qx && py === qy;
  if (c === 0 && between(ax, ay, bx, by, cx, cy)) {
    if (!same(cx, cy, ax, ay) && !same(cx, cy, bx, by)) return touch(b, cx, cy);
  }
  if (d === 0 && between(ax, ay, bx, by, dx, dy)) {
    if (!same(dx, dy, ax, ay) && !same(dx, dy, bx, by)) return touch(b + 1, dx, dy);
  }
  if (e === 0 && between(cx, cy, dx, dy, ax, ay)) {
    if (!same(ax, ay, cx, cy) && !same(ax, ay, dx, dy)) return touch(a, ax, ay);
  }
  if (f === 0 && between(cx, cy, dx, dy, bx, by)) {
    if (!same(bx, by, cx, cy) && !same(bx, by, dx, dy)) return touch(a + 1, bx, by);
  }
  return null;
}

const NONE = -1;

/** The segments the sweep line cuts, in order from south to north. */
interface SweepOrder {
  insert(segment: number): void;
  remove(segment: number): void;
  /** The segment next to `segment` in the order, northwards or southwards; NONE at the edge. */
  neighbour(segment: number, northwards: boolean): number;
  /** Whether `segment` is in the order now. */
  holds(segment: number): boolean;
}

/**
 * An empty order for up to `count` segments, kept in an AVL tree: never a structure whose
 * balance depends on luck. `north(t, s)` says whether segment `t`, being put in, lies north of
 * `s`, which is in the order already.
 */
function sweepOrder(count: number, north: (t: number, s: number) => boolean): SweepOrder {
  // A slot is a node of the tree; it holds a segment, and `slotOf` finds the slot of a segment.
  const low = new Int32Array(count).fill(NONE);
  const high = new Int32Array(count).fill(NONE);
  const parent = new Int32Array(count).fill(NONE);
  const height = new Int32Array(count);
  const held = new Int32Array(count);
  const slotOf = new Int32Array(count).fill(NONE);
  let root = NONE;
  let used = 0;
  const link = (list: Int32Array, slot: number) => list[slot] ?? NONE;
  const tall = (slot: number) => (slot === NONE ? 0 : at(height, slot));
  const measure = (slot: number) => {
    height[slot] = 1 + Math.max(tall(link(low, slot)), tall(link(high, slot)));
  };
  /** Turns `slot` down and its child on the far side up; returns that child. */
  const rotate = (slot: number, toLow: boolean): number => {
    const child = link(toLow ? high : low, slot);
    const inner = link(toLow ? low : high, child);
    if (toLow) {
      high[slot] = inner;
      low[child] = slot;
    } else {
      low[slot] = inner;
      high[child] = slot;
    }
    if (inner !== NONE) parent[inner] = slot;
    const above = link(parent, slot);
    parent[child] = above;
    parent[slot] = child;
    if (above === NONE) root = child;
    else if (link(low, above) === slot) low[above] = child;
    else high[above] = child;
    measure(slot);
    measure(child);
    return child;
  };
  /** Restores the balance from `from` up to the root. */
  const settle = (from: number) => {
    let slot = from;
    while (slot !== NONE) {
      measure(slot);
      const lean = tall(link(low, slot)) - tall(link(high, slot));
      let top = slot;
      if (lean > 1) {
        const child = link(low, slot);
        if (tall(link(low, child)) < tall(link(high, child))) rotate(child, true);
        top = rotate(slot, false);
      } else if (lean < -1) {
        const child = link(high, slot);
        if (tall(link(high, child)) < tall(link(low, child))) rotate(child, false);
        top = rotate(slot, true);
      }
      slot = link(parent, top);
    }
  };

  const insert = (segment: number) => {
    const slot = used;
    used += 1;
    held[slot] = segment;
    slotOf[segment] = slot;
    height[slot] = 1;
    if (root === NONE) {
      root = slot;
      return;
    }
    let under = root;
    for (;;) {
      const up = north(segment, at(held, under));
      const next = link(up ? high : low, under);
      if (next === NONE) {
        if (up) high[under] = slot;
        else low[under] = slot;
        parent[slot] = under;
        break;
      }
      under = next;
    }
    settle(under);
  };

  const remove = (segment: number) => {
    let slot = link(slotOf, segment);
    slotOf[segment] = NONE;
    if (link(low, slot) !== NONE && link(high, slot) !== NONE) {
      // Two children: the next segment north moves into this slot, and its old slot goes.
      let next = link(high, slot);
      while (link(low, next) !== NONE) next = link(low, next);
      const moved = at(held, next);
      held[slot] = moved;
      slotOf[moved] = slot;
      slot = next;
    }
    const child = link(low, slot) !== NONE ? link(low, slot) : link(high, slot);
    const above = link(parent, slot);
    if (child !== NONE) parent[child] = above;
    if (above === NONE) root = child;
    else if (link(low, above) === slot) low[above] = child;
    else high[above] = child;
    settle(above);
  };

  const neighbour = (segment: number, northwards: boolean): number => {
    const [near, far] = northwards ? [high, low] : [low, high];
    let slot = link(slotOf, segment);
    let next = link(near, slot);
    if (next !== NONE) {
      while (link(far, next) !== NONE) next = link(far, next);
      return at(held, next);
    }
    for (let above = link(parent, slot); above !== NONE; above = link(parent, above)) {
      if (link(far, above) === slot) return at(held, above);
      slot = above;
    }
    return NONE;
  };

  return { insert, remove, neighbour, holds: (segment) => link(slotOf, segment) !== NONE };
}

/**
 * Contacts among `segments`, each given as the index of its first vertex in `xs` and `ys`
 * (its other end is the next vertex). At most `limit` are returned. See the top of the file for
 * what the list is, and `segmentContact` for when the arithmetic is exact. A segment of no
 * length is left out.
 */
export function findSegmentContacts(
  xs: Numbers,
  ys: Numbers,
  segments: Numbers,
  limit: number,
): SegmentContact[] {
  const count = segments.length;
  const found: SegmentContact[] = [];
  if (count < 2 || limit <= 0) return found;

  // Each segment's western vertex (the southern one when it is upright), and its other one.
  const west = new Int32Array(count);
  const east = new Int32Array(count);
  const events = new Int32Array(2 * count);
  let listed = 0;
  for (let k = 0; k < count; k += 1) {
    const a = at(segments, k);
    const b = a + 1;
    const [ax, ay, bx, by] = [at(xs, a), at(ys, a), at(xs, b), at(ys, b)];
    if (ax === bx && ay === by) continue;
    const forward = before(ax, ay, bx, by);
    west[k] = forward ? a : b;
    east[k] = forward ? b : a;
    // An event is a segment's start (2k) or its end (2k + 1).
    events[listed] = 2 * k;
    events[listed + 1] = 2 * k + 1;
    listed += 2;
  }
  const vertexOf = (event: number) => at(event % 2 === 1 ? east : west, event >> 1);
  // From west to east, then south to north; at one point the ends before the starts, so that a
  // segment that ends there is gone before one that starts there is placed.
  const order = events.subarray(0, listed).sort((p, q) => {
    const [vp, vq] = [vertexOf(p), vertexOf(q)];
    return at(xs, vp) - at(xs, vq) || at(ys, vp) - at(ys, vq) || (q % 2) - (p % 2) || p - q;
  });

  /**
   * True when segment `t`, which starts at the sweep's point, lies north of `s`, which the
   * sweep line already cuts. Decided by the point; when the point is on `s`, by where `t` goes
   * from there; and when `t` goes along `s`, by their numbers: the two are then neighbours and
   * are reported as an overlap.
   */
  const north = (t: number, s: number): boolean => {
    const [sw, se] = [at(west, s), at(east, s)];
    const [sx, sy, ex, ey] = [at(xs, sw), at(ys, sw), at(xs, se), at(ys, se)];
    const start = at(west, t);
    const here = side(sx, sy, ex, ey, at(xs, start), at(ys, start));
    if (here !== 0) return here > 0;
    const end = at(east, t);
    const beyond = side(sx, sy, ex, ey, at(xs, end), at(ys, end));
    if (beyond !== 0) return beyond > 0;
    return t > s;
  };

  const cut = sweepOrder(count, north);

  /**
   * Lists the contact of two neighbours, if they have one, and returns the one of the two that
   * leaves the sweep for it (NONE when they have none): the segment touched on its middle, so
   * that a segment drawn through a junction is told once and not once for each path that ends
   * there; otherwise the later of the two.
   */
  const contact = (s: number, t: number): number => {
    const touching = segmentContact(xs, ys, at(segments, s), at(segments, t));
    if (touching === null) return NONE;
    found.push(touching);
    if (touching.kind !== 'touch') return Math.max(s, t);
    const first = at(segments, s);
    return touching.vertex === first || touching.vertex === first + 1 ? t : s;
  };

  /**
   * Takes `segment` out of the order and compares the two it stood between. When those two
   * touch, one of them goes as well, and so on.
   */
  const takeOut = (segment: number) => {
    let leaving = segment;
    while (leaving !== NONE) {
      const south = cut.neighbour(leaving, false);
      const northOf = cut.neighbour(leaving, true);
      cut.remove(leaving);
      if (south === NONE || northOf === NONE || found.length >= limit) return;
      leaving = contact(south, northOf);
    }
  };

  for (const event of order) {
    if (found.length >= limit) break;
    const segment = event >> 1;
    if (event % 2 === 1) {
      // Its end. A segment taken out for a contact is no longer in the order.
      if (cut.holds(segment)) takeOut(segment);
      continue;
    }
    cut.insert(segment);
    // Compared with its neighbour to the south, then to the north, again after each one that
    // leaves, until it has left itself or touches neither.
    while (cut.holds(segment) && found.length < limit) {
      const south = cut.neighbour(segment, false);
      const northOf = cut.neighbour(segment, true);
      let leaving = south === NONE ? NONE : contact(south, segment);
      if (leaving === NONE && northOf !== NONE && found.length < limit) {
        leaving = contact(segment, northOf);
      }
      if (leaving === NONE) break;
      takeOut(leaving);
    }
  }
  return found;
}
