import { describe, expect, it } from 'vitest';
import { FIT_MARGIN, fitInsets } from './map-fit.ts';

const MAP = { left: 0, top: 100, right: 400, bottom: 600 };

describe('what a fit keeps clear of', () => {
  it('is the margin alone with nothing over the map', () => {
    expect(fitInsets(MAP, [])).toEqual({
      top: FIT_MARGIN,
      right: FIT_MARGIN,
      bottom: FIT_MARGIN,
      left: FIT_MARGIN,
    });
  });

  it('takes a column of level pills at the left by its width (a phone)', () => {
    const pills = { left: 10, top: 110, right: 60, bottom: 330 };
    expect(fitInsets(MAP, [pills])).toMatchObject({ left: 60 + FIT_MARGIN, top: FIT_MARGIN });
  });

  it('takes a row of level pills at the top by its height (a wide screen)', () => {
    const wide = { left: 400, top: 0, right: 1280, bottom: 800 };
    const pills = { left: 416, top: 16, right: 900, bottom: 60 };
    expect(fitInsets(wide, [pills])).toMatchObject({ top: 60 + FIT_MARGIN, left: FIT_MARGIN });
  });

  it('takes the sheet pulled up over the lower edge by its overlap, and the zoom buttons at the right', () => {
    const sheet = { left: 0, top: 582, right: 400, bottom: 900 };
    const zoom = { left: 346, top: 470, right: 390, bottom: 580 };
    expect(fitInsets(MAP, [sheet, zoom])).toMatchObject({
      bottom: 18 + FIT_MARGIN,
      right: 54 + FIT_MARGIN,
    });
  });

  it('ignores what does not overlap the map', () => {
    const below = { left: 0, top: 700, right: 400, bottom: 900 };
    expect(fitInsets(MAP, [below]).bottom).toBe(FIT_MARGIN);
  });

  it('keeps a share of the map however much covers it', () => {
    const huge = { left: 0, top: 100, right: 400, bottom: 560 };
    const insets = fitInsets(MAP, [huge]);
    expect(500 - insets.top - insets.bottom).toBeGreaterThanOrEqual(0.4 * 500 - 1e-9);
  });
});
