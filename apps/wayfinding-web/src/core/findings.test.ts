import type { WayfindingFindingV2 } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { findingTextV2, loadProblemText } from './findings.ts';

describe('a file that could not be read, as plain text', () => {
  it('writes a file that could not be read', () => {
    expect(
      loadProblemText({ file: 'site.json', message: 'could not be fetched (HTTP 404)' }),
    ).toBe('site.json: could not be fetched (HTTP 404)');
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

  it('keeps markup in a reference as text: the page sets it with textContent', () => {
    const line = findingTextV2({ ...finding, featureRef: '<img src=x onerror=alert(1)>' });
    expect(line).toContain('"<img src=x onerror=alert(1)>"');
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
