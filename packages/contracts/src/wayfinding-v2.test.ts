/** Contract tests for the format 2 wayfinding map (an invented building around 135.0, -30.0). */
import { describe, expect, it } from 'vitest';
import {
  ABSOLUTE,
  measureWayfindingV2,
  WAYFINDING_AUDIENCES,
  WAYFINDING_CONNECTOR_DIRECTIONS,
  WAYFINDING_CONNECTOR_KINDS,
  WAYFINDING_FORMAT_V2,
  WAYFINDING_MODES,
  WAYFINDING_PATH_ONEWAY,
  WAYFINDING_V2_PARSE,
  parseWayfindingMapV2,
  WAYFINDING_V2_AREA_KINDS,
  WAYFINDING_V2_CATEGORIES,
  WAYFINDING_V2_LAYERS,
  WAYFINDING_V2_LIMITS,
  WAYFINDING_V2_PLACE_KINDS,
  WayfindingConnectorV2Schema,
  WayfindingLevelV2Schema,
  WayfindingMapV2Schema,
  WayfindingPathV2Schema,
  WayfindingPlaceV2Schema,
  wayfindingRefKey,
  WayfindingRefSchema,
  WAYFINDING_AREA_KINDS,
  WAYFINDING_PLACE_KINDS,
  type WayfindingCoordinate,
  type WayfindingMapV2,
} from './index.ts';

const SQUARE: WayfindingCoordinate[] = [
  [135, -30],
  [135.001, -30],
  [135.001, -30.001],
  [135, -30.001],
  [135, -30],
];
const DOOR: WayfindingCoordinate = [135.0005, -30.0005];
const LIFT: WayfindingCoordinate = [135.0008, -30.0005];

const level = (ref: string, ordinal: number, building: string | null = 'main') => ({
  type: 'Feature' as const,
  geometry: { type: 'Polygon' as const, coordinates: [SQUARE] },
  properties: {
    ref,
    ordinal,
    name: `Level ${ordinal}`,
    short_name: `L${ordinal}`,
    building,
    outdoor: building === null,
    audience: 'public' as const,
  },
});

const path = (onLevel: string, points: WayfindingCoordinate[]) => ({
  type: 'Feature' as const,
  geometry: { type: 'LineString' as const, coordinates: points },
  properties: {
    ref: null as string | null,
    level: onLevel,
    name: null as string | null,
    modes: 'walk' as 'walk' | 'vehicle' | 'both',
    step_free: true,
    oneway: 'no' as 'no' | 'vehicles' | 'all',
    max_height_m: null as number | null,
    audience: 'public' as 'public' | 'hidden',
  },
});

const place = (ref: string, onLevel: string, name: string, point: WayfindingCoordinate) => ({
  type: 'Feature' as const,
  geometry: { type: 'Point' as const, coordinates: point },
  properties: {
    ref,
    level: onLevel,
    kind: 'room' as const,
    name,
    code: null as string | null,
    audience: 'public' as const,
  },
});

const lift = (levels: string[]) => ({
  type: 'Feature' as const,
  geometry: { type: 'MultiPoint' as const, coordinates: levels.map(() => LIFT) },
  properties: {
    ref: 'lift-a',
    kind: 'lift' as 'lift' | 'escalator' | 'entrance' | 'ramp',
    name: 'Lift A' as string | null,
    levels,
    modes: 'walk' as 'walk' | 'vehicle' | 'both',
    step_free: true,
    direction: 'both' as 'both' | 'forward' | 'backward',
    max_height_m: null as number | null,
    audience: 'public' as 'public' | 'hidden',
  },
});

/** A small valid building of two levels and a lift, built afresh so that a test may change it. */
function small(): WayfindingMapV2 {
  return {
    format: 2,
    levels: { type: 'FeatureCollection', features: [level('g', 0), level('l1', 1)] },
    buildings: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [SQUARE] },
          properties: { ref: 'main', name: 'Main Building', audience: 'public' },
        },
      ],
    },
    areas: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [SQUARE] },
          properties: { ref: 'hall', level: 'g', kind: 'lobby', name: null, audience: 'public' },
        },
      ],
    },
    places: {
      type: 'FeatureCollection',
      features: [place('door', 'g', 'Front Door', DOOR), place('r-1-01', 'l1', 'Room 1.01', DOOR)],
    },
    paths: {
      type: 'FeatureCollection',
      features: [path('g', [DOOR, LIFT]), path('l1', [LIFT, DOOR])],
    },
    connectors: { type: 'FeatureCollection', features: [lift(['g', 'l1'])] },
  };
}

const parse = (map: unknown) => WayfindingMapV2Schema.safeParse(map);
const accepts = (map: unknown) => parse(map).success;
const messages = (map: unknown) => parse(map).error?.issues.map((issue) => issue.message) ?? [];
/** `small()` changed by `change`. */
function changed(change: (map: WayfindingMapV2) => void): WayfindingMapV2 {
  const map = small();
  change(map);
  return map;
}
function first<T>(list: readonly T[]): T {
  const [item] = list;
  if (item === undefined) throw new Error('the list is empty');
  return item;
}

describe('the limits and the closed lists of format 2', () => {
  it('are the ones the plan names', () => {
    expect(WAYFINDING_FORMAT_V2).toBe(2);
    expect(WAYFINDING_V2_LIMITS).toEqual({
      maxFeatures: 20_000,
      maxCoordinates: 100_000,
      maxDocumentBytes: 8 * 1024 * 1024,
      maxLevels: 30,
      maxConnectors: 200,
      maxNameLength: ABSOLUTE.maxNameLength,
      maxShortNameLength: 8,
      maxCodeLength: 32,
      maxHoursLength: 120,
      maxRefLength: 64,
      minOrdinal: -20,
      maxOrdinal: 200,
      maxSiteSpanM: 20_000,
      maxLongitudeSpanDegrees: 3,
      maxHeightM: 10,
      coordinateDecimals: 7,
      maxLatitude: 85,
    });
    expect(WAYFINDING_V2_LAYERS).toEqual([
      'levels',
      'buildings',
      'areas',
      'places',
      'paths',
      'connectors',
    ]);
    expect(WAYFINDING_AUDIENCES).toEqual(['public', 'hidden']);
    expect(WAYFINDING_MODES).toEqual(['walk', 'vehicle', 'both']);
    expect(WAYFINDING_PATH_ONEWAY).toEqual(['no', 'vehicles', 'all']);
    expect(WAYFINDING_V2_PARSE).toEqual({ maxIssues: 50, maxFeatureValues: 100 });
    expect(WAYFINDING_CONNECTOR_KINDS).toEqual([
      'lift',
      'stairs',
      'escalator',
      'ramp',
      'travelator',
      'entrance',
    ]);
    expect(WAYFINDING_CONNECTOR_DIRECTIONS).toEqual(['both', 'forward', 'backward']);
    expect(WAYFINDING_V2_CATEGORIES).toEqual([
      'fashion',
      'food',
      'health',
      'services',
      'leisure',
      'home',
      'technology',
      'groceries',
      'major',
    ]);
  });

  it('keep every kind of format 1, so a format 1 map converts without loss', () => {
    for (const kind of WAYFINDING_PLACE_KINDS) expect(WAYFINDING_V2_PLACE_KINDS).toContain(kind);
    for (const kind of WAYFINDING_AREA_KINDS) expect(WAYFINDING_V2_AREA_KINDS).toContain(kind);
  });
});

describe('a format 2 document', () => {
  it('accepts a small building, and gives back exactly what it was given', () => {
    expect(parse(small()).data).toEqual(small());
  });

  it('accepts a map with no buildings, areas or connectors', () => {
    const bare = changed((map) => {
      map.levels.features = [level('ground', 0, null)];
      map.buildings.features = [];
      map.areas.features = [];
      map.connectors.features = [];
      map.places.features = [place('gate', 'ground', 'Main Gate', DOOR)];
      map.paths.features = [path('ground', [DOOR, LIFT])];
    });
    expect(accepts(bare)).toBe(true);
  });

  it('needs format 2, a level, a place and a path', () => {
    expect(accepts({ ...small(), format: 1 })).toBe(false);
    const { format: _format, ...unversioned } = small();
    expect(accepts(unversioned)).toBe(false);
    for (const layer of ['levels', 'places', 'paths'] as const) {
      const empty = changed((map) => {
        map[layer].features = [];
      });
      expect(accepts(empty), layer).toBe(false);
    }
  });

  it('refuses a member it does not know, at every depth', () => {
    expect(accepts({ ...small(), title: 'Site' })).toBe(false);
    expect(accepts({ ...small(), __proto__: null, constructor: 1 })).toBe(false);
    const map = small();
    expect(accepts({ ...map, paths: { ...map.paths, crs: {} } })).toBe(false);
    const one = first(map.paths.features);
    expect(WayfindingPathV2Schema.safeParse({ ...one, id: 7 }).success).toBe(false);
    expect(WayfindingPathV2Schema.safeParse({ ...one, bbox: [0, 0, 1, 1] }).success).toBe(false);
    expect(
      WayfindingPathV2Schema.safeParse({ ...one, properties: { ...one.properties, surface: 'x' } })
        .success,
    ).toBe(false);
    expect(
      WayfindingPathV2Schema.safeParse({ ...one, geometry: { ...one.geometry, bbox: [] } }).success,
    ).toBe(false);
  });

  it('takes a coordinate as longitude then latitude, two numbers and never a third', () => {
    const at = (point: unknown) =>
      WayfindingPlaceV2Schema.safeParse(place('door', 'g', 'Door', point as never)).success;
    expect(at([135, -30])).toBe(true);
    // A height is refused, not dropped: two points one above the other are two floors.
    expect(at([135, -30, 0])).toBe(false);
    expect(at([135, -30, 12.5])).toBe(false);
    expect(at([135])).toBe(false);
    expect(at([180.1, 0])).toBe(false);
    expect(at([Number.NaN, 0])).toBe(false);
    expect(at([Number.POSITIVE_INFINITY, 0])).toBe(false);
    expect(at(['135', '-30'])).toBe(false);
  });

  it('refuses a latitude past 85 degrees, north or south', () => {
    const at = (lat: number) =>
      WayfindingPlaceV2Schema.safeParse(place('door', 'g', 'Door', [135, lat])).success;
    expect(at(85)).toBe(true);
    expect(at(-85)).toBe(true);
    expect(at(85.0000001)).toBe(false);
    expect(at(-86)).toBe(false);
    expect(at(90)).toBe(false);
  });

  it('refuses a site across longitude 180, and any map wider than 3 degrees', () => {
    const across = changed((map) => {
      map.paths.features = [
        path('g', [
          [179.9999, -30],
          [-179.9999, -30],
        ]),
        path('l1', [LIFT, DOOR]),
      ];
    });
    expect(messages(across)).toEqual([
      expect.stringMatching(/within 3 degrees.*from -179\.9999 to 179\.9999.*longitude 180/),
    ]);
    const wide = (east: number) =>
      changed((map) => {
        first(map.places.features).geometry.coordinates = [east, -30];
      });
    expect(accepts(wide(138))).toBe(true);
    expect(accepts(wide(138.0011))).toBe(false);
  });
});

describe('references', () => {
  it('are letters, digits, dots, hyphens and underscores, from a letter or a digit', () => {
    for (const ref of ['a', '3.14', 'B-G.07', 'lift_a', 'x'.repeat(64), 'constructor']) {
      expect(WayfindingRefSchema.safeParse(ref).success, ref).toBe(true);
    }
    for (const ref of [
      '',
      'x'.repeat(65),
      '.hidden',
      '-a',
      '_a',
      '__proto__',
      'a b',
      'a/b',
      'a#b',
      'a&b',
      'café',
      'a​b',
      'a\n',
      7,
      null,
    ]) {
      expect(WayfindingRefSchema.safeParse(ref).success, JSON.stringify(ref)).toBe(false);
    }
    expect(wayfindingRefKey('B-G.07')).toBe('b-g.07');
  });

  it('are unique within a layer, whatever their capitals, and free to repeat across layers', () => {
    const twice = changed((map) => {
      map.places.features = [
        place('Door', 'g', 'Front Door', DOOR),
        place('door', 'g', 'Back', DOOR),
      ];
    });
    expect(parse(twice).error?.issues).toMatchObject([
      {
        path: ['places', 'features', 1, 'properties', 'ref'],
        message: 'a reference must be unique among the places',
      },
    ]);
    const shared = changed((map) => {
      // A place, an area, a level and a building may all be called "main".
      first(map.places.features).properties.ref = 'main';
      first(map.areas.features).properties.ref = 'main';
    });
    expect(accepts(shared)).toBe(true);
  });

  it('let a path go without one, any number of times', () => {
    expect(small().paths.features.map((one) => one.properties.ref)).toEqual([null, null]);
    const named = changed((map) => {
      for (const one of map.paths.features) one.properties.ref = 'corridor';
    });
    expect(messages(named)).toEqual(['a reference must be unique among the paths']);
  });

  it('to a level or a building name one that is there, letter for letter', () => {
    const cases: [string, (map: WayfindingMapV2) => void, (string | number)[]][] = [
      [
        'area',
        (map) => (first(map.areas.features).properties.level = 'l9'),
        ['areas', 'features', 0, 'properties', 'level'],
      ],
      [
        'place',
        (map) => (first(map.places.features).properties.level = 'G'),
        ['places', 'features', 0, 'properties', 'level'],
      ],
      [
        'path',
        (map) => (first(map.paths.features).properties.level = 'main'),
        ['paths', 'features', 0, 'properties', 'level'],
      ],
      [
        'level',
        (map) => (first(map.levels.features).properties.building = 'annex'),
        ['levels', 'features', 0, 'properties', 'building'],
      ],
      [
        'connector',
        (map) => (first(map.connectors.features).properties.levels = ['g', 'l2']),
        ['connectors', 'features', 0, 'properties', 'levels', 1],
      ],
    ];
    for (const [what, change, at] of cases) {
      const issues = parse(changed(change)).error?.issues;
      expect(issues, what).toHaveLength(1);
      expect(issues?.[0]?.path, what).toEqual(at);
    }
  });
});

describe('levels', () => {
  it('have a whole ordinal from -20 to 200, a name and a short name of 8 characters at most', () => {
    const one = (properties: Record<string, unknown>) =>
      WayfindingLevelV2Schema.safeParse({
        ...level('g', 0),
        properties: { ...level('g', 0).properties, ...properties },
      }).success;
    expect(one({ ordinal: -20 })).toBe(true);
    expect(one({ ordinal: 200 })).toBe(true);
    expect(one({ ordinal: -21 })).toBe(false);
    expect(one({ ordinal: 201 })).toBe(false);
    expect(one({ ordinal: 1.5 })).toBe(false);
    expect(one({ name: '' })).toBe(false);
    expect(one({ name: '​' })).toBe(false);
    expect(one({ short_name: 'Mezz' })).toBe(true);
    expect(one({ short_name: 'Mezzanine' })).toBe(false);
    expect(one({ short_name: 'ㅤ' })).toBe(false);
    expect(one({ building: null })).toBe(true);
    expect(one({ outdoor: 'yes' })).toBe(false);
    expect(one({ audience: 'staff' })).toBe(false);
  });

  it('are 30 at most', () => {
    const many = (count: number) =>
      changed((map) => {
        map.levels.features = Array.from({ length: count }, (_, n) => level(`l${n}`, n));
        map.connectors.features = [];
        for (const one of [...map.places.features, ...map.paths.features, ...map.areas.features]) {
          one.properties.level = 'l0';
        }
      });
    expect(accepts(many(30))).toBe(true);
    expect(accepts(many(31))).toBe(false);
  });
});

describe('places, paths and areas', () => {
  it('hold names to the text rules of every other name', () => {
    const named = (name: unknown) =>
      WayfindingPlaceV2Schema.safeParse({
        ...place('door', 'g', 'x', DOOR),
        properties: { ...place('door', 'g', 'x', DOOR).properties, name },
      });
    expect(named('  Front Door ').data?.properties.name).toBe('Front Door');
    expect(named('').success).toBe(false);
    expect(named(null).success).toBe(false);
    expect(named('Front\nDoor').success).toBe(false);
    expect(named('Front‮Door').success).toBe(false);
    expect(named('⠀').success).toBe(false);
    expect(named('x'.repeat(WAYFINDING_V2_LIMITS.maxNameLength + 1)).success).toBe(false);
  });

  // The database keeps a map's document as JSON text and refuses a string escape it cannot read
  // (migration 0027, wayfinding_map_version_document_json): a NUL, and half a surrogate pair,
  // which JSON.stringify writes as an escape. No label of an accepted map holds either, so an
  // accepted map is always text the database takes.
  it('refuse a NUL and half a surrogate pair in every label of a map', () => {
    const labels: readonly [string, (map: WayfindingMapV2, text: string) => void][] = [
      ['level name', (map, text) => (first(map.levels.features).properties.name = text)],
      [
        'level short name',
        (map, text) => (first(map.levels.features).properties.short_name = text),
      ],
      ['building name', (map, text) => (first(map.buildings.features).properties.name = text)],
      ['area name', (map, text) => (first(map.areas.features).properties.name = text)],
      ['place name', (map, text) => (first(map.places.features).properties.name = text)],
      ['place code', (map, text) => (first(map.places.features).properties.code = text)],
      ['path name', (map, text) => (first(map.paths.features).properties.name = text)],
      ['connector name', (map, text) => (first(map.connectors.features).properties.name = text)],
    ];
    for (const [what, set] of labels) {
      for (const broken of ['\ud800', 'G\ud8003', '\udc00x', 'x\udbff', '\ude00\ud83d']) {
        // A name that is nothing but the half is also told that it shows nothing.
        const refused = messages(changed((map) => set(map, broken)));
        expect(refused.length, `${what}: ${JSON.stringify(broken)}`).toBeGreaterThan(0);
        expect(refused[0]).toMatch(/ contains a broken character$/);
      }
      for (const nul of ['\u0000', 'G\u00003']) {
        const refused = messages(changed((map) => set(map, nul)));
        expect(refused.length, `${what}: ${JSON.stringify(nul)}`).toBeGreaterThan(0);
        expect(refused[0]).toMatch(/ must not contain control characters$/);
      }
    }
    // Every label at once with a whole pair in it: accepted, and written out with no escape
    // the database would refuse.
    const whole = parse(
      changed((map) => {
        for (const [, set] of labels) set(map, 'G \ud83d\ude00');
      }),
    );
    expect(whole.success).toBe(true);
    const text = JSON.stringify(whole.data);
    expect(text).toContain('G \ud83d\ude00');
    expect(text).not.toMatch(/\\u(?:0000|d[89a-f][0-9a-f]{2})/i);
    // What the rule keeps out, shown on the text itself.
    expect(JSON.stringify({ name: 'G\ud8003' })).toMatch(/\\ud800/);
  });

  it("says in its own words that a text is too long, never in the schema library's", () => {
    const cases: [number, (map: WayfindingMapV2, text: string) => void][] = [
      [
        WAYFINDING_V2_LIMITS.maxNameLength,
        (map, t) => (first(map.places.features).properties.name = t),
      ],
      [
        WAYFINDING_V2_LIMITS.maxNameLength,
        (map, t) => (first(map.paths.features).properties.name = t),
      ],
      [
        WAYFINDING_V2_LIMITS.maxCodeLength,
        (map, t) => (first(map.places.features).properties.code = t),
      ],
      [
        WAYFINDING_V2_LIMITS.maxShortNameLength,
        (map, t) => (first(map.levels.features).properties.short_name = t),
      ],
    ];
    for (const [max, set] of cases) {
      const parsed = parseWayfindingMapV2(changed((map) => set(map, 'n'.repeat(max + 1))));
      expect(parsed.ok ? [] : parsed.issues.map((issue) => issue.message)).toEqual([
        `text here can be at most ${max} characters`,
      ]);
      expect(parseWayfindingMapV2(changed((map) => set(map, 'n'.repeat(max)))).ok).toBe(true);
    }
  });
  it('let two places share a name: a place is found by its reference', () => {
    const toilets = changed((map) => {
      map.places.features = [
        place('wc-g', 'g', 'Toilets', DOOR),
        place('wc-1', 'l1', 'Toilets', DOOR),
      ];
    });
    expect(accepts(toilets)).toBe(true);
  });

  it('store a code, a path name or an area name that is blank or shows nothing as none', () => {
    const map = parse(
      changed((draft) => {
        first(draft.places.features).properties.code = ' ​ ';
        first(draft.paths.features).properties.name = 'ㅤ';
        first(draft.areas.features).properties.name = '   ';
        first(draft.connectors.features).properties.name = '⠀';
        first(draft.buildings.features).properties.name = '';
      }),
    ).data;
    expect(map?.places.features[0]?.properties.code).toBeNull();
    expect(map?.paths.features[0]?.properties.name).toBeNull();
    expect(map?.areas.features[0]?.properties.name).toBeNull();
    expect(map?.connectors.features[0]?.properties.name).toBeNull();
    expect(map?.buildings.features[0]?.properties.name).toBeNull();
    const coded = WayfindingPlaceV2Schema.parse({
      ...place('door', 'g', 'Door', DOOR),
      properties: { ...place('door', 'g', 'Door', DOOR).properties, code: ' 3.14 ' },
    });
    expect(coded.properties.code).toBe('3.14');
    expect(
      WayfindingPlaceV2Schema.safeParse({
        ...place('door', 'g', 'Door', DOOR),
        properties: { ...place('door', 'g', 'Door', DOOR).properties, code: 'x'.repeat(33) },
      }).success,
    ).toBe(false);
  });

  it('hold a path to two points or more, its modes, and a height above 0 up to 10', () => {
    const one = (properties: Record<string, unknown>, points = [DOOR, LIFT]) =>
      WayfindingPathV2Schema.safeParse({
        ...path('g', points),
        properties: { ...path('g', points).properties, ...properties },
      }).success;
    expect(one({})).toBe(true);
    expect(one({}, [DOOR])).toBe(false);
    for (const modes of WAYFINDING_MODES) expect(one({ modes })).toBe(true);
    expect(one({ modes: 'bicycle' })).toBe(false);
    expect(one({ modes: ['walk'] })).toBe(false);
    expect(one({ step_free: 'yes' })).toBe(false);
    expect(one({ max_height_m: 4.2, modes: 'vehicle' })).toBe(true);
    expect(one({ max_height_m: 0 })).toBe(false);
    expect(one({ max_height_m: 10.1 })).toBe(false);
    expect(one({ ref: 'corridor-3' })).toBe(true);
    expect(one({ ref: 'corridor 3' })).toBe(false);
  });

  it('say whom a one-way path binds: nobody, vehicles, or everyone', () => {
    const oneway = (modes: string, bound: string) =>
      WayfindingPathV2Schema.safeParse({
        ...path('g', [DOOR, LIFT]),
        properties: { ...path('g', [DOOR, LIFT]).properties, modes, oneway: bound },
      });
    // A path for both may be any of the three.
    for (const bound of WAYFINDING_PATH_ONEWAY) expect(oneway('both', bound).success).toBe(true);
    // A road no person walks: one-way for vehicles, or not at all.
    expect(oneway('vehicle', 'no').success).toBe(true);
    expect(oneway('vehicle', 'vehicles').success).toBe(true);
    expect(oneway('vehicle', 'all').error?.issues).toMatchObject([
      { path: ['properties', 'oneway'] },
    ]);
    // A turnstile lane: one-way for all, or not at all.
    expect(oneway('walk', 'no').success).toBe(true);
    expect(oneway('walk', 'all').success).toBe(true);
    expect(oneway('walk', 'vehicles').error?.issues).toMatchObject([
      { path: ['properties', 'oneway'] },
    ]);
    // Format 1's true and false are not format 2's.
    expect(oneway('vehicle', true as never).success).toBe(false);
    expect(oneway('vehicle', false as never).success).toBe(false);
  });

  it('hold kinds to the closed lists', () => {
    const placed = (kind: string) =>
      WayfindingPlaceV2Schema.safeParse({
        ...place('door', 'g', 'Door', DOOR),
        properties: { ...place('door', 'g', 'Door', DOOR).properties, kind },
      }).success;
    for (const kind of WAYFINDING_V2_PLACE_KINDS) expect(placed(kind), kind).toBe(true);
    expect(placed('Shop')).toBe(false);
    expect(placed('bar')).toBe(false);
    const filled = (kind: string) =>
      accepts(
        changed((map) => {
          first(map.areas.features).properties.kind = kind as never;
        }),
      );
    for (const kind of WAYFINDING_V2_AREA_KINDS) expect(filled(kind), kind).toBe(true);
    expect(filled('garden')).toBe(false);
  });

  it('let an area and a place say a category of the closed list, or leave it out', () => {
    const withArea = (category: unknown) =>
      changed((map) => {
        Object.assign(first(map.areas.features).properties, { category });
      });
    const withPlace = (members: Record<string, unknown>) =>
      changed((map) => {
        Object.assign(first(map.places.features).properties, members);
      });
    for (const category of WAYFINDING_V2_CATEGORIES) {
      expect(accepts(withArea(category)), category).toBe(true);
      expect(accepts(withPlace({ category })), category).toBe(true);
    }
    // A category is one of the list as written: never a name, a colour or null.
    for (const category of ['Fashion', 'toys', '#ff0000', '', null, 3, ['food']]) {
      expect(accepts(withArea(category)), String(category)).toBe(false);
      expect(accepts(withPlace({ category })), String(category)).toBe(false);
    }
    // The document comes back as it was given: with the category, or without the member.
    const kept = WayfindingMapV2Schema.parse(withPlace({ category: 'food' }));
    expect(first(kept.places.features).properties.category).toBe('food');
    const bare = WayfindingMapV2Schema.parse(changed(() => undefined));
    expect('category' in first(bare.places.features).properties).toBe(false);
    expect('category' in first(bare.areas.features).properties).toBe(false);
    expect('logo' in first(bare.places.features).properties).toBe(false);
  });

  it('let a place name a logo by a reference, and never by an address', () => {
    const logo = (value: unknown) =>
      changed((map) => {
        Object.assign(first(map.places.features).properties, { logo: value });
      });
    for (const ref of ['koto-sushi', 'A1', 'brand.v2', 'x'.repeat(64)]) {
      expect(accepts(logo(ref)), ref).toBe(true);
    }
    for (const ref of [
      'https://example.test/logo.png',
      '//example.test/logo.png',
      'logos/koto.png',
      '../koto',
      '.koto',
      'koto sushi',
      'data:image/png;base64,AAAA',
      'koto?x=1',
      'koto#x',
      'koto%2f',
      'x'.repeat(65),
      '',
      null,
      7,
    ]) {
      expect(accepts(logo(ref)), String(ref)).toBe(false);
    }
    // Only a place has one.
    expect(
      accepts(
        changed((map) => {
          Object.assign(first(map.areas.features).properties, { logo: 'koto-sushi' });
        }),
      ),
    ).toBe(false);
    // The bounded way in holds the same rules.
    expect(parseWayfindingMapV2(logo('koto-sushi')).ok).toBe(true);
    expect(parseWayfindingMapV2(logo('logos/koto.png')).ok).toBe(false);
  });

  it('let a place say its opening hours in one line, or leave them out', () => {
    const hours = (value: unknown) =>
      changed((map) => {
        Object.assign(first(map.places.features).properties, { hours: value });
      });
    for (const text of ['Mon to Fri 9 am to 5 pm', 'x'.repeat(120)]) {
      expect(accepts(hours(text)), text).toBe(true);
      expect(parseWayfindingMapV2(hours(text)).ok).toBe(true);
    }
    for (const text of ['', '  ', null, 9, 'x'.repeat(121), 'Mon\nTue', 'Mon \u202e9 to 5']) {
      expect(accepts(hours(text)), String(text)).toBe(false);
      expect(parseWayfindingMapV2(hours(text)).ok).toBe(false);
    }
    const bare = WayfindingMapV2Schema.parse(changed(() => undefined));
    expect('hours' in first(bare.places.features).properties).toBe(false);
  });
});

describe('connectors', () => {
  const connector = (change: (one: ReturnType<typeof lift>) => void) => {
    const one = lift(['g', 'l1']);
    change(one);
    return WayfindingConnectorV2Schema.safeParse(one);
  };

  it('have one point for each level they join, and join each level once', () => {
    expect(connector(() => undefined).success).toBe(true);
    expect(
      connector((one) => {
        one.geometry.coordinates = [LIFT, LIFT, LIFT];
      }).error?.issues,
    ).toMatchObject([{ path: ['properties', 'levels'], message: /3 points, 2 levels/ }]);
    expect(
      connector((one) => {
        one.properties.levels = ['g', 'G'];
      }).error?.issues,
    ).toMatchObject([{ message: 'a connector joins each level once' }]);
    expect(
      connector((one) => {
        one.properties.levels = ['g'];
        one.geometry.coordinates = [LIFT];
      }).success,
    ).toBe(false);
    for (const kind of WAYFINDING_CONNECTOR_KINDS) {
      expect(
        connector((one) => {
          one.properties.kind = kind as never;
        }).success,
        kind,
      ).toBe(true);
    }
    expect(
      connector((one) => {
        one.properties.direction = 'sideways' as never;
      }).success,
    ).toBe(false);
  });

  it('are for walking, unless a ramp or an entrance takes vehicles too, or only', () => {
    const taking = (kind: string, modes: string) =>
      connector((one) => {
        one.properties.kind = kind as never;
        one.properties.modes = modes as never;
      });
    for (const kind of WAYFINDING_CONNECTOR_KINDS) expect(taking(kind, 'walk').success).toBe(true);
    for (const kind of ['ramp', 'entrance']) {
      expect(taking(kind, 'vehicle').success, kind).toBe(true);
      expect(taking(kind, 'both').success, kind).toBe(true);
    }
    for (const kind of ['lift', 'stairs', 'escalator', 'travelator']) {
      for (const modes of ['vehicle', 'both']) {
        expect(taking(kind, modes).error?.issues, `${kind} ${modes}`).toMatchObject([
          { path: ['properties', 'modes'], message: /only a ramp or an entrance takes vehicles/ },
        ]);
      }
    }
    expect(taking('ramp', 'bicycle').success).toBe(false);
    const { modes: _modes, ...without } = lift(['g', 'l1']).properties;
    expect(
      WayfindingConnectorV2Schema.safeParse({ ...lift(['g', 'l1']), properties: without }).success,
    ).toBe(false);
  });

  it('may have a clearance, above 0 and up to 10 m, or none', () => {
    const high = (max_height_m: unknown) =>
      connector((one) => {
        one.properties.kind = 'ramp';
        one.properties.modes = 'vehicle';
        one.properties.max_height_m = max_height_m as never;
      }).success;
    expect(high(null)).toBe(true);
    expect(high(2.1)).toBe(true);
    expect(high(10)).toBe(true);
    expect(high(0)).toBe(false);
    expect(high(10.5)).toBe(false);
    expect(high('2.1')).toBe(false);
  });

  it('list their levels from the lowest ordinal up', () => {
    const downward = changed((map) => {
      first(map.connectors.features).properties.levels = ['l1', 'g'];
    });
    expect(messages(downward)).toEqual([
      "a connector's levels are listed from the lowest ordinal up",
    ]);
  });

  it('go both ways, forward or backward along their levels, whatever the ordinals', () => {
    for (const direction of WAYFINDING_CONNECTOR_DIRECTIONS) {
      const escalator = changed((map) => {
        first(map.connectors.features).properties.direction = direction;
      });
      expect(accepts(escalator), direction).toBe(true);
    }
    // An exit-only door between two levels of one ordinal: the order listed says which way.
    const door = (levels: string[], direction: 'both' | 'forward' | 'backward') =>
      changed((map) => {
        map.levels.features.push(level('ground', 0, null));
        const entrance = lift(levels);
        entrance.properties.ref = 'side-exit';
        entrance.properties.kind = 'entrance';
        entrance.properties.direction = direction;
        map.connectors.features.push(entrance);
      });
    expect(accepts(door(['g', 'ground'], 'forward'))).toBe(true);
    expect(accepts(door(['ground', 'g'], 'forward'))).toBe(true);
    expect(accepts(door(['ground', 'g'], 'backward'))).toBe(true);
    // The names the first draft had are gone.
    expect(accepts(door(['ground', 'g'], 'up' as never))).toBe(false);
  });

  it('as an entrance join exactly two levels of different buildings, the ground outside counting as one', () => {
    const entrance = (levels: string[], change: (map: WayfindingMapV2) => void = () => undefined) =>
      changed((map) => {
        map.levels.features.push(level('ground', 0, null), level('yard', 0, null));
        map.buildings.features.push({
          ...first(map.buildings.features),
          properties: { ref: 'annex', name: 'Annex', audience: 'public' },
        });
        map.levels.features.push(level('annex-g', 0, 'annex'), level('annex-1', 1, 'annex'));
        const door = lift(levels);
        door.properties.ref = 'door';
        door.properties.kind = 'entrance';
        map.connectors.features.push(door);
        change(map);
      });
    // The front door; a door between two wings; a bridge from one building's level 1 to another's.
    expect(accepts(entrance(['ground', 'g']))).toBe(true);
    expect(accepts(entrance(['g', 'annex-g']))).toBe(true);
    expect(accepts(entrance(['annex-g', 'l1']))).toBe(true);
    // Two floors of one building are joined by stairs or a lift, never by a door.
    expect(messages(entrance(['g', 'l1']))).toEqual([
      'an entrance joins levels of different buildings, or a building and the ground outside',
    ]);
    expect(messages(entrance(['ground', 'yard']))).toEqual([
      'an entrance joins levels of different buildings, or a building and the ground outside',
    ]);
    expect(messages(entrance(['ground', 'g', 'l1']))).toEqual([
      'an entrance joins exactly two levels',
    ]);
  });

  it('are 200 at most', () => {
    const many = (count: number) =>
      changed((map) => {
        map.connectors.features = Array.from({ length: count }, (_, n) => {
          const one = lift(['g', 'l1']);
          one.properties.ref = `lift-${n}`;
          return one;
        });
      });
    expect(accepts(many(200))).toBe(true);
    expect(accepts(many(201))).toBe(false);
  });
});

describe('the size of a document', () => {
  it('is counted over the six layers', () => {
    // Nine features. Coordinates: levels 5 + 5, building 5, area 5, places 1 + 1, paths 2 + 2,
    // connector 2.
    expect(measureWayfindingV2(small())).toEqual({
      features: 9,
      coordinates: 28,
      west: 135,
      east: 135.001,
    });
  });

  it('takes 100,000 coordinates in all and refuses one more', () => {
    const long = (count: number) =>
      changed((map) => {
        const used = measureWayfindingV2(map).coordinates - 2;
        first(map.paths.features).geometry.coordinates = Array.from(
          { length: count - used },
          (_, n): WayfindingCoordinate => [135 + n * 1e-7, -30],
        );
      });
    expect(accepts(long(WAYFINDING_V2_LIMITS.maxCoordinates))).toBe(true);
    expect(messages(long(WAYFINDING_V2_LIMITS.maxCoordinates + 1))).toEqual([
      'a map holds at most 100000 coordinates, this one has 100001',
    ]);
  });

  it('takes 20,000 features in all and refuses one more', () => {
    const crowded = (count: number) =>
      changed((map) => {
        const used = measureWayfindingV2(map).features - map.places.features.length;
        map.places.features = Array.from({ length: count - used }, (_, n) =>
          place(`p${n}`, 'g', 'Seat', DOOR),
        );
      });
    expect(accepts(crowded(WAYFINDING_V2_LIMITS.maxFeatures))).toBe(true);
    expect(messages(crowded(WAYFINDING_V2_LIMITS.maxFeatures + 1))).toEqual([
      'a map holds at most 20000 features, this one has 20001',
    ]);
  });

  it('lists the first 50 problems of a document and counts the rest', () => {
    const broken = changed((map) => {
      map.places.features = Array.from({ length: 60 }, (_, n) =>
        place(`p${n}`, 'nowhere', 'Seat', DOOR),
      );
    });
    const issues = parse(broken).error?.issues ?? [];
    expect(issues).toHaveLength(51);
    expect(issues[50]?.message).toBe('10 more problems of this kind are not listed');
  });
});

describe('levels of one building', () => {
  it('never share an ordinal; levels of different buildings, or of none, may', () => {
    const twice = changed((map) => {
      map.levels.features.push(level('mezz', 1));
    });
    expect(parse(twice).error?.issues).toMatchObject([
      {
        path: ['levels', 'features', 2, 'properties', 'ordinal'],
        message: 'two levels of one building never share an ordinal',
      },
    ]);
    const apart = changed((map) => {
      map.buildings.features.push({
        ...first(map.buildings.features),
        properties: { ref: 'annex', name: null, audience: 'public' },
      });
      map.levels.features.push(level('annex-g', 0, 'annex'), level('ground', 0, null));
      map.levels.features.push(level('yard', 0, null));
    });
    expect(accepts(apart)).toBe(true);
  });
});

describe('hidden and public', () => {
  it('keep everything on a hidden level hidden', () => {
    const hiddenLevel = (publicLayer: 'areas' | 'places' | 'paths' | null) =>
      changed((map) => {
        // The first floor and everything on it hidden, but for one layer.
        const upstairs = map.levels.features[1];
        if (upstairs !== undefined) upstairs.properties.audience = 'hidden';
        map.areas.features.push({
          ...first(map.areas.features),
          properties: { ...first(map.areas.features).properties, ref: 'store', level: 'l1' },
        });
        for (const layer of ['areas', 'places', 'paths'] as const) {
          for (const one of map[layer].features) {
            if (one.properties.level === 'l1' && layer !== publicLayer) {
              one.properties.audience = 'hidden';
            }
          }
        }
      });
    // A public lift may still serve the hidden floor: the public map drops that stop.
    expect(accepts(hiddenLevel(null))).toBe(true);
    for (const layer of ['areas', 'places', 'paths'] as const) {
      const issues = parse(hiddenLevel(layer)).error?.issues;
      expect(issues, layer).toHaveLength(1);
      expect(issues?.[0], layer).toMatchObject({
        path: [layer, 'features', 1, 'properties', 'audience'],
        message: 'everything on a hidden level is hidden',
      });
    }
  });

  it('keep every level of a hidden building hidden', () => {
    const hiddenBuilding = changed((map) => {
      first(map.buildings.features).properties.audience = 'hidden';
    });
    expect(messages(hiddenBuilding)).toEqual(
      expect.arrayContaining(['a level of a hidden building is hidden']),
    );
    const whole = changed((map) => {
      first(map.buildings.features).properties.audience = 'hidden';
      for (const layer of ['levels', 'areas', 'places', 'paths', 'connectors'] as const) {
        for (const one of map[layer].features) one.properties.audience = 'hidden';
      }
    });
    expect(accepts(whole)).toBe(true);
  });

  it('let a hidden feature lie on a public level', () => {
    const plant = changed((map) => {
      first(map.places.features).properties.audience = 'hidden';
      first(map.paths.features).properties.audience = 'hidden';
    });
    expect(accepts(plant)).toBe(true);
  });
});

// A document as JSON gives it, damaged by path: anything may be anywhere in it.
type Members = readonly (string | number)[];
const isHolder = (value: unknown): value is Record<string | number, unknown> =>
  typeof value === 'object' && value !== null;
function reach(root: unknown, members: Members): unknown {
  let value = root;
  for (const member of members) {
    if (!isHolder(value)) throw new Error(`nothing at ${members.join('.')}`);
    value = value[member];
  }
  return value;
}
function holderOf(
  root: unknown,
  members: Members,
): [Record<string | number, unknown>, string | number] {
  const holder = reach(root, members.slice(0, -1));
  const last = members[members.length - 1];
  if (!isHolder(holder) || last === undefined) throw new Error(`nothing at ${members.join('.')}`);
  return [holder, last];
}
function put(root: unknown, members: Members, value: unknown): void {
  const [holder, last] = holderOf(root, members);
  holder[last] = value;
}
function drop(root: unknown, members: Members): void {
  const [holder, last] = holderOf(root, members);
  Reflect.deleteProperty(holder, last);
}
function list(root: unknown, members: Members): unknown[] {
  const value = reach(root, members);
  if (!Array.isArray(value)) throw new Error(`no list at ${members.join('.')}`);
  return value;
}
/** `small()` as JSON gives it. */
const loose = (): unknown => JSON.parse(JSON.stringify(small()));
const PLACE_0 = ['places', 'features', 0] as const;
const PATH_0 = ['paths', 'features', 0] as const;
const AREA_0 = ['areas', 'features', 0] as const;
const LEVEL_0 = ['levels', 'features', 0] as const;
const CONNECTOR_0 = ['connectors', 'features', 0] as const;

describe('the bounded way in, for a document from outside', () => {
  const outside = (map: unknown, maxIssues?: number) =>
    parseWayfindingMapV2(map, maxIssues === undefined ? {} : { maxIssues });
  const issuesOf = (map: unknown, maxIssues?: number) => {
    const parsed = outside(map, maxIssues);
    if (parsed.ok) throw new Error('the document was accepted');
    return parsed;
  };

  it('gives the document the schema gives, for a document that is sound', () => {
    expect(outside(loose())).toEqual({ ok: true, map: WayfindingMapV2Schema.parse(small()) });
    // Normalised as the schema normalises: a trimmed name, a blank one null.
    const untidy = changed((map) => {
      first(map.places.features).properties.name = '  Front Door ';
      first(map.paths.features).properties.name = '  ';
    });
    const tidied = outside(untidy);
    if (!tidied.ok) throw new Error('refused');
    expect(tidied.map.places.features[0]?.properties.name).toBe('Front Door');
    expect(tidied.map.paths.features[0]?.properties.name).toBeNull();
    // The document given is left as it was.
    expect(first(untidy.places.features).properties.name).toBe('  Front Door ');
  });

  // Each case is `small()` damaged once. The two ways in must agree on every one of them.
  const DAMAGE: [string, (map: unknown) => void][] = [
    ['format 1', (map) => put(map, ['format'], 1)],
    ['no format', (map) => drop(map, ['format'])],
    ['a member too many', (map) => put(map, ['title'], 'Site')],
    ['a layer missing', (map) => drop(map, ['buildings'])],
    ['a layer that is a list', (map) => put(map, ['areas'], [])],
    ['a layer with a crs', (map) => put(map, ['paths', 'crs'], {})],
    ['a layer of another type', (map) => put(map, ['paths', 'type'], 'GeometryCollection')],
    ['features that are not a list', (map) => put(map, ['places', 'features'], { 0: 1 })],
    ['no levels', (map) => put(map, ['levels', 'features'], [])],
    ['no places', (map) => put(map, ['places', 'features'], [])],
    ['no paths', (map) => put(map, ['paths', 'features'], [])],
    ['a feature that is null', (map) => put(map, PATH_0, null)],
    ['a feature that is a number', (map) => put(map, ['places', 'features', 1], 7)],
    ['a feature with an id', (map) => put(map, [...PATH_0, 'id'], 1)],
    ['a feature with no geometry', (map) => drop(map, [...PATH_0, 'geometry'])],
    ['a null geometry', (map) => put(map, [...PLACE_0, 'geometry'], null)],
    ['a geometry of another type', (map) => put(map, [...PATH_0, 'geometry', 'type'], 'Point')],
    ['a geometry with a bbox', (map) => put(map, [...PATH_0, 'geometry', 'bbox'], [])],
    ['a third coordinate', (map) => list(map, [...PATH_0, 'geometry', 'coordinates', 0]).push(5)],
    [
      'a coordinate of one number',
      (map) => list(map, [...PATH_0, 'geometry', 'coordinates', 0]).pop(),
    ],
    [
      'a coordinate of text',
      (map) => put(map, [...PLACE_0, 'geometry', 'coordinates'], ['1', '2']),
    ],
    [
      'a coordinate that is null',
      (map) => put(map, [...PATH_0, 'geometry', 'coordinates', 1], null),
    ],
    ['coordinates that are a number', (map) => put(map, [...PATH_0, 'geometry', 'coordinates'], 5)],
    ['a latitude of 86', (map) => put(map, [...PLACE_0, 'geometry', 'coordinates'], [135, 86])],
    ['a longitude of 181', (map) => put(map, [...PLACE_0, 'geometry', 'coordinates'], [181, -30])],
    [
      'an infinite longitude',
      (map) => put(map, [...PLACE_0, 'geometry', 'coordinates', 0], Number.POSITIVE_INFINITY),
    ],
    ['a path of one point', (map) => list(map, [...PATH_0, 'geometry', 'coordinates']).pop()],
    ['a ring left open', (map) => list(map, [...AREA_0, 'geometry', 'coordinates', 0]).pop()],
    [
      'a ring nested once too often',
      (map) => put(map, [...AREA_0, 'geometry', 'coordinates'], [[SQUARE]]),
    ],
    ['a ring not nested enough', (map) => put(map, [...AREA_0, 'geometry', 'coordinates'], SQUARE)],
    ['an unknown property', (map) => put(map, [...PLACE_0, 'properties', 'colour'], 'red')],
    ['a property missing', (map) => drop(map, [...PLACE_0, 'properties', 'code'])],
    ['null properties', (map) => put(map, [...PLACE_0, 'properties'], null)],
    ['a bad reference', (map) => put(map, [...PLACE_0, 'properties', 'ref'], 'a b')],
    [
      'a name with a direction override',
      (map) => put(map, [...PLACE_0, 'properties', 'name'], 'A‮B'),
    ],
    ['an invisible name', (map) => put(map, [...PLACE_0, 'properties', 'name'], '​')],
    ['an ordinal and a half', (map) => put(map, [...LEVEL_0, 'properties', 'ordinal'], 1.5)],
    [
      'a walk path one-way for vehicles',
      (map) => put(map, [...PATH_0, 'properties', 'oneway'], 'vehicles'),
    ],
    ['a lift for vehicles', (map) => put(map, [...CONNECTOR_0, 'properties', 'modes'], 'both')],
    [
      'a connector of one level',
      (map) => put(map, [...CONNECTOR_0, 'properties', 'levels'], ['g']),
    ],
    [
      'a reference used twice',
      (map) => put(map, ['places', 'features', 1, 'properties', 'ref'], 'DOOR'),
    ],
    ['a level that is not there', (map) => put(map, [...PATH_0, 'properties', 'level'], 'l9')],
    [
      'a building that is not there',
      (map) => put(map, [...LEVEL_0, 'properties', 'building'], 'x'),
    ],
    [
      'two levels of one ordinal',
      (map) => put(map, ['levels', 'features', 1, 'properties', 'ordinal'], 0),
    ],
    [
      'a public place on a hidden level',
      (map) => put(map, [...LEVEL_0, 'properties', 'audience'], 'hidden'),
    ],
    [
      'connector levels the wrong way up',
      (map) => put(map, [...CONNECTOR_0, 'properties', 'levels'], ['l1', 'g']),
    ],
    [
      'a site across longitude 180',
      (map) => put(map, [...PLACE_0, 'geometry', 'coordinates'], [-179.9, -30]),
    ],
  ];

  it.each(DAMAGE)('refuses what the schema refuses: %s', (_what, damage) => {
    const map = loose();
    damage(map);
    expect(WayfindingMapV2Schema.safeParse(map).success).toBe(false);
    const parsed = outside(map);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.issues.length).toBeGreaterThan(0);
    expect(parsed.truncated).toBe(false);
    for (const issue of parsed.issues) expect(issue.message).not.toBe('');
  });

  it('refuses a document that is not an object, and an own __proto__ member', () => {
    for (const value of [null, undefined, 7, 'map', [], [small()]]) {
      expect(issuesOf(value).issues).toEqual([
        { path: [], message: 'a map is an object with a format and six layers' },
      ]);
      expect(WayfindingMapV2Schema.safeParse(value).success).toBe(false);
    }
    const polluted: unknown = JSON.parse(
      JSON.stringify(small()).replace('{"format":2', '{"__proto__":{"polluted":1},"format":2'),
    );
    expect(issuesOf(polluted).issues).toEqual([
      { path: [], message: 'a map has no member "__proto__"' },
    ]);
    expect(reach({}, ['polluted'])).toBeUndefined();
  });

  it('says where a problem is, from the top of the document', () => {
    const map = changed((draft) => {
      first(draft.places.features).properties.ref = 'a b';
    });
    expect(issuesOf(map).issues).toMatchObject([
      { path: ['places', 'features', 0, 'properties', 'ref'] },
    ]);
    const third = loose();
    list(third, ['paths', 'features', 1, 'geometry', 'coordinates', 1]).push(12.5);
    expect(issuesOf(third).issues).toMatchObject([
      {
        path: ['paths', 'features', 1, 'geometry', 'coordinates', 1],
        message: /two numbers.*the rest of this feature was not read/,
      },
    ]);
  });

  it('stops at 50 problems, or at the number asked for, and says the list is not complete', () => {
    const map = loose();
    put(
      map,
      ['places', 'features'],
      Array.from({ length: 300 }, (_, n) => ({ ...place(`p${n}`, 'g', 'Seat', DOOR), id: n })),
    );
    const stopped = issuesOf(map);
    expect(stopped.issues).toHaveLength(50);
    expect(stopped.truncated).toBe(true);
    expect(issuesOf(map, 3).issues).toHaveLength(3);
    expect(issuesOf(map, 3).truncated).toBe(true);
    expect(issuesOf(map, 0).issues).toHaveLength(1);
    expect(issuesOf(map, Number.NaN).issues).toHaveLength(50);
    // Under the number asked for: every problem is listed, and the list is complete.
    const few = issuesOf(map, 1_000);
    expect(few.issues).toHaveLength(300);
    expect(few.truncated).toBe(false);
  });

  it('names a member a feature should not have briefly, however long its name', () => {
    const map = small();
    const properties = ['places', 'features', 0, 'properties'];
    for (const key of ['x'.repeat(200_000), 'a', 'b', 'c', 'd']) put(map, [...properties, key], 1);
    expect(issuesOf(map).issues).toEqual([
      {
        path: properties,
        message: `a feature has no member "${'x'.repeat(40)}...", "a", "b" and 2 more`,
      },
    ]);
  });

  it('shows a member name without the characters that turn a message round or break its line', () => {
    // A right-to-left override, a line break, a zero-width space, a line separator and half a
    // surrogate pair, in the name of a member of the map and of a member of a feature.
    const hostile = 'gro\u202eund\n\u200b\u2028\ud800';
    const map = small();
    put(map, [hostile], 1);
    put(map, ['places', 'features', 0, 'properties', hostile], 1);
    const messages = issuesOf(map).issues.map(({ message }) => message);
    expect(messages).toEqual(['a map has no member "ground"']);
    const feature = small();
    put(feature, ['places', 'features', 0, 'properties', hostile], 1);
    expect(issuesOf(feature).issues.map(({ message }) => message)).toEqual([
      'a feature has no member "ground"',
    ]);
    // Cut at 40 characters, counted whole: a pair of surrogates is never split.
    const long = small();
    put(long, ['\u{1f600}'.repeat(50)], 1);
    expect(issuesOf(long).issues[0]?.message).toBe(
      `a map has no member "${'\u{1f600}'.repeat(40)}..."`,
    );
  });

  it('says it stopped when the coordinates ran past the limit, with one problem listed', () => {
    const map = changed((draft) => {
      first(draft.paths.features).geometry.coordinates = Array.from(
        { length: WAYFINDING_V2_LIMITS.maxCoordinates + 1 },
        (_, n) => [138.6 + n * 1e-7, -34.9],
      );
    });
    const parsed = issuesOf(map);
    expect(parsed.issues).toHaveLength(1);
    expect(parsed.truncated).toBe(true);
  });

  it('lists the problems that hold the layers together only for sound features, 50 at most', () => {
    const map = changed((draft) => {
      draft.places.features = Array.from({ length: 80 }, (_, n) =>
        place(`p${n}`, 'nowhere', 'Seat', DOOR),
      );
    });
    const parsed = issuesOf(map);
    expect(parsed.issues).toHaveLength(50);
    expect(parsed.truncated).toBe(true);
    expect(parsed.issues[0]).toEqual({
      path: ['places', 'features', 0, 'properties', 'level'],
      message: 'no level has this reference',
    });
  });

  it('reads no feature of a document whose layers are too large', () => {
    const crowded = loose();
    // Not one of these is a feature; none is looked at.
    put(
      crowded,
      ['connectors', 'features'],
      Array.from({ length: 201 }, () => null),
    );
    expect(issuesOf(crowded).issues).toEqual([
      {
        path: ['connectors', 'features'],
        message: 'a map has 0 to 200 connectors, this one has 201',
      },
    ]);
    const many = changed((draft) => {
      const seat = place('p', 'g', 'Seat', DOOR);
      draft.places.features = Array.from({ length: 12_000 }, () => seat);
      draft.areas.features = Array.from({ length: 12_000 }, () => first(small().areas.features));
    });
    expect(issuesOf(many).issues).toEqual([
      { path: [], message: 'a map holds at most 20000 features, this one has 24006' },
    ]);
  });

  it('refuses a million bad coordinates after the first, and too many good ones without reading on', () => {
    const bad = loose();
    put(
      bad,
      [...PATH_0, 'geometry', 'coordinates'],
      Array.from({ length: 1_000_000 }, () => [999, 999]),
    );
    const refused = issuesOf(bad);
    expect(refused.issues).toHaveLength(1);
    expect(refused.issues[0]?.path).toEqual(['paths', 'features', 0, 'geometry', 'coordinates', 0]);

    const long = loose();
    put(
      long,
      [...PATH_0, 'geometry', 'coordinates'],
      Array.from({ length: 100_001 }, (_, n) => [135 + n * 1e-7, -30]),
    );
    expect(issuesOf(long).issues).toEqual([
      { path: [], message: 'a map holds at most 100000 coordinates, this one has more' },
    ]);
  });

  it('refuses unread a feature that holds more than a feature can', () => {
    const bloated = loose();
    put(
      bloated,
      [...CONNECTOR_0, 'properties', 'levels'],
      Array.from({ length: 100_000 }, () => 7),
    );
    expect(issuesOf(bloated).issues).toEqual([
      {
        path: ['connectors', 'features', 0],
        message: 'a feature holds more than any feature of a map does; it was not read',
      },
    ]);
    // A connector that joins all 30 levels is well inside what a feature can hold.
    const tall = changed((draft) => {
      draft.levels.features = Array.from({ length: 30 }, (_, n) => level(`l${n}`, n));
      for (const one of [
        ...draft.places.features,
        ...draft.paths.features,
        ...draft.areas.features,
      ]) {
        one.properties.level = 'l0';
      }
      draft.connectors.features = [lift(Array.from({ length: 30 }, (_, n) => `l${n}`))];
    });
    expect(outside(tall).ok).toBe(true);
  });

  it('is not sent down a list nested a hundred thousand deep', () => {
    let nested: unknown = 1;
    for (let depth = 0; depth < 100_000; depth += 1) nested = [nested];
    const deep = loose();
    put(deep, [...AREA_0, 'geometry', 'coordinates'], [[nested, [135, -30]]]);
    expect(issuesOf(deep).issues).toMatchObject([
      { path: ['areas', 'features', 0, 'geometry', 'coordinates', 0, 0] },
    ]);
    const deepProperty = loose();
    put(deepProperty, [...PLACE_0, 'properties', 'name'], nested);
    expect(issuesOf(deepProperty).issues).toMatchObject([{ path: ['places', 'features', 0] }]);
  });

  it('takes a document at the limits: 20,000 features and 100,000 coordinates', () => {
    const full = changed((draft) => {
      const used = measureWayfindingV2(draft);
      const seats = WAYFINDING_V2_LIMITS.maxFeatures - used.features;
      draft.places.features.push(
        ...Array.from({ length: seats }, (_, n) => place(`p${n}`, 'g', 'Seat', DOOR)),
      );
      const left = WAYFINDING_V2_LIMITS.maxCoordinates - used.coordinates - seats;
      first(draft.paths.features).geometry.coordinates.push(
        ...Array.from({ length: left }, (_, n): WayfindingCoordinate => [135 + n * 1e-7, -30]),
      );
    });
    expect(measureWayfindingV2(full)).toMatchObject({ features: 20_000, coordinates: 100_000 });
    expect(outside(full)).toEqual({ ok: true, map: WayfindingMapV2Schema.parse(full) });
  });
});
