import { describe, expect, it } from 'vitest';
import {
  FIT_MARGIN,
  fitInsets,
  LEVEL_MAX_ZOOM,
  LINE_ROOM,
  roomBeside,
  ROUTE_MAX_ZOOM,
  shiftClear,
} from './map-fit.ts';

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

describe('a cover a rem from the map’s edge, with text at 150 per cent', () => {
  const wide = { left: 400, top: 0, right: 1366, bottom: 768 };
  const sentence = { left: 424, top: 618, right: 1100, bottom: 744 };

  it('counts, as it does at 100 per cent', () => {
    expect(fitInsets(wide, [sentence], undefined, 24).bottom).toBe(768 - 618 + FIT_MARGIN);
    const small = { left: 416, top: 668, right: 900, bottom: 752 };
    expect(fitInsets(wide, [small]).bottom).toBe(768 - 668 + FIT_MARGIN);
    expect(fitInsets(wide, [sentence]).bottom).toBe(FIT_MARGIN);
  });
});

describe('the part of the map off the screen', () => {
  it('changes nothing when the map is all on screen', () => {
    expect(fitInsets(MAP, [], { width: 400, height: 800 })).toEqual(fitInsets(MAP, []));
  });

  it('counts as covered, with the bar of buttons stuck above the fold', () => {
    // A phone 812 high, the map from 300 running under the fold to 900, the bar from 750.
    const map = { left: 0, top: 300, right: 375, bottom: 900 };
    const bar = { left: 0, top: 750, right: 375, bottom: 812 };
    const screen = { width: 375, height: 812 };
    expect(fitInsets(map, [], screen).bottom).toBe(900 - 812 + FIT_MARGIN);
    expect(fitInsets(map, [bar], screen).bottom).toBe(900 - 750 + FIT_MARGIN);
  });

  it('counts the part scrolled off the top', () => {
    const map = { left: 0, top: -120, right: 375, bottom: 300 };
    expect(fitInsets(map, [], { width: 375, height: 812 }).top).toBe(120 + FIT_MARGIN);
  });
});

describe('how far a fit zooms in', () => {
  it('zooms a short route in less far than a level, to keep the shops around it in view', () => {
    expect(ROUTE_MAX_ZOOM).toBeLessThan(LEVEL_MAX_ZOOM);
    expect(ROUTE_MAX_ZOOM).toBeLessThanOrEqual(19.5);
  });
});

describe('how far a fit is shifted so that the start’s name is not under a line over the map', () => {
  // The few words at the top of a phone's map, 295 high, and the sentence at the foot of a wide one.
  const top = { left: 72, top: 12, right: 187, bottom: 59 };
  const foot = { left: 16, top: 717, right: 528, bottom: 804 };
  const name = (left: number, up: number) => ({ left, top: up, right: left + 98, bottom: up + 68 });

  it('is nothing with the name clear of it', () => {
    expect(shiftClear(name(145, 59 + LINE_ROOM), [top], 295)).toBe(0);
    expect(shiftClear(name(187 + LINE_ROOM, 20), [top], 295)).toBe(0);
    expect(shiftClear(name(145, 20), [], 295)).toBe(0);
  });

  it('is down from a line at the top, so that some room is left under it', () => {
    expect(shiftClear(name(145, 56), [top], 295)).toBe(3 + LINE_ROOM);
  });

  it('is up from a line at the foot', () => {
    expect(shiftClear(name(300, 660), [foot], 820)).toBe(-(728 - 717 + LINE_ROOM));
  });
});

describe('the room made for a start’s name beside a line', () => {
  const insets = { top: 80, right: 52, bottom: 120, left: 90 };

  it('is on the line’s own side, and takes nothing from the other', () => {
    // Twice the shift: what is fitted keeps to the middle of its room, which moves by half of it.
    expect(roomBeside(insets, 20, 800)).toEqual({ ...insets, top: 120 });
    expect(roomBeside(insets, -30, 800)).toEqual({ ...insets, bottom: 180 });
    expect(roomBeside(insets, 0, 800)).toEqual(insets);
  });

  it('leaves what is fitted its share of the map', () => {
    expect(roomBeside(insets, 200, 400)).toEqual({ ...insets, top: 0.6 * 400 - 120 });
    // Its share is all it has already: nothing is added, and nothing taken.
    expect(roomBeside(insets, 20, 300)).toEqual(insets);
  });

  it('takes the part of the map under the screen as room at the foot, never at the top', () => {
    const bottom = 800 - 0.4 * (800 - 300) - insets.top;
    expect(roomBeside(insets, -400, 800, 300)).toEqual({ ...insets, bottom });
    // At the top it would push what is fitted down, under the screen's foot.
    expect(roomBeside(insets, 400, 800, 300)).toEqual(roomBeside(insets, 400, 800));
  });
});
