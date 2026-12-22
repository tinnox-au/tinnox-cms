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
  const floorOf = (side: number) =>
    Math.max(MIN_SIDE, Math.ceil((ABSOLUTE.minCanvasSidePx * LAYOUT_UNITS) / side));
  let min = { x: MIN_SIDE, y: MIN_SIDE };
  let by = { x: '', y: '' };
  for (const { label, area } of areas) {
    const x = floorOf(area.width);
    const y = floorOf(area.height);
    if (by.x === '' || x > min.x)
      [min, by] = [
        { ...min, x },
        { ...by, x: label },
      ];
    if (by.y === '' || y > min.y)
      [min, by] = [
        { ...min, y },
        { ...by, y: label },
      ];
  }
  return { min, by };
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

const right = (box: LayoutBox) => box.x + box.width;
const bottom = (box: LayoutBox) => box.y + box.height;

/**
 * The first side (left, top, right, bottom) of zone `index` that other zones cover exactly:
 * their facing edges lie on that side's line, inside its span, and together cover the span with
 * no gap. With four zones or fewer every full tiling has one (a pinwheel needs five).
 */
export function mergeTargets(
  boxes: readonly LayoutBox[],
  index: number,
): { readonly side: Side; readonly zones: readonly number[] } | null {
  const gone = boxes[index];
  if (gone === undefined) return null;
  const sides: readonly {
    side: Side;
    faces: (box: LayoutBox) => boolean;
    from: (box: LayoutBox) => number;
    to: (box: LayoutBox) => number;
    start: number;
    end: number;
  }[] = [
    {
      side: 'left',
      faces: (b) => right(b) === gone.x,
      from: (b) => b.y,
      to: bottom,
      start: gone.y,
      end: bottom(gone),
    },
    {
      side: 'top',
      faces: (b) => bottom(b) === gone.y,
      from: (b) => b.x,
      to: right,
      start: gone.x,
      end: right(gone),
    },
    {
      side: 'right',
      faces: (b) => b.x === right(gone),
      from: (b) => b.y,
      to: bottom,
      start: gone.y,
      end: bottom(gone),
    },
    {
      side: 'bottom',
      faces: (b) => b.y === bottom(gone),
      from: (b) => b.x,
      to: right,
      start: gone.x,
      end: right(gone),
    },
  ];
  for (const { side, faces, from, to, start, end } of sides) {
    const zones = boxes
      .map((box, at) => ({ box, at }))
      .filter(({ box, at }) => at !== index && faces(box) && from(box) >= start && to(box) <= end)
      .sort((a, b) => from(a.box) - from(b.box));
    let reached = start;
    for (const { box } of zones) {
      if (from(box) !== reached) break;
      reached = to(box);
    }
    if (zones.length > 0 && reached === end) return { side, zones: zones.map(({ at }) => at) };
  }
  return null;
}

/** The boxes after removing zone `index`: the zones of `mergeTargets` grown across it, or a gap. */
export function merged(boxes: readonly LayoutBox[], index: number): readonly LayoutBox[] {
  const gone = boxes[index];
  const targets = mergeTargets(boxes, index);
  const grown = (box: LayoutBox, at: number): LayoutBox => {
    if (gone === undefined || targets === null || !targets.zones.includes(at)) return box;
    switch (targets.side) {
      case 'left':
        return { ...box, width: box.width + gone.width };
      case 'right':
        return { ...box, x: gone.x, width: box.width + gone.width };
      case 'top':
        return { ...box, height: box.height + gone.height };
      case 'bottom':
        return { ...box, y: gone.y, height: box.height + gone.height };
    }
  };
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
