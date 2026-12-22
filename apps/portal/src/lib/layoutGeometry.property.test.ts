import { ABSOLUTE, LAYOUT_UNITS, LayoutInputSchema, type LayoutBox } from '@tinnox/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { merged, splitBox } from './layoutGeometry.ts';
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

const opsArb = fc.array(
  fc.record({
    op: fc.constantFrom('columns' as const, 'rows' as const, 'remove' as const),
    zone: fc.nat(),
  }),
  { maxLength: 8 },
);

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

describe('splitBox and merged: properties', () => {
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
