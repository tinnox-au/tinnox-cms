/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  measureWayfindingV2,
  parseWayfindingMapV2,
  WAYFINDING_FILES,
  WAYFINDING_V2_LIMITS,
  WayfindingMapV2Schema,
  wayfindingRefKey,
  type WayfindingFile,
  type WayfindingMap,
} from '@tinnox/contracts';
import { convertWayfindingFormat1, WAYFINDING_FORMAT1_LEVEL } from './wayfinding-convert.ts';
import { checkWayfindingImport } from './wayfinding-import.ts';
import { CONNECTOR_V2, PATH_V2, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';
import {
  area,
  at,
  mapOf,
  metresBetween,
  place,
  road,
  ROAD,
  wayfindingFixture,
} from './wayfinding.test-support.ts';

/** A format 1 map through its checker, as every format 1 file arrives. */
function checked(map: WayfindingMap): WayfindingMap {
  const result = checkWayfindingImport(map);
  if (result.map === null) throw new Error(result.faults.map((fault) => fault.message).join('\n'));
  return result.map;
}

describe('a format 1 map as a format 2 document', () => {
  const format1 = wayfindingFixture();
  const converted = convertWayfindingFormat1(format1);

  it('is a document the format 2 contract accepts, unchanged by it', () => {
    expect(WayfindingMapV2Schema.parse(converted)).toEqual(converted);
  });

  it('has one outdoor level at ordinal 0 that belongs to no building', () => {
    expect(converted.levels.features.map((level) => level.properties)).toEqual([
      {
        ref: 'ground',
        ordinal: 0,
        name: 'Ground',
        short_name: 'G',
        building: null,
        outdoor: true,
        audience: 'public',
      },
    ]);
    expect(converted.buildings.features).toEqual([]);
    expect(converted.connectors.features).toEqual([]);
  });

  it("draws the level's outline 50 m outside the outermost coordinate, counter-clockwise", () => {
    const [outline] = converted.levels.features[0]?.geometry.coordinates ?? [];
    if (outline?.length !== 5) throw new Error('the outline is not a closed box');
    const [southWest, southEast, northEast, northWest, closing] = outline;
    if (southWest === undefined || southEast === undefined) throw new Error('unreachable');
    if (northEast === undefined || northWest === undefined) throw new Error('unreachable');
    expect(closing).toEqual(southWest);
    // The yard's own area is the outermost thing in the fixture: -160..165 east, -95..145 north.
    const margin = WAYFINDING_FORMAT1_LEVEL.marginM;
    expect(metresBetween(southWest, at(-160 - margin, -95 - margin))).toBeLessThan(0.05);
    expect(metresBetween(southEast, at(165 + margin, -95 - margin))).toBeLessThan(0.05);
    expect(metresBetween(northEast, at(165 + margin, 145 + margin))).toBeLessThan(0.05);
    expect(metresBetween(northWest, at(-160 - margin, 145 + margin))).toBeLessThan(0.05);
  });

  it('keeps every road as a path for vehicles: geometry, name, one-way and clearance, in order', () => {
    expect(converted.paths.features).toHaveLength(format1.roads.features.length);
    converted.paths.features.forEach((path, n) => {
      const from = format1.roads.features[n];
      expect(path.geometry).toEqual(from?.geometry);
      expect(path.properties).toEqual({
        ref: null,
        level: 'ground',
        name: from?.properties.name,
        modes: 'vehicle',
        step_free: true,
        oneway: from?.properties.oneway === true ? 'vehicles' : 'no',
        max_height_m: from?.properties.max_height_m,
        audience: 'public',
      });
    });
    // The one one-way road of the fixture binds vehicles, as every road of format 1 does.
    expect(converted.paths.features.map((path) => path.properties.oneway)).toEqual(
      format1.roads.features.map((_, n) => (n === ROAD.northOneWay ? 'vehicles' : 'no')),
    );
    expect(converted.paths.features.map((path) => path.properties.max_height_m)).toContain(4.2);
  });

  it('keeps every place and gives it a reference from its name', () => {
    expect(converted.places.features.map((one) => one.properties)).toEqual([
      {
        ref: 'main-gate',
        level: 'ground',
        kind: 'gate',
        name: 'Main Gate',
        code: null,
        audience: 'public',
      },
      {
        ref: 'dock-1',
        level: 'ground',
        kind: 'dock',
        name: 'Dock 1',
        code: null,
        audience: 'public',
      },
      {
        ref: 'truck-parking',
        level: 'ground',
        kind: 'parking',
        name: 'Truck Parking',
        code: null,
        audience: 'public',
      },
      {
        ref: 'driver-kiosk',
        level: 'ground',
        kind: 'kiosk',
        name: 'Driver Kiosk',
        code: null,
        audience: 'public',
      },
      {
        ref: 'weighbridge',
        level: 'ground',
        kind: 'weighbridge',
        name: 'Weighbridge',
        code: null,
        audience: 'public',
      },
      {
        ref: 'site-office',
        level: 'ground',
        kind: 'office',
        name: 'Site Office',
        code: null,
        audience: 'public',
      },
    ]);
    expect(converted.places.features.map((one) => one.geometry)).toEqual(
      format1.places.features.map((one) => one.geometry),
    );
  });

  it('keeps every area, named or not', () => {
    const [warehouse, truckPark, yard] = converted.areas.features.map((one) => one.properties);
    expect(warehouse).toEqual({
      ref: 'warehouse-a',
      level: 'ground',
      kind: 'building',
      name: 'Warehouse A',
      audience: 'public',
    });
    expect(truckPark).toMatchObject({ ref: 'truck-park', kind: 'parking', name: 'Truck Park' });
    // No name: the reference is made from the area's own coordinates.
    expect(yard).toMatchObject({ level: 'ground', kind: 'yard', name: null, audience: 'public' });
    expect(yard?.ref).toMatch(/^area-[0-9a-z]{8}$/);
    expect(converted.areas.features.map((one) => one.geometry)).toEqual(
      format1.areas.features.map((one) => one.geometry),
    );
  });

  it('holds as many coordinates as the map it came from, and the five of the outline', () => {
    const before =
      format1.places.features.length +
      format1.roads.features.reduce((sum, one) => sum + one.geometry.coordinates.length, 0) +
      format1.areas.features.reduce(
        (sum, one) => sum + one.geometry.coordinates.reduce((n, ring) => n + ring.length, 0),
        0,
      );
    expect(measureWayfindingV2(converted).coordinates).toBe(before + 5);
  });

  it('shares no array with the map it came from', () => {
    const copy = convertWayfindingFormat1(format1);
    const [path] = copy.paths.features;
    const [first] = path?.geometry.coordinates ?? [];
    if (first === undefined) throw new Error('the fixture has roads');
    first[0] = 0;
    path?.geometry.coordinates.pop();
    expect(format1).toEqual(wayfindingFixture());
  });

  it('gives the same document for the same map', () => {
    expect(convertWayfindingFormat1(wayfindingFixture())).toEqual(converted);
  });
});

describe('references made from names', () => {
  // Long enough for 200 places 20 m apart beside it.
  const spine = road([at(0, 0), at(0, 4_100)]);
  /** The reference each named place gets, the places 20 m apart in the order given. */
  const refsOf = (names: string[]): Map<string, string> => {
    const converted = convertWayfindingFormat1(
      checked(
        mapOf(
          [spine],
          names.map((name, n) => place(name, 'dock', at(5, 20 * n))),
        ),
      ),
    );
    return new Map(
      converted.places.features.map((one) => [one.properties.name, one.properties.ref]),
    );
  };
  const refs = (names: string[]) => [...refsOf(names).values()];
  const HASHED = /^[a-z0-9-]+-[0-9a-z]{8}$/;

  it('are lower case, with a hyphen for each run of anything but a letter or a digit', () => {
    expect(refs(['Dock 1', 'Gate (North)', '  B&B / Stores ', 'Café Élan', 'A.B_C'])).toEqual([
      'dock-1',
      'gate-north',
      'b-b-stores',
      'cafe-elan',
      'a-b-c',
    ]);
  });

  it('are "place" and a hash of the name, for a name with no Latin letter or digit', () => {
    const made = refs(['도크', '—', '東門']);
    for (const ref of made) expect(ref).toMatch(/^place-[0-9a-z]{8}$/);
    expect(new Set(made).size).toBe(3);
  });

  it('carry a hash of the name where two names reduce to the same letters', () => {
    // The three names differ as names (the checker accepts them) and agree as references.
    const made = refsOf(['Dock-1', 'Dock 1', 'dock.1', 'Dock 1 2']);
    for (const name of ['Dock-1', 'Dock 1', 'dock.1']) {
      expect(made.get(name)).toMatch(/^dock-1-[0-9a-z]{8}$/);
    }
    expect(new Set(made.values()).size).toBe(4);
    // Alone in its letters: the plain reference, though it looks like a numbered one.
    expect(made.get('Dock 1 2')).toBe('dock-1-2');
  });

  it('stay with their place when other places are added, removed or put in another order', () => {
    const names = ['Dock-1', 'Dock 1', 'Gate', '도크', 'Weighbridge', 'dock.1'];
    const before = refsOf(names);
    const reordered = refsOf([...names].reverse());
    const fewer = refsOf(names.filter((name) => name !== 'Dock-1' && name !== 'Gate'));
    const more = refsOf(['Canteen', ...names.slice(0, 3), 'Store 7', ...names.slice(3), 'Zone']);
    for (const name of names) {
      expect(reordered.get(name), name).toBe(before.get(name));
      expect(more.get(name), name).toBe(before.get(name));
    }
    // Two of the three "dock 1" names are left: they still share their letters, so they keep
    // the hashed form they had.
    for (const name of ['Dock 1', 'dock.1', '도크', 'Weighbridge']) {
      expect(fewer.get(name), name).toBe(before.get(name));
    }
  });

  it('move in one case only: a name added later that reduces to the same letters', () => {
    const alone = refsOf(['Dock 1', 'Gate']);
    const joined = refsOf(['Dock 1', 'Gate', 'Dock-1']);
    expect(alone.get('Dock 1')).toBe('dock-1');
    expect(joined.get('Dock 1')).toMatch(/^dock-1-[0-9a-z]{8}$/);
    expect(joined.get('Gate')).toBe(alone.get('Gate'));
    // From then on it stays: a third such name changes neither of the two.
    const third = refsOf(['dock 1!', 'Dock 1', 'Gate', 'Dock-1']);
    expect(third.get('Dock 1')).toBe(joined.get('Dock 1'));
    expect(third.get('Dock-1')).toBe(joined.get('Dock-1'));
  });

  it('are valid, and unique whatever their capitals, for 200 long names', () => {
    const names = Array.from(
      { length: 200 },
      (_, n) => `${'Very Long Loading Dock Name '.repeat(4)}${n % 7}x${n}`,
    );
    const made = refs(names.map((name) => name.slice(0, 120)));
    expect(made).toHaveLength(200);
    expect(new Set(made.map(wayfindingRefKey)).size).toBe(made.length);
    for (const ref of made) {
      expect(ref.length).toBeLessThanOrEqual(64);
      expect(ref).toMatch(HASHED);
    }
  });

  it('tell areas of one name apart by their coordinates, and unnamed ones by theirs alone', () => {
    const map = checked(mapOf([spine], [place('Dock', 'dock', at(5, 20))]));
    const square = (east: number) => [
      at(east, 10),
      at(east + 10, 10),
      at(east + 10, 20),
      at(east, 20),
    ];
    const areas = [
      area(null, 'yard', square(10)),
      area('Shed', 'building', square(30)),
      area(null, 'other', square(50)),
      area('Shed', 'building', square(70)),
      area('Office', 'building', square(90)),
    ];
    const refsIn = (order: number[]) => {
      map.areas.features = order.map((n) => {
        const one = areas[n];
        if (one === undefined) throw new Error('no such area');
        return one;
      });
      const converted = convertWayfindingFormat1(map);
      expect(WayfindingMapV2Schema.safeParse(converted).success).toBe(true);
      return new Map(order.map((n, at) => [n, converted.areas.features[at]?.properties.ref]));
    };
    const made = refsIn([0, 1, 2, 3, 4]);
    expect(made.get(0)).toMatch(/^area-[0-9a-z]{8}$/);
    expect(made.get(2)).toMatch(/^area-[0-9a-z]{8}$/);
    expect(made.get(1)).toMatch(/^shed-[0-9a-z]{8}$/);
    expect(made.get(3)).toMatch(/^shed-[0-9a-z]{8}$/);
    expect(made.get(4)).toBe('office');
    expect(new Set(made.values()).size).toBe(5);
    // Another order, and one unnamed area fewer: every area keeps its reference.
    const other = refsIn([4, 3, 1, 0]);
    for (const n of [0, 1, 3, 4]) expect(other.get(n), String(n)).toBe(made.get(n));
  });

  it('number only what cannot be told apart: the same name on the same coordinates', () => {
    const map = checked(mapOf([spine], [place('Dock', 'dock', at(5, 20))]));
    const square = [at(10, 10), at(20, 10), at(20, 20), at(10, 20)];
    map.areas.features = [
      area('Shed', 'building', square),
      area(null, 'yard', square),
      area('Shed', 'building', square),
      area(null, 'other', square),
    ];
    const converted = convertWayfindingFormat1(map);
    const [shed, yard, shedTwin, yardTwin] = converted.areas.features.map(
      (one) => one.properties.ref,
    );
    expect(shed).toMatch(/^shed-[0-9a-z]{8}$/);
    expect(shedTwin).toBe(`${shed}-2`);
    expect(yard).toMatch(/^area-[0-9a-z]{8}$/);
    expect(yardTwin).toBe(`${yard}-2`);
    expect(WayfindingMapV2Schema.safeParse(converted).success).toBe(true);
  });
});

describe('a format 1 map at the edge of what a map may be', () => {
  it('keeps the outline inside the latitude limit for a site at latitude 85', () => {
    const north = (lon: number, lat: number): [number, number] => [135 + lon, 84.9999 + lat];
    const map = checked(
      mapOf([road([north(0, 0), north(0, 0.0001)])], [place('Dock', 'dock', north(0, 0.00005))]),
    );
    const converted = convertWayfindingFormat1(map);
    expect(WayfindingMapV2Schema.safeParse(converted).success).toBe(true);
    const lats = converted.levels.features[0]?.geometry.coordinates[0]?.map((point) => point[1]);
    expect(Math.max(...(lats ?? []))).toBe(85);
  });

  it.each([19_990, 19_999.5, 19_950, 19_890])(
    'keeps the outline of a site %s m across inside the 20 km a site may be',
    (spanM) => {
      // One road that long, east to west along the fixture's own latitude.
      const map = checked(
        mapOf([road([at(0, 0), at(spanM, 0)])], [place('Dock', 'dock', at(10, 0.5))]),
      );
      const converted = convertWayfindingFormat1(map);
      const [outline] = converted.levels.features[0]?.geometry.coordinates ?? [];
      const [southWest, southEast, , northWest] = outline ?? [];
      if (southWest === undefined || southEast === undefined || northWest === undefined) {
        throw new Error('the outline is not a box');
      }
      const width = metresBetween(southWest, southEast);
      expect(width).toBeLessThanOrEqual(WAYFINDING_V2_LIMITS.maxSiteSpanM);
      // It still holds the whole map, with the margin that was left to give: all 50 m north to
      // south, where the site is half a metre tall.
      const margin = Math.min(50, (WAYFINDING_V2_LIMITS.maxSiteSpanM - spanM) / 2 - 0.5);
      // (To the centimetre: the fixture's coordinates are rounded to 7 decimals.)
      expect(width).toBeGreaterThanOrEqual(spanM - 0.02);
      expect(width - spanM).toBeCloseTo(2 * Math.max(0, margin), 0);
      expect(metresBetween(southWest, northWest)).toBeCloseTo(100.5, 0);
      expect(parseWayfindingMapV2(converted).ok).toBe(true);
    },
  );
});

describe('the development map of the phone page, in format 2', () => {
  const DEV_MAP = new URL('../../../apps/wayfinding-web/dev-map/', import.meta.url);
  const read = (file: WayfindingFile): unknown =>
    JSON.parse(readFileSync(new URL(`${file}.geojson`, DEV_MAP), 'utf8'));

  it('converts, file by file as QGIS wrote it, to the document the fixture converts to', () => {
    const [roads, places, areas] = WAYFINDING_FILES.map(read);
    const { map, faults } = checkWayfindingImport({ roads, places, areas });
    expect(faults).toEqual([]);
    if (map === null) throw new Error('the development map was refused');
    const converted = convertWayfindingFormat1(map);
    expect(WayfindingMapV2Schema.parse(converted)).toEqual(converted);
    expect(converted).toEqual(convertWayfindingFormat1(wayfindingFixture()));
  });
});

describe('the building fixture of the format 2 tests', () => {
  it('is a document both ways in accept, unchanged by them', () => {
    const fixture = wayfindingV2Fixture();
    expect(WayfindingMapV2Schema.parse(fixture)).toEqual(fixture);
    expect(parseWayfindingMapV2(fixture)).toEqual({ ok: true, map: fixture });
  });

  it('joins its paths on identical coordinates, and puts every connector point on a path end', () => {
    const fixture = wayfindingV2Fixture();
    const ends = new Set(
      fixture.paths.features.flatMap(({ geometry, properties }) => {
        const points = geometry.coordinates;
        return [points[0], points[points.length - 1]].map(
          (point) => `${properties.level}:${String(point)}`,
        );
      }),
    );
    for (const { geometry, properties } of fixture.connectors.features) {
      properties.levels.forEach((level, n) => {
        expect(ends.has(`${level}:${String(geometry.coordinates[n])}`), properties.ref).toBe(true);
      });
    }
  });

  it('has a ramp only vehicles take, and a door that lets people out and never in', () => {
    const connectors = new Map(
      wayfindingV2Fixture().connectors.features.map((one) => [one.properties.ref, one.properties]),
    );
    expect(connectors.get(CONNECTOR_V2.carRamp)).toMatchObject({
      kind: 'ramp',
      levels: ['b1', 'ground'],
      modes: 'vehicle',
      max_height_m: 2.1,
      direction: 'both',
    });
    expect(connectors.get(CONNECTOR_V2.sideExit)).toMatchObject({
      kind: 'entrance',
      levels: ['g', 'ground'],
      modes: 'walk',
      direction: 'forward',
    });
    expect(connectors.get(CONNECTOR_V2.lift)?.levels).toEqual(['b1', 'g', 'l1']);
    const paths = wayfindingV2Fixture().paths.features;
    expect(paths[PATH_V2.basementRampToBays]?.properties).toMatchObject({
      level: 'b1',
      modes: 'vehicle',
    });
    expect(paths[PATH_V2.groundStairsToSideExit]?.properties.level).toBe('g');
  });
});
