import { WAYFINDING_V2_PLACE_KINDS } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  AMENITY_PRIORITY,
  AMENITY_SYMBOLS,
  amenityDetail,
  amenityRank,
  amenitySymbol,
  declutter,
  placeSigns,
  SIGN_GAP_PX,
  detailOnLevel,
  SPARSE_LEVEL_PLACES,
  spotAt,
  TAP_REACH_PX,
  nameFits,
  SYMBOL_GAP_PX,
  BADGE_MIN_PX,
  initialsOf,
  labelDetail,
  metresPerPixel,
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

  it('offers the name with the badge once the badge fits, and nothing before', () => {
    const widthM = 14;
    // The zoom at which the shop is `px` pixels wide.
    const zoomFor = (px: number) => Math.log2((px * metresPerPixel(0, latitude)) / widthM);
    expect(labelDetail(zoomFor(BADGE_MIN_PX) + 0.01, latitude, widthM, null, false)).toBe('full');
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

describe("whether a shop's name fits in its shop", () => {
  it('fits when no word is wider than the room and the label is no taller than the shop', () => {
    expect(nameFits({ scrollWidth: 80, clientWidth: 80, height: 50 }, 50)).toBe(true);
    // A pixel of rounding is allowed.
    expect(nameFits({ scrollWidth: 81, clientWidth: 80, height: 40 }, 50)).toBe(true);
  });

  it('does not fit with a word wider than the room, or a label taller than the shop', () => {
    expect(nameFits({ scrollWidth: 96, clientWidth: 80, height: 40 }, 50)).toBe(false);
    expect(nameFits({ scrollWidth: 80, clientWidth: 80, height: 51 }, 50)).toBe(false);
  });
});

describe('amenity symbols that would overlap', () => {
  const spot = (id: string, x: number, y: number, rank: number) => ({ id, x, y, rank });

  it('shows the one with priority and hides the other: the accessible toilet before the toilet', () => {
    const toilet = amenityRank('toilet', false);
    const accessible = amenityRank('accessible_toilet', false);
    expect(accessible).toBeLessThan(toilet);
    const hidden = declutter([spot('wc', 100, 100, toilet), spot('acc', 110, 100, accessible)]);
    expect([...hidden]).toEqual(['wc']);
  });

  it('shows both once zooming in has parted them', () => {
    const hidden = declutter([
      spot('wc', 100, 100, amenityRank('toilet', false)),
      spot('acc', 100 + SYMBOL_GAP_PX, 100, amenityRank('accessible_toilet', false)),
    ]);
    expect(hidden.size).toBe(0);
  });

  it('keeps a start or a destination whatever its kind, and gives the same answer in any order', () => {
    const spots = [
      spot('atm', 0, 0, amenityRank('atm', true)),
      spot('info', 5, 0, amenityRank('information', false)),
      spot('lift', 10, 0, amenityRank('lift', false)),
    ];
    expect([...declutter(spots)].sort()).toEqual(['info', 'lift']);
    expect([...declutter([...spots].reverse())].sort()).toEqual(['info', 'lift']);
  });

  it('ranks every amenity kind it lists, once', () => {
    expect(new Set(AMENITY_PRIORITY).size).toBe(AMENITY_PRIORITY.length);
    for (const kind of Object.keys(AMENITY_SYMBOLS)) {
      expect(AMENITY_PRIORITY, kind).toContain(kind);
    }
  });
});

describe('the marker a tap lands on', () => {
  const at = (id: string, x: number, y: number, rank = 0) => ({ id, x, y, rank });

  it('is the nearest within reach, and none beyond it', () => {
    const spots = [at('a', 100, 100), at('b', 130, 100)];
    expect(spotAt(spots, 112, 100)).toBe('a');
    expect(spotAt(spots, 120, 100)).toBe('b');
    expect(spotAt(spots, 100, 100 + TAP_REACH_PX)).toBe('a');
    expect(spotAt(spots, 100, 101 + TAP_REACH_PX)).toBeNull();
    expect(spotAt([], 0, 0)).toBeNull();
  });

  it('breaks a tie by rank, then by id, whatever the order given', () => {
    const spots = [at('b', 10, 0, 1), at('a', -10, 0, 1), at('c', 0, 10, 0)];
    expect(spotAt(spots, 0, 0)).toBe('c');
    expect(spotAt([...spots].reverse(), 0, 0)).toBe('c');
    expect(spotAt(spots.slice(0, 2), 0, 0)).toBe('a');
    expect(spotAt(spots.slice(0, 2).reverse(), 0, 0)).toBe('a');
  });
});

describe('markers on a sparse level', () => {
  it('shows the symbol the zoom would hide, and leaves a crowded level to the zoom', () => {
    expect(detailOnLevel('none', 6)).toBe('badge');
    expect(detailOnLevel('none', SPARSE_LEVEL_PLACES)).toBe('badge');
    expect(detailOnLevel('none', SPARSE_LEVEL_PLACES + 1)).toBe('none');
    expect(detailOnLevel('full', 6)).toBe('full');
    expect(detailOnLevel('badge', 60)).toBe('badge');
  });
});

describe('emergency symbols', () => {
  const sign = (id: string, kind: 'aed' | 'first_aid' | 'assembly_point', x: number, y = 0) => ({
    id,
    x,
    y,
    rank: amenityRank(kind, false),
  });
  const apart = (spots: readonly { x: number; y: number }[]) =>
    spots.every((a, n) =>
      spots.slice(n + 1).every((b) => Math.hypot(a.x - b.x, a.y - b.y) >= SIGN_GAP_PX - 1e-9),
    );

  it('come before every other, by the one order of them', () => {
    expect(AMENITY_PRIORITY.slice(0, 3)).toEqual(['aed', 'first_aid', 'assembly_point']);
  });

  it('show with their names at every zoom', () => {
    for (const kind of ['aed', 'first_aid', 'assembly_point'] as const) {
      const symbol = amenitySymbol(kind);
      if (symbol === null) throw new Error(kind);
      for (const zoom of [3, 15, 18, 21]) expect(amenityDetail(symbol, zoom, false)).toBe('full');
    }
  });

  it('are parted where they would overlap, the first of them at its own place', () => {
    const placed = placeSigns([
      sign('oval', 'assembly_point', 0),
      sign('room', 'first_aid', 4),
      sign('lobby', 'aed', 2),
    ]);
    expect(placed.map(({ id }) => id)).toEqual(['lobby', 'room', 'oval']);
    expect(placed[0]).toMatchObject({ x: 2, y: 0 });
    expect(apart(placed)).toBe(true);
  });

  it('stay where they are when they are apart, and off the start and the destination', () => {
    const far = [sign('a', 'aed', 0), sign('b', 'aed', SIGN_GAP_PX)];
    expect(placeSigns(far)).toEqual(far);
    const pin = { id: 'pin', x: 0, y: 0, rank: -1 };
    expect(apart([pin, ...placeSigns([sign('a', 'aed', 0)], [pin])])).toBe(true);
  });

  it('stand clear of what lies over the map where they can, and show where they cannot', () => {
    const button = { left: -10, top: -60, right: 60, bottom: 60 };
    const [moved] = placeSigns([sign('a', 'aed', 0)], [], [button]);
    expect((moved?.x ?? 0) + SIGN_GAP_PX / 2).toBeLessThanOrEqual(-10);
    const all = { left: -500, top: -500, right: 500, bottom: 500 };
    expect(placeSigns([sign('a', 'aed', 0)], [], [all])).toEqual([sign('a', 'aed', 0)]);
  });

  it('leave out what has no room near by, and hide any other symbol under them', () => {
    const many = Array.from({ length: 60 }, (_, n) => sign(`a${String(n)}`, 'aed', n / 10));
    const placed = placeSigns(many);
    expect(placed.length).toBeGreaterThan(3);
    expect(placed.length).toBeLessThan(60);
    expect(apart(placed)).toBe(true);
    const info = { id: 'info', x: 5, y: 0, rank: amenityRank('information', false) };
    expect([...declutter([info], undefined, placeSigns([sign('a', 'aed', 0)]))]).toEqual(['info']);
  });
});
