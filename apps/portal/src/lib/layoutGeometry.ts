/**
 * Box arithmetic of the layout editor (docs/portal-v2/layout-canvas-editor-plan.md, sections 5
 * and 6.2). Pure functions in whole basis points (bp) of each screen's content area: 10 000 is
 * its whole width or height and 1 % is 100 bp. The API stays the authority.
 */
import { ABSOLUTE, LAYOUT_UNITS, rectsOverlap, type LayoutBox } from '@tinnox/contracts';
import { parseStepperValue } from './stepper.ts';

export type Side = 'left' | 'top' | 'right' | 'bottom';

/** In bp, on each axis. */
export interface PerAxis {
  readonly x: number;
  readonly y: number;
}

/** A content area in pixels, and what to call it in a hint ("Landscape 1920 × 1080"). */
export interface NamedArea {
  readonly label: string;
  readonly area: { readonly width: number; readonly height: number };
}

/** The smallest side a gesture leaves: 1 %. */
export const MIN_SIDE = 100;

/** 8500 gives "85", 3333 gives "33.33", 50 gives "0.5". */
export function percentText(units: number): string {
  return String(units / 100);
}

/** "85%": `part` of `whole`, for a stylesheet. */
export function cssPercent(part: number, whole: number): string {
  return `${String((part / whole) * 100)}%`;
}

/** "33.33" gives 3333; null unless 0 to 100 with at most two decimals. */
export function unitsFromPercentText(text: string): number | null {
  const value = parseStepperValue(text);
  const decimals = text.trim().split('.')[1] ?? '';
  if (value === null || decimals.length > 2 || value < 0 || value > 100) return null;
  // `+ 0` turns "-0" into 0.
  return Math.round(value * 100) + 0;
}

/** The box between four edges; null when Right is not after Left or Bottom not after Top. */
export function boxOfEdges(
  left: number,
  top: number,
  right: number,
  bottom: number,
): LayoutBox | null {
  return right > left && bottom > top
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : null;
}

/**
 * The least size on each axis (section 5.5): every area must give a zone 16 px or more, and
 * never under 1 %. `by` names the area that sets each floor ('' with no area).
 */
export function leastSize(areas: readonly NamedArea[]): {
  readonly min: PerAxis;
  readonly by: { readonly x: string; readonly y: string };
} {
  const floorOn = (side: 'width' | 'height') => {
    let min = MIN_SIDE;
    let by = '';
    for (const { label, area } of areas) {
      const floor = Math.max(
        MIN_SIDE,
        Math.ceil((ABSOLUTE.minCanvasSidePx * LAYOUT_UNITS) / area[side]),
      );
      if (floor > min) [min, by] = [floor, label];
    }
    return { min, by };
  };
  const x = floorOn('width');
  const y = floorOn('height');
  return { min: { x: x.min, y: y.min }, by: { x: x.by, y: y.by } };
}

/**
 * What sets the least size the box sits at: "Lobby", both names where the axes differ, or '' for
 * the 1 % of every layout; null when it sits at none.
 */
export function atLeastSize(
  box: LayoutBox,
  { min, by }: ReturnType<typeof leastSize>,
): string | null {
  const names = [...(box.width === min.x ? [by.x] : []), ...(box.height === min.y ? [by.y] : [])];
  return names.length === 0
    ? null
    : [...new Set(names.filter((name) => name !== ''))].join(' and ');
}

/**
 * The least size to name under the canvas, and what sets it (`atLeastSize`): the selected zone's, or
 * else that of the first other zone that sits at one; null when none does.
 */
export function leastSizeHeld(
  boxes: readonly (LayoutBox | null)[],
  selected: number,
  least: ReturnType<typeof leastSize>,
): { readonly index: number; readonly by: string } | null {
  for (const index of [selected, ...boxes.keys()]) {
    const box = boxes[index] ?? null;
    const by = box === null ? null : atLeastSize(box, least);
    if (by !== null) return { index, by };
  }
  return null;
}

/** The box halved into two columns or two rows (the first takes the smaller half); null when a half would be under `min`. */
export function splitBox(
  box: LayoutBox,
  into: 'columns' | 'rows',
  min: PerAxis,
): readonly [LayoutBox, LayoutBox] | null {
  if (into === 'columns') {
    const first = Math.floor(box.width / 2);
    if (first < min.x) return null;
    return [
      { ...box, width: first },
      { ...box, x: box.x + first, width: box.width - first },
    ];
  }
  const first = Math.floor(box.height / 2);
  if (first < min.y) return null;
  return [
    { ...box, height: first },
    { ...box, y: box.y + first, height: box.height - first },
  ];
}

const ALL_SIDES = ['left', 'top', 'right', 'bottom'] as const;
const AXIS: Record<Side, 'x' | 'y'> = { left: 'x', right: 'x', top: 'y', bottom: 'y' };
const OPPOSITE: Record<Side, Side> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
const SIDES = { x: ['left', 'right'], y: ['top', 'bottom'] } as const;

const right = (box: LayoutBox) => box.x + box.width;
const bottom = (box: LayoutBox) => box.y + box.height;

/** Right and bottom edges face forward: their zone lies before the line. */
const forward = (side: Side) => side === 'right' || side === 'bottom';

export function edgeOf(box: LayoutBox, side: Side): number {
  switch (side) {
    case 'left':
      return box.x;
    case 'top':
      return box.y;
    case 'right':
      return right(box);
    case 'bottom':
      return bottom(box);
  }
}

/** The box with one edge moved and the opposite edge kept. */
function withEdgeAt(box: LayoutBox, side: Side, at: number): LayoutBox {
  switch (side) {
    case 'left':
      return { ...box, x: at, width: right(box) - at };
    case 'top':
      return { ...box, y: at, height: bottom(box) - at };
    case 'right':
      return { ...box, width: at - box.x };
    case 'bottom':
      return { ...box, height: at - box.y };
  }
}

/** The span an edge covers on the other axis. */
function spanOf(box: LayoutBox, side: Side): readonly [number, number] {
  return AXIS[side] === 'x' ? [box.y, bottom(box)] : [box.x, right(box)];
}

const spansOverlap = (a: readonly [number, number], b: readonly [number, number]) =>
  a[0] < b[1] && b[0] < a[1];

/** A zone on side `side` of `gone`, grown across it. */
const grownOver = (box: LayoutBox, gone: LayoutBox, side: Side) =>
  withEdgeAt(box, OPPOSITE[side], edgeOf(gone, OPPOSITE[side]));

/**
 * The first side (left, top, right, bottom) of zone `index` that other zones cover exactly:
 * their facing edges lie on that side's line, inside its span, and together cover the span with
 * no gap. With four zones or fewer every full tiling has one (a pinwheel needs five). A side is
 * skipped when a zone grown across it would overlap one it does not overlap yet.
 */
export function mergeTargets(
  boxes: readonly LayoutBox[],
  index: number,
): { readonly side: Side; readonly zones: readonly number[] } | null {
  const gone = boxes[index];
  if (gone === undefined) return null;
  const over = boxes.filter((box, at) => at !== index && rectsOverlap(box, gone));
  for (const side of ALL_SIDES) {
    const [start, end] = spanOf(gone, side);
    const zones = boxes
      .map((box, at) => ({ box, at, face: edgeOf(box, OPPOSITE[side]), span: spanOf(box, side) }))
      .filter(
        ({ at, face, span }) =>
          at !== index && face === edgeOf(gone, side) && span[0] >= start && span[1] <= end,
      )
      .sort((a, b) => a.span[0] - b.span[0]);
    let reached = start;
    for (const { span } of zones) {
      // Typed zones may overlap along the side, so the next one may start before `reached`.
      if (span[0] > reached) break;
      reached = Math.max(reached, span[1]);
    }
    const clear = zones.every(({ box }) =>
      over.every((o) => rectsOverlap(box, o) || !rectsOverlap(grownOver(box, gone, side), o)),
    );
    if (zones.length > 0 && reached === end && clear) {
      return { side, zones: zones.map(({ at }) => at) };
    }
  }
  return null;
}

/** The boxes after removing zone `index`: the zones of `mergeTargets` grown across it, or a gap. */
export function merged(boxes: readonly LayoutBox[], index: number): readonly LayoutBox[] {
  const gone = boxes[index];
  const targets = mergeTargets(boxes, index);
  const grown = (box: LayoutBox, at: number) =>
    gone !== undefined && targets?.zones.includes(at) ? grownOver(box, gone, targets.side) : box;
  return boxes.flatMap((box, at) => (at === index ? [] : [grown(box, at)]));
}

/** For each zone that overlaps an earlier one, the first such zone, as `checkLayoutZones` reports it. Unreadable zones are skipped. */
export function overlapsOf(boxes: readonly (LayoutBox | null)[]): ReadonlyMap<number, number> {
  const found = new Map<number, number>();
  boxes.forEach((box, n) => {
    if (box === null) return;
    const earlier = boxes
      .slice(0, n)
      .findIndex((other) => other !== null && rectsOverlap(other, box));
    if (earlier !== -1) found.set(n, earlier);
  });
  return found;
}

// The canvas (plan sections 4.4, 4.5, 4.13, 5.2 to 5.5).

/** What a press drags: the zone's body, or the handle on an edge or a corner. */
export type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** An edge of one zone. */
export interface ZoneEdge {
  readonly index: number;
  readonly side: Side;
}

/** A content box on screen, in CSS px. */
interface ContentSize {
  readonly width: number;
  readonly height: number;
}

/** Drags round to whole per cent. */
export const GRID = 100;
/** The hit box of a corner handle, and of an edge's across the edge, in CSS px. */
export const HANDLE_HIT_PX = 24;
/**
 * Under this many CSS px across an axis, a zone shows one handle on it and no corner, and a
 * content area shows none on it.
 */
const HANDLE_ROOM_PX = 48;
const SNAP_PX = 8;
const SNAP_MAX = 200;

const COMPASS: Record<'n' | 's' | 'e' | 'w', Side> = {
  n: 'top',
  s: 'bottom',
  e: 'right',
  w: 'left',
};
/** Edges before corners, so a corner's hit box is drawn above an edge's. */
const HANDLES = ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se'] as const;

/**
 * How far edge `side` of zone `index` can move outward before it meets the border or the facing
 * edge of a zone that `blocks` (section 5.4). A zone that already overlaps it is no obstacle.
 */
function room(
  boxes: readonly LayoutBox[],
  index: number,
  side: Side,
  blocks: (other: number) => boolean = () => true,
): number {
  const box = boxes[index];
  if (box === undefined) return 0;
  const at = edgeOf(box, side);
  const ahead = forward(side);
  let limit = ahead ? LAYOUT_UNITS : 0;
  boxes.forEach((other, k) => {
    if (k === index || !blocks(k) || rectsOverlap(box, other)) return;
    if (!spansOverlap(spanOf(box, side), spanOf(other, side))) return;
    const face = edgeOf(other, OPPOSITE[side]);
    if (ahead && face >= at) limit = Math.min(limit, face);
    if (!ahead && face <= at) limit = Math.max(limit, face);
  });
  return Math.abs(limit - at);
}

/** The target within `tolerance` of `at` that is nearest to it, or null. */
function nearestTarget(at: number, targets: readonly number[], tolerance: number): number | null {
  let best: number | null = null;
  for (const target of targets) {
    if (Math.abs(target - at) > tolerance) continue;
    if (best === null || Math.abs(target - at) < Math.abs(best - at)) best = target;
  }
  return best;
}

/** The border and the edges on `axis` of every zone edge `still` keeps (section 4.13). */
function targetsOn(
  boxes: readonly LayoutBox[],
  axis: 'x' | 'y',
  still: (edge: ZoneEdge) => boolean,
): readonly number[] {
  return [
    0,
    LAYOUT_UNITS,
    ...boxes.flatMap((box, index) =>
      SIDES[axis].filter((side) => still({ index, side })).map((side) => edgeOf(box, side)),
    ),
  ];
}

/** An offset in px (a pointer's in CSS px, or an edge typed) as bp of a content side `sidePx` px long (section 5.2). */
export function unitsFromPixels(px: number, sidePx: number): number {
  // `+ 0` turns "-0" into 0.
  return sidePx > 0 ? Math.round((px * LAYOUT_UNITS) / sidePx) + 0 : 0;
}

/** The pixel an edge at `units` falls on across a side of `sidePx` px, rounded as a push rounds it (`zoneRect`). */
export function pixelsOf(units: number, sidePx: number): number {
  return Math.round((units * sidePx) / LAYOUT_UNITS);
}

/** min(8 px, 200 bp) on each axis, for a content box of this size in CSS px. */
export function snapTolerance(content: ContentSize): PerAxis {
  const of = (side: number) =>
    side > 0 ? Math.min(SNAP_MAX, Math.floor((SNAP_PX * LAYOUT_UNITS) / side)) : SNAP_MAX;
  return { x: of(content.width), y: of(content.height) };
}

/** True when the zone has room on at least one side (5.4). */
export function canMove(boxes: readonly LayoutBox[], index: number): boolean {
  if (boxes[index] === undefined) return false;
  return ALL_SIDES.some((side) => room(boxes, index, side) > 0);
}

/**
 * The handles drawn on zone `index` (4.5): on edges strictly inside the content area only; a
 * zone under 48 px across an axis keeps one, the top or left when it is inside (on one under 24 px,
 * which is grabbed from outside, when a hit box has room there); a content area
 * under 48 px across an axis has none on it. A corner shows where both its edges do, on a zone of
 * 48 px or more both ways: on a thinner one it would cover them. A zone under 24 px both ways has
 * the corner of its two edges only, since their hit boxes would lie on each other.
 */
export function handlesOf(
  boxes: readonly LayoutBox[],
  index: number,
  content: ContentSize,
): readonly Exclude<Handle, 'move'>[] {
  const box = boxes[index];
  if (box === undefined) return [];
  const thin = (side: number, contentPx: number, under = HANDLE_ROOM_PX) =>
    (side * contentPx) / LAYOUT_UNITS < under;
  const onAxis = (start: number, side: number, contentPx: number): readonly [boolean, boolean] => {
    if (contentPx < HANDLE_ROOM_PX) return [false, false];
    const first = start > 0;
    const second = start + side < LAYOUT_UNITS;
    if (!thin(side, contentPx)) return [first, second];
    const px = (units: number) => (units * contentPx) / LAYOUT_UNITS;
    const before = first && (!second || px(side) >= HANDLE_HIT_PX || px(start) >= HANDLE_HIT_PX);
    return [before, !before && second];
  };
  const [w, e] = onAxis(box.x, box.width, content.width);
  const [n, s] = onAxis(box.y, box.height, content.height);
  const shown = { n, s, e, w };
  const corners = !thin(box.width, content.width) && !thin(box.height, content.height);
  const handles = HANDLES.filter((handle) =>
    [...handle].every((c) => shown[c as keyof typeof shown]),
  );
  const corner = handles.filter((handle) => handle.length === 2);
  const tiny =
    thin(box.width, content.width, HANDLE_HIT_PX) &&
    thin(box.height, content.height, HANDLE_HIT_PX);
  if (tiny && corner.length > 0) return corner;
  return corners ? handles : handles.filter((handle) => handle.length === 1);
}

/**
 * The hit box of a handle, in CSS px from the content box's top left, moved inside the content box
 * so the frame clips none of it (4.5): 24 × 24 px for a corner; for an edge 24 px across and its
 * whole length, clear of the corners in `shown` and never under 24 px. A handle of a `movable`
 * zone under 24 px across it has its box `outside` the zone, so that a press on the zone moves it;
 * the room beyond the edge cuts that box down, as a side of the content box under 24 px does any.
 */
export function handleHitBox(
  box: LayoutBox,
  handle: Exclude<Handle, 'move'>,
  content: ContentSize,
  shown: readonly Handle[],
  movable: boolean,
): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly outside?: true;
} {
  const place = (from: number, to: number, contentPx: number) => {
    const size = Math.min(Math.max(to - from, HANDLE_HIT_PX), contentPx);
    return { at: Math.min(Math.max((from + to - size) / 2, 0), contentPx - size), size };
  };
  const outside =
    movable &&
    [...handle].every(
      (c) =>
        (c === 'n' || c === 's' ? box.height * content.height : box.width * content.width) /
          LAYOUT_UNITS <
        HANDLE_HIT_PX,
    );
  /** Along one axis, whose ends the letters `low` and `high` name. */
  const along = (low: string, high: string, start: number, side: number, contentPx: number) => {
    const from = (start * contentPx) / LAYOUT_UNITS;
    const to = ((start + side) * contentPx) / LAYOUT_UNITS;
    if (outside && handle.includes(low)) {
      const size = Math.min(HANDLE_HIT_PX, from);
      return { at: from - size, size };
    }
    if (outside && handle.includes(high)) {
      return { at: to, size: Math.min(HANDLE_HIT_PX, contentPx - to) };
    }
    if (handle.includes(low)) return place(from, from, contentPx);
    if (handle.includes(high)) return place(to, to, contentPx);
    const corner = (end: string) =>
      shown.some((other) => other.length === 2 && other.includes(handle) && other.includes(end));
    const first = place(from, from, contentPx);
    return place(
      corner(low) ? first.at + first.size : from,
      corner(high) ? place(to, to, contentPx).at : to,
      contentPx,
    );
  };
  const x = along('w', 'e', box.x, box.width, content.width);
  const y = along('n', 's', box.y, box.height, content.height);
  return { x: x.at, y: y.at, width: x.size, height: y.size, ...(outside && { outside }) };
}

/**
 * The handles drawn on zone `index` (`handlesOf`), each with its hit box. With a `coarse` pointer
 * a finger drags handles only, so nothing needs to be kept free on the zone for it.
 */
export function handleHitBoxes(
  boxes: readonly LayoutBox[],
  index: number,
  content: ContentSize,
  coarse: boolean,
): readonly {
  readonly handle: Exclude<Handle, 'move'>;
  readonly hit: ReturnType<typeof handleHitBox>;
}[] {
  const box = boxes[index];
  if (box === undefined) return [];
  const handles = handlesOf(boxes, index, content);
  const movable = !coarse && canMove(boxes, index);
  return handles.map((handle) => ({
    handle,
    hit: handleHitBox(box, handle, content, handles, movable),
  }));
}

/**
 * The edges that move with edge `side` of zone `index` (4.5): every edge within `tolerance` of
 * its line (on it included) whose span overlaps a joined edge's span by more than 0 bp, gathered
 * until nothing joins. Spans that meet at a point do not join, but for a drag of a corner: `corner`
 * is where it lies along the line, and an edge on the line that ends exactly there joins too, so
 * the full lines through it move and no hole opens where four zones meet. A zone joins by one
 * edge at most; the dragged edge comes first.
 */
export function joinedEdges(
  boxes: readonly LayoutBox[],
  index: number,
  side: Side,
  tolerance: PerAxis,
  corner: number | null = null,
): readonly ZoneEdge[] {
  const box = boxes[index];
  if (box === undefined) return [];
  const axis = AXIS[side];
  const line = edgeOf(box, side);
  const [first, second] = SIDES[axis];
  const away = (zone: LayoutBox, edge: Side) => Math.abs(edgeOf(zone, edge) - line);
  /** The nearer edge, or the facing one where the dragged zone was typed over this one. */
  const joinsBy = (zone: LayoutBox): Side => {
    const facing = OPPOSITE[side];
    const under =
      rectsOverlap(box, zone) && edgeOf(zone, first) < line && line < edgeOf(zone, second);
    if (under && away(zone, facing) <= tolerance[axis]) return facing;
    return away(zone, second) < away(zone, first) ? second : first;
  };
  const near = boxes.flatMap((other, k) => {
    const edge: ZoneEdge = { index: k, side: joinsBy(other) };
    if (k === index || away(other, edge.side) > tolerance[axis]) return [];
    const span = spanOf(other, edge.side);
    const at = edgeOf(other, edge.side);
    const [from, to] = [Math.min(at, line), Math.max(at, line)];
    const gap =
      axis === 'x'
        ? { x: from, y: span[0], width: to - from, height: span[1] - span[0] }
        : { x: span[0], y: from, width: span[1] - span[0], height: to - from };
    // A zone in the gap is in the way unless it leaves the gap once its own edge is on the line,
    // or already overlaps this zone (5.4). One wholly in the gap, a strip thinner than the
    // tolerance, always is.
    const inTheWay = (zone: LayoutBox) =>
      rectsOverlap(zone, gap) &&
      rectsOverlap(withEdgeAt(zone, joinsBy(zone), line), gap) &&
      (!rectsOverlap(zone, other) || (edgeOf(zone, first) >= from && edgeOf(zone, second) <= to));
    return boxes.some(inTheWay) ? [] : [{ edge, span }];
  });
  /** An edge off the line that leaves no hole: neither on the border nor on a zone that stays. */
  const leaves = ({ edge, span }: (typeof near)[number]) => {
    const at = edgeOf(boxes[edge.index] ?? box, edge.side);
    const facing = OPPOSITE[edge.side];
    return (
      at === line ||
      (at > 0 &&
        at < LAYOUT_UNITS &&
        boxes.every(
          (zone, k) =>
            edgeOf(zone, facing) !== at ||
            !spansOverlap(spanOf(zone, facing), span) ||
            near.some((other) => other.edge.index === k && other.edge.side === facing),
        ))
    );
  };
  const joined = [
    { edge: { index, side }, span: spanOf(box, side) },
    ...near.filter(
      (candidate) =>
        corner !== null &&
        candidate.span.some(
          (end) => Math.abs(end - corner) <= tolerance[axis === 'x' ? 'y' : 'x'],
        ) &&
        leaves(candidate),
    ),
  ];
  for (let grew = true; grew;) {
    grew = false;
    for (const candidate of near) {
      if (joined.includes(candidate)) continue;
      if (joined.some((j) => spansOverlap(j.span, candidate.span))) {
        joined.push(candidate);
        grew = true;
      }
    }
  }
  return joined.map(({ edge }) => edge);
}

/**
 * Where the border and the least sizes let the line of `joined` go (5.4); a stored zone already
 * smaller keeps its size as its floor.
 */
function sizeRange(
  boxes: readonly LayoutBox[],
  joined: readonly ZoneEdge[],
  min: PerAxis,
): readonly [number, number] {
  let lo = 0;
  let hi = LAYOUT_UNITS;
  for (const { index, side } of joined) {
    const box = boxes[index];
    if (box === undefined) continue;
    const axis = AXIS[side];
    const floor = Math.min(min[axis], axis === 'x' ? box.width : box.height);
    if (forward(side)) lo = Math.max(lo, edgeOf(box, OPPOSITE[side]) + floor);
    else hi = Math.min(hi, edgeOf(box, OPPOSITE[side]) - floor);
  }
  return [lo, hi];
}

/**
 * The boxes with every joined edge on one line at `target`, clamped (5.4): the line stays in its
 * `sizeRange`, and no zone on it grows into a zone not on it. The same boxes when no position
 * meets them all.
 */
function lineMoved(
  boxes: readonly LayoutBox[],
  joined: readonly ZoneEdge[],
  target: number,
  min: PerAxis,
  nudgeRange?: readonly [number, number],
): readonly LayoutBox[] {
  const moves = (index: number, side: Side) =>
    joined.some((edge) => edge.index === index && edge.side === side);
  let [lo, hi] = sizeRange(boxes, joined, min);
  for (const { index, side } of joined) {
    const box = boxes[index];
    if (box === undefined) continue;
    // A zone whose facing edge moves with the line gets out of the way.
    const reach = room(boxes, index, side, (other) => !moves(other, OPPOSITE[side]));
    if (forward(side)) hi = Math.min(hi, edgeOf(box, side) + reach);
    else lo = Math.max(lo, edgeOf(box, side) - reach);
  }
  // At the start, a nearby joined edge can put every legal position behind the press.
  // After the line moves, its current position is already in range.
  if (nudgeRange !== undefined) {
    lo = Math.max(lo, nudgeRange[0]);
    hi = Math.min(hi, nudgeRange[1]);
  }
  if (lo > hi) return boxes;
  const at = Math.min(Math.max(target, lo), hi);
  return boxes.map((box, index) => {
    const edge = joined.find((j) => j.index === index);
    return edge === undefined ? box : withEdgeAt(box, edge.side, at);
  });
}

/** The zone shifted by `want` bp on one axis, stopped at the border and at other zones. */
function shifted(
  boxes: readonly LayoutBox[],
  index: number,
  axis: 'x' | 'y',
  want: number,
): readonly LayoutBox[] {
  const box = boxes[index];
  if (box === undefined) return boxes;
  const [back, ahead] = SIDES[axis];
  const by = Math.min(Math.max(want, -room(boxes, index, back)), room(boxes, index, ahead));
  return boxes.with(index, axis === 'x' ? { ...box, x: box.x + by } : { ...box, y: box.y + by });
}

/** The nearer of the two clamp orders to the snapped target; the first on a tie. */
function nearer(
  results: readonly (readonly LayoutBox[])[],
  distance: (boxes: readonly LayoutBox[]) => number,
): readonly LayoutBox[] {
  return results.reduce((best, next) => (distance(next) < distance(best) ? next : best));
}

/**
 * A move (5.3, 5.4): one offset per axis for both edges, so the size never changes. On each axis
 * the nearer of the two edges' snaps wins, else the left or top edge rounds to the grid. Then x
 * and y are clamped in both orders and the result nearer the snapped offset is kept.
 */
function moved(
  start: readonly LayoutBox[],
  index: number,
  box: LayoutBox,
  dx: number,
  dy: number,
  { tolerance, grid = GRID, along }: DragOptions,
): readonly LayoutBox[] {
  const offset = (axis: 'x' | 'y', d: number) => {
    if (along !== undefined && axis !== along) return 0;
    const targets = targetsOn(start, axis, (edge) => edge.index !== index);
    const corrections = SIDES[axis].flatMap((side) => {
      const at = edgeOf(box, side) + d;
      const target = nearestTarget(at, targets, tolerance[axis]);
      return target === null ? [] : [target - at];
    });
    const lead = edgeOf(box, SIDES[axis][0]) + d;
    const correction =
      corrections.length === 0
        ? Math.round(lead / grid) * grid - lead
        : corrections.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
    return d + correction;
  };
  const want = { x: offset('x', dx), y: offset('y', dy) };
  const xFirst = shifted(shifted(start, index, 'x', want.x), index, 'y', want.y);
  const yFirst = shifted(shifted(start, index, 'y', want.y), index, 'x', want.x);
  return nearer([xFirst, yFirst], (boxes) => {
    const at = boxes[index] ?? box;
    return Math.abs(at.x - box.x - want.x) + Math.abs(at.y - box.y - want.y);
  });
}

interface DragOptions {
  readonly tolerance: PerAxis;
  readonly min: PerAxis;
  /** What a line rounds to with no target in reach; `GRID` when left out. */
  readonly grid?: number;
  /** The one axis that moves: the other neither moves nor snaps. Both when left out. */
  readonly along?: 'x' | 'y';
  /** A press can move the line only from its current position towards the pressed arrow. */
  readonly nudgeRange?: readonly [number, number];
}

/**
 * All boxes after a drag of (dx, dy) bp from `start` (5.3, 5.4). Every result is computed from
 * `start`, never step by step, so rounding does not drift. A resize moves the dragged edge and
 * its joined edges as one line: snapped to a target within the tolerance, else to the grid, then
 * clamped. A corner moves two lines, each with the edges that end at the corner, clamped in both
 * orders like a move. Nothing is pushed.
 */
export function dragged(
  start: readonly LayoutBox[],
  index: number,
  handle: Handle,
  dx: number,
  dy: number,
  options: DragOptions,
): readonly LayoutBox[] {
  const { grid = GRID, along, nudgeRange } = options;
  const box = start[index];
  if (box === undefined) return start;
  if (handle === 'move') return moved(start, index, box, dx, dy, options);
  const sides = sidesOf(handle);
  const moving = sides.filter((side) => along === undefined || AXIS[side] === along);
  const lines = moving.map((side) => {
    const axis = AXIS[side];
    const other = sides.find((each) => each !== side);
    const corner = other === undefined ? null : edgeOf(box, other);
    let joined = joinedEdges(start, index, side, options.tolerance, corner);
    let [lo, hi] = sizeRange(start, joined, options.min);
    if (lo > hi) {
      // Edges only near the line leave it no lawful position: move those on it alone.
      joined = joinedEdges(start, index, side, { x: 0, y: 0 }, corner);
      [lo, hi] = sizeRange(start, joined, options.min);
    }
    // A target past a least size, such as a joined zone's far edge, would only land the line on
    // that least size. One behind a zone stays: a corner's other line may open the way to it.
    const targets = targetsOn(
      start,
      axis,
      (edge) =>
        edge.index !== index && !joined.some((j) => j.index === edge.index && j.side === edge.side),
    ).filter((at) => at >= lo && at <= hi);
    const at = edgeOf(box, side) + (axis === 'x' ? dx : dy);
    const target =
      nearestTarget(at, targets, options.tolerance[axis]) ?? Math.round(at / grid) * grid;
    return { side, joined, target };
  });
  const orders = lines.length === 1 ? [lines] : [lines, [...lines].reverse()];
  return nearer(
    orders.map((order) =>
      order.reduce<readonly LayoutBox[]>(
        (boxes, line) => lineMoved(boxes, line.joined, line.target, options.min, nudgeRange),
        start,
      ),
    ),
    (boxes) =>
      lines.reduce(
        (sum, line) => sum + Math.abs(edgeOf(boxes[index] ?? box, line.side) - line.target),
        0,
      ),
  );
}

// The arrow keys on the canvas (4.20).

/** What the arrow keys move: what a drag of `handle` of zone `index` would. */
export interface Aim {
  readonly index: number;
  readonly handle: Handle;
  /** For a zone reached by its grip for one axis: that axis. */
  readonly axis?: 'x' | 'y';
}

/** What a keyboard reaches on the canvas: an edge of a zone, or the zone itself along one axis. */
export interface Grip {
  readonly index: number;
  readonly part: Side | 'x' | 'y';
}

/** Half a pixel of `area`: edges nearer than that touch, on this screen. */
function halfPixel({ width, height }: ContentSize): PerAxis {
  return {
    x: Math.floor(LAYOUT_UNITS / width / 2),
    y: Math.floor(LAYOUT_UNITS / height / 2),
  };
}

/** The zone can move on `axis` by more than the hairline typing leaves (33.33 beside 33.34). */
function hasRoom(
  boxes: readonly LayoutBox[],
  index: number,
  axis: 'x' | 'y',
  area: ContentSize,
): boolean {
  const [back, ahead] = SIDES[axis];
  return room(boxes, index, back) + room(boxes, index, ahead) > halfPixel(area)[axis];
}

/** The edges of a zone that lie strictly inside the content area, on `axis`. */
const innerSides = (box: LayoutBox, axis: 'x' | 'y') =>
  SIDES[axis].filter((side) => edgeOf(box, side) > 0 && edgeOf(box, side) < LAYOUT_UNITS);

/** The handle that drags the edge `side`. */
export const handleOf = (side: Side): Handle =>
  side === 'top' ? 'n' : side === 'bottom' ? 's' : side === 'left' ? 'w' : 'e';

/** The edges `handle` drags; none for a move. */
const sidesOf = (handle: Handle): readonly Side[] =>
  handle === 'move' ? [] : [...handle].map((c) => COMPASS[c as keyof typeof COMPASS]);

/**
 * What the arrow keys move after a press at `at` (in bp) on zone `index`: the zone where it has
 * room, else its inner edge on each axis, of two the nearer to the press. Null when it has none.
 */
export function aimAt(
  boxes: readonly LayoutBox[],
  index: number,
  at: PerAxis,
  area: ContentSize,
): Handle | null {
  const box = boxes[index];
  if (box === undefined) return null;
  if (hasRoom(boxes, index, 'x', area) || hasRoom(boxes, index, 'y', area)) return 'move';
  const nearest = (axis: 'x' | 'y') => {
    const away = (side: Side) => Math.abs(edgeOf(box, side) - at[axis]);
    const [first, second] = innerSides(box, axis);
    return second !== undefined && first !== undefined && away(second) < away(first)
      ? second
      : first;
  };
  const sides = [nearest('y'), nearest('x')].flatMap((side) => (side === undefined ? [] : [side]));
  return HANDLES.find((handle) => handle === sides.map(handleOf).join('')) ?? null;
}

/**
 * The boxes after one press of an arrow key: what a drag of the aim would do, one pixel of `area`
 * (`px`, or as many) further than `now` on `axis`, and 1 bp or more. The new line is worked out
 * from its pixel, never added up, so presses do not drift; one pixel more only where an edge half a
 * pixel away would hold it. `start` is where these presses began: the edges joined there move, a
 * zone smaller than `min` there may be that small again, a zone met on the way is not taken along,
 * and back on its pixel `start` itself comes back.
 */
export function nudged(
  start: readonly LayoutBox[],
  now: readonly LayoutBox[],
  { index, handle }: Aim,
  axis: 'x' | 'y',
  px: number,
  { area, min }: { readonly area: ContentSize; readonly min: PerAxis },
): readonly LayoutBox[] {
  const side = handle === 'move' ? SIDES[axis][0] : sidesOf(handle).find((s) => AXIS[s] === axis);
  const [from, held] = [start[index], now[index]];
  if (side === undefined || from === undefined || held === undefined) return now;
  const sidePx = axis === 'x' ? area.width : area.height;
  const [began, at] = [edgeOf(from, side), edgeOf(held, side)];
  const after = (pixels: number) => {
    const next = unitsFromPixels(pixelsOf(at, sidePx) + pixels, sidePx);
    const target = pixels > 0 ? Math.max(next, at + 1) : Math.min(next, at - 1);
    if (pixelsOf(target, sidePx) === pixelsOf(began, sidePx)) return start;
    const by = target - began;
    return dragged(start, index, handle, axis === 'x' ? by : 0, axis === 'y' ? by : 0, {
      tolerance: halfPixel(area),
      min,
      grid: 1,
      along: axis,
      nudgeRange: pixels > 0 ? [at, LAYOUT_UNITS] : [0, at],
    });
  };
  const boxes = after(px);
  const box = boxes[index];
  return box !== undefined && edgeOf(box, side) === at ? after(px + Math.sign(px)) : boxes;
}

/**
 * The boxes with edge `side` of zone `index` at exactly `to`, where it was typed (4.6), and the
 * edges that touched it in `start` taken along: what a drag of it there leaves, but for the
 * snapping, which a typed value never does. `zones` are those of the edges taken along. Null when
 * none touched it, when it lay on the border, where nothing is dragged, and when the line cannot
 * stop there.
 */
export function takenAlong(
  start: readonly LayoutBox[],
  index: number,
  side: Side,
  to: number,
  { area, min }: { readonly area: ContentSize; readonly min: PerAxis },
): { readonly boxes: readonly LayoutBox[]; readonly zones: readonly number[] } | null {
  const box = start[index];
  if (box === undefined || edgeOf(box, side) === to) return null;
  if (!innerSides(box, AXIS[side]).includes(side)) return null;
  const joined = joinedEdges(start, index, side, halfPixel(area));
  const boxes = lineMoved(start, joined, to, min);
  if (joined.length < 2 || edgeOf(boxes[index] ?? box, side) !== to) return null;
  const zones = joined.map((edge) => edge.index).filter((at) => at !== index);
  return { boxes, zones: zones.sort((a, b) => a - b) };
}

/** The arrow keys on `axis` can move what is aimed at: a zone goes both ways, an edge one. */
export const movesOn = ({ handle }: Aim, axis: 'x' | 'y'): boolean =>
  handle === 'move' || sidesOf(handle).some((side) => AXIS[side] === axis);

/** A press or a grip could aim so at these boxes: a zone with room, or edges inside the content area. */
export function canAim(boxes: readonly LayoutBox[], aim: Aim, area: ContentSize): boolean {
  const { index, handle } = aim;
  const box = boxes[index];
  if (box === undefined) return false;
  if (handle === 'move') return (['x', 'y'] as const).some((a) => hasRoom(boxes, index, a, area));
  return sidesOf(handle).every((side) => innerSides(box, AXIS[side]).includes(side));
}

/**
 * The grips of the canvas: both axes of a zone with room on them, and one grip for each line, an
 * inner edge with the edges that touch it. They come by zone, a line at its first edge, so their
 * order holds while the focus goes from one to the next. A line is given by its first edge or by
 * the edge of `aim`, which keeps its grip also on the border or where two lines meet, as a zone
 * aimed at by its grip does without room.
 */
export function gripsOf(
  boxes: readonly LayoutBox[],
  aim: Aim | null,
  area: ContentSize,
): readonly Grip[] {
  const aimed = ({ index, side }: ZoneEdge) =>
    aim?.index === index && sidesOf(aim.handle).includes(side);
  const same = (a: ZoneEdge, b: ZoneEdge) => a.index === b.index && a.side === b.side;
  const edges = boxes.flatMap((box, index) =>
    ALL_SIDES.filter(
      (side) => aimed({ index, side }) || innerSides(box, AXIS[side]).includes(side),
    ).map((side) => ({
      index,
      side,
      line: joinedEdges(boxes, index, side, halfPixel(area)),
    })),
  );
  const lines: (typeof edges)[] = [];
  for (const edge of edges) {
    const known = lines.find((line) =>
      line.some(
        (other) =>
          other.line.some((one) => same(one, edge)) || edge.line.some((one) => same(one, other)),
      ),
    );
    if (known === undefined) lines.push([edge]);
    else known.push(edge);
  }
  return boxes.flatMap((_box, index) => [
    ...(['x', 'y'] as const)
      .filter(
        (axis) => hasRoom(boxes, index, axis, area) || (aim?.index === index && aim.axis === axis),
      )
      .map((part) => ({ index, part })),
    ...lines
      .filter(([first]) => first?.index === index)
      .map((line) => line.find(aimed) ?? line[0])
      .flatMap((edge) => (edge === undefined ? [] : [{ index: edge.index, part: edge.side }])),
  ]);
}

/**
 * Zone `index` grown on `axis` (4.7): each edge moved outward until it meets a neighbour or the
 * border, by `room`, so a zone it already overlaps is no obstacle and it overlaps no other zone.
 * Growing only, so no least size applies. Null when nothing would change.
 */
export function fillBox(
  boxes: readonly LayoutBox[],
  index: number,
  axis: 'x' | 'y',
): LayoutBox | null {
  const box = boxes[index];
  if (box === undefined) return null;
  const [back, ahead] = SIDES[axis];
  const less = room(boxes, index, back);
  const more = room(boxes, index, ahead);
  if (less === 0 && more === 0) return null;
  return axis === 'x'
    ? { ...box, x: box.x - less, width: box.width + less + more }
    : { ...box, y: box.y - less, height: box.height + less + more };
}
