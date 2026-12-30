import {
  ABSOLUTE,
  LAYOUT_UNITS,
  LayoutInputSchema,
  rectsOverlap,
  type LayoutBox,
} from '@tinnox/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { zoneRect } from '@tinnox/domain';
import {
  dragged,
  fillBox,
  gripsOf,
  handlesOf,
  joinedEdges,
  merged,
  mergeTargets,
  nudged,
  pixelsOf,
  splitBox,
  takenAlong,
  unitsFromPixels,
  type Handle,
} from './layoutGeometry.ts';
import { allBoxes, swapZones, withPresetDerived, zoneDraftOf } from './layouts.ts';
import { ID } from './mediaLibrary.test-support.ts';

// Plan section 8.1, and D11: every run draws a fresh seed, and a failure prints the seed and the
// shrunk counterexample. A counterexample is committed as a plain example test with its fix,
// never as a seed or path.

const WHOLE: LayoutBox = { x: 0, y: 0, width: LAYOUT_UNITS, height: LAYOUT_UNITS };

/** Cut at `at` ten-thousandths of the side, keeping both pieces at least 1 bp. */
function cut(box: LayoutBox, axis: 'x' | 'y', at: number): [LayoutBox, LayoutBox] | null {
  const side = axis === 'x' ? box.width : box.height;
  if (side < 2) return null;
  const first = Math.min(side - 1, Math.max(1, Math.round((side * at) / LAYOUT_UNITS)));
  return axis === 'x'
    ? [
        { ...box, width: first },
        { ...box, x: box.x + first, width: side - first },
      ]
    : [
        { ...box, height: first },
        { ...box, y: box.y + first, height: side - first },
      ];
}

/** A full tiling of 2 to 4 zones: one to three cuts of the whole area. */
const tilingArb = fc
  .array(
    fc.record({
      zone: fc.nat(),
      axis: fc.constantFrom('x' as const, 'y' as const),
      at: fc.integer({ min: 1, max: LAYOUT_UNITS - 1 }),
    }),
    { minLength: 1, maxLength: 3 },
  )
  .map((cuts) =>
    cuts.reduce<LayoutBox[]>(
      (boxes, { zone, axis, at }) => {
        const n = zone % boxes.length;
        const pieces = cut(boxes[n]!, axis, at);
        return pieces === null ? boxes : [...boxes.slice(0, n), ...pieces, ...boxes.slice(n + 1)];
      },
      [WHOLE],
    ),
  )
  .filter((boxes) => boxes.length >= 2);

/** Four zones that meet at one point, which random cuts almost never give. */
const crossArb = fc
  .record({
    x: fc.integer({ min: 1, max: LAYOUT_UNITS - 1 }),
    y: fc.integer({ min: 1, max: LAYOUT_UNITS - 1 }),
  })
  .map(({ x, y }) => cut(WHOLE, 'x', x)!.flatMap((column) => cut(column, 'y', y)!));

/** A tiling with each zone shrunk inward by any amount: a valid set with gaps. */
const insetArb = fc
  .tuple(
    tilingArb,
    fc.array(fc.tuple(fc.nat(), fc.nat(), fc.nat(), fc.nat()), { minLength: 4, maxLength: 4 }),
  )
  .map(([boxes, insets]) =>
    boxes.map((box, n) => {
      const [l, t, r, b] = insets[n]!;
      const left = l % box.width;
      const top = t % box.height;
      return {
        x: box.x + left,
        y: box.y + top,
        width: box.width - left - (r % (box.width - left)),
        height: box.height - top - (b % (box.height - top)),
      };
    }),
  );

/** 2 to 4 zones anywhere, as typing can leave them: they may overlap, often by a hairline. */
const typedArb = fc.array(
  fc
    .record({
      x: fc.integer({ min: 0, max: LAYOUT_UNITS - 1 }),
      y: fc.integer({ min: 0, max: LAYOUT_UNITS - 1 }),
      width: fc.integer({ min: 1, max: LAYOUT_UNITS }),
      height: fc.integer({ min: 1, max: LAYOUT_UNITS }),
    })
    .map((box) => ({
      ...box,
      width: Math.min(box.width, LAYOUT_UNITS - box.x),
      height: Math.min(box.height, LAYOUT_UNITS - box.y),
    })),
  { minLength: 2, maxLength: 4 },
);

/** A tiling with one edge of one zone typed again: most edges still meet, and zones often overlap. */
const retypedArb = fc
  .tuple(tilingArb, fc.nat(), fc.constantFrom('x', 'right', 'y', 'bottom'), fc.nat())
  .map(([boxes, zone, edge, at]) => {
    const n = zone % boxes.length;
    const { x, y, width, height } = boxes[n]!;
    const [right, bottom] = [x + width, y + height];
    const typed = {
      x: { x: at % right, y, width: right - (at % right), height },
      right: { x, y, width: 1 + (at % (LAYOUT_UNITS - x)), height },
      y: { x, y: at % bottom, width, height: bottom - (at % bottom) },
      bottom: { x, y, width, height: 1 + (at % (LAYOUT_UNITS - y)) },
    }[edge];
    return boxes.with(n, typed);
  });

const splitOrRemoveArb = fc.record({
  op: fc.constantFrom('columns' as const, 'rows' as const, 'remove' as const),
  zone: fc.nat(),
});

const opsArb = fc.array(splitOrRemoveArb, { maxLength: 8 });

function issuesOf(boxes: readonly LayoutBox[]) {
  return (
    LayoutInputSchema.safeParse({
      name: 'Layout',
      zones: boxes.map((box) => ({ playlistId: ID(1), ...box })),
    }).error?.issues ?? []
  );
}

const areaOf = (boxes: readonly LayoutBox[]) =>
  boxes.reduce((sum, box) => sum + box.width * box.height, 0);

describe('layout generators: self-checks', () => {
  it('tilings and inset sets parse with LayoutInputSchema, and tilings cover the area', () => {
    fc.assert(
      fc.property(tilingArb, insetArb, (tiling, inset) => {
        expect(issuesOf(tiling)).toEqual([]);
        expect(areaOf(tiling)).toBe(LAYOUT_UNITS * LAYOUT_UNITS);
        expect(issuesOf(inset)).toEqual([]);
      }),
    );
  });
});

/** The pairs of zones that overlap, by index. */
function overlapping(boxes: readonly LayoutBox[]): string[] {
  return boxes.flatMap((a, i) =>
    boxes.flatMap((b, j) => (j > i && rectsOverlap(a, b) ? [`${i} ${j}`] : [])),
  );
}

describe('splitBox and merged: properties', () => {
  it('a remove from typed zones makes no overlap and shrinks no zone', () => {
    fc.assert(
      fc.property(retypedArb, fc.nat(), (start, zone) => {
        const n = zone % start.length;
        const rest = start.filter((_, k) => k !== n);
        const after = merged(start, n);
        expect(overlapping(rest)).toEqual(expect.arrayContaining(overlapping(after)));
        const grew = mergeTargets(start, n)?.zones.map((k) => (k > n ? k - 1 : k)) ?? [];
        after.forEach((box, k) => {
          if (!grew.includes(k)) expect(box).toEqual(rest[k]);
          else expect(box.width * box.height).toBeGreaterThan(rest[k]!.width * rest[k]!.height);
        });
      }),
      { numRuns: 500 },
    );
  });

  it('any sequence of splits and removes keeps a valid layout, and a full tiling full', () => {
    fc.assert(
      fc.property(fc.oneof(tilingArb, insetArb), opsArb, (start, ops) => {
        const full = areaOf(start) === LAYOUT_UNITS * LAYOUT_UNITS;
        let boxes: readonly LayoutBox[] = start;
        for (const { op, zone } of ops) {
          const n = zone % boxes.length;
          if (op === 'remove') {
            // Remove is offered while there are more than 2 zones, Split below 4 (plan 4.9).
            if (boxes.length > 2) boxes = merged(boxes, n);
          } else if (boxes.length < ABSOLUTE.maxLayoutZones) {
            const halves = splitBox(boxes[n]!, op, { x: 100, y: 100 });
            if (halves !== null) boxes = [...boxes.with(n, halves[0]), halves[1]];
          }
          expect(issuesOf(boxes)).toEqual([]);
          if (full) expect(areaOf(boxes)).toBe(LAYOUT_UNITS * LAYOUT_UNITS);
        }
      }),
    );
  });
});

const HANDLES: readonly Handle[] = ['move', 'n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

const dragArb = fc.record({
  zone: fc.nat(),
  handle: fc.constantFrom(...HANDLES),
  dx: fc.integer({ min: -LAYOUT_UNITS, max: LAYOUT_UNITS }),
  dy: fc.integer({ min: -LAYOUT_UNITS, max: LAYOUT_UNITS }),
});

const handleDragArb = fc.record({
  zone: fc.nat(),
  handle: fc.constantFrom(...HANDLES.filter((handle) => handle !== 'move')),
  dx: fc.integer({ min: -LAYOUT_UNITS, max: LAYOUT_UNITS }),
  dy: fc.integer({ min: -LAYOUT_UNITS, max: LAYOUT_UNITS }),
});

const fillArb = fc.record({
  zone: fc.nat(),
  fill: fc.constantFrom('x' as const, 'y' as const),
});

/** The snap tolerance of any frame, and any least size, as the editor passes them. */
const optionsArb = fc.record({
  tolerance: fc.record({
    x: fc.integer({ min: 0, max: 200 }),
    y: fc.integer({ min: 0, max: 200 }),
  }),
  min: fc.record({
    x: fc.integer({ min: 100, max: 2000 }),
    y: fc.integer({ min: 100, max: 2000 }),
  }),
});

/** Each pair of facing edges on one line whose spans overlap by more than 0 bp. */
function touching(boxes: readonly LayoutBox[]): string[] {
  const pairs: string[] = [];
  boxes.forEach((a, i) =>
    boxes.forEach((b, j) => {
      if (a.x + a.width === b.x && a.y < b.y + b.height && b.y < a.y + a.height)
        pairs.push(`${i} right ${j} left`);
      if (a.y + a.height === b.y && a.x < b.x + b.width && b.x < a.x + a.width)
        pairs.push(`${i} bottom ${j} top`);
    }),
  );
  return pairs;
}

/** Whether the edges of a pair from `touching` still lie on one line. */
function stillTouch(boxes: readonly LayoutBox[], pair: string): boolean {
  const [i, side, j] = pair.split(' ');
  const a = boxes[Number(i)]!;
  const b = boxes[Number(j)]!;
  return side === 'right' ? a.x + a.width === b.x : a.y + a.height === b.y;
}

describe('dragged: properties', () => {
  it('any sequence of drags, fills, splits and removes keeps a valid layout', () => {
    fc.assert(
      fc.property(
        fc.oneof(tilingArb, insetArb),
        fc.array(fc.oneof(dragArb, fillArb, splitOrRemoveArb), { maxLength: 8 }),
        optionsArb,
        (start, ops, options) => {
          let boxes: readonly LayoutBox[] = start;
          for (const step of ops) {
            const n = step.zone % boxes.length;
            if ('handle' in step) {
              boxes = dragged(boxes, n, step.handle, step.dx, step.dy, options);
            } else if ('fill' in step) {
              boxes = boxes.with(n, fillBox(boxes, n, step.fill) ?? boxes[n]!);
            } else if (step.op === 'remove') {
              if (boxes.length > 2) boxes = merged(boxes, n);
            } else if (boxes.length < ABSOLUTE.maxLayoutZones) {
              const halves = splitBox(boxes[n]!, step.op, options.min);
              if (halves !== null) boxes = [...boxes.with(n, halves[0]), halves[1]];
            }
            expect(issuesOf(boxes)).toEqual([]);
          }
        },
      ),
    );
  });

  it('after a handle drag, edges that touched still touch', () => {
    fc.assert(
      fc.property(
        fc.oneof(tilingArb, insetArb),
        handleDragArb,
        optionsArb,
        (start, drag, options) => {
          const after = dragged(
            start,
            drag.zone % start.length,
            drag.handle,
            drag.dx,
            drag.dy,
            options,
          );
          for (const pair of touching(start)) expect(stillTouch(after, pair), pair).toBe(true);
        },
      ),
    );
  });

  it('a drag of any corner handle leaves a full tiling full, also where four zones meet', () => {
    fc.assert(
      fc.property(
        fc.oneof(tilingArb, crossArb),
        fc.nat(),
        fc.nat(),
        fc.integer({ min: -LAYOUT_UNITS, max: LAYOUT_UNITS }),
        fc.integer({ min: -LAYOUT_UNITS, max: LAYOUT_UNITS }),
        optionsArb,
        (start, zone, pick, dx, dy, options) => {
          const n = zone % start.length;
          // A frame so large that no zone is too thin for its corners.
          const corners = handlesOf(start, n, { width: 1e7, height: 1e7 }).filter(
            (handle) => handle.length === 2,
          );
          fc.pre(corners.length > 0);
          const after = dragged(start, n, corners[pick % corners.length]!, dx, dy, options);
          expect(overlapping(after)).toEqual([]);
          expect(areaOf(after)).toBe(LAYOUT_UNITS * LAYOUT_UNITS);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('a drag of typed zones makes no overlap, stays inside, and keeps the least sizes', () => {
    fc.assert(
      fc.property(typedArb, dragArb, optionsArb, (start, drag, options) => {
        const n = drag.zone % start.length;
        const after = dragged(start, n, drag.handle, drag.dx, drag.dy, options);
        expect(overlapping(start)).toEqual(expect.arrayContaining(overlapping(after)));
        after.forEach((box, k) => {
          expect(Math.min(box.x, box.y)).toBeGreaterThanOrEqual(0);
          expect(Math.max(box.x + box.width, box.y + box.height)).toBeLessThanOrEqual(LAYOUT_UNITS);
          expect(box.width).toBeGreaterThanOrEqual(Math.min(options.min.x, start[k]!.width));
          expect(box.height).toBeGreaterThanOrEqual(Math.min(options.min.y, start[k]!.height));
        });
      }),
    );
  });

  it("a move keeps every zone's size", () => {
    fc.assert(
      fc.property(fc.oneof(tilingArb, insetArb), dragArb, optionsArb, (start, drag, options) => {
        const after = dragged(start, drag.zone % start.length, 'move', drag.dx, drag.dy, options);
        expect(after.map(({ width, height }) => ({ width, height }))).toEqual(
          start.map(({ width, height }) => ({ width, height })),
        );
      }),
    );
  });
});

describe('takenAlong: properties', () => {
  it('leaves what a drag of the edge to exactly that place leaves, or nothing', () => {
    // So large that half a pixel of it is under 1 bp: edges touch on the line only.
    const area = { width: 16_384, height: 16_384 };
    const handles = { left: 'w', right: 'e', top: 'n', bottom: 's' } as const;
    fc.assert(
      fc.property(
        fc.oneof(tilingArb, crossArb, insetArb, retypedArb),
        fc.nat(),
        fc.constantFrom('left' as const, 'right' as const, 'top' as const, 'bottom' as const),
        fc.integer({ min: 0, max: LAYOUT_UNITS }),
        optionsArb,
        (start, zone, side, to, { min }) => {
          const n = zone % start.length;
          const at = (box: LayoutBox) =>
            ({
              left: box.x,
              right: box.x + box.width,
              top: box.y,
              bottom: box.y + box.height,
            })[side];
          const from = at(start[n]!);
          const across = side === 'left' || side === 'right';
          const tolerance = { x: 0, y: 0 };
          const drag = dragged(
            start,
            n,
            handles[side],
            across ? to - from : 0,
            across ? 0 : to - from,
            { tolerance, min, grid: 1 },
          );
          const others = joinedEdges(start, n, side, tolerance).length - 1;
          const inside = from > 0 && from < LAYOUT_UNITS && from !== to;
          const taken = takenAlong(start, n, side, to, { area, min });
          if (inside && others > 0 && at(drag[n]!) === to) {
            expect(taken?.boxes).toEqual(drag);
            expect(taken?.zones).toHaveLength(others);
            expect(overlapping(start)).toEqual(expect.arrayContaining(overlapping(drag)));
          } else expect(taken).toBeNull();
        },
      ),
      { numRuns: 1000 },
    );
  });
});

const pressArb = fc.record({
  zone: fc.nat(),
  handle: fc.constantFrom(...HANDLES),
  area: fc.record({
    width: fc.integer({ min: 16, max: 16_384 }),
    height: fc.integer({ min: 16, max: 16_384 }),
  }),
  presses: fc.array(
    fc.record({
      axis: fc.constantFrom('x' as const, 'y' as const),
      px: fc.constantFrom(-10, -1, 1, 10),
    }),
    { minLength: 1, maxLength: 12 },
  ),
});

describe('nudged: properties', () => {
  it('any run of presses keeps a valid layout, and each moves on its axis and its way only', () => {
    fc.assert(
      fc.property(fc.oneof(tilingArb, crossArb, insetArb), pressArb, (first, run) => {
        const min = { x: 100, y: 100 };
        const aim = { index: run.zone % first.length, handle: run.handle };
        let start: readonly LayoutBox[] = first;
        let now = start;
        let last = '';
        for (const { axis, px } of run.presses) {
          // As the editor does: a run along the other axis starts from where this one is.
          if (axis !== last) start = now;
          last = axis;
          const next = nudged(start, now, aim, axis, px, { area: run.area, min });
          expect(issuesOf(next)).toEqual([]);
          const [before, after] = [now[aim.index]!, next[aim.index]!];
          const lead = (box: LayoutBox) => {
            const far = aim.handle.includes(axis === 'x' ? 'e' : 's');
            return axis === 'x'
              ? box.x + (far && aim.handle !== 'move' ? box.width : 0)
              : box.y + (far && aim.handle !== 'move' ? box.height : 0);
          };
          expect((lead(after) - lead(before)) * Math.sign(px)).toBeGreaterThanOrEqual(0);
          now = next;
        }
      }),
      { numRuns: 1000 },
    );
  });

  it('a press there and one back is where it was, unless a limit was in the way', () => {
    fc.assert(
      fc.property(fc.oneof(tilingArb, crossArb), pressArb, (start, { zone, handle, area }) => {
        const aim = { index: zone % start.length, handle };
        const at = { area, min: { x: 100, y: 100 } };
        for (const axis of ['x', 'y'] as const) {
          const there = nudged(start, start, aim, axis, 1, at);
          const back = nudged(start, there, aim, axis, -1, at);
          const free = nudged(start, start, aim, axis, 10, at);
          fc.pre(JSON.stringify(free) !== JSON.stringify(there));
          expect(back).toEqual(start);
        }
      }),
    );
  });

  it('gives every inner edge of a full tiling exactly one grip', () => {
    fc.assert(
      fc.property(fc.oneof(tilingArb, crossArb), (boxes) => {
        const area = { width: 1e4, height: 1e4 };
        const grips = gripsOf(boxes, null, area);
        for (const [index, box] of boxes.entries()) {
          for (const side of ['left', 'top', 'right', 'bottom'] as const) {
            const at = {
              left: box.x,
              top: box.y,
              right: box.x + box.width,
              bottom: box.y + box.height,
            }[side];
            if (at === 0 || at === LAYOUT_UNITS) continue;
            const line = joinedEdges(boxes, index, side, { x: 0, y: 0 });
            const on = grips.filter((grip) =>
              line.some((edge) => edge.index === grip.index && edge.side === grip.part),
            );
            expect(on).toHaveLength(1);
          }
        }
      }),
    );
  });
});

describe('fillBox: properties', () => {
  it('a fill never shrinks its zone, keeps its other axis, and overlaps no zone it did not', () => {
    fc.assert(
      fc.property(fc.oneof(tilingArb, insetArb), fillArb, (start, { zone, fill }) => {
        const n = zone % start.length;
        const box = start[n]!;
        const grown = fillBox(start, n, fill) ?? box;
        // Never shrinks: each edge stays or moves outward; the other axis does not change.
        expect(grown.x).toBeLessThanOrEqual(box.x);
        expect(grown.y).toBeLessThanOrEqual(box.y);
        expect(grown.x + grown.width).toBeGreaterThanOrEqual(box.x + box.width);
        expect(grown.y + grown.height).toBeGreaterThanOrEqual(box.y + box.height);
        if (fill === 'x') expect([grown.y, grown.height]).toEqual([box.y, box.height]);
        else expect([grown.x, grown.width]).toEqual([box.x, box.width]);
        start.forEach((other, k) => {
          if (k === n) return;
          if (!rectsOverlap(box, other)) expect(rectsOverlap(grown, other), String(k)).toBe(false);
        });
      }),
    );
  });
});

describe('swapZones: properties', () => {
  it('keeps the set of boxes and every playlist in place, and a second swap restores the draft', () => {
    fc.assert(
      fc.property(
        fc.oneof(tilingArb, crossArb, insetArb, typedArb),
        fc.nat(),
        fc.nat(),
        (boxes, a, b) => {
          const [from, to] = [a % boxes.length, b % boxes.length];
          const draft = withPresetDerived({
            name: 'Foyer',
            description: '',
            bandPercent: null,
            zones: boxes.map((box, n) => zoneDraftOf(box, { playlistId: ID(n), name: `Z${n}` })),
          });
          const swapped = swapZones(draft, from, to)!;
          const after = allBoxes(swapped)!;
          expect(after[from]).toEqual(boxes[to]);
          expect(after[to]).toEqual(boxes[from]);
          const sorted = (set: readonly LayoutBox[]) =>
            set.map((box) => JSON.stringify(box)).sort();
          expect(sorted(after)).toEqual(sorted(boxes));
          expect(swapped.zones.map((zone) => zone.playlistId)).toEqual(boxes.map((_, n) => ID(n)));
          expect(swapZones(swapped, from, to)).toEqual(draft);
        },
      ),
    );
  });
});

describe('pixels', () => {
  it('give the pixel back for every whole pixel of a side up to 10 000 px, as a push rounds it', () => {
    const onSide = fc
      .integer({ min: ABSOLUTE.minCanvasSidePx, max: LAYOUT_UNITS })
      .chain((side) => fc.record({ side: fc.constant(side), px: fc.nat({ max: side }) }));
    fc.assert(
      fc.property(onSide, ({ side, px }) => {
        const units = unitsFromPixels(px, side);
        expect(pixelsOf(units, side)).toBe(px);
        const area = { x: 0, y: 0, width: side, height: side };
        if (units > 0) expect(zoneRect(area, { ...WHOLE, width: units }).width).toBe(px);
      }),
    );
  });
});
