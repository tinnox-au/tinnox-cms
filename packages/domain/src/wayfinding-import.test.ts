import { describe, expect, it } from 'vitest';
import {
  countWayfindingVertices,
  WAYFINDING_LIMITS,
  WayfindingMapSchema,
  type WayfindingCoordinate,
  type WayfindingFile,
} from '@tinnox/contracts';
import {
  checkWayfindingImport,
  WAYFINDING_CHECKS,
  WAYFINDING_FAULT_CODES,
  WAYFINDING_WARNING_CODES,
  type WayfindingFaultCode,
  type WayfindingImportInput,
  type WayfindingWarningCode,
} from './wayfinding-import.ts';
import {
  addRoad,
  at,
  damaged,
  featureOf,
  geometryOf,
  loose,
  mapOf,
  metresBetween,
  METRES_PER_LAT,
  PLACE,
  place,
  propertiesOf,
  road,
  ROAD,
  wayfindingFixture,
  type LooseFeature,
  type LooseImport,
} from './wayfinding.test-support.ts';
import { WORKED_TEST_TIMEOUT_MS, workedMs } from './worked-ms.test-support.ts';

const codesOf = (input: WayfindingImportInput) =>
  checkWayfindingImport(input).faults.map((fault) => fault.code);

/** Every coordinate of a loose geometry, mapped; the nesting is kept. */
function mapCoordinates(value: unknown, change: (point: [number, number]) => unknown[]): unknown {
  if (!Array.isArray(value)) return value;
  const list: unknown[] = value;
  const [lon, lat] = list;
  if (typeof lon === 'number' && typeof lat === 'number') return change([lon, lat]);
  return list.map((entry) => mapCoordinates(entry, change));
}

function changeCoordinates(
  features: LooseFeature[],
  change: (point: [number, number]) => unknown[],
): void {
  for (const feature of features) {
    if (feature.geometry === null) continue;
    feature.geometry.coordinates = mapCoordinates(feature.geometry.coordinates, change);
  }
}

describe('the fixture map', () => {
  it('passes with no faults and no warnings, and comes back as it went in', () => {
    const result = checkWayfindingImport(wayfindingFixture());
    expect(result.faults).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.map).toEqual(wayfindingFixture());
  });

  it('is a document the contract accepts, and is what the brief asks of it', () => {
    const map = wayfindingFixture();
    expect(WayfindingMapSchema.parse(map)).toEqual(map);
    expect(map.roads.features.length).toBeGreaterThanOrEqual(8);
    expect(map.roads.features.filter((r) => r.properties.oneway)).toHaveLength(1);
    expect(map.roads.features.filter((r) => r.properties.max_height_m !== null)).toHaveLength(1);
    expect(map.places.features.map((p) => p.properties.kind).sort()).toEqual(
      ['dock', 'gate', 'kiosk', 'office', 'parking', 'weighbridge'].sort(),
    );
    expect(map.areas.features).toHaveLength(3);
    const lons = map.areas.features.flatMap((a) => a.geometry.coordinates.flat().map((p) => p[0]));
    const span = metresBetween([Math.min(...lons), -30], [Math.max(...lons), -30]);
    expect(span).toBeGreaterThan(250);
    expect(span).toBeLessThan(350);
  });
});

describe('what the checker normalises without a word', () => {
  const normalised = (damage: (map: LooseImport) => void) => {
    const result = checkWayfindingImport(damaged(damage));
    expect(result.faults).toEqual([]);
    expect(result.warnings).toEqual([]);
    return result.map;
  };

  it('drops unknown properties, feature ids and the other members of a file', () => {
    const map = normalised((m) => {
      m.roads.name = 'roads';
      m.roads.crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } };
      Object.assign(m.places, { bbox: [134, -31, 136, -29] });
      for (const file of [m.roads, m.places, m.areas]) {
        file.features.forEach((feature, n) => {
          feature.id = n + 1;
          Object.assign(feature.properties ?? {}, { fid: n + 1, surface: 'gravel' });
        });
      }
    });
    expect(map).toEqual(wayfindingFixture());
  });

  it('accepts a crs member that names EPSG:4326', () => {
    const map = normalised((m) => {
      m.places.crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } };
      m.areas.crs = { type: 'name', properties: { name: 'EPSG:4326' } };
    });
    expect(map).toEqual(wayfindingFixture());
  });

  it('refuses a third coordinate, once for each file, and still checks the rest', () => {
    const withHeights = damaged((m) => {
      for (const file of [m.roads, m.places, m.areas]) {
        changeCoordinates(file.features, ([lon, lat]) => [lon, lat, 12.5]);
      }
      // A second fault, which is found only if the coordinates are still read.
      propertiesOf(m.places, PLACE.dock).name = 'Main Gate';
    });
    const result = checkWayfindingImport(withHeights);
    expect(result.map).toBeNull();
    expect(result.faults.map((fault) => fault.code)).toEqual([
      'third_coordinate',
      // A feature's own faults come before the fault of its file as a whole.
      'duplicate_place_name',
      'third_coordinate',
      'third_coordinate',
    ]);
  });

  it('refuses a height of 0 and a fourth number as it refuses any other', () => {
    const flat = damaged((m) => {
      changeCoordinates(m.areas.features, ([lon, lat]) => [lon, lat, 0]);
    });
    expect(codesOf(flat)).toEqual(['third_coordinate']);
    const measured = damaged((m) => {
      changeCoordinates(m.places.features, ([lon, lat]) => [lon, lat, 0, 7]);
    });
    expect(codesOf(measured)).toEqual(['third_coordinate']);
  });

  it('rounds coordinates to 7 decimals', () => {
    const map = normalised((m) => {
      // A bend a hair off its place.
      const east = geometryOf(m.roads, ROAD.east);
      east.coordinates = [at(100, 0), [at(110, 50)[0] + 3e-8, at(110, 50)[1]], at(100, 100)];
      // Less than half of the last decimal kept: the same amount on every road, so that ends
      // which meet stay identical, and a different amount on each place and area.
      changeCoordinates(m.roads.features, ([lon, lat]) => [lon + 4e-9, lat - 4e-9]);
      m.places.features.forEach((feature, n) => {
        changeCoordinates([feature], ([lon, lat]) => [lon + (n - 3) * 4e-9, lat - 4e-9]);
      });
      m.areas.features.forEach((feature, n) => {
        changeCoordinates([feature], ([lon, lat]) => [lon - 4e-9, lat + (n - 1) * 4e-9]);
      });
    });
    expect(map).toEqual(wayfindingFixture());
  });

  it('drops a coordinate that repeats the one before it', () => {
    const map = normalised((m) => {
      const line = geometryOf(m.roads, ROAD.east);
      line.coordinates = [at(100, 0), at(100, 0), at(110, 50), at(110, 50), at(100, 100)];
    });
    expect(map).toEqual(wayfindingFixture());
  });

  it('unwraps a multi geometry of one part', () => {
    const map = normalised((m) => {
      for (const file of [m.roads, m.places, m.areas]) {
        for (const feature of file.features) {
          if (feature.geometry === null) continue;
          feature.geometry = {
            type: `Multi${feature.geometry.type}`,
            coordinates: [feature.geometry.coordinates],
          };
        }
      }
    });
    expect(map).toEqual(wayfindingFixture());
  });

  it('reads a missing or null oneway as false and a missing max_height_m as null', () => {
    const map = normalised((m) => {
      delete propertiesOf(m.roads, ROAD.gate).oneway;
      propertiesOf(m.roads, ROAD.west).oneway = null;
      delete propertiesOf(m.roads, ROAD.gate).max_height_m;
    });
    expect(map).toEqual(wayfindingFixture());
  });

  it('trims names, and reads a blank or missing optional name as null', () => {
    const map = normalised((m) => {
      propertiesOf(m.roads, ROAD.gate).name = '  Gate Road ';
      propertiesOf(m.places, PLACE.dock).name = '\tDock 1  ';
      propertiesOf(m.areas, 0).name = ' Warehouse A';
      propertiesOf(m.roads, ROAD.dock).name = '   ';
      delete propertiesOf(m.areas, 2).name;
    });
    expect(map).toEqual(wayfindingFixture());
  });

  it('reads null properties as no properties', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        featureOf(m.roads, ROAD.dock).properties = null;
      }),
    );
    expect(result.faults).toEqual([]);
    expect(result.map).toEqual(wayfindingFixture());
  });
});

/** One damaged import and what its first fault must say. */
interface FaultCase {
  readonly input: () => WayfindingImportInput;
  readonly file: WayfindingFile | null;
  /** Counted from 0; null when the fault is not about one feature. */
  readonly featureIndex: number | null;
  readonly featureName: string | null;
  /** Where the fault points, to the centimetre; null when it points nowhere. */
  readonly at: WayfindingCoordinate | null;
  /** What the message must say to be of use. */
  readonly says: RegExp;
  /** Faults in all, when the damage gives more than one. */
  readonly faults?: number;
}

/** A row of short roads far east of the yard, each a metre short of the next: `pairs` unsnapped ends. */
function nearMisses(m: LooseImport, pairs: number): void {
  for (let n = 0; n < pairs; n += 1) {
    addRoad(m, [
      [300 + 10 * n, 0],
      [300 + 10 * n, 5],
    ]);
    addRoad(m, [
      [300 + 10 * n, 6],
      [300 + 10 * n, 12],
    ]);
  }
}

// One case for every fault code: the type makes a new code without a case a compile error.
const FAULTS: Record<WayfindingFaultCode, FaultCase> = {
  not_feature_collection: {
    input: () => ({
      ...damaged(() => undefined),
      roads: featureOf(damaged(() => undefined).roads, 0),
    }),
    file: 'roads',
    featureIndex: null,
    featureName: null,
    at: null,
    says: /roads file is not a GeoJSON FeatureCollection.*QGIS/,
  },
  wrong_crs: {
    input: () =>
      damaged((m) => {
        m.areas.crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::28354' } };
      }),
    file: 'areas',
    featureIndex: null,
    featureName: null,
    at: null,
    says: /EPSG::28354.*EPSG:4326/,
  },
  too_many_features: {
    input: () =>
      damaged((m) => {
        const one = featureOf(m.areas, 0);
        m.areas.features = Array.from({ length: 501 }, () => one);
      }),
    file: 'areas',
    featureIndex: null,
    featureName: null,
    at: null,
    says: /501 features.*at most 500/,
  },
  bad_feature: {
    input: () =>
      damaged((m) => {
        m.roads.features[ROAD.southEast] = { type: 'Thing', geometry: null, properties: null };
      }),
    file: 'roads',
    featureIndex: ROAD.southEast,
    featureName: null,
    at: null,
    says: /Road 3 is not a GeoJSON feature/,
  },
  null_geometry: {
    input: () =>
      damaged((m) => {
        featureOf(m.places, PLACE.dock).geometry = null;
      }),
    file: 'places',
    featureIndex: PLACE.dock,
    featureName: 'Dock 1',
    at: null,
    says: /Place 2 "Dock 1" has no geometry.*attribute table/,
  },
  wrong_geometry_type: {
    input: () =>
      damaged((m) => {
        featureOf(m.places, PLACE.gate).geometry = geometryOf(m.roads, ROAD.gate);
      }),
    file: 'places',
    featureIndex: PLACE.gate,
    featureName: 'Main Gate',
    at: null,
    says: /is a LineString, but the places file must hold only points/,
  },
  multi_part_geometry: {
    input: () =>
      damaged((m) => {
        featureOf(m.roads, ROAD.gate).geometry = {
          type: 'MultiLineString',
          coordinates: [
            [at(-150, 0), at(-125, 0)],
            [at(-125, 0), at(-100, 0)],
          ],
        };
      }),
    file: 'roads',
    featureIndex: ROAD.gate,
    featureName: 'Gate Road',
    at: null,
    says: /2 separate parts.*Multipart to Singleparts/,
  },
  bad_coordinates: {
    input: () =>
      damaged((m) => {
        geometryOf(m.roads, ROAD.gate).coordinates = [at(-150, 0), ['134.99', '-30']];
      }),
    file: 'roads',
    featureIndex: ROAD.gate,
    featureName: 'Gate Road',
    at: null,
    says: /not pairs of numbers/,
  },
  third_coordinate: {
    input: () =>
      damaged((m) => {
        changeCoordinates(m.roads.features, ([lon, lat]) => [lon, lat, 12.5]);
      }),
    file: 'roads',
    featureIndex: ROAD.gate,
    featureName: 'Gate Road',
    at: at(-150, 0),
    says: /23 coordinates in the roads file carry a third number, a height.*Include z-dimension/,
  },
  latitude_too_far: {
    input: () =>
      damaged((m) => {
        // The places 116 degrees further north: latitude 86.
        changeCoordinates(m.places.features, ([lon, lat]) => [lon, lat + 116]);
      }),
    file: 'places',
    featureIndex: PLACE.gate,
    featureName: 'Main Gate',
    at: null,
    says: /6 coordinates in the places file are further than 85 degrees from the equator.*EPSG:4326/,
  },
  crosses_antimeridian: {
    input: () =>
      damaged((m) => {
        // The same yard 45 degrees further east: around longitude 180, half of it past the line.
        for (const file of [m.roads, m.places, m.areas]) {
          changeCoordinates(file.features, ([lon, lat]) => {
            const moved = lon + 45;
            return [moved > 180 ? moved - 360 : moved, lat];
          });
        }
      }),
    file: null,
    featureIndex: null,
    featureName: null,
    at: null,
    says: /lies across longitude 180.*from longitude 179\.998 east to 180 and from -180 east to -179\.998/,
  },
  coordinates_not_degrees: {
    input: () =>
      damaged((m) => {
        // The same roads in a metric grid, as an export in a projected CRS gives them.
        changeCoordinates(m.roads.features, ([lon, lat]) => [
          500_000 + (lon - 135) * 96_000,
          6_680_000 + (lat + 30) * 111_000,
        ]);
      }),
    file: 'roads',
    featureIndex: ROAD.gate,
    featureName: 'Gate Road',
    at: null,
    says: /23 coordinates in the roads file are not longitude and latitude.*look like metres.*EPSG:4326/,
  },
  swapped_axes: {
    input: () =>
      damaged((m) => {
        changeCoordinates(m.places.features, ([lon, lat]) => [lat, lon]);
      }),
    file: 'places',
    featureIndex: PLACE.gate,
    featureName: 'Main Gate',
    at: at(-150, 6),
    says: /6 coordinates in the places file look like latitude then longitude.*EPSG:4326/,
  },
  road_too_few_points: {
    input: () =>
      damaged((m) => {
        geometryOf(m.roads, ROAD.dock).coordinates = [at(100, 0), at(100, 0)];
      }),
    file: 'roads',
    featureIndex: ROAD.dock,
    featureName: null,
    at: at(100, 0),
    says: /Road 10 has fewer than two different points/,
  },
  road_is_loop: {
    input: () =>
      damaged((m) => {
        addRoad(
          m,
          [
            [200, 0],
            [220, 0],
            [220, 20],
            [200, 0],
          ],
          { name: 'Ring Road' },
        );
      }),
    file: 'roads',
    featureIndex: 10,
    featureName: 'Ring Road',
    at: at(200, 0),
    says: /closed loop.*Split it into two or more separate roads/,
  },
  ring_not_closed: {
    input: () =>
      damaged((m) => {
        geometryOf(m.areas, 0).coordinates = [[at(15, 15), at(85, 15), at(85, 85), at(15, 85)]];
      }),
    file: 'areas',
    featureIndex: 0,
    featureName: 'Warehouse A',
    at: at(15, 85),
    says: /outline of area 1 "Warehouse A" is not closed/,
  },
  area_too_few_points: {
    input: () =>
      damaged((m) => {
        geometryOf(m.areas, 0).coordinates = [[at(15, 15), at(85, 15), at(15, 15)]];
      }),
    file: 'areas',
    featureIndex: 0,
    featureName: 'Warehouse A',
    at: at(15, 15),
    says: /fewer than three different corners/,
  },
  name_not_text: {
    input: () =>
      damaged((m) => {
        propertiesOf(m.roads, ROAD.gate).name = 12;
      }),
    file: 'roads',
    featureIndex: ROAD.gate,
    featureName: null,
    at: null,
    says: /name of road 1 is not text/,
  },
  name_too_long: {
    input: () =>
      damaged((m) => {
        propertiesOf(m.areas, 0).name = 'x'.repeat(WAYFINDING_LIMITS.maxNameLength + 1);
      }),
    file: 'areas',
    featureIndex: 0,
    featureName: null,
    at: null,
    says: /name of area 1 is 121 characters long; the limit is 120/,
  },
  name_has_control_characters: {
    input: () =>
      damaged((m) => {
        propertiesOf(m.places, PLACE.gate).name = 'Main\u202eGate';
      }),
    file: 'places',
    featureIndex: PLACE.gate,
    featureName: null,
    at: null,
    says: /name of place 1 contains invisible characters/,
  },
  place_name_missing: {
    input: () =>
      damaged((m) => {
        propertiesOf(m.places, PLACE.kiosk).name = '   ';
      }),
    file: 'places',
    featureIndex: PLACE.kiosk,
    featureName: null,
    at: null,
    says: /Place 4 has a blank name/,
  },
  duplicate_place_name: {
    input: () =>
      damaged((m) => {
        propertiesOf(m.places, PLACE.office).name = ' Main Gate ';
      }),
    file: 'places',
    featureIndex: PLACE.office,
    featureName: 'Main Gate',
    at: at(154, 136),
    says: /Place 6 and place 1 are both named "Main Gate"/,
  },
  oneway_not_boolean: {
    input: () =>
      damaged((m) => {
        propertiesOf(m.roads, ROAD.northOneWay).oneway = 'yes';
      }),
    file: 'roads',
    featureIndex: ROAD.northOneWay,
    featureName: 'North Road',
    at: null,
    says: /"oneway" field of road 5 "North Road" is not true or false.*Boolean/,
  },
  bad_max_height: {
    input: () =>
      damaged((m) => {
        propertiesOf(m.roads, ROAD.middle).max_height_m = 10.5;
      }),
    file: 'roads',
    featureIndex: ROAD.middle,
    featureName: 'Middle Road',
    at: null,
    says: /"max_height_m" field of road 8 "Middle Road".*above 0 and at most 10/,
  },
  bad_kind: {
    input: () =>
      damaged((m) => {
        propertiesOf(m.places, PLACE.gate).kind = 'Gate';
      }),
    file: 'places',
    featureIndex: PLACE.gate,
    featureName: 'Main Gate',
    at: null,
    says: /kind of place 1 "Main Gate" is "Gate".*gate, dock, parking, kiosk, weighbridge, office/,
  },
  no_roads: {
    input: () =>
      damaged((m) => {
        m.roads.features = [];
      }),
    file: 'roads',
    featureIndex: null,
    featureName: null,
    at: null,
    says: /roads file has no roads/,
  },
  no_places: {
    input: () =>
      damaged((m) => {
        m.places.features = [];
      }),
    file: 'places',
    featureIndex: null,
    featureName: null,
    at: null,
    says: /places file has no places/,
  },
  too_many_vertices: {
    input: () =>
      damaged((m) => {
        // A many-sided outline: one area with more corners than a whole map may hold.
        const corners = Array.from({ length: 5_000 }, (_, n) => {
          const angle = (2 * Math.PI * n) / 5_000;
          return at(300 + 50 * Math.cos(angle), 50 * Math.sin(angle));
        });
        geometryOf(m.areas, 1).coordinates = [[...corners, corners[0]]];
      }),
    file: null,
    featureIndex: null,
    featureName: null,
    at: null,
    says: /5040 points in all \(roads 23, places 6, areas 5011\); the limit is 5000.*Simplify/,
  },
  site_too_large: {
    input: () =>
      damaged((m) => {
        geometryOf(m.places, PLACE.office).coordinates = at(25_000, 136);
      }),
    file: 'places',
    featureIndex: PLACE.office,
    featureName: 'Site Office',
    at: at(25_000, 136),
    says: /25\.2 km wide and 0\.2 km tall.*at most 20 km.*furthest from the rest belongs to place 6 "Site Office"/,
  },
  unsnapped_endpoints: {
    input: () =>
      damaged((m) => {
        // Starts 1 m short of the dead end of Workshop Lane.
        addRoad(
          m,
          [
            [150.6, 130.8],
            [190, 130],
          ],
          { name: 'Wharf Road' },
        );
      }),
    file: 'roads',
    featureIndex: ROAD.workshop,
    featureName: 'Workshop Lane',
    at: at(150, 130),
    says: /Road 9 "Workshop Lane" and road 11 "Wharf Road" end 1\.00 m apart without joining.*snapping/,
  },
  unsplit_junction: {
    input: () =>
      damaged((m) => {
        // Stops 0.8 m short of the middle of the South Road, which has no vertex there.
        addRoad(
          m,
          [
            [50, 0.8],
            [50, 40],
          ],
          { name: 'Spur' },
        );
      }),
    file: 'roads',
    featureIndex: ROAD.southEast,
    featureName: 'South Road',
    at: at(50, 0),
    says: /Road 11 "Spur" ends 0\.80 m from the middle of road 3 "South Road".*Split road 3 "South Road" here/,
  },
  shared_interior_vertex: {
    input: () =>
      damaged((m) => {
        // Crosses the East Road on its bend, with a bend of its own on the same point.
        addRoad(
          m,
          [
            [90, 50],
            [110, 50],
            [140, 50],
          ],
          { name: 'Cross Road' },
        );
      }),
    file: 'roads',
    featureIndex: ROAD.east,
    featureName: 'East Road',
    at: at(110, 50),
    says: /Road 4 "East Road" and road 11 "Cross Road" share a bend point here.*split both roads/,
  },
  overlapping_roads: {
    input: () =>
      damaged((m) => {
        // A two-way copy of the Middle Road, drawn the other way round.
        addRoad(
          m,
          [
            [0, 100],
            [0, 0],
          ],
          { name: 'Copy' },
        );
      }),
    file: 'roads',
    featureIndex: 10,
    featureName: 'Copy',
    at: at(0, 50),
    says: /Road 11 "Copy" and road 8 "Middle Road" are drawn over the same stretch of road here \(100\.0 m of it\).*If one is a copy, delete it in QGIS/,
  },
  place_far_from_road: {
    input: () =>
      damaged((m) => {
        geometryOf(m.places, PLACE.office).coordinates = at(150, 190);
      }),
    file: 'places',
    featureIndex: PLACE.office,
    featureName: 'Site Office',
    at: at(150, 190),
    says: /Place 6 "Site Office" is 60 m from the nearest road \(road 9 "Workshop Lane"\).*more than 50 m/,
  },
  more_faults_not_listed: {
    input: () => damaged((m) => nearMisses(m, WAYFINDING_CHECKS.maxListedPerCheck + 2)),
    file: 'roads',
    featureIndex: null,
    featureName: null,
    at: null,
    says: /More than 100 road ends that nearly meet were found; only the first 100 are listed/,
    faults: WAYFINDING_CHECKS.maxListedPerCheck + 1,
  },
};

describe('faults: each refuses the import', () => {
  it('has a case for every fault code', () => {
    expect(Object.keys(FAULTS).sort()).toEqual([...WAYFINDING_FAULT_CODES].sort());
  });

  it.each(WAYFINDING_FAULT_CODES)('%s', (code) => {
    const expected = FAULTS[code];
    const result = checkWayfindingImport(expected.input());
    expect(result.map).toBeNull();
    expect(result.faults).toHaveLength(expected.faults ?? 1);
    const fault = result.faults.find((candidate) => candidate.code === code);
    if (fault === undefined)
      throw new Error(`no ${code} among ${codesOf(expected.input()).join()}`);
    expect(fault).toMatchObject({
      file: expected.file,
      featureIndex: expected.featureIndex,
      featureName: expected.featureName,
    });
    expect(fault.message).toMatch(expected.says);
    if (expected.at === null) expect(fault.at).toBeNull();
    else {
      if (fault.at === null) throw new Error('the fault points nowhere');
      expect(metresBetween([fault.at.lon, fault.at.lat], expected.at)).toBeLessThan(0.02);
    }
  });
});

describe('a map on the wrong side of the Earth', () => {
  it('calls a single stray point half the globe away too large, not across longitude 180', () => {
    const stray = damaged((m) => {
      geometryOf(m.places, PLACE.office).coordinates = [-100, -30];
    });
    expect(codesOf(stray)).toEqual(['site_too_large']);
  });

  it('refuses a site at latitude 85.5 in every file, and one at 85 not at all', () => {
    const shifted = (north: number) =>
      damaged((m) => {
        for (const file of [m.roads, m.places, m.areas]) {
          changeCoordinates(file.features, ([lon, lat]) => [lon, lat + north]);
        }
      });
    expect(codesOf(shifted(115.5))).toEqual([
      'latitude_too_far',
      'latitude_too_far',
      'latitude_too_far',
    ]);
    // The yard reaches 145 m north of its origin: at 84.99 it is wholly inside the limit.
    expect(codesOf(shifted(114.99)).filter((code) => code === 'latitude_too_far')).toEqual([]);
  });
});

describe('faults of a file as a whole', () => {
  it.each([null, 'roads.geojson', 42, [], { type: 'FeatureCollection' }, { features: [] }])(
    'refuses %j as a file',
    (file) => {
      expect(codesOf({ ...wayfindingFixture(), places: file })).toEqual(['not_feature_collection']);
    },
  );

  it('refuses a crs member it cannot read', () => {
    expect(
      codesOf(
        damaged((m) => {
          m.roads.crs = 'EPSG:28354';
        }),
      ),
    ).toEqual(['wrong_crs']);
  });

  it('reads the other files when one cannot be read', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        m.areas.type = 'Topology';
        propertiesOf(m.places, PLACE.gate).kind = 'door';
      }),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual([
      'bad_kind',
      'not_feature_collection',
    ]);
  });

  it('accepts 500 features in a file and no areas at all', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        m.areas.features = [];
      }),
    );
    expect(result.faults).toEqual([]);
    expect(result.map?.areas.features).toEqual([]);
  });
});

describe('faults of one feature', () => {
  it('tells an empty multi geometry as no geometry, and a strange type by its name', () => {
    expect(
      codesOf(
        damaged((m) => {
          featureOf(m.places, PLACE.dock).geometry = { type: 'MultiPoint', coordinates: [] };
          featureOf(m.areas, 0).geometry = { type: 'GeometryCollection', coordinates: [] };
        }),
      ),
    ).toEqual(['null_geometry', 'wrong_geometry_type']);
  });

  it.each([
    ['a string', 'yes'],
    ['a number', 1],
  ])('refuses oneway as %s', (_, value) => {
    expect(
      codesOf(
        damaged((m) => {
          propertiesOf(m.roads, ROAD.gate).oneway = value;
        }),
      ),
    ).toEqual(['oneway_not_boolean']);
  });

  it.each([0, -1, 10.01, '4.2', Number.NaN, true])('refuses max_height_m %j', (value) => {
    expect(
      codesOf(
        damaged((m) => {
          propertiesOf(m.roads, ROAD.gate).max_height_m = value;
        }),
      ),
    ).toEqual(['bad_max_height']);
  });

  it.each([0.1, 4, 10])('accepts max_height_m %j', (value) => {
    const result = checkWayfindingImport(
      damaged((m) => {
        propertiesOf(m.roads, ROAD.gate).max_height_m = value;
      }),
    );
    expect(result.faults).toEqual([]);
    expect(result.map?.roads.features[ROAD.gate]?.properties.max_height_m).toBe(value);
  });

  it('refuses a kind outside the list for an area, and a missing one', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        propertiesOf(m.areas, 0).kind = 'carpark';
        delete propertiesOf(m.areas, 1).kind;
      }),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual(['bad_kind', 'bad_kind']);
    expect(result.faults[0]?.message).toMatch(/is "carpark".*building, yard, parking, other/);
    expect(result.faults[1]?.message).toMatch(/is missing/);
  });

  it.each([undefined, null])('refuses a place whose name is %j', (value) => {
    expect(
      codesOf(
        damaged((m) => {
          propertiesOf(m.places, PLACE.gate).name = value;
        }),
      ),
    ).toEqual(['place_name_missing']);
  });

  it.each(['North\nRoad', 'North\u0000Road', 'North\u2066Road'])(
    'refuses the road name %j, and keeps it out of the message',
    (name) => {
      const result = checkWayfindingImport(
        damaged((m) => {
          propertiesOf(m.roads, ROAD.northWest).name = name;
        }),
      );
      expect(result.faults.map((fault) => fault.code)).toEqual(['name_has_control_characters']);
      expect(result.faults[0]?.featureName).toBeNull();
      expect(result.faults[0]?.message).not.toContain('North');
    },
  );

  // Pairs of names that look the same in the destination list.
  it.each([
    ['Dock 1', 'dock 1'],
    ['Dock 1', 'Dock  1'],
    ['Dock 1', 'Dock\u00a01'],
    ['Dock 1', 'Dock 1\u200b'],
    ['Caf\u00e9', 'Cafe\u0301'],
  ])('refuses %j and %j as two place names', (first, second) => {
    const result = checkWayfindingImport(
      damaged((m) => {
        propertiesOf(m.places, PLACE.dock).name = first;
        propertiesOf(m.places, PLACE.office).name = second;
      }),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual(['duplicate_place_name']);
    expect(result.faults[0]).toMatchObject({ featureIndex: PLACE.office });
    expect(result.faults[0]?.message).toMatch(
      /^Place 6 .* and place 2 .* look the same in the destination list/,
    );
  });

  it('lets two roads share a name', () => {
    const names = wayfindingFixture().roads.features.map((r) => r.properties.name);
    expect(names.filter((name) => name === 'South Road')).toHaveLength(2);
  });

  it('tells every fault of one feature, and of several', () => {
    expect(
      codesOf(
        damaged((m) => {
          propertiesOf(m.roads, ROAD.gate).oneway = 'no';
          propertiesOf(m.roads, ROAD.gate).max_height_m = 40;
          propertiesOf(m.places, PLACE.dock).kind = 'bay';
        }),
      ),
    ).toEqual(['oneway_not_boolean', 'bad_max_height', 'bad_kind']);
  });

  it('refuses coordinates outside the world when the pair is wrong either way round', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        geometryOf(m.places, PLACE.gate).coordinates = [200, 95];
      }),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual(['coordinates_not_degrees']);
  });
});

/** Two roads leave one junction 15 degrees apart, each with a bend the same distance out. */
const fork = (out: number) => (m: LooseImport) => {
  const angle = (15 * Math.PI) / 180;
  addRoad(m, [
    [200, 0],
    [200 + out, 0],
    [260, 0],
  ]);
  addRoad(m, [
    [200, 0],
    [200 + out * Math.cos(angle), out * Math.sin(angle)],
    [260, 30],
  ]);
};

describe('faults of the road network', () => {
  it('names both roads at a junction that an end misses, and does not call it unsplit', () => {
    // The Gate Road stops half a metre short of the junction of the South and West roads.
    const result = checkWayfindingImport(
      damaged((m) => {
        geometryOf(m.roads, ROAD.gate).coordinates = [at(-150, 0), at(-100.5, 0)];
      }),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual([
      'unsnapped_endpoints',
      'unsnapped_endpoints',
    ]);
    expect(result.faults[0]?.message).toMatch(
      /road 1 "Gate Road" and road 2 "South Road" end 0\.50 m apart/i,
    );
    expect(result.faults[1]?.message).toMatch(
      /road 1 "Gate Road" and road 7 "West Road" end 0\.50 m apart/i,
    );
  });

  it('refuses road ends whose digits differ, also when they round to the same point', () => {
    const ends = (start: WayfindingCoordinate) =>
      codesOf(
        mapOf(
          [
            road([
              [134.999, -30.001],
              [135.001, -30.001],
            ]),
            road([start, [135.003, -30.001]]),
          ],
          [place('Dock', 'dock', [135.001, -30.001])],
        ),
      );
    // About 6 mm apart either way; the first rounds onto the end of road 1, the second does not.
    expect(ends([135.00100004, -30.00100004])).toEqual(['unsnapped_endpoints']);
    expect(ends([135.00100006, -30.001])).toEqual(['unsnapped_endpoints']);
    expect(ends([135.001, -30.001])).toEqual([]);
    const result = checkWayfindingImport(
      mapOf(
        [
          road([
            [134.999, -30.001],
            [135.001, -30.001],
          ]),
          road([
            [135.00100004, -30.00100004],
            [135.003, -30.001],
          ]),
        ],
        [place('Dock', 'dock', [135.001, -30.001])],
      ),
    );
    expect(result.faults[0]?.message).toMatch(
      /Road 1 and road 2 end less than 0\.01 m apart without joining.*snapping/,
    );
  });

  it('accepts ends further apart than the snap distance', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        addRoad(m, [
          [152.5, 130],
          [190, 130],
        ]);
      }),
    );
    expect(result.faults).toEqual([]);
  });

  it('tells a road shorter than the snap distance once, not once for each neighbour', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        addRoad(
          m,
          [
            [150, 130],
            [151, 130],
          ],
          { name: 'Stub' },
        );
      }),
    );
    expect(result.faults).toHaveLength(1);
    expect(result.faults[0]).toMatchObject({ code: 'unsnapped_endpoints', featureName: 'Stub' });
    expect(result.faults[0]?.message).toMatch(/two ends of road 11 "Stub" are only 1\.00 m apart/);
  });

  it('tells an end that lies exactly on the middle of a road', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        addRoad(
          m,
          [
            [50, 0],
            [50, 40],
          ],
          { name: 'Spur' },
        );
      }),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual(['unsplit_junction']);
    expect(result.faults[0]?.message).toMatch(
      /Road 11 "Spur" ends on road 3 "South Road", but road 3 "South Road" is not split there/,
    );
  });

  it('tells an end 1.5 m from the middle of a road, wherever it falls along the road', () => {
    for (let east = 40; east < 44; east += 0.25) {
      const result = checkWayfindingImport(
        damaged((m) => {
          addRoad(m, [
            [east, 1.5],
            [east, 40],
          ]);
        }),
      );
      expect(
        result.faults.map((fault) => fault.code),
        `${east} m east`,
      ).toEqual(['unsplit_junction']);
    }
  });

  it('finds an end 1.9 m to the side of a long diagonal road whose nearest samples are two cells away', () => {
    // A road 600 m long at 45 degrees, and a spur that stops 1.9 m to the side of it. The road
    // is put in the cells of points about 2 m apart along it; with these numbers (found by a
    // search over the road's length, the far road that sets the map's centre and the spur's
    // place) the end lies near a corner of its cell and the points on either side of its
    // nearest point fall two cells away, so a search of the neighbouring cells only misses it.
    const u = Math.SQRT1_2;
    for (const along of [101.42, 101.44, 101.46, 101.48, 101.5]) {
      const [east, north] = [(along - 1.9) * u, (along + 1.9) * u];
      const result = checkWayfindingImport(
        mapOf(
          [
            road([at(-300.6 * u, -300.6 * u), at(300 * u, 300 * u)]),
            road([at(east, north), at(east - 40 * u, north + 40 * u)]),
            road([at(251.4, -250), at(261.4, -250)]),
          ],
          [place('Dock', 'dock', at(0, 0))],
        ),
      );
      expect(
        result.faults.map((fault) => fault.code),
        `${along} m along`,
      ).toEqual(['unsplit_junction']);
    }
  });

  it('tells a road that ends on its own middle', () => {
    // A turning loop drawn as one road that comes back onto its own lane.
    const lane = road([at(-150, 0), at(-100, 0)]);
    const places = [place('Gate', 'gate', at(-150, 2)), place('Dock', 'dock', at(12, -18))];
    const loop = (back: readonly [number, number]) =>
      checkWayfindingImport(
        mapOf(
          [
            lane,
            road([at(-100, 0), at(0, 0), at(50, 50), at(100, 0), at(50, -50), at(...back)], {
              name: 'Turning Loop',
            }),
          ],
          places,
        ),
      );
    const onVertex = loop([0, 0]);
    expect(onVertex.faults.map((fault) => fault.code)).toEqual(['unsplit_junction']);
    expect(onVertex.faults[0]).toMatchObject({ featureIndex: 1, featureName: 'Turning Loop' });
    expect(onVertex.faults[0]?.message).toMatch(
      /Road 2 "Turning Loop" ends on its own middle.*Split road 2 "Turning Loop" at this point/,
    );
    const oneMetreOff = loop([-20, 1]);
    expect(oneMetreOff.faults.map((fault) => fault.code)).toEqual(['unsplit_junction']);
    expect(oneMetreOff.faults[0]?.message).toMatch(/ends 1\.00 m from its own middle/);
    const point = oneMetreOff.faults[0]?.at;
    if (point === null || point === undefined) throw new Error('the fault points nowhere');
    expect(metresBetween([point.lon, point.lat], at(-20, 0))).toBeLessThan(0.02);
  });

  it('tells an end on a road that leaves the same junction and comes back through it', () => {
    // Road 12 starts at the dead end of road 11 and later passes through that same point.
    const result = checkWayfindingImport(
      damaged((m) => {
        addRoad(m, [
          [200, 0],
          [250, 0],
        ]);
        addRoad(m, [
          [250, 0],
          [280, 0],
          [280, 30],
          [250, 0],
          [220, -30],
        ]);
      }),
    );
    expect(result.faults.map((fault) => [fault.code, fault.featureIndex])).toEqual([
      ['unsplit_junction', 11],
      ['unsplit_junction', 11],
    ]);
    expect(result.faults[0]?.message).toMatch(/^Road 11 ends on road 12/);
    expect(result.faults[1]?.message).toMatch(/^Road 12 ends on its own middle/);
  });

  it('tells an end that lies on a bend of another road', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        addRoad(m, [
          [110, 50],
          [140, 50],
        ]);
      }),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual(['unsplit_junction']);
    expect(result.faults[0]).toMatchObject({ featureIndex: ROAD.east, featureName: 'East Road' });
  });

  it('accepts a road with bends close to the junction it joins', () => {
    // Joined at the junction of the South and Middle roads, with a bend every metre at first.
    const result = checkWayfindingImport(
      damaged((m) => {
        addRoad(m, [
          [0, 0],
          [0.7, -0.7],
          [1.4, -1.4],
          [30, -30],
        ]);
      }),
    );
    expect(result.faults).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('tells bends of two roads that nearly touch', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        addRoad(m, [
          [90, 50],
          [110.9, 50],
          [140, 50],
        ]);
      }),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual(['shared_interior_vertex']);
    expect(result.faults[0]?.message).toMatch(/have bend points 0\.90 m apart here/);
  });

  it('accepts bends of two roads that are close because the roads leave one junction', () => {
    expect(checkWayfindingImport(damaged(fork(3))).faults).toEqual([]);
  });

  it('tells such bends beyond the clearance of the junction', () => {
    // 6 m out the bends are 1.57 m apart, as at 3 m they were 0.78 m: within the clearance.
    expect(checkWayfindingImport(damaged(fork(6))).faults).toEqual([]);
    // Roads 2 degrees apart are still 0.42 m apart 12 m from their junction.
    const result = checkWayfindingImport(
      damaged((m) => {
        addRoad(m, [
          [200, 0],
          [212, 0],
          [260, 0],
        ]);
        addRoad(m, [
          [200, 0],
          [212, 0.42],
          [260, 10],
        ]);
      }),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual(['shared_interior_vertex']);
  });

  it('tells identical bends of two roads, even close to the junction they share', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        addRoad(m, [
          [200, 0],
          [203, 0],
          [260, 0],
        ]);
        addRoad(m, [
          [200, 0],
          [203, 0],
          [260, 30],
        ]);
      }),
    );
    // Their first 3 m are one stretch drawn twice, too.
    expect(result.faults.map((fault) => fault.code)).toEqual([
      'shared_interior_vertex',
      'overlapping_roads',
    ]);
    expect(result.faults[0]?.message).toMatch(/share a bend point here/);
    expect(result.faults[1]?.message).toMatch(/\(3\.0 m of it\)/);
  });

  // Bends 1.1 m apart: one 9.5 m from the junction the roads share, the other 10.5 m.
  const straddling = (first: 'near' | 'far') => (m: LooseImport) => {
    const near = (): void => {
      addRoad(m, [
        [200, 0],
        [209.5, 0],
        [260, 0],
      ]);
    };
    const far = (): void => {
      addRoad(m, [
        [200, 0],
        [210.5, 0.5],
        [260, 30],
      ]);
    };
    if (first === 'near') {
      near();
      far();
    } else {
      far();
      near();
    }
  };

  it.each(['near', 'far'] as const)(
    'tells near bends when only one is within the clearance of the shared junction (%s road first)',
    (first) => {
      expect(codesOf(damaged(straddling(first)))).toEqual(['shared_interior_vertex']);
    },
  );

  it('tells near bends close to an end that the two roads do not share', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        addRoad(m, [
          [200, 0],
          [205, 0],
          [260, 0],
        ]);
        // Its bend is 1.1 m from the other's and 5.6 m from the other's end, which it does not touch.
        addRoad(m, [
          [205, 30],
          [205.5, 1],
          [230, -20],
        ]);
      }),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual(['shared_interior_vertex']);
  });

  it('lists a hundred faults of one kind and says that there are more', () => {
    const result = checkWayfindingImport(damaged((m) => nearMisses(m, 150)));
    const codes = result.faults.map((fault) => fault.code);
    expect(codes.slice(0, 100)).toEqual(Array.from({ length: 100 }, () => 'unsnapped_endpoints'));
    expect(codes.slice(100)).toEqual(['more_faults_not_listed']);
    expect(checkWayfindingImport(damaged((m) => nearMisses(m, 100))).faults).toHaveLength(100);
  });

  it('leaves the network unchecked while a coordinate is not in degrees', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        nearMisses(m, 1);
        geometryOf(m.places, PLACE.gate).coordinates = [-30, 135];
      }),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual(['swapped_axes']);
  });
});

describe('roads drawn over the same stretch', () => {
  // Three roads along one line, west to east: P-Q twice, then Q-R. Gate at P, dock at R.
  const [P, Q, R] = [at(300, 0), at(400, 0), at(500, 0)];
  const line = (roads: ReturnType<typeof road>[]) =>
    mapOf(roads, [place('West', 'gate', at(300, 3)), place('East', 'dock', at(500, 3))]);

  it.each([
    ['a one-way road and a two-way copy (the review case)', { oneway: true }, {}, [P, Q]],
    ['two opposite one-way copies', { oneway: true }, { oneway: true }, [Q, P]],
    ['two one-way copies in the same direction', { oneway: true }, { oneway: true }, [P, Q]],
    ['two two-way copies', {}, {}, [P, Q]],
    ['a two-way road and a reversed two-way copy', {}, {}, [Q, P]],
  ] as const)('refuses %s', (_case, first, second, copy) => {
    const result = checkWayfindingImport(
      line([road([P, Q], first), road([...copy], second), road([Q, R])]),
    );
    expect(result.map).toBeNull();
    expect(result.faults.map((fault) => fault.code)).toEqual(['overlapping_roads']);
    expect(result.faults[0]).toMatchObject({ file: 'roads', featureIndex: 1 });
    const oneway = 'oneway' in first || 'oneway' in second;
    expect(result.faults[0]?.message.includes('driven against its direction')).toBe(oneway);
  });

  it('refuses a copy with an extra bend on the line, and a partial overlap', () => {
    // The copy has a vertex in the middle of the original's only segment.
    expect(
      codesOf(line([road([P, Q]), road([P, at(350, 0), Q]), road([Q, R])])).filter(
        (code) => code === 'overlapping_roads',
      ),
    ).toEqual(['overlapping_roads']);
    // Two roads that leave one junction along the same line for 20 m before parting, the bend
    // of one within 10 m of nothing that excuses it.
    const result = checkWayfindingImport(
      line([road([P, at(320, 0), at(400, 30)]), road([P, at(340, 0), Q]), road([Q, R])]),
    );
    expect(result.faults.map((fault) => fault.code)).toContain('overlapping_roads');
    expect(result.faults.find((f) => f.code === 'overlapping_roads')?.message).toMatch(
      /\(20\.0 m of it\)/,
    );
  });

  it('accepts two different roads between the same two junctions (a loop)', () => {
    const result = checkWayfindingImport(
      line([road([P, Q], { oneway: true }), road([Q, at(350, 40), P]), road([Q, R])]),
    );
    expect(result.faults).toEqual([]);
  });

  it('accepts roads that meet end to end on one line, and roads 10 cm apart', () => {
    expect(checkWayfindingImport(line([road([P, Q]), road([Q, R])])).faults).toEqual([]);
    const apart = checkWayfindingImport(
      line([
        road([P, Q]),
        road([Q, R]),
        road([at(300, 10), at(400, 10)]),
        road([at(300, 10.1), at(400, 10.1)]),
      ]),
    );
    expect(apart.faults.map((fault) => fault.code)).not.toContain('overlapping_roads');
  });
});

describe('raw text from a file is quoted only after the text rules', () => {
  const nasty = 'dock\u202e\u0007<b>\u200b\u2028x'.padEnd(80, 'y');

  it('strips control and text-direction characters from a kind, and cuts it', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        propertiesOf(m.places, PLACE.gate).kind = nasty;
      }),
    );
    const message = result.faults[0]?.message ?? '';
    expect(message).toMatch(/The kind of place 1 "Main Gate" is "dock<b>xy+…"\./);
    expect(message).not.toMatch(/[\p{Cc}\u202e\u200b\u2028]/u);
  });

  it('does the same for a CRS name and a geometry type', () => {
    const crs = checkWayfindingImport(
      damaged((m) => {
        m.roads.crs = {
          type: 'name',
          properties: { name: `EPSG:3857\u202e\u0000${'z'.repeat(200)}` },
        };
      }),
    );
    expect(crs.faults[0]?.message).toMatch(/coordinate system is EPSG:3857z{71}…, not/);
    const type = checkWayfindingImport(
      damaged((m) => {
        geometryOf(m.places, PLACE.gate).type = 'Circle\u202e\u0007';
      }),
    );
    expect(type.faults[0]?.message).toMatch(/is a Circle, but the places file/);
  });
});

describe('the coordinate limit is applied before the coordinates are read', () => {
  it('refuses a map over the limit with that fault alone, whatever else is wrong', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        propertiesOf(m.places, PLACE.gate).kind = 'door';
        // One road of 6,000 points, each one bad: none of them is read.
        geometryOf(m.roads, ROAD.gate).coordinates = Array.from({ length: 6_000 }, () => [
          'x',
          'y',
        ]);
      }),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual(['too_many_vertices']);
    expect(result.faults[0]?.message).toMatch(
      /6042 points in all \(roads 6021, places 6, areas 15\)/,
    );
  });
});

describe('warnings: each is shown and the import is accepted', () => {
  it('has a test for every warning code', () => {
    expect([...WAYFINDING_WARNING_CODES].sort()).toEqual(
      (
        [
          'network_in_pieces',
          'place_off_road',
          'roads_cross_without_junction',
        ] satisfies WayfindingWarningCode[]
      ).sort(),
    );
  });

  /** Four roads round a square whose middle two cross: the network is joined elsewhere. */
  const crossing = (northSouth: (readonly [number, number])[]) =>
    checkWayfindingImport(
      mapOf(
        [
          road([at(-100, 0), at(100, 0)], { name: 'East-West Road' }),
          road(
            northSouth.map(([x, y]) => at(x, y)),
            { name: 'North-South Road' },
          ),
          road([at(100, 0), at(100, 100)]),
          road([at(100, 100), at(0, 100)]),
        ],
        [place('West', 'gate', at(-100, 2)), place('South', 'dock', at(2, -100))],
      ),
    );

  it('roads_cross_without_junction: two roads that cross with no shared point', () => {
    const result = crossing([
      [0, -100],
      [0, 100],
    ]);
    expect(result.faults).toEqual([]);
    expect(result.map).not.toBeNull();
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatchObject({
      code: 'roads_cross_without_junction',
      file: 'roads',
      featureIndex: 0,
      featureName: 'East-West Road',
    });
    expect(result.warnings[0]?.message).toMatch(
      /Road 1 "East-West Road" and road 2 "North-South Road" cross here without a junction.*split both roads at this point/,
    );
    const point = result.warnings[0]?.at;
    if (point === null || point === undefined) throw new Error('the warning points nowhere');
    expect(metresBetween([point.lon, point.lat], at(0, 0))).toBeLessThan(0.02);
  });

  it('tells a bend of one road that lies on the middle of another, or within 2 m of it', () => {
    // A bend drawn on the crossing point of the other road, which has none there.
    const onIt = crossing([
      [0, -100],
      [0, 0],
      [0, 100],
    ]);
    expect(onIt.faults).toEqual([]);
    expect(onIt.warnings.map((warning) => warning.code)).toEqual(['roads_cross_without_junction']);
    // A road that comes down to 1.5 m from the other and goes back up without crossing it.
    const touching = checkWayfindingImport(
      mapOf(
        [
          road([at(-100, 0), at(100, 0)]),
          road([at(100, 0), at(100, 100)]),
          road([at(100, 100), at(0, 100)]),
          road([at(0, 100), at(0, 1.5), at(-50, 100)]),
        ],
        [place('West', 'gate', at(-100, 2))],
      ),
    );
    expect(touching.faults).toEqual([]);
    expect(touching.warnings.map((warning) => warning.code)).toEqual([
      'roads_cross_without_junction',
    ]);
  });

  it('tells a road that crosses itself, at a shared bend or between bends', () => {
    const lane = road([at(-150, 0), at(-100, 0)]);
    const places = [place('Gate', 'gate', at(-150, 2))];
    for (const loop of [
      // A figure of eight with its crossing drawn as one bend twice.
      [at(-100, 0), at(0, 0), at(50, 50), at(50, -50), at(0, 0), at(-50, -80)],
      [at(-100, 0), at(0, 0), at(50, 50), at(50, -50), at(-20, 60)],
    ]) {
      const result = checkWayfindingImport(mapOf([lane, road(loop, { name: 'Loop' })], places));
      expect(result.faults).toEqual([]);
      expect(result.warnings.map((warning) => warning.code)).toEqual([
        'roads_cross_without_junction',
      ]);
      expect(result.warnings[0]?.message).toMatch(/^Road 2 "Loop" crosses itself here/);
    }
  });

  it('says nothing of roads that leave one junction close together, or meet only at their ends', () => {
    // The fork is apart from the yard's roads, so the network is in two pieces.
    for (const out of [3, 6]) {
      const result = checkWayfindingImport(damaged(fork(out)));
      expect(result.faults).toEqual([]);
      expect(result.warnings.map((warning) => warning.code)).toEqual(['network_in_pieces']);
    }
    expect(checkWayfindingImport(wayfindingFixture()).warnings).toEqual([]);
  });

  it('lists a hundred crossings and says that there are more', () => {
    // 11 roads running east and 11 running north across them: 121 crossings.
    const roads = Array.from({ length: 11 }, (_, n) => [
      road([at(-10, n * 10), at(110, n * 10)]),
      road([at(n * 10, -10), at(n * 10, 110)]),
    ]).flat();
    const result = checkWayfindingImport(mapOf(roads, [place('Dock', 'dock', at(0, -10))]));
    expect(result.faults).toEqual([]);
    const crossings = result.warnings.filter(
      (warning) => warning.code === 'roads_cross_without_junction',
    );
    expect(crossings).toHaveLength(WAYFINDING_CHECKS.maxListedPerCheck + 1);
    expect(crossings.at(-1)).toMatchObject({ featureIndex: null, at: null });
    expect(crossings.at(-1)?.message).toMatch(/More than 100 .* only the first 100 are listed/);
  });

  it('place_off_road: a place 20 to 50 m from the nearest road', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        geometryOf(m.places, PLACE.office).coordinates = at(150, 160);
      }),
    );
    expect(result.faults).toEqual([]);
    expect(result.map).not.toBeNull();
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatchObject({
      code: 'place_off_road',
      file: 'places',
      featureIndex: PLACE.office,
      featureName: 'Site Office',
    });
    expect(result.warnings[0]?.message).toMatch(
      /Place 6 "Site Office" is 30 m from the nearest road \(road 9 "Workshop Lane"\)/,
    );
  });

  it.each([
    [19, []],
    [21, ['place_off_road']],
    [49, ['place_off_road']],
  ])('a place %d m from the road warns %j', (metres, warnings) => {
    const result = checkWayfindingImport(
      damaged((m) => {
        geometryOf(m.places, PLACE.weighbridge).coordinates = at(50, -metres);
      }),
    );
    expect(result.faults).toEqual([]);
    expect(result.warnings.map((warning) => warning.code)).toEqual(warnings);
  });

  it('a place 51 m from the road is a fault', () => {
    expect(
      codesOf(
        damaged((m) => {
          geometryOf(m.places, PLACE.weighbridge).coordinates = at(50, -51);
        }),
      ),
    ).toEqual(['place_far_from_road']);
  });

  it('network_in_pieces: says how many pieces, and names a road of the smallest', () => {
    const result = checkWayfindingImport(
      damaged((m) => {
        addRoad(
          m,
          [
            [200, 0],
            [250, 0],
          ],
          { name: 'Island Road' },
        );
        addRoad(m, [
          [250, 0],
          [250, 40],
        ]);
        addRoad(
          m,
          [
            [200, -60],
            [250, -60],
          ],
          { name: 'Far Road' },
        );
      }),
    );
    expect(result.faults).toEqual([]);
    expect(result.map?.roads.features).toHaveLength(13);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatchObject({
      code: 'network_in_pieces',
      file: 'roads',
      featureIndex: 12,
      featureName: 'Far Road',
      at: { lon: at(200, -60)[0], lat: at(200, -60)[1] },
    });
    expect(result.warnings[0]?.message).toMatch(
      /in 3 separate pieces.*smallest piece has 1 road, road 13 "Far Road" among them/,
    );
  });

  it('counts a one-way road as joining its two ends', () => {
    expect(checkWayfindingImport(wayfindingFixture()).warnings).toEqual([]);
  });
});

describe('distances are in metres, never in degrees', () => {
  // At latitude -34 a degree of longitude is 92.2 km and a degree of latitude 111.2 km.
  const south = (lon: number, lat: number): WayfindingCoordinate => [135 + lon, -34 + lat];
  const spine = road([south(0, -0.002), south(0, 0.002)], { name: 'Spine Road' });

  it('a place 0.0005 degrees east of a road is 46 m away: a warning', () => {
    const result = checkWayfindingImport(
      mapOf([spine], [place('East Dock', 'dock', south(0.0005, 0))]),
    );
    expect(result.faults).toEqual([]);
    expect(result.warnings.map((warning) => warning.code)).toEqual(['place_off_road']);
    expect(result.warnings[0]?.message).toMatch(/is 46 m from the nearest road/);
  });

  it('a place 0.0005 degrees north of a road is 56 m away: a fault', () => {
    const across = road([south(-0.002, 0), south(0.002, 0)], { name: 'Cross Road' });
    const result = checkWayfindingImport(
      mapOf([across], [place('North Dock', 'dock', south(0, 0.0005))]),
    );
    expect(result.faults.map((fault) => fault.code)).toEqual(['place_far_from_road']);
    expect(result.faults[0]?.message).toMatch(/is 56 m from the nearest road/);
  });

  it('ends 0.00002 degrees apart are 1.8 m apart east to west and 2.2 m north to south', () => {
    const eastWest = mapOf(
      [spine, road([south(0.00002, 0.002), south(0.002, 0.002)])],
      [place('Dock', 'dock', south(0, 0))],
    );
    expect(codesOf(eastWest)).toEqual(['unsnapped_endpoints']);
    const northSouth = mapOf(
      [spine, road([south(0, 0.00202), south(0, 0.004)])],
      [place('Dock', 'dock', south(0, 0))],
    );
    expect(codesOf(northSouth)).toEqual([]);
  });

  it('measures the site across in metres', () => {
    // 0.2 degrees is 18.4 km east to west and 22.2 km north to south.
    const wide = mapOf([road([south(0, 0), south(0.2, 0)])], [place('Dock', 'dock', south(0, 0))]);
    expect(codesOf(wide)).toEqual([]);
    const tall = mapOf([road([south(0, 0), south(0, 0.2)])], [place('Dock', 'dock', south(0, 0))]);
    expect(codesOf(tall)).toEqual(['site_too_large']);
  });

  it('a place by a diagonal road is measured to its nearest point in metres, not in degrees', () => {
    // The road runs 0.004 degrees east and 0.004 south (369 m by 445 m); the place is 0.0007
    // degrees due east of its start.
    const diagonal = road([south(0, 0), south(0.004, -0.004)], { name: 'Diagonal Road' });
    const result = checkWayfindingImport(
      mapOf([diagonal], [place('East Dock', 'dock', south(0.0007, 0))]),
    );
    // In metres the nearest point is 49.7 m away: a warning.
    const [east, north] = [METRES_PER_LAT * Math.cos((34.002 * Math.PI) / 180), METRES_PER_LAT];
    const inMetres = (0.0007 * east * north) / Math.hypot(east, north);
    expect(inMetres).toBeCloseTo(49.7, 1);
    expect(result.faults).toEqual([]);
    expect(result.warnings.map((warning) => warning.code)).toEqual(['place_off_road']);
    expect(result.warnings[0]?.message).toMatch(/is 50 m from the nearest road/);
    // In degrees the road is a perfect diagonal, so the nearest point would be the one 0.00035
    // degrees east and 0.00035 south of the start: 50.6 m from the place, which is a fault.
    const inDegrees = Math.hypot(0.00035 * east, 0.00035 * north);
    expect(inDegrees).toBeGreaterThan(WAYFINDING_CHECKS.placeFaultM);
  });

  it('names the road nearest in metres, not the one nearest in degrees', () => {
    // Two roads meet in an L round the place: 0.0004 degrees east of it is 36.9 m, and 0.00035
    // degrees north of it is 38.9 m. In degrees the northern road would be the nearer.
    const result = checkWayfindingImport(
      mapOf(
        [
          road([south(0.0004, -0.002), south(0.0004, 0.00035)], { name: 'Dock Lane' }),
          road([south(0.0004, 0.00035), south(-0.002, 0.00035)], { name: 'Quay Road' }),
        ],
        [place('Corner Dock', 'dock', south(0, 0))],
      ),
    );
    expect(result.faults).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]?.message).toMatch(
      /is 37 m from the nearest road \(road 1 "Dock Lane"\)/,
    );
  });
});

describe('the checker at the limits', { timeout: WORKED_TEST_TIMEOUT_MS }, () => {
  /** 499 roads of 10 vertices in rows 3 m apart, and 10 places: 5,000 coordinates, none a fault. */
  function crowded() {
    const roads = Array.from({ length: 499 }, (_, n) => {
      const [row, column] = [Math.floor(n / 25), n % 25];
      return road(Array.from({ length: 10 }, (_, i) => at(column * 27 + i * 3, row * 3)));
    });
    const places = Array.from({ length: 10 }, (_, n) =>
      place(`Dock ${n + 1}`, 'dock', at(n * 27, 0)),
    );
    return mapOf(roads, places);
  }

  /** A sequence that looks random and is the same on every run. */
  function scatter(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return state / 2_147_483_648;
    };
  }

  it('checks a valid map of 5,000 coordinates in well under 2 seconds', () => {
    const map = crowded();
    expect(countWayfindingVertices(map)).toBe(WAYFINDING_LIMITS.maxVertices);
    const started = workedMs();
    const result = checkWayfindingImport(map);
    const elapsed = workedMs() - started;
    expect(result.faults).toEqual([]);
    expect(result.map).toEqual(map);
    expect(result.warnings.map((warning) => warning.code)).toEqual(['network_in_pieces']);
    expect(elapsed).toBeLessThan(2_000);
  });

  it('checks a valid map of 499 roads that all cross one another in well under 2 seconds', () => {
    // Diameters of a circle 18 km across, each with 8 bends along it and none at the centre:
    // 4,491 segments whose boxes overlap near the middle, and 124,251 crossings.
    const fractions = [0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95];
    const roads = Array.from({ length: 499 }, (_, n) => {
      const angle = (Math.PI * n) / 499;
      const [dx, dy] = [9_000 * Math.cos(angle), 9_000 * Math.sin(angle)];
      return road(fractions.map((f) => at(dx * (1 - 2 * f), dy * (1 - 2 * f))));
    });
    const map = mapOf(roads, [place('Dock', 'dock', at(7_200, 0))]);
    expect(countWayfindingVertices(map)).toBe(4_991);
    const started = workedMs();
    const result = checkWayfindingImport(map);
    const elapsed = workedMs() - started;
    expect(result.faults).toEqual([]);
    expect(
      result.warnings.filter((warning) => warning.code === 'roads_cross_without_junction'),
    ).toHaveLength(WAYFINDING_CHECKS.maxListedPerCheck + 1);
    expect(elapsed).toBeLessThan(2_000);
  });

  it.each([
    ['every vertex within a metre of every other', 1],
    ['every road crossing the whole site', 19_000],
  ])('answers within 2 seconds with %s', (_, spread) => {
    const next = scatter(20_261_128);
    const roads = Array.from({ length: 499 }, () =>
      road(Array.from({ length: 10 }, () => at(next() * spread, next() * spread))),
    );
    const map = mapOf(roads, [place('Dock', 'dock', at(0, 0))]);
    const started = workedMs();
    const result = checkWayfindingImport(map);
    const elapsed = workedMs() - started;
    expect(result.map).toBeNull();
    // At most a few faults for each road, and a capped list from each check of the network.
    expect(result.faults.length).toBeLessThan(2_000);
    expect(elapsed).toBeLessThan(2_000);
  });

  it('accepts a site exactly as it is, north of the equator and west of Greenwich too', () => {
    // The same yard moved to latitude 52, longitude -2: every coordinate changes sign or scale.
    const moved = loose(wayfindingFixture());
    for (const file of [moved.roads, moved.places, moved.areas]) {
      changeCoordinates(file.features, ([lon, lat]) => [
        Math.round((lon - 137) * 1e7) / 1e7,
        Math.round((lat + 82) * 1e7) / 1e7,
      ]);
    }
    const result = checkWayfindingImport(moved);
    expect(result.faults).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});
