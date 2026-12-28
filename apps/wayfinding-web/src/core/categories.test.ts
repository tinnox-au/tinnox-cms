import { describe, expect, it } from 'vitest';
import { WAYFINDING_V2_CATEGORIES } from '@tinnox/contracts';
import { CATEGORY_COLOURS, CATEGORY_NAMES, CATEGORY_ORDER } from './categories.ts';
import { contrast } from './contrast.test-support.ts';

describe('the categories the page draws', () => {
  it('have a colour in each palette and a name, for every category of the format', () => {
    expect(CATEGORY_ORDER).toEqual(WAYFINDING_V2_CATEGORIES);
    for (const category of WAYFINDING_V2_CATEGORIES) {
      expect(CATEGORY_NAMES[category].length, category).toBeGreaterThan(0);
      for (const palette of ['light', 'dark'] as const) {
        const { fill, ink } = CATEGORY_COLOURS[palette][category];
        expect(fill, category).toMatch(/^#[0-9a-f]{6}$/);
        expect(ink, category).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it('keep text on a fill at a contrast of 4.5:1 or more, in both palettes', () => {
    for (const palette of ['light', 'dark'] as const) {
      for (const category of WAYFINDING_V2_CATEGORIES) {
        const { fill, ink } = CATEGORY_COLOURS[palette][category];
        expect(contrast(fill, ink), `${palette} ${category}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
