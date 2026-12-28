import { describe, expect, it } from 'vitest';
import { alignFloorPlan } from './wayfindingFloorPlan.ts';

const start = { x: 0, y: 0, width: 20, rotation: 0 };
const a = { x: -6, y: 2 };
const b = { x: 4, y: 2 };

describe('matching two points of a floor plan to a level', () => {
  it('moves the picture without changing its size or angle', () => {
    expect(alignFloorPlan(start, a, { x: -3, y: 1 }, b, { x: 7, y: 1 }, 1)).toEqual({
      ...start,
      x: 3,
      y: -1,
    });
  });

  it('scales about the first match, keeping it fixed', () => {
    expect(alignFloorPlan(start, a, a, b, { x: -1, y: 2 }, 1)).toEqual({
      ...start,
      x: -3,
      y: 1,
      width: 10,
    });
  });

  it('turns clockwise in the drawing and carries the centre round the first point', () => {
    const next = alignFloorPlan(start, a, { x: 3, y: 4 }, b, { x: 3, y: 24 }, 1);
    expect(next?.rotation).toBeCloseTo(90);
    expect(next?.width).toBeCloseTo(40);
    expect(next?.x).toBeCloseTo(7);
    expect(next?.y).toBeCloseTo(16);
  });

  it('starts from the current position and turn, including across half a turn', () => {
    const held = { ...start, x: 2, y: 3, rotation: -135 };
    const next = alignFloorPlan(held, b, { x: 0, y: 0 }, a, { x: 0, y: 10 }, 1);
    expect(next?.rotation).toBeCloseTo(135);
    expect(next?.x).toBeCloseTo(1);
    expect(next?.y).toBeCloseTo(2);
  });

  it('refuses coincident or nearly coincident points on either side', () => {
    for (const near of [a, { x: -5.9, y: 2.1 }]) {
      expect(alignFloorPlan(start, a, a, near, b, 1)).toBeNull();
      expect(alignFloorPlan(start, a, a, b, near, 1)).toBeNull();
    }
  });
});
