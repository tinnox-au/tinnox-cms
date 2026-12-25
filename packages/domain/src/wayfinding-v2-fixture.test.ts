// The building fixture every format 2 test starts from: that it is a sound document, and has the
// features the tests count on. These three tests stood in the test file of the format 1 converter
// until format 1 was removed (December 2026); they are unchanged.
import { describe, expect, it } from 'vitest';
import { parseWayfindingMapV2, WayfindingMapV2Schema } from '@tinnox/contracts';
import { CONNECTOR_V2, PATH_V2, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';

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
