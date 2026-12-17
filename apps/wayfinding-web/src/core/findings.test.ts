import {
  checkWayfindingImport,
  type WayfindingFault,
  type WayfindingFindingV2,
} from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { findingParts, findingText, findingTextV2, loadProblemText } from './findings.ts';
import { devMapText } from './site.test-support.ts';

const fault: WayfindingFault = {
  code: 'unsnapped_endpoints',
  file: 'roads',
  featureIndex: 3,
  featureName: 'Gate Road',
  at: { lon: 134.9984423, lat: -30 },
  message: 'Two road ends almost meet. Snap them together in QGIS.',
};

describe('findings as plain text', () => {
  it('names the code, the file, the feature counted from 0, the point and the advice', () => {
    expect(findingParts(fault)).toEqual({
      code: 'unsnapped_endpoints',
      where: 'roads.geojson',
      feature: 'feature 3 "Gate Road" (counted from 0)',
      lonLat: '134.9984423, -30.0000000',
      message: 'Two road ends almost meet. Snap them together in QGIS.',
    });
    expect(findingText(fault)).toBe(
      'unsnapped_endpoints · roads.geojson · feature 3 "Gate Road" (counted from 0) · 134.9984423, -30.0000000: Two road ends almost meet. Snap them together in QGIS.',
    );
  });

  it('leaves out the parts a finding does not have', () => {
    expect(
      findingText({
        ...fault,
        code: 'too_many_vertices',
        file: null,
        featureIndex: null,
        featureName: null,
        at: null,
        message: 'Too many points.',
      }),
    ).toBe('too_many_vertices · whole map: Too many points.');
    expect(findingText({ ...fault, featureName: null, at: null })).toBe(
      'unsnapped_endpoints · roads.geojson · feature 3 (counted from 0): Two road ends almost meet. Snap them together in QGIS.',
    );
  });

  it('keeps markup in a name as text: the page sets it with textContent', () => {
    const line = findingText({ ...fault, featureName: '<img src=x onerror=alert(1)>' });
    expect(line).toContain('"<img src=x onerror=alert(1)>"');
  });

  it('formats what the checker really returns for a damaged map', () => {
    const places = JSON.parse(devMapText('places')) as { features: { properties: object }[] };
    const first = places.features[0];
    if (first === undefined) throw new Error('dev-map has no places');
    first.properties = { name: 'Main Gate', kind: 'helipad' };
    const result = checkWayfindingImport({
      roads: JSON.parse(devMapText('roads')),
      places,
      areas: JSON.parse(devMapText('areas')),
    });
    expect(result.map).toBeNull();
    const lines = result.faults.map(findingText);
    expect(lines.some((line) => line.startsWith('bad_kind · places.geojson · feature 0'))).toBe(
      true,
    );
  });

  it('writes a file that could not be read', () => {
    expect(
      loadProblemText({ file: 'roads.geojson', message: 'could not be fetched (HTTP 404)' }),
    ).toBe('roads.geojson: could not be fetched (HTTP 404)');
  });
});

describe('findings of the format 2 checker as plain text', () => {
  const finding: WayfindingFindingV2<string> = {
    code: 'place_too_far',
    scope: 'map',
    layer: 'places',
    featureIndex: 7,
    featureRef: 'shop-g-s01',
    at: { lon: 135.0004, lat: -30 },
    profile: null,
    message: 'This place is too far from a path. Move it, or draw a path to it.',
  };

  it('names the code, the layer, the feature, the point and the advice', () => {
    expect(findingTextV2(finding)).toBe(
      'place_too_far · places · feature 7 "shop-g-s01" (counted from 0) · 135.0004000, -30.0000000: This place is too far from a path. Move it, or draw a path to it.',
    );
  });

  it('says when it is about the public part, or a profile, and leaves out what it lacks', () => {
    expect(
      findingTextV2({
        ...finding,
        scope: 'public',
        layer: null,
        featureIndex: null,
        featureRef: null,
        at: null,
        profile: 'step_free',
      }),
    ).toBe(
      'place_too_far · public part of the map · for step_free: This place is too far from a path. Move it, or draw a path to it.',
    );
  });
});
