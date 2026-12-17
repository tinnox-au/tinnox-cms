/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WAYFINDING_FILES, type WayfindingFile } from '@tinnox/contracts';
import { checkWayfindingImport } from './wayfinding-import.ts';
import { wayfindingFixture } from './wayfinding.test-support.ts';

// The phone page's map in development is the fixture of these tests, as three .geojson files the
// way QGIS exports them. It is a synthetic site: no real map belongs in the repository.
const DEV_MAP = new URL('../../../apps/wayfinding-web/dev-map/', import.meta.url);

function read(file: WayfindingFile): unknown {
  return JSON.parse(readFileSync(new URL(`${file}.geojson`, DEV_MAP), 'utf8'));
}

describe('the development map of the phone page', () => {
  it('passes the checker with no faults and no warnings, and is the fixture', () => {
    const result = checkWayfindingImport({
      roads: read('roads'),
      places: read('places'),
      areas: read('areas'),
    });
    expect(result.faults).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.map).toEqual(wayfindingFixture());
  });

  it.each(WAYFINDING_FILES)(
    '%s.geojson is a named FeatureCollection, as QGIS writes one',
    (file) => {
      expect(read(file)).toMatchObject({ type: 'FeatureCollection', name: file });
    },
  );

  it('lies around longitude 135, latitude -30, where the invented site is', () => {
    const { map } = checkWayfindingImport({
      roads: read('roads'),
      places: read('places'),
      areas: read('areas'),
    });
    for (const place of map?.places.features ?? []) {
      expect(Math.abs(place.geometry.coordinates[0] - 135)).toBeLessThan(0.01);
      expect(Math.abs(place.geometry.coordinates[1] + 30)).toBeLessThan(0.01);
    }
    expect(map?.places.features).toHaveLength(6);
  });
});
