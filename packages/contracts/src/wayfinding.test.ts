/**
 * Contract tests for what the map format shares: the limits, a coordinate, the text rules of a
 * label and the key two place names are compared by. Until December 2026 these rules were asked
 * through the schemas of format 1 (a map as three files); they are asked of the rules themselves
 * now, with the same cases.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  ABSOLUTE,
  WAYFINDING_LIMITS,
  WayfindingCoordinateSchema,
  wayfindingOptionalLabelSchema,
  wayfindingPlaceNameKey,
  WayfindingPlaceNameSchema,
} from './index.ts';

/** A required name, as a place has. */
const required = (name: unknown) => WayfindingPlaceNameSchema.safeParse(name);
/** An optional name, as a path, an area or a connector has: blank is stored as null. */
const optional = (name: unknown) =>
  wayfindingOptionalLabelSchema(WAYFINDING_LIMITS.maxNameLength, 'name').safeParse(name);

describe('the limits', () => {
  it('are the ones the design names', () => {
    expect(WAYFINDING_LIMITS).toEqual({
      maxNameLength: ABSOLUTE.maxNameLength,
      maxSiteSpanM: 20_000,
      maxHeightM: 10,
      coordinateDecimals: 7,
      maxLatitude: 85,
    });
  });
});

describe('a coordinate', () => {
  it('takes coordinates as longitude then latitude, two numbers, in range', () => {
    const at = (point: unknown) => WayfindingCoordinateSchema.safeParse(point).success;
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
});

describe('the text rules of a label', () => {
  it('holds names to the text rules of every other name', () => {
    expect(required('  Main Gate ').data).toBe('Main Gate');
    expect(required('').success).toBe(false);
    expect(required('   ').success).toBe(false);
    expect(required(null).success).toBe(false);
    expect(required('Main\nGate').success).toBe(false);
    expect(required('Main\u202eGate').success).toBe(false);
    expect(required('x'.repeat(WAYFINDING_LIMITS.maxNameLength)).success).toBe(true);
    expect(required('x'.repeat(WAYFINDING_LIMITS.maxNameLength + 1)).success).toBe(false);
    // An optional name may be missing; blank is stored as null.
    expect(optional('  ').data).toBeNull();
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
    const parsed = required(name);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues).toMatchObject([
      { path: [], code: 'custom', message: 'place name must contain a visible character' },
    ]);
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
    const parsed = required(name);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]).toMatchObject({
      path: [],
      message: 'place name contains a broken character',
    });
    const blankable = optional(name);
    expect(blankable.success).toBe(false);
    expect(blankable.error?.issues.map((issue) => issue.message)).toEqual([
      'name contains a broken character',
    ]);
    // A whole pair is a character like any other.
    expect(required('Gate \ud83d\ude00').success).toBe(true);
  });

  it.each([
    ['a zero-width space', '\u200b'],
    ['a Hangul filler', '\u3164'],
    ['a braille blank', '\u2800'],
    ['tag characters', '\u{e0041}\u{e007f}'],
    ['several kinds, with spaces between', '\u200b \u3164\u00a0\u2800 \u{e0020}'],
  ])('stores an optional name that shows nothing as no name: %s', (_what, name) => {
    expect(optional(name).data).toBeNull();
    // One visible character among them is a name, kept as it was typed.
    expect(optional(`${name}A`).data).toBe(`${name}A`.trim());
  });

  it('takes a place name with one visible character among invisible ones, as it was typed', () => {
    for (const name of [
      '\u200bA',
      '\u3164 7 \u2800',
      '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}',
      '\u260e\ufe0f',
      '\ub3c4\ud06c',
      '\u0301',
      '-',
    ]) {
      expect(required(name).data, JSON.stringify(name)).toBe(name);
    }
  });

  it('reports an empty place name once, by the rule every name has', () => {
    for (const name of ['', '   ', '\u00a0\ufeff']) {
      expect(
        required(name).error?.issues.map((issue) => issue.code),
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
        expect(
          required(name).error?.issues.map((issue) => issue.code),
          JSON.stringify(name.slice(0, 2)),
        ).toEqual(['too_big']);
      }
      expect(normalise).not.toHaveBeenCalled();
      // At the limit the rule is asked as before.
      const invisible = '\u200b'.repeat(WAYFINDING_LIMITS.maxNameLength);
      expect(required(invisible).error?.issues.map((issue) => issue.message)).toEqual([
        'place name must contain a visible character',
      ]);
    } finally {
      normalise.mockRestore();
    }
  });
});

describe('the key two place names are compared by', () => {
  // Pairs of names that look the same in the destination list.
  it.each([
    ['Dock 1', 'dock 1'],
    ['Dock 1', 'Dock  1'],
    ['Dock 1', 'Dock\u00a01'],
    ['Dock 1', 'Dock 1\u200b'],
    ['Caf\u00e9', 'Cafe\u0301'],
    ['Dock\u200d 1', 'DOCK 1'],
  ])('gives %j and %j one key: they are not two place names', (first, second) => {
    expect(wayfindingPlaceNameKey(second)).toBe(wayfindingPlaceNameKey(first));
  });

  it('keeps a place name as it was typed, and tells apart names that differ in more than looks', () => {
    expect(required('Dock  1').data).toBe('Dock  1');
    expect(wayfindingPlaceNameKey('Dock  1')).not.toBe(wayfindingPlaceNameKey('Dock 11'));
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
  });
});
