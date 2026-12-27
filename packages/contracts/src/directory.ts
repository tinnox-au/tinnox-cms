// The Directory app's settings (CMS-142; docs/portal-v2/directory-app-plan.md sections 3 and 9):
// a titled table of up to three columns and 100 rows, which the shared renderer lays out and
// pages through. A built-in app (`APP_TYPES`), carried by manifest versions from 7 on (decision
// Q7 a).
//
// Rows are arrays of string cells, one per column (decision Q2 a): jsonb keeps an array's order,
// so the push comparison can compare them cell by cell. The cells are tenant content; they never
// reach an audit row (`app.update` names only the fields changed).
import { z } from 'zod';
import { ColourSchema } from './colour.ts';
import { appTextSchema } from './text.ts';

/** Longest text, in characters, and the counts and ranges of a directory (plan section 9). */
export const DIRECTORY_LIMITS = {
  title: 80,
  header: 40,
  cell: 80,
  columns: 3,
  rows: 100,
  minRowSlots: 5,
  maxRowSlots: 40,
  minPageSeconds: 5,
  maxPageSeconds: 60,
} as const;

/**
 * The most UTF-8 bytes the settings may take as compact JSON text (`JSON.stringify`). The
 * database refuses settings of this type over `pg_column_size(settings) <= 32768`
 * (`app_directory_settings_size`, migration 0031), which measures jsonb, not JSON text. jsonb
 * drops the quotes, commas and colons but spends 4 bytes on each element and key, 4 on each
 * container's header, up to 3 of padding before each container or number, and up to 8 on a
 * small number. At these limits (14 keys, 3 columns, 100 rows of 3 cells, 2 numbers) that is at
 * most about 1.3 KB more than the JSON text (1,302 bytes measured on PostgreSQL 17 for settings
 * at this limit whose 100 rows each pad by 3); the 2 KiB margin covers it. The check measures
 * the value as stored, before any compression, so the uncompressed size is the bound.
 * packages/db/test/migration-0031.integration.test.ts confirms it.
 */
export const DIRECTORY_SETTINGS_MAX_BYTES = 32768 - 2048;

export const DIRECTORY_COLUMN_KINDS = ['text', 'arrow'] as const;
export const DIRECTORY_ARROWS = [
  'none',
  'left',
  'right',
  'up',
  'down',
  'up-left',
  'up-right',
] as const;

/** Stored so the portal keeps its grid in that order (Q4 a); the renderer never sorts. */
export const DIRECTORY_SORTS = ['manual', 'a-z', 'level'] as const;

/**
 * The fixed text sizes: the font size as a share of a row slot's height. At the renderer's line
 * height of 1.15 the largest leaves a gap of about 8% of the slot. Named rather than stored as
 * numbers so that the shares can be tuned after a look on a real screen (plan section 12)
 * without changing stored settings.
 */
export const DIRECTORY_TEXT_SIZES = ['auto', 'small', 'medium', 'large'] as const;
export type DirectoryTextSize = (typeof DIRECTORY_TEXT_SIZES)[number];
export const DIRECTORY_TEXT_SIZE_SHARES = {
  small: 0.5,
  medium: 0.65,
  large: 0.8,
} as const satisfies Record<Exclude<DirectoryTextSize, 'auto'>, number>;

const DirectoryColumnSchema = z
  .object({
    kind: z.enum(DIRECTORY_COLUMN_KINDS),
    header: appTextSchema(DIRECTORY_LIMITS.header, 'column header'),
  })
  .strict();

const ARROW_SET: ReadonlySet<string> = new Set(DIRECTORY_ARROWS);

/**
 * UTF-8 length of well-formed text: each half of a surrogate pair counts 2 of its 4 bytes. Not
 * `TextEncoder`: this package compiles against ES2023 alone, with no DOM or Node types.
 */
function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    bytes += unit < 0x80 ? 1 : unit < 0x800 || (unit >= 0xd800 && unit < 0xe000) ? 2 : 3;
  }
  return bytes;
}

export const DirectorySettingsSchema = z
  .object({
    title: appTextSchema(DIRECTORY_LIMITS.title, 'title'),
    columns: z
      .array(DirectoryColumnSchema)
      .max(DIRECTORY_LIMITS.columns)
      // Also the refusal of no columns at all.
      .refine((cs) => cs.some((c) => c.kind === 'text'), 'add a text column')
      .refine((cs) => cs.filter((c) => c.kind === 'arrow').length <= 1, 'one arrow column at most'),
    // Every cell is checked as text here; an arrow column's cells are checked against the arrows
    // below, once the columns are known.
    rows: z.array(z.array(appTextSchema(DIRECTORY_LIMITS.cell, 'cell'))).max(DIRECTORY_LIMITS.rows),
    sort: z.enum(DIRECTORY_SORTS),
    textColour: ColourSchema,
    backgroundColour: ColourSchema,
    titleBarColour: ColourSchema,
    titleTextColour: ColourSchema,
    headerRowColour: ColourSchema,
    headerTextColour: ColourSchema,
    rowStripeColour: ColourSchema,
    rowSlots: z.union([
      z.literal('auto'),
      z.number().int().min(DIRECTORY_LIMITS.minRowSlots).max(DIRECTORY_LIMITS.maxRowSlots),
    ]),
    textSize: z.enum(DIRECTORY_TEXT_SIZES),
    // Rows that do not fit are always paged (Q6 a), so there is no overflow setting.
    pageSeconds: z
      .number()
      .int()
      .min(DIRECTORY_LIMITS.minPageSeconds)
      .max(DIRECTORY_LIMITS.maxPageSeconds),
  })
  .strict()
  .superRefine((s, ctx) => {
    s.rows.forEach((row, r) => {
      if (row.length !== s.columns.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['rows', r],
          message: `each row needs ${s.columns.length} cells, one per column`,
        });
        return;
      }
      row.forEach((cell, c) => {
        if (s.columns[c]?.kind === 'arrow' && !ARROW_SET.has(cell)) {
          ctx.addIssue({ code: 'custom', path: ['rows', r, c], message: 'choose an arrow' });
        }
      });
    });
    if (utf8Bytes(JSON.stringify(s)) > DIRECTORY_SETTINGS_MAX_BYTES) {
      ctx.addIssue({
        code: 'custom',
        path: ['rows'],
        message: 'the directory is too large: remove rows or shorten their text',
      });
    }
  });
export type DirectorySettings = z.infer<typeof DirectorySettingsSchema>;
