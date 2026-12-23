/** Contract tests for the normalised wayfinding map (an invented site around 135.0, -30.0). */
import { describe, expect, it, vi } from 'vitest';
import {
  ABSOLUTE,
  countWayfindingVertices,
  WAYFINDING_AREA_KINDS,
  WAYFINDING_FILES,
  WAYFINDING_LIMITS,
  WAYFINDING_PLACE_KINDS,
  WayfindingAreaSchema,
  WayfindingMapSchema,
  WayfindingPlaceSchema,
  wayfindingPlaceNameKey,
  WayfindingRoadSchema,
  type WayfindingCoordinate,
  type WayfindingMap,
} from './index.ts';

const road = (points: WayfindingCoordinate[], name: string | null = null) => ({
  type: 'Feature' as const,
  geometry: { type: 'LineString' as const, coordinates: points },
  properties: { name, oneway: false, max_height_m: null as number | null },
});

const place = (name: string, point: WayfindingCoordinate) => ({
  type: 'Feature' as const,
  geometry: { type: 'Point' as const, coordinates: point },
  properties: { name, kind: 'dock' as const },
});

const area = (ring: WayfindingCoordinate[]) => ({
  type: 'Feature' as const,
  geometry: { type: 'Polygon' as const, coordinates: [ring] },
  properties: { name: null as string | null, kind: 'yard' as const },
});

const SQUARE: WayfindingCoordinate[] = [
  [135, -30],
  [135.001, -30],
  [135.001, -30.001],
  [135, -30.001],
  [135, -30],
];

/** A small valid map, built afresh so that a test may change its copy. */
function small(): WayfindingMap {
  return {
    roads: {
      type: 'FeatureCollection',
      features: [
        road(
          [
            [135, -30],
            [135.001, -30],
          ],
          'Gate Road',
        ),
      ],
    },
    places: { type: 'FeatureCollection', features: [place('Dock 1', [135.001, -30])] },
    areas: { type: 'FeatureCollection', features: [area(SQUARE)] },
  };
}

const accepts = (map: unknown) => WayfindingMapSchema.safeParse(map).success;

describe('the limits and the closed lists', () => {
  it('are the ones the design names', () => {
    expect(WAYFINDING_LIMITS).toEqual({
      maxFeaturesPerFile: 500,
      maxVertices: 5_000,
      maxNameLength: ABSOLUTE.maxNameLength,
      maxSiteSpanM: 20_000,
      maxHeightM: 10,
      coordinateDecimals: 7,
      maxLatitude: 85,
    });
    expect(WAYFINDING_FILES).toEqual(['roads', 'places', 'areas']);
    expect(WAYFINDING_PLACE_KINDS).toEqual([
      'gate',
      'dock',
      'parking',
      'kiosk',
      'weighbridge',
      'office',
    ]);
    expect(WAYFINDING_AREA_KINDS).toEqual(['building', 'yard', 'parking', 'other']);
  });
});

describe('the normalised map', () => {
  it('accepts a small map, and one with no areas', () => {
    expect(WayfindingMapSchema.parse(small())).toEqual(small());
    const bare = small();
    bare.areas.features = [];
    expect(accepts(bare)).toBe(true);
  });

  it('needs a road and a place', () => {
    const noRoads = small();
    noRoads.roads.features = [];
    expect(accepts(noRoads)).toBe(false);
    const noPlaces = small();
    noPlaces.places.features = [];
    expect(accepts(noPlaces)).toBe(false);
  });

  it('refuses a member it does not know, at every level', () => {
    expect(accepts({ ...small(), name: 'site' })).toBe(false);
    expect(accepts({ ...small(), roads: { ...small().roads, crs: null } })).toBe(false);
    expect(WayfindingRoadSchema.safeParse({ ...road(SQUARE.slice(0, 2)), id: 1 }).success).toBe(
      false,
    );
    const extra = road(SQUARE.slice(0, 2));
    expect(
      WayfindingRoadSchema.safeParse({
        ...extra,
        properties: { ...extra.properties, surface: 'gravel' },
      }).success,
    ).toBe(false);
  });

  it('takes coordinates as longitude then latitude, two numbers, in range', () => {
    const at = (point: unknown) =>
      WayfindingPlaceSchema.safeParse(place('Dock', point as never)).success;
    expect(at([135, -30])).toBe(true);
    expect(at([-180, 85])).toBe(true);
    // Past the latitude limit: no map is measured or drawn there.
    expect(at([-180, 85.0000001])).toBe(false);
    expect(at([0, -90])).toBe(false);
    expect(at([135, -30, 12])).toBe(false);
    expect(at([135])).toBe(false);
    expect(at([-30, 135])).toBe(false);
    expect(at([180.1, 0])).toBe(false);
    expect(at([Number.NaN, 0])).toBe(false);
    expect(at(['135', '-30'])).toBe(false);
  });

  it('holds a road to two points or more, a true or false oneway and a height above 0 up to 10', () => {
    const one = road([[135, -30]]);
    expect(WayfindingRoadSchema.safeParse(one).success).toBe(false);
    const withHeight = (value: unknown) =>
      WayfindingRoadSchema.safeParse({
        ...road(SQUARE.slice(0, 2)),
        properties: { name: null, oneway: true, max_height_m: value },
      }).success;
    expect(withHeight(null)).toBe(true);
    expect(withHeight(0.1)).toBe(true);
    expect(withHeight(10)).toBe(true);
    expect(withHeight(0)).toBe(false);
    expect(withHeight(10.5)).toBe(false);
    expect(withHeight('4')).toBe(false);
    expect(
      WayfindingRoadSchema.safeParse({
        ...road(SQUARE.slice(0, 2)),
        properties: { name: null, oneway: 'yes', max_height_m: null },
      }).success,
    ).toBe(false);
  });

  it('holds names to the text rules of every other name', () => {
    const named = (name: unknown) =>
      WayfindingPlaceSchema.safeParse({
        ...place('x', [135, -30]),
        properties: { name, kind: 'gate' },
      });
    expect(named('  Main Gate ').data?.properties.name).toBe('Main Gate');
    expect(named('').success).toBe(false);
    expect(named('   ').success).toBe(false);
    expect(named(null).success).toBe(false);
    expect(named('Main\nGate').success).toBe(false);
    expect(named('Main\u202eGate').success).toBe(false);
    expect(named('x'.repeat(WAYFINDING_LIMITS.maxNameLength)).success).toBe(true);
    expect(named('x'.repeat(WAYFINDING_LIMITS.maxNameLength + 1)).success).toBe(false);
    // A road or an area may go without a name; blank is stored as null.
    const blank = WayfindingRoadSchema.parse(road(SQUARE.slice(0, 2), '  '));
    expect(blank.properties.name).toBeNull();
  });

  // A name made only of these passes the text rules of every other name, and shows as nothing.
  it.each([
    ['a zero-width space', '\u200b'],
    ['a zero-width joiner and a word joiner', '\u200d\u2060'],
    ['a Hangul filler', '\u3164'],
    ['a halfwidth Hangul filler', '\uffa0'],
    ['a braille blank', '\u2800'],
    ['tag characters', '\u{e0041}\u{e007f}'],
    ['a soft hyphen', '\u00ad'],
    ['a variation selector', '\ufe0f'],
    ['several kinds, with spaces between', '\u200b \u3164\u00a0\u2800 \u{e0020}'],
  ])('refuses a place name made only of invisible characters: %s', (_what, name) => {
    const parsed = WayfindingPlaceSchema.safeParse(place(name, [135, -30]));
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues).toMatchObject([
      {
        path: ['properties', 'name'],
        code: 'custom',
        message: 'place name must contain a visible character',
      },
    ]);
    // The whole map refuses it too.
    const map = small();
    map.places.features = [place(name, [135.001, -30])];
    expect(accepts(map)).toBe(false);
  });

  // Half a surrogate pair is not text: it has no UTF-8 form, and the database refuses its JSON
  // escape inside a stored map document (migration 0027). Refused wherever it stands in a name.
  it.each([
    ['alone', '\ud83d'],
    ['a low half alone', '\ude00'],
    ['inside a name', 'Gate\ud8003'],
    ['at the end of a name', 'Gate 3\udbff'],
    ['the two halves the wrong way round', 'Gate \ude00\ud83d'],
  ])('refuses half a surrogate pair in a name, required or optional: %s', (_what, name) => {
    const parsed = WayfindingPlaceSchema.safeParse(place(name, [135, -30]));
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]).toMatchObject({
      path: ['properties', 'name'],
      message: 'place name contains a broken character',
    });
    const optional = WayfindingRoadSchema.safeParse(road(SQUARE.slice(0, 2), name));
    expect(optional.success).toBe(false);
    expect(optional.error?.issues.map((issue) => issue.message)).toEqual([
      'name contains a broken character',
    ]);
    // A whole pair is a character like any other.
    expect(WayfindingPlaceSchema.safeParse(place('Gate \ud83d\ude00', [135, -30])).success).toBe(
      true,
    );
  });

  it.each([
    ['a zero-width space', '\u200b'],
    ['a Hangul filler', '\u3164'],
    ['a braille blank', '\u2800'],
    ['tag characters', '\u{e0041}\u{e007f}'],
    ['several kinds, with spaces between', '\u200b \u3164\u00a0\u2800 \u{e0020}'],
  ])('stores a road or area name that shows nothing as no name: %s', (_what, name) => {
    expect(WayfindingRoadSchema.parse(road(SQUARE.slice(0, 2), name)).properties.name).toBeNull();
    const unnamed = { ...area(SQUARE), properties: { name, kind: 'yard' } };
    expect(WayfindingAreaSchema.parse(unnamed).properties.name).toBeNull();
    // One visible character among them is a name, kept as it was typed.
    const kept = WayfindingRoadSchema.parse(road(SQUARE.slice(0, 2), `${name}A`));
    expect(kept.properties.name).toBe(`${name}A`.trim());
  });

  it('takes a place name with one visible character among invisible ones, as it was typed', () => {
    const named = (name: string) =>
      WayfindingPlaceSchema.safeParse(place(name, [135, -30])).data?.properties.name;
    for (const name of [
      '\u200bA',
      '\u3164 7 \u2800',
      '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}',
      '\u260e\ufe0f',
      '\ub3c4\ud06c',
      '\u0301',
      '-',
    ]) {
      expect(named(name), JSON.stringify(name)).toBe(name);
    }
  });

  it('reports an empty place name once, by the rule every name has', () => {
    for (const name of ['', '   ', '\u00a0\ufeff']) {
      const issues = WayfindingPlaceSchema.safeParse(place(name, [135, -30])).error?.issues;
      expect(
        issues?.map((issue) => issue.code),
        JSON.stringify(name),
      ).toEqual(['too_small']);
    }
  });

  it('refuses a place name over the limit by its length alone, and never normalises it', () => {
    // NFKC turns one U+FDFA into 18 characters: megabytes of them in one name of a hostile file
    // became hundreds of megabytes before the name was refused, when the visible-character rule
    // was asked of a name already too long.
    const normalise = vi.spyOn(String.prototype, 'normalize');
    try {
      const over = WAYFINDING_LIMITS.maxNameLength + 1;
      for (const name of ['\ufdfa'.repeat(over), '\u200b'.repeat(over)]) {
        const issues = WayfindingPlaceSchema.safeParse(place(name, [135, -30])).error?.issues;
        expect(
          issues?.map((issue) => issue.code),
          JSON.stringify(name.slice(0, 2)),
        ).toEqual(['too_big']);
      }
      expect(normalise).not.toHaveBeenCalled();
      // At the limit the rule is asked as before.
      const invisible = '\u200b'.repeat(WAYFINDING_LIMITS.maxNameLength);
      const issues = WayfindingPlaceSchema.safeParse(place(invisible, [135, -30])).error?.issues;
      expect(issues?.map((issue) => issue.message)).toEqual([
        'place name must contain a visible character',
      ]);
    } finally {
      normalise.mockRestore();
    }
  });

  it('does not compare a name over the limit with the others, which would normalise it', () => {
    const normalise = vi.spyOn(String.prototype, 'normalize');
    try {
      const twice = small();
      const long = '\ufdfa'.repeat(WAYFINDING_LIMITS.maxNameLength + 1);
      twice.places.features = [place(long, [135, -30]), place(long, [135, -30])];
      const issues = WayfindingMapSchema.safeParse(twice).error?.issues;
      expect(issues?.map((issue) => issue.code)).toEqual(['too_big', 'too_big']);
      const lengths = normalise.mock.contexts.map((text) => String(text).length);
      expect(Math.max(0, ...lengths)).toBeLessThanOrEqual(WAYFINDING_LIMITS.maxNameLength);
    } finally {
      normalise.mockRestore();
    }
    // At the limit a name used twice is still found.
    const full = small();
    const name = 'a'.repeat(WAYFINDING_LIMITS.maxNameLength);
    full.places.features = [place(name, [135, -30]), place(name, [135, -30])];
    expect(WayfindingMapSchema.safeParse(full).error?.issues.map((issue) => issue.message)).toEqual(
      ['a place name must be unique in the map'],
    );
  });

  it('holds kinds to the closed lists', () => {
    const placeOf = (kind: string) =>
      WayfindingPlaceSchema.safeParse({
        ...place('x', [135, -30]),
        properties: { name: 'x', kind },
      });
    for (const kind of WAYFINDING_PLACE_KINDS) expect(placeOf(kind).success, kind).toBe(true);
    for (const kind of ['Gate', 'building', '']) expect(placeOf(kind).success, kind).toBe(false);
    const areaOf = (kind: string) =>
      WayfindingAreaSchema.safeParse({ ...area(SQUARE), properties: { name: null, kind } });
    for (const kind of WAYFINDING_AREA_KINDS) expect(areaOf(kind).success, kind).toBe(true);
    for (const kind of ['dock', 'Yard']) expect(areaOf(kind).success, kind).toBe(false);
  });

  it('holds a ring to four points or more, the last on the first', () => {
    expect(WayfindingAreaSchema.safeParse(area(SQUARE)).success).toBe(true);
    expect(WayfindingAreaSchema.safeParse(area(SQUARE.slice(0, 4))).success).toBe(false);
    const [first, second] = SQUARE;
    if (first === undefined || second === undefined) throw new Error('unreachable');
    expect(WayfindingAreaSchema.safeParse(area([first, second, first])).success).toBe(false);
    const empty = { ...area(SQUARE), geometry: { type: 'Polygon', coordinates: [] } };
    expect(WayfindingAreaSchema.safeParse(empty).success).toBe(false);
    // A hole is a second ring.
    const holed = area(SQUARE);
    holed.geometry.coordinates.push(SQUARE);
    expect(WayfindingAreaSchema.safeParse(holed).success).toBe(true);
  });

  it('refuses a place name used twice, and says which place', () => {
    const twice = small();
    twice.places.features.push(place('Dock 1', [135, -30]));
    const parsed = WayfindingMapSchema.safeParse(twice);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]).toMatchObject({
      path: ['places', 'features', 1, 'properties', 'name'],
      message: 'a place name must be unique in the map',
    });
  });

  // Pairs of names that look the same in the destination list.
  it.each([
    ['Dock 1', 'dock 1'],
    ['Dock 1', 'Dock  1'],
    ['Dock 1', 'Dock\u00a01'],
    ['Dock 1', 'Dock 1\u200b'],
    ['Caf\u00e9', 'Cafe\u0301'],
    ['Dock\u200d 1', 'DOCK 1'],
  ])('refuses %j and %j as two place names', (first, second) => {
    const twice = small();
    twice.places.features = [place(first, [135, -30]), place(second, [135.001, -30])];
    const parsed = WayfindingMapSchema.safeParse(twice);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(['places', 'features', 1, 'properties', 'name']);
  });

  it('keeps a place name as it was typed, and tells apart names that differ in more than looks', () => {
    const map = small();
    map.places.features = [place('Dock  1', [135, -30]), place('Dock 11', [135.001, -30])];
    expect(WayfindingMapSchema.parse(map).places.features[0]?.properties.name).toBe('Dock  1');
    expect(wayfindingPlaceNameKey('  Dock\u00a0\u00a01\u200b ')).toBe('dock 1');
  });

  it('compares names without the characters that draw nothing, so no two buttons look alike', () => {
    // A soft hyphen, a tag character, a Hangul filler, a variation selector, a braille blank and
    // a zero-width space between two spaces: each name shows as "Dock 1".
    const lookalikes = [
      'Do\u00adck 1',
      'Dock 1\u{e0041}',
      'Dock\u3164 1',
      'Dock 1\ufe0f',
      'Dock \u2800 1',
      'Dock \u200b 1',
    ];
    for (const name of lookalikes) expect(wayfindingPlaceNameKey(name)).toBe('dock 1');
    // A joiner or a variation selector between a letter and its accent must not keep the two
    // from composing.
    expect(wayfindingPlaceNameKey('Cafe\u200d\u0301')).toBe(wayfindingPlaceNameKey('Caf\u00e9'));
    expect(wayfindingPlaceNameKey('Cafe\ufe0f\u0301')).toBe(wayfindingPlaceNameKey('Caf\u00e9'));
    const map = small();
    map.places.features = [place('Dock 1', [135, -30]), place('Do\u00adck 1', [135.001, -30])];
    expect(accepts(map)).toBe(false);
  });

  it('takes 500 features in a file and refuses 501', () => {
    const full = small();
    full.places.features = Array.from({ length: 500 }, (_, n) => place(`Dock ${n}`, [135, -30]));
    expect(accepts(full)).toBe(true);
    full.places.features.push(place('One more', [135, -30]));
    expect(accepts(full)).toBe(false);
  });

  it('takes 5,000 coordinates in all and refuses one more', () => {
    const line = (count: number) =>
      Array.from({ length: count }, (_, n): WayfindingCoordinate => [135 + n * 1e-6, -30]);
    const full = small();
    full.roads.features = [road(line(4_994))];
    expect(countWayfindingVertices(full)).toBe(WAYFINDING_LIMITS.maxVertices);
    expect(accepts(full)).toBe(true);
    full.roads.features = [road(line(4_995))];
    const parsed = WayfindingMapSchema.safeParse(full);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toBe(
      'a map holds at most 5000 coordinates, this one has 5001',
    );
  });
});
