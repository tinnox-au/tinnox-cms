import { WAYFINDING_V2_PLACE_KINDS } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  AMENITY_SYMBOLS,
  amenityDetail,
  amenitySymbol,
  BADGE_MIN_PX,
  initialsOf,
  labelDetail,
  metresPerPixel,
  NAME_MIN_PX,
} from './map-symbols.ts';

describe('initials for a badge with no logo', () => {
  it.each([
    ['Bean Theory', 'BT'],
    ['Loom', 'Lo'],
    ['Wren & Willow Books', 'WW'],
    ['koto sushi', 'KS'],
    ['7-Eleven', '7'],
    ['Éclair Atelier', 'ÉA'],
    ['  ', '?'],
    ['&', '&'],
  ])('%s → %s', (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });

  it('never splits a character made of two UTF-16 units', () => {
    expect(initialsOf('𝒜lpha 𝒷eta')).toBe('𝒜𝒷');
  });
});

describe('amenity symbols', () => {
  it('draws each amenity with a glyph or a short text, and shops as badges', () => {
    for (const [kind, symbol] of Object.entries(AMENITY_SYMBOLS)) {
      expect(symbol.glyph !== null || (symbol.text ?? '').length > 0, kind).toBe(true);
      expect((symbol.text ?? '').length, kind).toBeLessThanOrEqual(4);
    }
    for (const kind of ['toilet', 'accessible_toilet', 'lift', 'stairs', 'escalator'] as const) {
      expect(amenitySymbol(kind)).not.toBeNull();
    }
    for (const kind of ['shop', 'food', 'cafe', 'room', 'kiosk', 'office', 'library'] as const) {
      expect(amenitySymbol(kind)).toBeNull();
    }
  });

  it('names only kinds of the format', () => {
    const kinds: readonly string[] = WAYFINDING_V2_PLACE_KINDS;
    for (const kind of Object.keys(AMENITY_SYMBOLS)) expect(kinds).toContain(kind);
  });

  it('shows a symbol from its zoom, a name only for named kinds, and a marked one always', () => {
    const toilet = amenitySymbol('toilet');
    const entrance = amenitySymbol('entrance');
    if (toilet === null || entrance === null) throw new Error('no symbol');
    expect(amenityDetail(toilet, toilet.minZoom - 0.1, false)).toBe('none');
    expect(amenityDetail(toilet, 21, false)).toBe('badge');
    expect(amenityDetail(entrance, 21, false)).toBe('full');
    expect(amenityDetail(toilet, 10, true)).toBe('full');
  });
});

describe('what a shop label shows at a zoom', () => {
  const latitude = -30;

  it('hides the name, then the badge, as the shop gets smaller on screen', () => {
    const widthM = 14;
    // The zoom at which the shop is `px` pixels wide.
    const zoomFor = (px: number) => Math.log2((px * metresPerPixel(0, latitude)) / widthM);
    expect(labelDetail(zoomFor(NAME_MIN_PX) + 0.01, latitude, widthM, null, false)).toBe('full');
    expect(labelDetail(zoomFor(NAME_MIN_PX) - 0.01, latitude, widthM, null, false)).toBe('badge');
    expect(labelDetail(zoomFor(BADGE_MIN_PX) + 0.01, latitude, widthM, null, false)).toBe('badge');
    expect(labelDetail(zoomFor(BADGE_MIN_PX) - 0.01, latitude, widthM, null, false)).toBe('none');
  });

  it('shows a wider shop at a lower zoom than a narrow one', () => {
    expect(labelDetail(18, latitude, 60, null, false)).toBe('full');
    expect(labelDetail(18, latitude, 6, null, false)).toBe('none');
  });

  it('decides by zoom for a place in no shop, and always shows a start or a destination', () => {
    expect(labelDetail(16, latitude, null, null, false)).toBe('none');
    expect(labelDetail(18.2, latitude, null, null, false)).toBe('badge');
    expect(labelDetail(20, latitude, null, null, false)).toBe('full');
    expect(labelDetail(12, latitude, 2, null, true)).toBe('full');
  });

  it('needs room both ways for the badge: a deep, narrow shop and a wide, shallow one', () => {
    // 60 m wide at zoom 18 is about 140 px; 6 m deep about 14 px: no room for a badge.
    expect(labelDetail(18, latitude, 60, 6, false)).toBe('none');
    expect(labelDetail(18, latitude, 60, 30, false)).toBe('full');
  });

  it('measures metres a pixel as MapLibre does: halving with each zoom', () => {
    expect(metresPerPixel(0, 0)).toBeCloseTo(78_271.5, 0);
    expect(metresPerPixel(19, 0) * 2).toBeCloseTo(metresPerPixel(18, 0), 9);
  });
});
