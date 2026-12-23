// The known image features (features.ts): the one list of names a release may need and an image
// may list, and what `build` and `sign` refuse of a list of needs.
import { describe, expect, it } from 'vitest';
import {
  INFERRED_FETCHER_FEATURE,
  isImageFeatureName,
  MAX_IMAGE_FEATURES,
  parseImageFeaturesFile,
} from '@tinnox/player-supervisor/update/image-features';
import {
  ALLOW_RESERVED_OPTION,
  declaredNeeds,
  isImageOnlyFeature,
  isKnownImageFeature,
  isReservedImageFeature,
  KNOWN_IMAGE_FEATURES,
  needsProblem,
  reservedProblem,
  sortedFeatures,
} from './features.ts';

const names = KNOWN_IMAGE_FEATURES.map(({ name }) => name);
/** The names a release may need: every known name but those only an image lists. */
const needable = names.filter((name) => !isImageOnlyFeature(name));

describe('the known image features', () => {
  it('are the three names of section 17.3, touch and the two web features, each a feature name, sorted by byte value', () => {
    expect(names).toEqual([
      'chromium-unthrottled-1',
      'display-mode-1',
      'fetcher-1',
      'touch-1',
      'web-frame-1',
      'web-window-1',
    ]);
    expect(needable).toEqual(['chromium-unthrottled-1', 'display-mode-1', 'fetcher-1']);
    expect(names.every((name) => isImageFeatureName(name))).toBe(true);
    expect(sortedFeatures(names)).toEqual(names);
    expect(KNOWN_IMAGE_FEATURES.every(({ means }) => means.length > 0)).toBe(true);
  });

  it('hold the one name a device infers, and fit one release and one image file', () => {
    expect(isKnownImageFeature(INFERRED_FETCHER_FEATURE)).toBe(true);
    expect(names.length).toBeLessThanOrEqual(MAX_IMAGE_FEATURES);
    // An image that has every known feature lists them in this order, one a line.
    expect(parseImageFeaturesFile(Buffer.from(`${names.join('\n')}\n`))).toEqual({
      ok: true,
      names,
    });
    expect(needsProblem(needable)).toBeNull();
  });

  it('do not hold a name that only looks like one', () => {
    for (const name of ['fetcher-2', 'fetcher', 'display-mode', 'toString', 'constructor', '']) {
      expect(isKnownImageFeature(name), name).toBe(false);
    }
  });

  it('mark as reserved the two no image has, and not the one every field image has', () => {
    expect(KNOWN_IMAGE_FEATURES.map(({ name, reserved }) => [name, reserved])).toEqual([
      ['chromium-unthrottled-1', true],
      ['display-mode-1', true],
      ['fetcher-1', false],
      ['touch-1', false],
      ['web-frame-1', false],
      ['web-window-1', false],
    ]);
    expect(names.filter(isReservedImageFeature)).toEqual([
      'chromium-unthrottled-1',
      'display-mode-1',
    ]);
    // The one name a device infers is one an image has.
    expect(isReservedImageFeature(INFERRED_FETCHER_FEATURE)).toBe(false);
    for (const name of ['fetcher-2', 'display-mode', 'toString', 'constructor', '']) {
      expect(isReservedImageFeature(name), name).toBe(false);
    }
  });
});

describe('reservedProblem', () => {
  it('takes a list with no reserved name', () => {
    expect(reservedProblem([])).toBeNull();
    expect(reservedProblem(['fetcher-1'])).toBeNull();
    // Not its question: a name nobody knows is needsProblem's to refuse.
    expect(reservedProblem(['fetcher-2'])).toBeNull();
  });

  it('names the first reserved name, why, and the option that allows it', () => {
    expect(reservedProblem(['fetcher-1', 'display-mode-1', 'chromium-unthrottled-1'])).toBe(
      '"display-mode-1" is a reserved image feature: no image has it yet, so every device would skip this release. Give --allow-reserved-feature only to build a release for a test of the skip',
    );
    expect(ALLOW_RESERVED_OPTION).toBe('allow-reserved-feature');
  });

  it('is not asked by what reads a manifest: a release built with the option is signed', () => {
    expect(needsProblem(['display-mode-1'])).toBeNull();
    expect(declaredNeeds(['display-mode-1'])).toEqual({ ok: true, names: ['display-mode-1'] });
  });
});

describe('needsProblem', () => {
  it('takes no name, and known names in any order', () => {
    expect(needsProblem([])).toBeNull();
    expect(needsProblem(['fetcher-1', 'chromium-unthrottled-1'])).toBeNull();
  });

  it.each([
    ['Fetcher-1', /^"Fetcher-1" is not an image feature name: lower-case letters, digits/],
    ['fetcher', /is not an image feature name/],
    ['fetcher-01', /is not an image feature name/],
    ['fetcher-0', /is not an image feature name/],
    ['fetcher_1', /is not an image feature name/],
    ['fetcher-1 ', /is not an image feature name/],
    ['-fetcher-1', /is not an image feature name/],
    ['1fetcher-1', /is not an image feature name/],
    ['', /^"" is not an image feature name/],
    // 33 characters: one more than a name may have.
    [`${'a'.repeat(31)}-1`, /at most 32 characters$/],
  ])('refuses %j, which is not a feature name', (name, message) => {
    expect(needsProblem([name])).toMatch(message);
    expect(needsProblem(['fetcher-1', name])).toMatch(message);
  });

  it('cuts a name far too long to be one, and shows a control character escaped', () => {
    expect(needsProblem(['x'.repeat(500)])).toMatch(/^"x{64}\.\.\." is not an image feature name/);
    expect(needsProblem(['fetcher-1\n'])).toMatch(/^"fetcher-1\\n" is not an image feature name/);
  });

  it('refuses a well-formed name that is not known, naming the known ones', () => {
    expect(needsProblem(['fetcher-2'])).toBe(
      '"fetcher-2" is not a known image feature (known: chromium-unthrottled-1, display-mode-1, fetcher-1, touch-1, web-frame-1, web-window-1; scripts/player-release/features.ts)',
    );
    expect(needsProblem(['fetcher-1', 'feather-1'])).toMatch(/^"feather-1" is not a known/);
  });

  it('refuses a name twice, and more names than a release may hold', () => {
    expect(needsProblem(['fetcher-1', 'display-mode-1', 'fetcher-1'])).toBe(
      'the image feature "fetcher-1" is named twice',
    );
    expect(needsProblem(Array.from({ length: 17 }, () => 'fetcher-1'))).toBe(
      '17 image features are named; a release names at most 16',
    );
  });
});

describe('declaredNeeds', () => {
  it('takes what the builder writes: known names, sorted', () => {
    expect(declaredNeeds(['fetcher-1'])).toEqual({ ok: true, names: ['fetcher-1'] });
    expect(declaredNeeds([...needable])).toEqual({ ok: true, names: needable });
  });

  it.each([
    ['fetcher-1', 'imageFeatures is not a list'],
    [null, 'imageFeatures is not a list'],
    [{ 0: 'fetcher-1', length: 1 }, 'imageFeatures is not a list'],
    [[], 'imageFeatures is an empty list; a release that needs nothing has no such field'],
    [['fetcher-1', 1], 'imageFeatures holds an entry that is not a name'],
    [[['fetcher-1']], 'imageFeatures holds an entry that is not a name'],
    [[null], 'imageFeatures holds an entry that is not a name'],
    [['fetcher-1', 'display-mode-1'], 'imageFeatures is not sorted by byte value'],
    [['fetcher-1', 'fetcher-1'], 'the image feature "fetcher-1" is named twice'],
  ])('refuses %j', (value, problem) => {
    expect(declaredNeeds(value)).toEqual({ ok: false, problem });
  });

  it('refuses a name that is not one, one that is not known, and a list too long', () => {
    const problemOf = (value: unknown): string | null => {
      const declared = declaredNeeds(value);
      return declared.ok ? null : declared.problem;
    };
    expect(problemOf(['Fetcher-1'])).toMatch(/is not an image feature name/);
    expect(problemOf(['fetcher-2'])).toMatch(/is not a known image feature/);
    expect(problemOf(Array.from({ length: 17 }, () => 'fetcher-1'))).toMatch(/at most 16$/);
  });
});

// Web pages on screens (CMS-18; docs/portal-v2/stage-c-web-pages.md, sections 3.5 and 9.4). An
// image says which of the two web features it has, and the player asks its supervisor per item.
// A release that named one in its needs would be skipped whole by every device on an older image
// (DEC-47). Since the image batch of CMS-18 step 5 both names are known, so that an image may list
// them and the image check takes them, and marked `imageOnly`: `build` and `sign` keep refusing
// them in a release's needs, for that reason and no longer because nobody knows them.
// `touch-1` (CMS-118) is a third such name, for the same reason.
describe('the features only an image lists', () => {
  it('are never names a release may need', () => {
    for (const name of ['web-window-1', 'web-frame-1', 'touch-1']) {
      expect(isImageFeatureName(name), name).toBe(true);
      expect(needsProblem([name]), name).not.toBeNull();
      expect(declaredNeeds(['fetcher-1', name]).ok, name).toBe(false);
    }
  });

  it('are names an image may list, refused in a need because only an image lists them', () => {
    for (const name of ['web-window-1', 'web-frame-1', 'touch-1']) {
      expect(isKnownImageFeature(name), name).toBe(true);
      expect(isImageOnlyFeature(name), name).toBe(true);
      expect(isReservedImageFeature(name), name).toBe(false);
      expect(needsProblem([name]), name).toMatch(/an image lists and a release never needs/);
      // No option lifts it: the reserved-name option is for a reserved name alone.
      expect(reservedProblem([name]), name).toBeNull();
    }
    expect(isImageOnlyFeature('fetcher-1')).toBe(false);
  });
});
