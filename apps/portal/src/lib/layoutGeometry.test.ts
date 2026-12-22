import { LayoutInputSchema, type LayoutBox } from '@tinnox/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  boxOfEdges,
  leastSize,
  merged,
  mergeTargets,
  overlapsOf,
  percentText,
  splitBox,
  unitsFromPercentText,
} from './layoutGeometry.ts';
import { ID } from './mediaLibrary.test-support.ts';

const MIN = { x: 100, y: 100 };

describe('percentText and unitsFromPercentText', () => {
  it('round-trip every value from 0 to 10000', () => {
    const wrong: number[] = [];
    for (let units = 0; units <= 10_000; units += 1) {
      if (unitsFromPercentText(percentText(units)) !== units) wrong.push(units);
    }
    expect(wrong).toEqual([]);
    expect([percentText(8500), percentText(3333), percentText(50)]).toEqual(['85', '33.33', '0.5']);
  });

  it('refuse more than two decimals, an empty field and values outside 0 to 100', () => {
    for (const text of ['33.333', '', '-1', '101']) expect(unitsFromPercentText(text)).toBeNull();
  });
});

describe('boxOfEdges', () => {
  it('gives the box between the edges, and null unless Right and Bottom come after', () => {
    expect(boxOfEdges(1000, 2000, 6000, 10_000)).toEqual({
      x: 1000,
      y: 2000,
      width: 5000,
      height: 8000,
    });
    expect(boxOfEdges(5000, 0, 5000, 10_000)).toBeNull();
    expect(boxOfEdges(0, 6000, 10_000, 5000)).toBeNull();
  });
});

describe('splitBox', () => {
  it('gives the first half floor(side / 2) and the second the rest', () => {
    expect(splitBox({ x: 0, y: 0, width: 3333, height: 10_000 }, 'columns', MIN)).toEqual([
      { x: 0, y: 0, width: 1666, height: 10_000 },
      { x: 1666, y: 0, width: 1667, height: 10_000 },
    ]);
    expect(splitBox({ x: 0, y: 5000, width: 10_000, height: 3333 }, 'rows', MIN)).toEqual([
      { x: 0, y: 5000, width: 10_000, height: 1666 },
      { x: 0, y: 6666, width: 10_000, height: 1667 },
    ]);
  });

  it('is null under twice the least size on that axis', () => {
    const min = { x: 100, y: 149 };
    expect(splitBox({ x: 0, y: 0, width: 199, height: 10_000 }, 'columns', min)).toBeNull();
    expect(splitBox({ x: 0, y: 0, width: 200, height: 10_000 }, 'columns', min)).not.toBeNull();
    expect(splitBox({ x: 0, y: 0, width: 10_000, height: 297 }, 'rows', min)).toBeNull();
    expect(splitBox({ x: 0, y: 0, width: 10_000, height: 298 }, 'rows', min)).not.toBeNull();
  });
});

describe('leastSize', () => {
  const landscape = { label: 'Landscape 1920 × 1080', area: { width: 1920, height: 1080 } };
  const portrait = { label: 'Portrait 1080 × 1920', area: { width: 1080, height: 1920 } };
  const led = { label: 'LED 192 × 96', area: { width: 192, height: 96 } };

  it('gives 16 px or 1 % on each axis', () => {
    expect(leastSize([landscape]).min).toEqual({ x: 100, y: 149 });
    expect(leastSize([led]).min).toEqual({ x: 834, y: 1667 });
  });

  it('over two areas names the one that sets each axis', () => {
    expect(leastSize([landscape, led])).toEqual({
      min: { x: 834, y: 1667 },
      by: { x: led.label, y: led.label },
    });
    expect(leastSize([landscape, portrait])).toEqual({
      min: { x: 149, y: 149 },
      by: { x: portrait.label, y: landscape.label },
    });
  });
});

describe('mergeTargets and merged', () => {
  it('the preset band: removing either zone grows the other over the screen', () => {
    const preset = [
      { x: 0, y: 0, width: 10_000, height: 8000 },
      { x: 0, y: 8000, width: 10_000, height: 2000 },
    ];
    const whole = [{ x: 0, y: 0, width: 10_000, height: 10_000 }];
    expect(mergeTargets(preset, 1)).toEqual({ side: 'top', zones: [0] });
    expect(merged(preset, 1)).toEqual(whole);
    expect(mergeTargets(preset, 0)).toEqual({ side: 'bottom', zones: [1] });
    expect(merged(preset, 0)).toEqual(whole);
  });

  it("the L-shape's band: the main zone and the right panel both grow down", () => {
    const shape = [
      { x: 0, y: 0, width: 7000, height: 8000 },
      { x: 7000, y: 0, width: 3000, height: 8000 },
      { x: 0, y: 8000, width: 10_000, height: 2000 },
    ];
    expect(mergeTargets(shape, 2)).toEqual({ side: 'top', zones: [0, 1] });
    expect(merged(shape, 2)).toEqual([
      { x: 0, y: 0, width: 7000, height: 10_000 },
      { x: 7000, y: 0, width: 3000, height: 10_000 },
    ]);
  });

  it('a full-height main zone: the two zones stacked beside it grow across', () => {
    const shape = [
      { x: 0, y: 0, width: 6000, height: 10_000 },
      { x: 6000, y: 0, width: 4000, height: 5000 },
      { x: 6000, y: 5000, width: 4000, height: 5000 },
    ];
    expect(mergeTargets(shape, 0)).toEqual({ side: 'right', zones: [1, 2] });
    expect(merged(shape, 0)).toEqual([
      { x: 0, y: 0, width: 10_000, height: 5000 },
      { x: 0, y: 5000, width: 10_000, height: 5000 },
    ]);
  });

  it('a gapped layout with no covered side leaves a gap', () => {
    const shape = [
      { x: 0, y: 0, width: 5000, height: 10_000 },
      { x: 5000, y: 0, width: 5000, height: 4000 },
      { x: 5000, y: 6000, width: 5000, height: 4000 },
    ];
    expect(mergeTargets(shape, 0)).toBeNull();
    expect(merged(shape, 0)).toEqual(shape.slice(1));
  });
});

describe('overlapsOf', () => {
  // Steps of 500 bp make touching and overlapping zones common.
  const boxArb = fc.record({
    x: fc.integer({ min: 0, max: 19 }).map((n) => n * 500),
    y: fc.integer({ min: 0, max: 19 }).map((n) => n * 500),
    width: fc.integer({ min: 1, max: 20 }).map((n) => n * 500),
    height: fc.integer({ min: 1, max: 20 }).map((n) => n * 500),
  });

  it('agrees with checkLayoutZones on random sets', () => {
    fc.assert(
      fc.property(fc.array(boxArb, { minLength: 2, maxLength: 4 }), (boxes: LayoutBox[]) => {
        const issues =
          LayoutInputSchema.safeParse({
            name: 'Layout',
            zones: boxes.map((box) => ({ playlistId: ID(1), ...box })),
          }).error?.issues ?? [];
        const reported = issues
          .filter((issue) => issue.path.length === 2)
          .map((issue) => [
            issue.path[1],
            Number(/overlaps zone (\d+)/.exec(issue.message)![1]) - 1,
          ]);
        expect([...overlapsOf(boxes)]).toEqual(reported);
      }),
    );
  });

  it('skips a zone that does not read', () => {
    const box = { x: 0, y: 0, width: 5000, height: 5000 };
    expect([...overlapsOf([null, box, box])]).toEqual([[2, 1]]);
  });
});
