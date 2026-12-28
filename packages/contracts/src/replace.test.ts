/**
 * Contract tests for the bodies of the three whole-document PUTs (D24, adoption plan step 41c):
 * each takes the document's fields and a required `expectedUpdatedAt`, while the POST bodies,
 * which create a document that has no version yet, are unchanged and refuse one.
 */
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  EXPECTED_UPDATED_AT_MAX_LENGTH,
  LayoutInputSchema,
  LayoutReplaceSchema,
  PlaylistCreateSchema,
  PlaylistInputSchema,
  PlaylistReplaceSchema,
  ScheduleInputSchema,
  ScheduleReplaceSchema,
} from './index.ts';

const U = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const VERSION = '2026-11-30T01:02:03.123Z';
/** A valid ISO 8601 time with 300 fraction digits, past PostgreSQL's parse buffer (SEC-1). */
const LONG_FRACTION = `2026-11-30T01:02:03.${'1'.repeat(300)}Z`;
const EVERY_DAY = [true, true, true, true, true, true, true];

/** Each PUT: the body without its version, the schema of the PUT, and the body a POST takes. */
const DOCUMENTS: readonly [
  string,
  z.ZodType,
  z.ZodType,
  Record<string, unknown>,
  z.ZodType,
  Record<string, unknown>,
][] = [
  [
    'playlist',
    PlaylistInputSchema,
    PlaylistReplaceSchema,
    { name: 'Loop', items: [{ mediaId: U(1), durationMs: 5000, fit: null }] },
    PlaylistCreateSchema,
    { name: 'Loop' },
  ],
  [
    'schedule',
    ScheduleInputSchema,
    ScheduleReplaceSchema,
    {
      name: 'Hours',
      defaultPlaylistId: U(1),
      events: [
        {
          playlistId: U(2),
          layoutId: null,
          days: EVERY_DAY,
          start: '09:00',
          end: '17:00',
          startDate: null,
          endDate: null,
        },
      ],
    },
    ScheduleInputSchema,
    { name: 'Hours', defaultPlaylistId: U(1), events: [] },
  ],
  [
    'layout',
    LayoutInputSchema,
    LayoutReplaceSchema,
    {
      name: 'Band',
      zones: [
        { playlistId: U(1), x: 0, y: 0, width: 10_000, height: 8500 },
        { playlistId: U(2), x: 0, y: 8500, width: 10_000, height: 1500 },
      ],
    },
    LayoutInputSchema,
    {
      name: 'Band',
      zones: [
        { playlistId: U(1), x: 0, y: 0, width: 10_000, height: 8500 },
        { playlistId: U(2), x: 0, y: 8500, width: 10_000, height: 1500 },
      ],
    },
  ],
];

describe('whole-document PUT bodies (D24, step 41c)', () => {
  it.each(DOCUMENTS)(
    'the %s PUT requires expectedUpdatedAt, a UTC timestamp, and keeps every other rule of the body',
    (_, input, replace, body) => {
      expect(input.safeParse(body).success).toBe(true);
      expect(replace.parse({ ...body, expectedUpdatedAt: VERSION })).toEqual({
        ...(input.parse(body) as object),
        expectedUpdatedAt: VERSION,
      });
      // A client of before D24 sends no version: 400 by schema, never a save.
      expect(replace.safeParse(body).success).toBe(false);
      // Year 0000 is a valid ISO date but not a PostgreSQL one, and PostgreSQL refuses a text
      // longer than its parse buffer (SEC-1): 400 here, never a 500 at the cast.
      for (const bad of [
        null,
        '',
        'yesterday',
        '2026-11-30',
        '2026-11-30T11:02:03.123+10:00',
        '0000-01-01T00:00:00Z',
        '0000-12-31T23:59:59.999Z',
        LONG_FRACTION,
        `2026-11-30T01:02:03.${'1'.repeat(EXPECTED_UPDATED_AT_MAX_LENGTH - 20)}Z`,
      ]) {
        expect(replace.safeParse({ ...body, expectedUpdatedAt: bad }).success, String(bad)).toBe(
          false,
        );
      }
      // The first year PostgreSQL has parses: the API compares it and answers 409 stale.
      expect(
        replace.safeParse({ ...body, expectedUpdatedAt: '0001-01-01T00:00:00Z' }).success,
      ).toBe(true);
      // More digits than the API sends parse too, up to the length bound: the API cuts both sides
      // to milliseconds.
      for (const longest of [
        '2026-11-30T01:02:03.123987Z',
        `2026-11-30T01:02:03.${'1'.repeat(EXPECTED_UPDATED_AT_MAX_LENGTH - 21)}Z`,
      ]) {
        expect(longest.length).toBeLessThanOrEqual(EXPECTED_UPDATED_AT_MAX_LENGTH);
        expect(replace.safeParse({ ...body, expectedUpdatedAt: longest }).success, longest).toBe(
          true,
        );
      }
      // The body's own rules still hold: an unknown key is refused.
      expect(replace.safeParse({ ...body, expectedUpdatedAt: VERSION, id: U(9) }).success).toBe(
        false,
      );
    },
  );

  it.each(DOCUMENTS)(
    'the %s POST is unchanged and refuses a version: a new document has none',
    (_, _input, _replace, _body, create, created) => {
      expect(create.safeParse(created).success).toBe(true);
      expect(create.safeParse({ ...created, expectedUpdatedAt: VERSION }).success).toBe(false);
    },
  );

  it('the layout PUT keeps the zone checks of the layout POST', () => {
    const overlapping = {
      name: 'Band',
      zones: [
        { playlistId: U(1), x: 0, y: 0, width: 10_000, height: 8500 },
        { playlistId: U(2), x: 0, y: 8000, width: 10_000, height: 1500 },
      ],
    };
    const paths = (result: z.ZodSafeParseResult<unknown>): string[] =>
      result.error?.issues.map((issue) => issue.path.join('.')) ?? [];
    const replaced = paths(
      LayoutReplaceSchema.safeParse({ ...overlapping, expectedUpdatedAt: VERSION }),
    );
    expect(replaced).toEqual(['zones.1']);
    expect(replaced).toEqual(paths(LayoutInputSchema.safeParse(overlapping)));
  });
});
