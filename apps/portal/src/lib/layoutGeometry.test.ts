import { LayoutInputSchema, rectsOverlap, type LayoutBox } from '@tinnox/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  aimAt,
  atLeastSize,
  boxOfEdges,
  canAim,
  canMove,
  dragged,
  fillBox,
  gripsOf,
  handleHitBox,
  handleHitBoxes,
  handlesOf,
  joinedEdges,
  leastSize,
  leastSizeHeld,
  merged,
  mergeTargets,
  nudged,
  overlapsOf,
  percentText,
  pixelsOf,
  snapTolerance,
  splitBox,
  takenAlong,
  unitsFromPercentText,
  unitsFromPixels,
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
    for (const text of ['33.333', '', '-1', '100.01', '101']) {
      expect(unitsFromPercentText(text), text).toBeNull();
    }
  });

  it('read a number as people type it, and never give minus zero', () => {
    expect(['1.', '.5', '+5', ' 5.25 '].map(unitsFromPercentText)).toEqual([100, 50, 500, 525]);
    expect(Object.is(unitsFromPercentText('-0'), 0)).toBe(true);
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

  it('names the first area on a tie, and none where 1 % sets the floor', () => {
    const square = (label: string, side: number) => ({
      label,
      area: { width: side, height: side },
    });
    expect(leastSize([square('A', 1600), square('B', 1600)])).toEqual({
      min: { x: 100, y: 100 },
      by: { x: '', y: '' },
    });
    expect(leastSize([square('A', 192), square('B', 192)]).by).toEqual({ x: 'A', y: 'A' });
  });
});

describe('atLeastSize', () => {
  const least = { min: { x: 834, y: 1667 }, by: { x: 'Lobby', y: 'LED wall' } };

  it('names the screen whose least size the zone sits at, on either axis or both', () => {
    const box = { x: 0, y: 0, width: 5000, height: 5000 };
    expect(atLeastSize(box, least)).toBeNull();
    expect(atLeastSize({ ...box, width: 834 }, least)).toBe('Lobby');
    expect(atLeastSize({ ...box, height: 1667 }, least)).toBe('LED wall');
    expect(atLeastSize({ ...box, width: 834, height: 1667 }, least)).toBe('Lobby and LED wall');
    const one = { ...least, by: { x: 'Lobby', y: 'Lobby' } };
    expect(atLeastSize({ ...box, width: 834, height: 1667 }, one)).toBe('Lobby');
    // No screen sets the 1 % floor.
    const plain = { min: { x: 100, y: 1667 }, by: { x: '', y: 'LED wall' } };
    expect(atLeastSize({ ...box, width: 100 }, plain)).toBe('');
    expect(atLeastSize({ ...box, width: 100, height: 1667 }, plain)).toBe('LED wall');
    // Typed smaller than any drag leaves it.
    expect(atLeastSize({ ...box, width: 833 }, least)).toBeNull();
  });

  it('leastSizeHeld names the selected zone first, then the first other zone that sits at one', () => {
    const wide = { x: 0, y: 0, width: 5000, height: 5000 };
    const thin = { ...wide, width: 834 };
    expect(leastSizeHeld([thin, wide, thin], 2, least)).toEqual({ index: 2, by: 'Lobby' });
    expect(leastSizeHeld([null, thin, thin, wide], 3, least)).toEqual({ index: 1, by: 'Lobby' });
    expect(leastSizeHeld([wide, null], 1, least)).toBeNull();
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

  it('two neighbours that overlap each other still cover the side, in either order', () => {
    const wide = { x: 0, y: 0, width: 5000, height: 10_000 };
    const typed = { x: 2000, y: 0, width: 3000, height: 5000 };
    const gone = { x: 5000, y: 0, width: 5000, height: 10_000 };
    const both = { side: 'left', zones: [0, 1] };
    expect(mergeTargets([wide, typed, gone], 2)).toEqual(both);
    expect(mergeTargets([typed, wide, gone], 2)).toEqual(both);
  });

  it('a zone typed over the removed one leaves a gap, so no neighbour grows over it', () => {
    const shape = [
      { x: 0, y: 0, width: 5000, height: 10_000 },
      { x: 5000, y: 0, width: 2500, height: 10_000 },
      { x: 5000, y: 0, width: 5000, height: 10_000 },
    ];
    expect(mergeTargets(shape, 1)).toBeNull();
    expect(merged(shape, 1)).toEqual([shape[0], shape[2]]);
  });

  it('an overlap the growing zone already has does not stop it', () => {
    // The main zone was typed to 85.1 % over two bands that start at 85 %.
    const typed = [
      { x: 0, y: 0, width: 10_000, height: 8510 },
      { x: 0, y: 8500, width: 5000, height: 1500 },
      { x: 5000, y: 8500, width: 5000, height: 1500 },
    ];
    expect(merged(typed, 1)).toEqual([typed[0], { x: 0, y: 8500, width: 10_000, height: 1500 }]);
  });

  it('grows only the zones inside the span of the side, in order along it', () => {
    const above = [
      { x: 0, y: 0, width: 5000, height: 7000 },
      { x: 0, y: 7000, width: 5000, height: 3000 },
      { x: 5000, y: 0, width: 5000, height: 7000 },
    ];
    expect(merged(above, 2)).toEqual([{ x: 0, y: 0, width: 10_000, height: 7000 }, above[1]]);
    const below = [
      { x: 0, y: 0, width: 5000, height: 3000 },
      { x: 0, y: 3000, width: 5000, height: 7000 },
      { x: 5000, y: 3000, width: 5000, height: 7000 },
    ];
    expect(merged(below, 2)).toEqual([below[0], { x: 0, y: 3000, width: 10_000, height: 7000 }]);
    const reversed = [
      { x: 0, y: 0, width: 6000, height: 10_000 },
      { x: 6000, y: 5000, width: 4000, height: 5000 },
      { x: 6000, y: 0, width: 4000, height: 5000 },
    ];
    expect(mergeTargets(reversed, 0)).toEqual({ side: 'right', zones: [2, 1] });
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

// The canvas.
const PRESET: readonly LayoutBox[] = [
  { x: 0, y: 0, width: 10_000, height: 8000 },
  { x: 0, y: 8000, width: 10_000, height: 2000 },
];
/** The main zone, a right panel, and a band under both. */
const L_SHAPE: readonly LayoutBox[] = [
  { x: 0, y: 0, width: 7000, height: 8000 },
  { x: 7000, y: 0, width: 3000, height: 8000 },
  { x: 0, y: 8000, width: 10_000, height: 2000 },
];
/** Top left, top right, bottom left, bottom right. */
const GRID_2X2: readonly LayoutBox[] = [
  { x: 0, y: 0, width: 5000, height: 5000 },
  { x: 5000, y: 0, width: 5000, height: 5000 },
  { x: 0, y: 5000, width: 5000, height: 5000 },
  { x: 5000, y: 5000, width: 5000, height: 5000 },
];
/** A 180 bp ticker between the main zone and a band: thinner than the 200 bp tolerance. */
const STRIP: readonly LayoutBox[] = [
  { x: 0, y: 0, width: 10_000, height: 8500 },
  { x: 0, y: 8500, width: 10_000, height: 180 },
  { x: 0, y: 8680, width: 10_000, height: 1320 },
];
const TOL = { x: 200, y: 200 };
const DRAG = { tolerance: TOL, min: { x: 100, y: 149 } };
const LANDSCAPE_BOX = { width: 640, height: 360 };

describe('unitsFromPixels', () => {
  it('scales a pointer offset to the content side, in whole bp', () => {
    expect(unitsFromPixels(150, 300)).toBe(5000);
    expect(unitsFromPixels(1, 3)).toBe(3333);
    expect(unitsFromPixels(2, 3)).toBe(6667);
    expect(unitsFromPixels(-150, 300)).toBe(-5000);
    expect(Object.is(unitsFromPixels(-0.001, 300), 0)).toBe(true);
    expect(unitsFromPixels(10, 0)).toBe(0);
  });
});

describe('snapTolerance', () => {
  it('is 8 px on each axis, capped at 200 bp', () => {
    expect(snapTolerance({ width: 1920, height: 1080 })).toEqual({ x: 41, y: 74 });
    expect(snapTolerance({ width: 200, height: 20 })).toEqual({ x: 200, y: 200 });
  });

  it('on a 3840 × 270 strip in a 300 px column, 200 bp is under 8 px on both axes', () => {
    const strip = { width: 300, height: (300 * 270) / 3840 };
    const tolerance = snapTolerance(strip);
    expect(tolerance).toEqual({ x: 200, y: 200 });
    expect((tolerance.x * strip.width) / 10_000).toBeLessThan(8);
    expect((tolerance.y * strip.height) / 10_000).toBeLessThan(8);
  });
});

describe('canMove', () => {
  it('is false for every zone of the preset and of every split result', () => {
    const splits = PRESET.flatMap((_, n) =>
      (['columns', 'rows'] as const).map((into) => {
        const halves = splitBox(PRESET[n]!, into, MIN)!;
        return [...PRESET.with(n, halves[0]), halves[1]];
      }),
    );
    for (const boxes of [PRESET, L_SHAPE, GRID_2X2, ...splits]) {
      expect(boxes.map((_, n) => canMove(boxes, n))).toEqual(boxes.map(() => false));
    }
  });

  it('is true for an inset zone', () => {
    const boxes = [
      { x: 0, y: 0, width: 5000, height: 10_000 },
      { x: 6000, y: 2000, width: 2000, height: 2000 },
    ];
    expect(canMove(boxes, 1)).toBe(true);
    expect(canMove(boxes, 0)).toBe(true);
  });

  it('is true with 1 bp of room on any one side', () => {
    for (const box of [
      { x: 1, y: 0, width: 9999, height: 10_000 },
      { x: 0, y: 1, width: 10_000, height: 9999 },
      { x: 0, y: 0, width: 9999, height: 10_000 },
      { x: 0, y: 0, width: 10_000, height: 9999 },
    ]) {
      expect(canMove([box], 0), JSON.stringify(box)).toBe(true);
    }
  });
});

describe('handlesOf', () => {
  it('the preset gives one handle per zone: the bottom of the main zone, the top of the band', () => {
    expect(handlesOf(PRESET, 0, LANDSCAPE_BOX)).toEqual(['s']);
    expect(handlesOf(PRESET, 1, LANDSCAPE_BOX)).toEqual(['n']);
  });

  it('puts no handle on the border, and a corner only where both its edges are inside', () => {
    expect(GRID_2X2.map((_, n) => handlesOf(GRID_2X2, n, LANDSCAPE_BOX))).toEqual([
      ['s', 'e', 'se'],
      ['s', 'w', 'sw'],
      ['n', 'e', 'ne'],
      ['n', 'w', 'nw'],
    ]);
    const inset = [{ x: 2000, y: 2000, width: 6000, height: 6000 }];
    expect(handlesOf(inset, 0, LANDSCAPE_BOX)).toEqual([
      'n',
      's',
      'w',
      'e',
      'nw',
      'ne',
      'sw',
      'se',
    ]);
  });

  it('a zone under 48 px across an axis keeps one handle on it, the top or left when inside', () => {
    const content = { width: 1000, height: 500 };
    // 40 px wide, both side edges inside: the left one only.
    expect(handlesOf([{ x: 3000, y: 0, width: 400, height: 10_000 }], 0, content)).toEqual(['w']);
    // 40 px wide against the left border: its one inner edge.
    expect(handlesOf([{ x: 0, y: 0, width: 400, height: 10_000 }], 0, content)).toEqual(['e']);
    // 25 px tall in the middle: the top one only.
    expect(handlesOf([{ x: 0, y: 4000, width: 10_000, height: 500 }], 0, content)).toEqual(['n']);
    // 48 px is enough for two.
    expect(handlesOf([{ x: 3000, y: 0, width: 480, height: 10_000 }], 0, content)).toEqual([
      'w',
      'e',
    ]);
  });

  it('a zone under 48 px across either axis shows its edges only, no corner', () => {
    // The right half of a band 32 px tall, as on a phone: its corner lay over its left edge.
    const halves = [
      { x: 0, y: 0, width: 10_000, height: 8500 },
      { x: 0, y: 8500, width: 5000, height: 1500 },
      { x: 5000, y: 8500, width: 5000, height: 1500 },
    ];
    const phone = { width: 380, height: 213.75 };
    expect(handlesOf(halves, 1, phone)).toEqual(['n', 'e']);
    expect(handlesOf(halves, 2, phone)).toEqual(['n', 'w']);
    // The band is 48 px tall at a frame 320 px tall.
    expect(handlesOf(halves, 2, { width: 380, height: 320 })).toEqual(['n', 'w', 'nw']);
    const column = [{ x: 3000, y: 2000, width: 400, height: 6000 }];
    expect(handlesOf(column, 0, { width: 1000, height: 500 })).toEqual(['n', 's', 'w']);
  });

  it('holds both 48 px limits and "strictly inside" at their exact values', () => {
    const wide = [{ x: 1000, y: 0, width: 8000, height: 10_000 }];
    const at = (width: number) => handlesOf(wide, 0, { width, height: 400 });
    expect([at(47.9), at(48), at(59.9), at(60)]).toEqual([[], ['w'], ['w'], ['w', 'e']]);
    const inside = [{ x: 1, y: 0, width: 9998, height: 10_000 }];
    expect(handlesOf(inside, 0, LANDSCAPE_BOX)).toEqual(['w', 'e']);
  });

  it('a 3840 × 270 shape in a 300 px column gives no handles on y', () => {
    const strip = { width: 300, height: (300 * 270) / 3840 };
    const columns = [
      { x: 0, y: 0, width: 3333, height: 10_000 },
      { x: 3333, y: 0, width: 3334, height: 10_000 },
      { x: 6667, y: 0, width: 3333, height: 10_000 },
    ];
    const inset = [{ x: 2000, y: 2000, width: 6000, height: 6000 }];
    expect(handlesOf(PRESET, 0, strip)).toEqual([]);
    expect(handlesOf(PRESET, 1, strip)).toEqual([]);
    expect(handlesOf(columns, 1, strip)).toEqual(['w', 'e']);
    expect(handlesOf(inset, 0, strip)).toEqual(['w', 'e']);
  });

  it('every hit box lies inside the content box', () => {
    const contents = [
      LANDSCAPE_BOX,
      { width: 300, height: (300 * 270) / 3840 },
      { width: 60, height: 400 },
      { width: 20, height: 400 },
      { width: 1000, height: 50 },
    ];
    const layouts = [
      PRESET,
      L_SHAPE,
      GRID_2X2,
      [
        { x: 50, y: 9900, width: 9900, height: 50 },
        { x: 0, y: 0, width: 50, height: 50 },
      ],
    ];
    for (const content of contents) {
      for (const boxes of layouts) {
        boxes.forEach((box) => {
          // Every handle, also those not drawn, so a border handle is held too.
          for (const handle of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const) {
            const hit = handleHitBox(box, handle, content, [], false);
            expect(hit.x).toBeGreaterThanOrEqual(0);
            expect(hit.y).toBeGreaterThanOrEqual(0);
            expect(hit.x + hit.width).toBeLessThanOrEqual(content.width);
            expect(hit.y + hit.height).toBeLessThanOrEqual(content.height);
          }
        });
      }
    }
  });

  it('each handle is centred on its own edge or corner', () => {
    const box = { x: 2000, y: 1000, width: 4000, height: 6000 };
    const centre = (handle: Parameters<typeof handleHitBox>[1]) => {
      const hit = handleHitBox(box, handle, { width: 1000, height: 500 }, [], false);
      return [hit.x + hit.width / 2, hit.y + hit.height / 2];
    };
    expect((['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se'] as const).map(centre)).toEqual([
      [400, 50],
      [400, 350],
      [200, 200],
      [600, 200],
      [200, 50],
      [600, 50],
      [200, 350],
      [600, 350],
    ]);
  });

  it('handleHitBoxes gives the handles drawn; on a thin zone with room a finger gets no box outside it', () => {
    const content = { width: 1000, height: 500 };
    // 20 px wide, with room on both sides.
    const boxes = [{ x: 4000, y: 0, width: 200, height: 10_000 }];
    const [handle] = handlesOf(boxes, 0, content);
    if (handle === undefined) throw new Error('no handle is drawn');
    const outside = (coarse: boolean) =>
      handleHitBoxes(boxes, 0, content, coarse).map((one) => [one.handle, one.hit.outside]);
    expect(outside(false)).toEqual([[handle, true]]);
    expect(outside(true)).toEqual([[handle, undefined]]);
    expect(handleHitBoxes(boxes, 1, content, false)).toEqual([]);
  });

  it('an edge is grabbed along its whole length, 24 px across, and a corner in a 24 px square', () => {
    expect(handleHitBox(PRESET[0]!, 's', LANDSCAPE_BOX, ['s'], false)).toEqual({
      x: 0,
      y: 276,
      width: 640,
      height: 24,
    });
    // A corner on the right border would hang out of the box: it moves left, inside it.
    expect(
      handleHitBox({ x: 9000, y: 0, width: 1000, height: 5000 }, 'se', LANDSCAPE_BOX, [], false),
    ).toEqual({ x: 616, y: 168, width: 24, height: 24 });
    // And one on the top left border moves right and down.
    expect(
      handleHitBox({ x: 100, y: 100, width: 5000, height: 5000 }, 'nw', LANDSCAPE_BOX, [], false),
    ).toEqual({ x: 0, y: 0, width: 24, height: 24 });
    // An edge shorter than 24 px keeps a 24 px length.
    expect(
      handleHitBox({ x: 5000, y: 9900, width: 5000, height: 100 }, 'w', LANDSCAPE_BOX, [], false),
    ).toEqual({ x: 308, y: 336, width: 24, height: 24 });
  });

  it('an edge of a zone under 24 px across it is grabbed from outside it, so the zone can be moved', () => {
    const strip = { x: 1000, y: 4500, width: 8000, height: 300 };
    const shown = handlesOf([strip], 0, LANDSCAPE_BOX);
    expect(shown).toEqual(['n', 'w', 'e']);
    expect(handleHitBox(strip, 'n', LANDSCAPE_BOX, shown, true)).toEqual({
      x: 64,
      y: 138,
      width: 512,
      height: 24,
      outside: true,
    });
    // Under the top border there is no room above it: the edge below it is the one shown.
    const high = { ...strip, y: 200 };
    expect(handlesOf([high], 0, LANDSCAPE_BOX)).toEqual(['s', 'w', 'e']);
    // Small both ways: one corner, whose box covers nothing of the zone, near a border too.
    const small = { x: 5000, y: 5000, width: 200, height: 300 };
    expect(handlesOf([small], 0, LANDSCAPE_BOX)).toEqual(['nw']);
    const corner = { x: 296, y: 156, width: 24, height: 24 };
    expect(handleHitBox(small, 'nw', LANDSCAPE_BOX, [], true)).toEqual({
      ...corner,
      outside: true,
    });
    // A finger never moves a zone by its body: the box is around the corner itself.
    expect(handleHitBox(small, 'nw', LANDSCAPE_BOX, [], false)).toEqual({
      ...corner,
      x: 308,
      y: 168,
    });
    expect(handlesOf([{ ...small, x: 0, y: 0 }], 0, LANDSCAPE_BOX)).toEqual(['se']);
    // The room beyond the edge cuts the box down; it is never moved back over the zone.
    expect(
      handleHitBox(
        { x: 0, y: 3500, width: 10_000, height: 3000 },
        's',
        { width: 340, height: 60 },
        ['s'],
        true,
      ),
    ).toEqual({ x: 0, y: 39, width: 340, height: 21, outside: true });
    // A band with no room to move: its whole edge.
    const band = { x: 0, y: 9500, width: 10_000, height: 500 };
    expect(handleHitBox(band, 'n', LANDSCAPE_BOX, ['n'], false)).toEqual({
      x: 0,
      y: 330,
      width: 640,
      height: 24,
    });
  });

  it('an edge keeps clear of the corners shown at its ends', () => {
    const inset = { x: 2500, y: 2500, width: 5000, height: 5000 };
    const shown = handlesOf([inset], 0, LANDSCAPE_BOX);
    const hits = shown.map((handle) => handleHitBox(inset, handle, LANDSCAPE_BOX, shown, false));
    expect(hits.slice(0, 4)).toEqual([
      { x: 172, y: 78, width: 296, height: 24 },
      { x: 172, y: 258, width: 296, height: 24 },
      { x: 148, y: 102, width: 24, height: 156 },
      { x: 468, y: 102, width: 24, height: 156 },
    ]);
    hits.forEach((a, i) => {
      hits.slice(i + 1).forEach((b) => {
        expect(rectsOverlap(a, b)).toBe(false);
      });
    });
    // One corner only: the edge runs on to the border at its other end.
    const quarter = GRID_2X2[0]!;
    expect(handleHitBox(quarter, 's', LANDSCAPE_BOX, ['s', 'e', 'se'], false)).toEqual({
      x: 0,
      y: 168,
      width: 308,
      height: 24,
    });
  });
});

describe('joinedEdges', () => {
  it("the band's top joins the main zone's bottom", () => {
    expect(joinedEdges(PRESET, 1, 'top', TOL)).toEqual([
      { index: 1, side: 'top' },
      { index: 0, side: 'bottom' },
    ]);
  });

  it("an L-shape's line carries three edges", () => {
    expect(joinedEdges(L_SHAPE, 2, 'top', TOL)).toEqual([
      { index: 2, side: 'top' },
      { index: 0, side: 'bottom' },
      { index: 1, side: 'bottom' },
    ]);
    // From the main zone, the right panel joins through the band.
    expect(joinedEdges(L_SHAPE, 0, 'bottom', TOL)).toHaveLength(3);
  });

  it("in a 2 × 2 grid, the top-left zone's bottom does not join the top-right zone's bottom", () => {
    expect(joinedEdges(GRID_2X2, 0, 'bottom', TOL)).toEqual([
      { index: 0, side: 'bottom' },
      { index: 2, side: 'top' },
    ]);
  });

  it('a typed 1 bp hairline joins within the tolerance, and the drag closes it', () => {
    const hairline = [
      { x: 0, y: 0, width: 10_000, height: 8000 },
      { x: 0, y: 8001, width: 10_000, height: 1999 },
    ];
    expect(joinedEdges(hairline, 1, 'top', TOL)).toEqual([
      { index: 1, side: 'top' },
      { index: 0, side: 'bottom' },
    ]);
    expect(joinedEdges(hairline, 1, 'top', { x: 0, y: 0 })).toEqual([{ index: 1, side: 'top' }]);
    expect(dragged(hairline, 1, 'n', 0, 30, DRAG)).toEqual(PRESET);
  });

  it('an edge at exactly the tolerance joins, and a zone beyond the span is not in the way', () => {
    const gap = [
      { x: 0, y: 0, width: 10_000, height: 8000 },
      { x: 0, y: 8200, width: 10_000, height: 1800 },
    ];
    expect(joinedEdges(gap, 1, 'top', TOL)).toHaveLength(2);
    // Two zones to the right of the line, and a band under all three.
    const vertical = [
      { x: 0, y: 0, width: 5000, height: 5000 },
      { x: 5000, y: 0, width: 5000, height: 2000 },
      { x: 5000, y: 2000, width: 5000, height: 3000 },
      { x: 0, y: 5000, width: 10_000, height: 5000 },
    ];
    expect(joinedEdges(vertical, 0, 'right', TOL)).toHaveLength(3);
    // Two zones under the line, and a panel beside all three.
    const horizontal = [
      { x: 0, y: 0, width: 5000, height: 5000 },
      { x: 0, y: 5000, width: 2000, height: 5000 },
      { x: 2000, y: 5000, width: 3000, height: 5000 },
      { x: 5000, y: 0, width: 5000, height: 10_000 },
    ];
    expect(joinedEdges(horizontal, 0, 'bottom', TOL)).toHaveLength(3);
    // A band that crosses the gap's line, but past the end of its span.
    const beside = [
      { x: 0, y: 3000, width: 4900, height: 2000 },
      { x: 5000, y: 3000, width: 5000, height: 2000 },
      { x: 1000, y: 6000, width: 5000, height: 2000 },
    ];
    expect(dragged(beside, 1, 'w', -1000, 0, DRAG)[0]!.width).toBe(4000);
    const under = [
      { x: 3000, y: 0, width: 2000, height: 4900 },
      { x: 3000, y: 5000, width: 2000, height: 5000 },
      { x: 6000, y: 1000, width: 2000, height: 5000 },
    ];
    expect(dragged(under, 1, 'n', 0, -1000, DRAG)[0]!.height).toBe(4000);
  });

  it('a typed hairline overlap joins like a hairline gap, and the drag closes it', () => {
    const typed = [
      { x: 0, y: 0, width: 10_000, height: 8010 },
      { x: 0, y: 8000, width: 10_000, height: 2000 },
    ];
    const at7000 = [
      { x: 0, y: 0, width: 10_000, height: 7000 },
      { x: 0, y: 7000, width: 10_000, height: 3000 },
    ];
    expect(dragged(typed, 0, 's', 0, -1000, DRAG)).toEqual(at7000);
    expect(dragged(typed, 1, 'n', 0, -1000, DRAG)).toEqual(at7000);
  });

  it('a thin band the main zone was typed over joins by its facing edge, not the border one', () => {
    const typed = [
      { x: 0, y: 0, width: 10_000, height: 9920 },
      { x: 0, y: 9800, width: 10_000, height: 200 },
    ];
    expect(dragged(typed, 0, 's', 0, -3000, DRAG)).toEqual([
      { x: 0, y: 0, width: 10_000, height: 6900 },
      { x: 0, y: 6900, width: 10_000, height: 3100 },
    ]);
    // Its facing edge outside the tolerance does not join; at exactly the tolerance it does.
    const covered = [
      { x: 0, y: 0, width: 3000, height: 9900 },
      { x: 0, y: 0, width: 10_000, height: 10_000 },
    ];
    expect(dragged(covered, 0, 's', 0, -1000, DRAG).map((box) => box.height)).toEqual([8900, 8900]);
    const deep = [
      { x: 0, y: 0, width: 10_000, height: 400 },
      { x: 0, y: 200, width: 10_000, height: 9800 },
    ];
    expect(dragged(deep, 1, 'n', 0, 2800, DRAG)).toEqual([
      { x: 0, y: 0, width: 10_000, height: 3000 },
      { x: 0, y: 3000, width: 10_000, height: 7000 },
    ]);
  });

  it('a thin ticker typed over the main zone moves alone, not the main zone off its band', () => {
    const typed = [
      { x: 0, y: 0, width: 10_000, height: 8500 },
      { x: 0, y: 8500, width: 10_000, height: 1500 },
      { x: 2000, y: 8350, width: 6000, height: 150 },
    ];
    expect(dragged(typed, 2, 'n', 0, -1000, DRAG)).toEqual([
      typed[0],
      typed[1],
      { x: 2000, y: 7400, width: 6000, height: 1100 },
    ]);
  });

  it('three edges near one line join from each of its handles', () => {
    const shape = [
      { x: 0, y: 0, width: 5000, height: 8000 },
      { x: 5000, y: 0, width: 5000, height: 7990 },
      { x: 0, y: 8000, width: 10_000, height: 2000 },
    ];
    for (const [index, handle] of [
      [0, 's'],
      [1, 's'],
      [2, 'n'],
    ] as const) {
      expect(dragged(shape, index, handle, 0, -1000, DRAG), `${index} ${handle}`).toEqual([
        { x: 0, y: 0, width: 5000, height: 7000 },
        { x: 5000, y: 0, width: 5000, height: 7000 },
        { x: 0, y: 7000, width: 10_000, height: 3000 },
      ]);
    }
  });

  it('touching edges join also where a third zone was typed over their line', () => {
    const typed = [
      { x: 0, y: 0, width: 10_000, height: 8500 },
      { x: 0, y: 8500, width: 10_000, height: 1500 },
      { x: 4000, y: 8000, width: 2000, height: 1000 },
    ];
    expect(dragged(typed, 1, 'n', 0, 500, DRAG)).toEqual([
      { x: 0, y: 0, width: 10_000, height: 9000 },
      { x: 0, y: 9000, width: 10_000, height: 1000 },
      typed[2],
    ]);
  });

  it('an edge on the far side of a strip thinner than the tolerance does not join', () => {
    expect(joinedEdges(STRIP, 1, 'top', TOL)).toEqual([
      { index: 1, side: 'top' },
      { index: 0, side: 'bottom' },
    ]);
    expect(joinedEdges(STRIP, 2, 'top', TOL)).toEqual([
      { index: 2, side: 'top' },
      { index: 1, side: 'bottom' },
    ]);
    const columns = [
      { x: 0, y: 0, width: 8500, height: 10_000 },
      { x: 8500, y: 0, width: 180, height: 10_000 },
      { x: 8680, y: 0, width: 1320, height: 10_000 },
    ];
    expect(joinedEdges(columns, 2, 'left', TOL)).toEqual([
      { index: 2, side: 'left' },
      { index: 1, side: 'right' },
    ]);
  });
});

describe('dragged', () => {
  const inset = [
    { x: 0, y: 0, width: 2000, height: 10_000 },
    { x: 5000, y: 2000, width: 3333, height: 3000 },
  ];

  it('a move never changes width or height, also for a 3333 bp wide zone near a target', () => {
    // The right edge lands 67 bp from the border; that snap moves the left edge too.
    expect(dragged(inset, 1, 'move', 1600, 0, DRAG)[1]).toEqual({
      x: 6667,
      y: 2000,
      width: 3333,
      height: 3000,
    });
    // No target in range: the left edge goes to a whole per cent.
    expect(dragged(inset, 1, 'move', 1234, 1234, DRAG)[1]).toEqual({
      x: 6200,
      y: 3200,
      width: 3333,
      height: 3000,
    });
  });

  it('a move is blocked at a neighbour and shares its edge', () => {
    expect(dragged(inset, 1, 'move', -5000, 0, DRAG)).toEqual([
      inset[0],
      { x: 2000, y: 2000, width: 3333, height: 3000 },
    ]);
    // Ahead too, however far the pointer goes.
    const ahead = [
      { x: 0, y: 0, width: 2000, height: 10_000 },
      { x: 8000, y: 0, width: 2000, height: 10_000 },
    ];
    expect(dragged(ahead, 0, 'move', 9000, 0, DRAG)[0]!.x).toBe(6000);
  });

  it('a zone that already overlaps is no obstacle, so it can be dragged clear', () => {
    const typed = [
      { x: 0, y: 0, width: 5000, height: 5000 },
      { x: 4000, y: 4000, width: 3000, height: 3000 },
    ];
    expect(dragged(typed, 1, 'move', 2000, 2000, DRAG)[1]).toEqual({
      x: 6000,
      y: 6000,
      width: 3000,
      height: 3000,
    });
  });

  it('a move takes the smaller of its two edges’ corrections, and never its own old edge', () => {
    const boxes = [
      { x: 0, y: 0, width: 2000, height: 5000 },
      { x: 5100, y: 0, width: 4900, height: 5000 },
      { x: 4000, y: 6000, width: 3000, height: 3000 },
    ];
    // Left at 2070 is 70 from 2000, right at 5070 is 30 from 5100: the right one wins.
    expect(dragged(boxes, 2, 'move', -1930, 0, DRAG)[2]!.x).toBe(2100);
    // Left at 2030 is 30 from 2000, right at 5030 is 70 from 5100: the left one wins.
    expect(dragged(boxes, 2, 'move', -1970, 0, DRAG)[2]!.x).toBe(2000);
    // 160 bp from where it began, inside the tolerance: the grid, not the start.
    expect(dragged(inset, 1, 'move', 160, 0, DRAG)[1]!.x).toBe(5200);
    // Left at 1970 is 30 short of 2000, right at 5140 is 40 past 5100: the left one wins.
    const wider = boxes.with(2, { ...boxes[2]!, width: 3170 });
    expect(dragged(wider, 2, 'move', -2030, 0, DRAG)[2]!.x).toBe(2000);
    // On y the same: the bottom edge at 9933 goes to the border.
    const low = [{ x: 5000, y: 2000, width: 3000, height: 3333 }];
    expect(dragged(low, 0, 'move', 0, 4600, DRAG)[0]!.y).toBe(6667);
  });

  it('a move clamps in both orders and keeps the result nearer the pointer', () => {
    const start = { x: 2000, y: 2000, width: 2000, height: 2000 };
    const target = { x: 6000, y: 6000, width: 2000, height: 2000 };
    // Beside it, x first stops at the other zone and y first slides under it. Below it, the reverse.
    for (const other of [
      { x: 5000, y: 2000, width: 2000, height: 2000 },
      { x: 2000, y: 5000, width: 2000, height: 2000 },
    ]) {
      expect(dragged([start, other], 0, 'move', 4000, 4000, DRAG)[0]).toEqual(target);
    }
    // 500 right or 2000 up, not both: up is nearer.
    const corner = [
      { x: 9500, y: 2000, width: 500, height: 6500 },
      { x: 5000, y: 8500, width: 4500, height: 1500 },
    ];
    expect(dragged(corner, 1, 'move', 500, -2000, DRAG)[1]).toEqual({
      x: 5000,
      y: 6500,
      width: 4500,
      height: 1500,
    });
  });

  it('a resize moves joined edges together and stops at the least size', () => {
    expect(dragged(PRESET, 1, 'n', 0, -1000, DRAG)).toEqual([
      { x: 0, y: 0, width: 10_000, height: 7000 },
      { x: 0, y: 7000, width: 10_000, height: 3000 },
    ]);
    expect(dragged(PRESET, 1, 'n', 0, 5000, DRAG)).toEqual([
      { x: 0, y: 0, width: 10_000, height: 9851 },
      { x: 0, y: 9851, width: 10_000, height: 149 },
    ]);
    expect(dragged(L_SHAPE, 2, 'n', 0, -3000, DRAG)).toEqual([
      { x: 0, y: 0, width: 7000, height: 5000 },
      { x: 7000, y: 0, width: 3000, height: 5000 },
      { x: 0, y: 5000, width: 10_000, height: 5000 },
    ]);
    // Two zones under the line: the thinner one stops it.
    const uneven = [
      { x: 0, y: 0, width: 10_000, height: 5000 },
      { x: 0, y: 5000, width: 5000, height: 1000 },
      { x: 5000, y: 5000, width: 5000, height: 5000 },
    ];
    expect(dragged(uneven, 0, 's', 0, 3000, DRAG)[0]!.height).toBe(5851);
  });

  it('a stored 50 bp zone does not shrink further, and may grow', () => {
    const thin = [
      { x: 0, y: 0, width: 10_000, height: 9950 },
      { x: 0, y: 9950, width: 10_000, height: 50 },
    ];
    expect(dragged(thin, 1, 'n', 0, 100, DRAG)).toEqual(thin);
    const column = [
      { x: 0, y: 0, width: 9950, height: 10_000 },
      { x: 9950, y: 0, width: 50, height: 10_000 },
    ];
    expect(dragged(column, 1, 'w', 100, 0, DRAG)).toEqual(column);
    expect(dragged(thin, 1, 'n', 0, -1000, DRAG)[1]).toEqual({
      x: 0,
      y: 9000,
      width: 10_000,
      height: 1000,
    });
  });

  it('a resize stops at a zone that is not on the line, and pushes nothing', () => {
    // The inset zone's left edge is 20 % from the line, so it is an obstacle, not a joined edge.
    const inset = [
      { x: 0, y: 0, width: 4000, height: 10_000 },
      { x: 6000, y: 2000, width: 2000, height: 2000 },
    ];
    expect(dragged(inset, 0, 'e', 3000, 0, DRAG)).toEqual([
      { x: 0, y: 0, width: 6000, height: 10_000 },
      inset[1],
    ]);
    // Only the top-left zone and the zone under it move; the right column stays.
    expect(dragged(GRID_2X2, 0, 's', 0, 1000, DRAG)).toEqual([
      { x: 0, y: 0, width: 5000, height: 6000 },
      GRID_2X2[1],
      { x: 0, y: 6000, width: 5000, height: 4000 },
      GRID_2X2[3],
    ]);
  });

  it('snapping goes to an edge inside the tolerance, and to the grid outside it', () => {
    // The left column splits at 30 %, the right column at 50 %.
    const boxes = [
      { x: 0, y: 0, width: 5000, height: 3000 },
      { x: 0, y: 3000, width: 5000, height: 7000 },
      { x: 5000, y: 0, width: 5000, height: 5000 },
      { x: 5000, y: 5000, width: 5000, height: 5000 },
    ];
    expect(dragged(boxes, 0, 's', 0, 1900, DRAG)[0]!.height).toBe(5000);
    expect(dragged(boxes, 0, 's', 0, 1530, DRAG)[0]!.height).toBe(4500);
    expect(dragged(boxes, 0, 's', 0, 1530, DRAG)[1]).toEqual({
      x: 0,
      y: 4500,
      width: 5000,
      height: 5500,
    });
  });

  it('of two targets inside the tolerance the nearer wins, in either zone order', () => {
    const start = { x: 0, y: 0, width: 3000, height: 5000 };
    const upper = { x: 5000, y: 0, width: 5000, height: 6000 };
    const lower = { x: 5000, y: 6150, width: 5000, height: 3850 };
    for (const boxes of [
      [start, upper, lower],
      [start, lower, upper],
    ]) {
      expect(dragged(boxes, 0, 's', 0, 1100, DRAG)[0]!.height).toBe(6150);
      expect(dragged(boxes, 0, 's', 0, 1060, DRAG)[0]!.height).toBe(6000);
    }
  });

  it('snaps to the border on all four sides', () => {
    const one = [{ x: 1000, y: 1000, width: 8000, height: 8000 }];
    expect(dragged(one, 0, 'nw', -800, -850, DRAG)).toEqual([
      { x: 0, y: 0, width: 9000, height: 9000 },
    ]);
    expect(dragged(one, 0, 'se', 800, 850, DRAG)).toEqual([
      { x: 1000, y: 1000, width: 9000, height: 9000 },
    ]);
  });

  it('a line does not stick to where it began', () => {
    expect(dragged(PRESET, 1, 'n', 0, -110, DRAG)[1]!.y).toBe(7900);
  });

  it('zones at their least size drop a near line out of reach, and touching ones still move', () => {
    // Two staggered pairs: one meets at 5000, the other at 4900, and no line suits all four.
    const boxes = [
      { x: 0, y: 3333, width: 4000, height: 1667 },
      { x: 0, y: 5000, width: 6000, height: 5000 },
      { x: 4000, y: 0, width: 6000, height: 4900 },
      { x: 6000, y: 4900, width: 4000, height: 1667 },
    ];
    const led = { tolerance: TOL, min: { x: 834, y: 1667 } };
    for (const [index, handle] of [
      [0, 's'],
      [1, 'n'],
    ] as const) {
      expect(dragged(boxes, index, handle, 0, 1000, led), handle).toEqual([
        { x: 0, y: 3333, width: 4000, height: 2667 },
        { x: 0, y: 6000, width: 6000, height: 4000 },
        boxes[2],
        boxes[3],
      ]);
    }
  });

  it('every handle on either line of a strip thinner than the tolerance moves', () => {
    for (const [index, handle] of [
      [0, 's'],
      [1, 'n'],
      [1, 's'],
      [2, 'n'],
    ] as const) {
      for (const dy of [-900, 900]) {
        expect(dragged(STRIP, index, handle, 0, dy, DRAG), `${index} ${handle} ${dy}`).not.toEqual(
          STRIP,
        );
      }
    }
  });

  it("a joined zone's far edge is no snap target: the line follows the grid", () => {
    const rows = [
      { x: 0, y: 0, width: 10_000, height: 8500 },
      { x: 0, y: 8500, width: 10_000, height: 500 },
      { x: 0, y: 9000, width: 10_000, height: 1000 },
    ];
    // 8700 is 200 bp from the middle row's top, which only its least size could reach.
    expect(dragged(rows, 2, 'n', 0, -300, DRAG)[2]!.y).toBe(8700);
    const mirrored = [
      { x: 0, y: 0, width: 10_000, height: 1000 },
      { x: 0, y: 1000, width: 10_000, height: 500 },
      { x: 0, y: 1500, width: 10_000, height: 8500 },
    ];
    expect(dragged(mirrored, 0, 's', 0, 300, DRAG)[0]!.height).toBe(1300);
  });

  it.each([
    { zone: 0, handle: 'se' },
    { zone: 1, handle: 'sw' },
    { zone: 2, handle: 'ne' },
    { zone: 3, handle: 'nw' },
  ] as const)(
    'the $handle corner of zone $zone moves both full lines of a 2 × 2 grid, on every diagonal',
    ({ zone, handle }) => {
      for (const [dx, dy] of [
        [-1000, -2000],
        [1000, -2000],
        [-1000, 2000],
        [1000, 2000],
      ] as const) {
        const [x, y] = [5000 + dx, 5000 + dy];
        expect(dragged(GRID_2X2, zone, handle, dx, dy, DRAG), `${dx} ${dy}`).toEqual([
          { x: 0, y: 0, width: x, height: y },
          { x, y: 0, width: 10_000 - x, height: y },
          { x: 0, y, width: x, height: 10_000 - y },
          { x, y, width: 10_000 - x, height: 10_000 - y },
        ]);
      }
    },
  );

  it.each([
    ['a hairline above the line', 1, 'sw', { x: 5000, y: 0, width: 5000, height: 4975 }],
    ['a hairline beside the line', 1, 'sw', { x: 5050, y: 0, width: 4950, height: 5000 }],
  ] as const)(
    'a corner of a 2 × 2 grid with %s still moves both full lines',
    (_name, zone, handle, typed) => {
      const grid = GRID_2X2.map((box, index) => (index === zone ? typed : box));
      for (const [dx, dy] of [
        [1000, 1000],
        [-1000, -1000],
      ] as const) {
        const after = dragged(grid, zone, handle, dx, dy, DRAG);
        const covered = after.reduce((sum, box) => sum + box.width * box.height, 0);
        expect(overlapsOf(after).size).toBe(0);
        expect(covered, `${dx} ${dy}`).toBe(10_000 * 10_000);
      }
    },
  );

  it('a corner of a thin zone takes no zone beside it off the border or off a third zone', () => {
    const across = { x: 0, y: 0, width: 10_000, height: 5000 };
    const strip = { x: 0, y: 5000, width: 5000, height: 100 };
    const under = { x: 0, y: 5100, width: 5000, height: 4900 };
    const beside = { x: 5000, y: 5000, width: 5000, height: 5000 };
    expect(dragged([across, strip, under, beside], 1, 'se', 0, 1000, DRAG)).toEqual([
      across,
      { ...strip, height: 1100 },
      { ...under, y: 6100, height: 3900 },
      beside,
    ]);
    const top = { x: 0, y: 0, width: 5000, height: 100 };
    const right = { x: 5000, y: 0, width: 5000, height: 10_000 };
    expect(
      dragged([top, { ...top, y: 100, height: 9900 }, right], 0, 'se', 0, 1000, DRAG)[2],
    ).toEqual(right);
  });

  it('an edge of a 2 × 2 grid moves alone, so the grid can be staggered', () => {
    expect(dragged(GRID_2X2, 0, 's', 0, 1000, DRAG)).toEqual([
      { x: 0, y: 0, width: 5000, height: 6000 },
      GRID_2X2[1],
      { x: 0, y: 6000, width: 5000, height: 4000 },
      GRID_2X2[3],
    ]);
  });

  it('a corner moves two lines, clamped in both orders', () => {
    // Zone 1 lies diagonally off the corner and does not touch it.
    const apart = [
      { x: 0, y: 0, width: 5000, height: 5000 },
      { x: 5500, y: 5500, width: 4500, height: 4500 },
    ];
    // Toward (60 %, 70 %): x first stops y at 55 %; y first stops x at 55 % and is nearer.
    expect(dragged(apart, 0, 'se', 1000, 2000, DRAG)).toEqual([
      { x: 0, y: 0, width: 5500, height: 7000 },
      apart[1],
    ]);
    // Toward (70 %, 60 %): the other order is nearer.
    expect(dragged(apart, 0, 'se', 2000, 1000, DRAG)).toEqual([
      { x: 0, y: 0, width: 7000, height: 5500 },
      apart[1],
    ]);
  });

  it('a corner snaps to a target that moving its other line opens the way to', () => {
    // The start's right edge is over zone 1; at 3500 the way down to the border is free.
    const boxes = [
      { x: 0, y: 0, width: 5000, height: 5000 },
      { x: 4000, y: 6000, width: 2000, height: 1000 },
    ];
    expect(dragged(boxes, 0, 'se', -1500, 4850, DRAG)[0]).toEqual({
      x: 0,
      y: 0,
      width: 3500,
      height: 10_000,
    });
  });
});

describe('takenAlong: a typed edge with the edges that touched it', () => {
  const AREA = { area: { width: 1920, height: 1080 }, min: { x: 100, y: 149 } };
  /** A main zone, with two zones above each other to its right. */
  const panels = [
    { x: 0, y: 0, width: 7000, height: 10_000 },
    { x: 7000, y: 0, width: 3000, height: 5000 },
    { x: 7000, y: 5000, width: 3000, height: 5000 },
  ];

  it.each([7292, 5000])('puts every edge on the line at exactly %i, as a drag would', (to) => {
    const taken = takenAlong(panels, 0, 'right', to, AREA);
    expect(taken).toEqual({
      boxes: [
        { x: 0, y: 0, width: to, height: 10_000 },
        { x: to, y: 0, width: 10_000 - to, height: 5000 },
        { x: to, y: 5000, width: 10_000 - to, height: 5000 },
      ],
      zones: [1, 2],
    });
    const options = { tolerance: { x: 0, y: 0 }, min: AREA.min, grid: 1 };
    expect(taken?.boxes).toEqual(dragged(panels, 0, 'e', to - 7000, 0, options));
  });

  it('gives the zones by position, also when the typed edge is of the last', () => {
    expect(takenAlong(L_SHAPE, 2, 'top', 7500, AREA)?.zones).toEqual([0, 1]);
  });

  it('stops exactly there, also a hair from an edge that a drag would snap to', () => {
    const rows = [
      { x: 0, y: 0, width: 5000, height: 5000 },
      { x: 5000, y: 0, width: 5000, height: 5000 },
      { x: 0, y: 5000, width: 7200, height: 5000 },
      { x: 7200, y: 5000, width: 2800, height: 5000 },
    ];
    // Pixel 1382 of 1920, where the edge at 72 % is drawn too.
    expect(takenAlong(rows, 0, 'right', 7198, AREA)).toEqual({
      boxes: rows
        .with(0, { x: 0, y: 0, width: 7198, height: 5000 })
        .with(1, { x: 7198, y: 0, width: 2802, height: 5000 }),
      zones: [1],
    });
  });

  it('takes a hairline under half a pixel for touching, and closes it', () => {
    const hairline = panels.with(1, { ...panels[1]!, x: 7002, width: 2998 });
    expect(takenAlong(hairline, 0, 'right', 7500, AREA)?.boxes[1]).toEqual({
      x: 7500,
      y: 0,
      width: 2500,
      height: 5000,
    });
    const gap = panels.with(1, { ...panels[1]!, x: 7100, width: 2900 });
    expect(takenAlong(gap, 0, 'right', 7050, AREA)?.zones).toEqual([2]);
  });

  it('is null when nothing touched the edge, it did not move, or it lay on the border', () => {
    expect(takenAlong(panels, 1, 'right', 9000, AREA)).toBeNull();
    expect(takenAlong(panels, 0, 'right', 7000, AREA)).toBeNull();
    // A zone typed over the main one, which ends on the border too: no handle is there to drag.
    const whole = { x: 0, y: 0, width: 10_000, height: 10_000 };
    const over = [whole, { x: 7000, y: 0, width: 3000, height: 10_000 }];
    expect(takenAlong(over, 0, 'right', 8000, AREA)).toBeNull();
    expect(takenAlong(panels, 9, 'right', 8000, AREA)).toBeNull();
  });

  it('is null when a zone on the line would go under its least size, or grow into one that stays', () => {
    expect(takenAlong(panels, 0, 'right', 9900, AREA)).not.toBeNull();
    expect(takenAlong(panels, 0, 'right', 9901, AREA)).toBeNull();
    expect(takenAlong(panels, 0, 'right', 10_000, AREA)).toBeNull();
    expect(takenAlong(panels, 0, 'right', 99, AREA)).toBeNull();
    const inTheWay = [
      { x: 0, y: 0, width: 5000, height: 4000 },
      { x: 5000, y: 0, width: 1000, height: 6000 },
      { x: 3000, y: 5000, width: 1000, height: 1000 },
    ];
    expect(takenAlong(inTheWay, 0, 'right', 4000, AREA)?.boxes[1]).toEqual({
      x: 4000,
      y: 0,
      width: 2000,
      height: 6000,
    });
    expect(takenAlong(inTheWay, 0, 'right', 3999, AREA)).toBeNull();
  });
});

describe('fillBox', () => {
  const MAIN = { x: 0, y: 0, width: 10_000, height: 8500 };

  it('closes a gap on x and on y', () => {
    expect(fillBox([MAIN, { x: 0, y: 9000, width: 10_000, height: 1000 }], 1, 'y')).toEqual({
      x: 0,
      y: 8500,
      width: 10_000,
      height: 1500,
    });
    expect(fillBox([MAIN, { x: 2000, y: 8500, width: 4000, height: 1500 }], 1, 'x')).toEqual({
      x: 0,
      y: 8500,
      width: 10_000,
      height: 1500,
    });
  });

  it('stops at the nearest neighbour on each side and shares its edge', () => {
    const columns = [
      { x: 0, y: 0, width: 2000, height: 10_000 },
      { x: 4000, y: 0, width: 1000, height: 10_000 },
      { x: 6000, y: 2000, width: 1000, height: 3000 },
      { x: 9000, y: 0, width: 1000, height: 10_000 },
    ];
    expect(fillBox(columns, 2, 'x')).toEqual({ x: 5000, y: 2000, width: 4000, height: 3000 });
    // Also with the farther neighbour later in the list, and with room on one side only.
    const farther = [
      { x: 4000, y: 0, width: 1000, height: 10_000 },
      { x: 0, y: 0, width: 2000, height: 10_000 },
      { x: 6000, y: 0, width: 1000, height: 10_000 },
    ];
    expect(fillBox(farther, 2, 'x')).toEqual({ x: 5000, y: 0, width: 5000, height: 10_000 });
    const beside = [farther[1]!, { x: 2000, y: 0, width: 1000, height: 10_000 }];
    expect(fillBox(beside, 1, 'x')).toEqual({ x: 2000, y: 0, width: 8000, height: 10_000 });
  });

  it('reaches the border on a side with no neighbour', () => {
    const boxes = [
      { x: 0, y: 0, width: 3000, height: 10_000 },
      { x: 5000, y: 4000, width: 2000, height: 2000 },
    ];
    expect(fillBox(boxes, 1, 'x')).toEqual({ x: 3000, y: 4000, width: 7000, height: 2000 });
    expect(fillBox(boxes, 1, 'y')).toEqual({ x: 5000, y: 0, width: 2000, height: 10_000 });
  });

  it('passes a zone that does not share its span on the other axis', () => {
    const diagonal = [
      { x: 0, y: 0, width: 3000, height: 3000 },
      { x: 5000, y: 5000, width: 2000, height: 2000 },
    ];
    expect(fillBox(diagonal, 1, 'x')).toEqual({ x: 0, y: 5000, width: 10_000, height: 2000 });
    expect(fillBox(diagonal, 1, 'y')).toEqual({ x: 5000, y: 0, width: 2000, height: 10_000 });
  });

  it('passes a zone that touches it at a corner only', () => {
    const corner = [
      { x: 0, y: 0, width: 5000, height: 5000 },
      { x: 5000, y: 5000, width: 5000, height: 5000 },
    ];
    expect(fillBox(corner, 1, 'x')).toEqual({ x: 0, y: 5000, width: 10_000, height: 5000 });
    expect(fillBox(corner, 1, 'y')).toEqual({ x: 5000, y: 0, width: 5000, height: 10_000 });
  });

  it('passes a zone it already overlaps', () => {
    const typed = [
      { x: 0, y: 0, width: 5000, height: 5000 },
      { x: 4000, y: 4000, width: 3000, height: 3000 },
    ];
    expect(fillBox(typed, 1, 'x')).toEqual({ x: 0, y: 4000, width: 10_000, height: 3000 });
  });

  it('gives null when nothing would change', () => {
    for (const boxes of [PRESET, L_SHAPE, GRID_2X2]) {
      for (const [n] of boxes.entries()) {
        expect(fillBox(boxes, n, 'x')).toBeNull();
        expect(fillBox(boxes, n, 'y')).toBeNull();
      }
    }
    expect(fillBox(PRESET, 2, 'x')).toBeNull();
  });
});

describe('nudged: one press of an arrow key', () => {
  const HD = { width: 1920, height: 1080 };
  const at = { area: HD, min: { x: 100, y: 149 } };
  const right = (box: LayoutBox | undefined) => (box === undefined ? NaN : box.x + box.width);
  const COLUMNS: LayoutBox[] = [
    { x: 0, y: 0, width: 3333, height: 10_000 },
    { x: 3334, y: 0, width: 3333, height: 10_000 },
    { x: 6667, y: 0, width: 3333, height: 10_000 },
  ];
  const GRID_2X2: LayoutBox[] = [
    { x: 0, y: 0, width: 5000, height: 5000 },
    { x: 5000, y: 0, width: 5000, height: 5000 },
    { x: 0, y: 5000, width: 5000, height: 5000 },
    { x: 5000, y: 5000, width: 5000, height: 5000 },
  ];
  const PRESET: LayoutBox[] = [
    { x: 0, y: 0, width: 10_000, height: 8500 },
    { x: 0, y: 8500, width: 10_000, height: 1500 },
  ];
  /** Zone 2 alone on the right, with room to move all round. */
  const FLOATING: LayoutBox[] = [
    { x: 0, y: 0, width: 2000, height: 10_000 },
    { x: 5000, y: 2000, width: 2000, height: 2000 },
  ];

  it('moves the edge one pixel of the screen, with the edge that touches it', () => {
    // 85 % of 1080 px is 918 px; 919 px is 85.09 %.
    const down = nudged(PRESET, PRESET, { index: 0, handle: 's' }, 'y', 1, at);
    expect(down.map(({ y, height }) => [y, height])).toEqual([
      [0, 8509],
      [8509, 1491],
    ]);
    const ten = nudged(PRESET, PRESET, { index: 1, handle: 'n' }, 'y', -10, at);
    expect(ten[1]?.y).toBe(8407);
    expect(ten[0]?.height).toBe(8407);
  });

  it('changes nothing across the axis of the edge', () => {
    expect(nudged(PRESET, PRESET, { index: 0, handle: 's' }, 'x', 1, at)).toBe(PRESET);
  });

  it('reaches the next pixel on every press and never drifts, on any side up to 10 000 px', () => {
    for (const height of [96, 768, 1080, 2160, 7000, 10_000]) {
      const on = { area: { width: 1920, height }, min: { x: 100, y: 100 } };
      const aim = { index: 0, handle: 's' } as const;
      let now: readonly LayoutBox[] = PRESET;
      const first = pixelsOf(8500, height);
      for (let n = 1; n <= 5; n += 1) {
        now = nudged(PRESET, now, aim, 'y', 1, on);
        expect(pixelsOf(now[0]!.height, height), `${String(height)} px`).toBe(first + n);
      }
      for (let n = 0; n < 5; n += 1) now = nudged(PRESET, now, aim, 'y', -1, on);
      expect(now).toBe(PRESET);
    }
  });

  it('moves at least one basis point where a pixel is less than one', () => {
    const on = { area: { width: 16_384, height: 1080 }, min: { x: 100, y: 149 } };
    let now: readonly LayoutBox[] = GRID_2X2;
    for (let n = 1; n <= 9; n += 1) {
      const next = nudged(GRID_2X2, now, { index: 0, handle: 'e' }, 'x', 1, on);
      expect(right(next[0])).toBe(right(now[0]) + 1);
      now = next;
    }
  });

  it('stops at the least size, stays there, and comes straight back', () => {
    let now: readonly LayoutBox[] = PRESET;
    const aim = { index: 0, handle: 's' } as const;
    for (let n = 0; n < 40; n += 1) now = nudged(PRESET, now, aim, 'y', 10, at);
    expect(now[1]?.height).toBe(149);
    const back = nudged(PRESET, now, aim, 'y', -1, at);
    expect(pixelsOf(back[1]!.y, 1080)).toBe(pixelsOf(now[1]!.y, 1080) - 1);
  });

  it('gives a zone stored under the least size its own size back', () => {
    // On a 192 × 96 wall a zone needs 16.67 %; the band has 15 %.
    const wall = { area: { width: 192, height: 96 }, min: { x: 834, y: 1667 } };
    const aim = { index: 1, handle: 'n' } as const;
    const up = nudged(PRESET, PRESET, aim, 'y', -1, wall);
    expect(up[1]?.y).toBe(8438);
    expect(nudged(PRESET, up, aim, 'y', 1, wall)).toBe(PRESET);
    expect(nudged(PRESET, PRESET, aim, 'y', 1, wall)[1]).toEqual(PRESET[1]);
  });

  it('joins edges under half a pixel apart, and leaves a gap of a pixel alone', () => {
    // 33.33 beside 33.34: the same pixel of 1920.
    const typed = nudged(COLUMNS, COLUMNS, { index: 1, handle: 'w' }, 'x', -1, at);
    expect(right(typed[0])).toBe(typed[1]?.x);
    const gapped = COLUMNS.with(1, { x: 3339, y: 0, width: 3328, height: 10_000 });
    const moved = nudged(gapped, gapped, { index: 0, handle: 'e' }, 'x', -1, at);
    expect(moved[1]).toEqual(gapped[1]);
  });

  it('stops at a zone it meets for as long as the start is the same, and leaves it alone on the way back', () => {
    const apart = GRID_2X2.slice(0, 2).with(0, { x: 0, y: 0, width: 4990, height: 10_000 });
    const aim = { index: 0, handle: 'e' } as const;
    let now: readonly LayoutBox[] = apart;
    for (let n = 0; n < 6; n += 1) now = nudged(apart, now, aim, 'x', 1, at);
    expect(right(now[0])).toBe(5000);
    const back = nudged(apart, now, aim, 'x', -1, at);
    expect(right(back[0])).toBe(4995);
    expect(back[1]).toEqual(apart[1]);
    // From the place they met, they move together, as with a new drag.
    expect(nudged(now, now, aim, 'x', 1, at)[1]?.x).toBe(5005);
  });

  it('moves one arm of a 2 × 2 grid from an edge, and the whole line from a corner', () => {
    const arm = nudged(GRID_2X2, GRID_2X2, { index: 0, handle: 'e' }, 'x', 1, at);
    expect(arm.map(({ x, width }) => x + width)).toEqual([5005, 10_000, 5000, 10_000]);
    const line = nudged(GRID_2X2, GRID_2X2, { index: 0, handle: 'se' }, 'x', 1, at);
    expect(line.map(({ x, width }) => x + width)).toEqual([5005, 10_000, 5005, 10_000]);
    expect(line.map(({ y }) => y)).toEqual(GRID_2X2.map(({ y }) => y));
  });

  it('moves a whole zone and keeps its size, up to its neighbour and the border', () => {
    const aim = { index: 1, handle: 'move' } as const;
    const once = nudged(FLOATING, FLOATING, aim, 'x', 1, at);
    expect(once[1]).toEqual({ x: 5005, y: 2000, width: 2000, height: 2000 });
    let now: readonly LayoutBox[] = FLOATING;
    for (let n = 0; n < 70; n += 1) now = nudged(FLOATING, now, aim, 'x', -10, at);
    expect(now[1]).toEqual({ x: 2000, y: 2000, width: 2000, height: 2000 });
    for (let n = 0; n < 120; n += 1) now = nudged(FLOATING, now, aim, 'x', 10, at);
    expect(now[1]).toEqual({ x: 8000, y: 2000, width: 2000, height: 2000 });
  });
});

describe('aimAt: what the arrows move after a press on a zone', () => {
  const HD = { width: 1920, height: 1080 };
  const column = (x: number, width: number): LayoutBox => ({ x, y: 0, width, height: 10_000 });
  const THIRDS = [column(0, 3333), column(3334, 3333), column(6667, 3333)];

  it('is the edge inside the screen; of two on one axis, the nearer to the press', () => {
    const [main, middle, last] = [0, 1, 2].map(
      (index) => (x: number) => aimAt(THIRDS, index, { x, y: 5000 }, HD),
    );
    expect(main?.(100)).toBe('e');
    expect(middle?.(3500)).toBe('w');
    expect(middle?.(6500)).toBe('e');
    expect(last?.(9900)).toBe('w');
  });

  it('is an edge on each axis that has one', () => {
    const beside: LayoutBox[] = [
      { x: 0, y: 0, width: 7000, height: 10_000 },
      { x: 7000, y: 0, width: 3000, height: 5000 },
      { x: 7000, y: 5000, width: 3000, height: 5000 },
    ];
    expect([0, 1, 2].map((index) => aimAt(beside, index, { x: 8000, y: 5000 }, HD))).toEqual([
      'e',
      'sw',
      'nw',
    ]);
  });

  it('is the zone itself where it has room of half a pixel or more', () => {
    const gapped = [column(0, 3333), column(3400, 3000), column(6667, 3333)];
    expect(aimAt(gapped, 1, { x: 5000, y: 5000 }, HD)).toBe('move');
    // The hairline of typed thirds is no room.
    expect(canMove(THIRDS, 1)).toBe(true);
    expect(aimAt(THIRDS, 1, { x: 3500, y: 5000 }, HD)).toBe('w');
  });

  it('is nothing for a zone that is not there or fills the screen', () => {
    expect(aimAt([column(0, 10_000)], 0, { x: 1, y: 1 }, HD)).toBeNull();
    expect(aimAt(THIRDS, 3, { x: 1, y: 1 }, HD)).toBeNull();
  });
});

describe('nudged: found in review', () => {
  const left: LayoutBox[] = [
    { x: 0, y: 0, width: 3, height: 1 },
    { x: 3, y: 0, width: 9997, height: 1 },
    { x: 0, y: 1, width: 4, height: 9999 },
    { x: 4, y: 1, width: 9996, height: 9999 },
  ];
  const right = left.map((box) => ({ ...box, x: 10_000 - box.x - box.width }));
  const transpose = ({ x, y, width, height }: LayoutBox) => ({
    x: y,
    y: x,
    width: height,
    height: width,
  });

  it.each([
    { press: 'a left press', start: left, handle: 'se', axis: 'x', px: -10 },
    { press: 'a right press', start: right, handle: 'sw', axis: 'x', px: 10 },
    { press: 'an up press', start: left.map(transpose), handle: 'se', axis: 'y', px: -10 },
    { press: 'a down press', start: right.map(transpose), handle: 'ne', axis: 'y', px: 10 },
  ] as const)(
    '$press on a corner at its least size cannot move it the other way to a nearby line',
    ({ start, handle, axis, px }) => {
      const at = { area: { width: 16, height: 16 }, min: MIN };
      const aim = { index: 0, handle };
      expect(nudged(start, start, aim, axis, px, at)).toEqual(start);

      // In the other direction, both lines can reach the next pixel together.
      const step = Math.sign(px);
      const away = nudged(start, start, aim, axis, -step, at);
      const size = axis === 'x' ? 'width' : 'height';
      const edges = away.map((box) => box[axis] + (px < 0 ? box[size] : 0));
      expect(edges).toEqual(px < 0 ? [625, 10_000, 625, 10_000] : [9375, 0, 9375, 0]);
      expect(nudged(start, away, aim, axis, step, at)).toBe(start);
    },
  );

  it('passes an edge half a pixel from the pixel it started on', () => {
    // 4096 px wide: the upper line, at 36 %, on its way over the lower one, at 35 %.
    const start: LayoutBox[] = [
      { x: 0, y: 0, width: 3600, height: 5000 },
      { x: 3600, y: 0, width: 6400, height: 5000 },
      { x: 0, y: 5000, width: 3500, height: 5000 },
      { x: 3500, y: 5000, width: 6500, height: 5000 },
    ];
    const at = { area: { width: 4096, height: 2160 }, min: MIN };
    let now: readonly LayoutBox[] = start;
    for (let press = 0; press < 60; press += 1) {
      const next = nudged(start, now, { index: 0, handle: 'e' }, 'x', -1, at);
      expect(next[0]?.width).toBeLessThan(now[0]?.width ?? 0);
      now = next;
    }
  });

  it('leaves the other axis alone, also where an edge is half a pixel away on it', () => {
    const start: LayoutBox[] = [
      { x: 0, y: 0, width: 2000, height: 3334 },
      { x: 4000, y: 3333, width: 2000, height: 2000 },
    ];
    const at = { area: { width: 1920, height: 1080 }, min: MIN };
    expect(nudged(start, start, { index: 1, handle: 'move' }, 'x', 1, at)[1]).toEqual({
      x: 4005,
      y: 3333,
      width: 2000,
      height: 2000,
    });
  });
});

describe('canAim', () => {
  const area = { width: 1920, height: 1080 };
  const columns: LayoutBox[] = [
    { x: 0, y: 0, width: 5000, height: 10_000 },
    { x: 5000, y: 0, width: 5000, height: 10_000 },
  ];

  it('is for an inner edge of a zone that is there, or a zone with room', () => {
    expect(canAim(columns, { index: 0, handle: 'e' }, area)).toBe(true);
    expect(canAim(columns, { index: 0, handle: 'w' }, area)).toBe(false);
    expect(canAim(columns, { index: 2, handle: 'w' }, area)).toBe(false);
    expect(canAim(columns, { index: 0, handle: 'move' }, area)).toBe(false);
    expect(canAim(columns.slice(0, 1), { index: 0, handle: 'move' }, area)).toBe(true);
  });
});

describe('gripsOf: the edges and zones a keyboard reaches', () => {
  const HD = { width: 1920, height: 1080 };
  const names = (boxes: readonly LayoutBox[], aim: Parameters<typeof gripsOf>[1] = null) =>
    gripsOf(boxes, aim, HD).map(({ index, part }) => `${String(index)} ${part}`);
  const PRESET: LayoutBox[] = [
    { x: 0, y: 0, width: 10_000, height: 8500 },
    { x: 0, y: 8500, width: 10_000, height: 1500 },
  ];
  const BESIDE: LayoutBox[] = [
    { x: 0, y: 0, width: 7000, height: 10_000 },
    { x: 7000, y: 0, width: 3000, height: 5000 },
    { x: 7000, y: 5000, width: 3000, height: 5000 },
  ];

  it('gives one grip for each line, named after its first zone or the edge in use', () => {
    expect(names(PRESET)).toEqual(['0 bottom']);
    expect(names(PRESET, { index: 1, handle: 'n' })).toEqual(['1 top']);
    expect(names(BESIDE)).toEqual(['0 right', '1 bottom']);
  });

  const half = { width: 5000, height: 5000 };
  const GRID_OF_FOUR = [
    { x: 0, y: 0, ...half },
    { x: 5000, y: 0, ...half },
    { x: 0, y: 5000, ...half },
    { x: 5000, y: 5000, ...half },
  ];

  it('gives a 2 × 2 grid its four arms', () => {
    expect(names(GRID_OF_FOUR)).toEqual(['0 right', '0 bottom', '1 bottom', '2 right']);
  });

  it('keeps each line in its place whichever edge of it is in use, so Tab skips none', () => {
    expect(names(GRID_OF_FOUR, { index: 1, handle: 'w' })).toEqual([
      '1 left',
      '0 bottom',
      '1 bottom',
      '2 right',
    ]);
    expect(names(GRID_OF_FOUR, { index: 3, handle: 'nw' })).toEqual([
      '0 right',
      '0 bottom',
      '3 top',
      '3 left',
    ]);
  });

  it('gives a zone with room a grip for each axis it can move on', () => {
    const strip: LayoutBox[] = [
      { x: 0, y: 0, width: 10_000, height: 8000 },
      { x: 2000, y: 8000, width: 5000, height: 2000 },
    ];
    expect(names(strip)).toEqual(['0 bottom', '1 x', '1 left', '1 right']);
  });

  it('keeps the grip in use while its line meets another or the border', () => {
    const closed = PRESET.with(0, { x: 0, y: 0, width: 10_000, height: 10_000 });
    expect(names(closed, { index: 0, handle: 's' })).toContain('0 bottom');
  });
});
