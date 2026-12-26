/**
 * Apps › Directory: paste and CSV import into the grid (CMS-142 slice 6b;
 * docs/portal-v2/directory-app-plan.md section 5.3). Pure but for `readTableFile`, which reads a
 * file the operator chose, in their own browser: nothing is uploaded, and the result goes only
 * to the draft, which the server validates as any save.
 */
import { appTextSchema, DIRECTORY_LIMITS, type DIRECTORY_ARROWS } from '@tinnox/contracts';
import { parseDelimitedText } from '@tinnox/domain';
import type { DirectoryTable } from './directory.ts';

export type DirectoryArrow = (typeof DIRECTORY_ARROWS)[number];

export type Separator = '\t' | ',';

const FILE_MAX_BYTES = 1_048_576;
const REPLACEMENT_CHARACTER = '\uFFFD';

/**
 * Rows of trimmed cells from text as a spreadsheet puts it on the clipboard (tab-separated) or
 * as a CSV file holds it (`parseDelimitedText`). Blank lines before the first row and after the
 * last are dropped. A semicolon-separated CSV (Excel in some regions) is not read as such: each
 * of its rows lands in one column.
 */
export function parseTable(text: string, separator: Separator): string[][] {
  const { rows } = parseDelimitedText(text, separator);
  const blank = (cells: string[]) => cells.every((value) => value === '');
  const first = rows.findIndex((cells) => !blank(cells));
  if (first === -1) return [];
  const last = rows.findLastIndex((cells) => !blank(cells));
  return rows.slice(first, last + 1);
}

const ARROW_WORDS = new Map<string, DirectoryArrow>([
  ['none', 'none'],
  ['', 'none'],
  ['l', 'left'],
  ['left', 'left'],
  ['←', 'left'],
  ['r', 'right'],
  ['right', 'right'],
  ['→', 'right'],
  ['u', 'up'],
  ['up', 'up'],
  ['↑', 'up'],
  ['d', 'down'],
  ['down', 'down'],
  ['↓', 'down'],
  ['ul', 'up-left'],
  ['up left', 'up-left'],
  ['↖', 'up-left'],
  ['ur', 'up-right'],
  ['up right', 'up-right'],
  ['↗', 'up-right'],
]);

/** The arrow a cell's text names ("L", "Left", "←", "Up and right"), or null for any other text. */
export function arrowFromText(text: string): DirectoryArrow | null {
  const words = text
    .trim()
    .toLowerCase()
    .split(/[\s_-]+/u)
    .filter((word) => word !== 'and')
    .join(' ');
  return ARROW_WORDS.get(words) ?? null;
}

export interface ImportOptions {
  /** The cell the paste lands in; `row` may be the row count, to add below the last row. */
  at: { row: number; column: number };
  firstRowIsHeaders: boolean;
  /** Tab for a paste (what spreadsheets put on the clipboard); a file's from `readTableFile`. */
  separator: Separator;
}

export interface ImportSummary {
  /** New rows below the grid's last row. */
  added: number;
  /** Existing rows the import writes into. */
  replaced: number;
  /** Arrow cells whose text named no arrow, left as `none`. */
  unreadArrows: number;
  /** Pasted columns holding text past the grid's last column, left out. */
  columnsLeftOut: number;
  /** Cells over `DIRECTORY_LIMITS.cell`, kept whole for the operator to shorten. */
  longCells: { row: number; column: number; length: number }[];
  /** Cells holding characters a save refuses (control, text-direction, broken), kept as they are. */
  badCharacterCells: { row: number; column: number }[];
  /** Headers over `DIRECTORY_LIMITS.header`; `index` is the place in `headers`. */
  longHeaders: { index: number; length: number }[];
}

export type ImportResult =
  | { ok: true; rows: string[][]; headers: string[] | null; summary: ImportSummary }
  | { ok: false; message: string };

/** The server's own rule for a cell's characters; the length is judged apart, as `longCells`. */
const CELL_CHARACTERS = appTextSchema(Number.MAX_SAFE_INTEGER, 'A cell');

/**
 * The grid's rows with `text` filled in from `options.at`, to the right and down, adding rows
 * as needed; the grid itself is not changed. Refuses past `DIRECTORY_LIMITS.rows` rows in total,
 * and text with a quotation mark that would take the rows after it into one cell.
 */
export function importTable(
  grid: DirectoryTable,
  text: string,
  options: ImportOptions,
): ImportResult {
  const { row: top, column: left } = options.at;
  const inGrid =
    Number.isInteger(top) &&
    Number.isInteger(left) &&
    top >= 0 &&
    top <= grid.rows.length &&
    left >= 0 &&
    left < grid.columns.length;
  if (!inGrid) return { ok: false, message: 'Choose a cell in the grid to start from.' };
  const { openQuoteRow } = parseDelimitedText(text, options.separator);
  if (openQuoteRow !== null) {
    return {
      ok: false,
      message: `Row ${openQuoteRow + 1} has a cell that opens with a quotation mark that is not closed in the same cell. Close it or remove it.`,
    };
  }
  const parsed = parseTable(text, options.separator);
  const headers = options.firstRowIsHeaders ? (parsed[0] ?? null) : null;
  const pasted = options.firstRowIsHeaders ? parsed.slice(1) : parsed;
  if (pasted.length === 0) return { ok: false, message: 'There are no rows to add.' };
  const total = Math.max(grid.rows.length, top + pasted.length);
  if (total > DIRECTORY_LIMITS.rows) {
    return {
      ok: false,
      message: `That would make ${total} rows. A directory holds at most ${DIRECTORY_LIMITS.rows}.`,
    };
  }
  const empty = grid.columns.map((column) => (column.kind === 'arrow' ? 'none' : ''));
  const rows = Array.from({ length: total }, (_, index) => [...(grid.rows[index] ?? empty)]);
  const filledWidth = (cells: string[]) => cells.findLastIndex((value) => value !== '') + 1;
  const summary: ImportSummary = {
    added: total - grid.rows.length,
    replaced: Math.max(0, Math.min(grid.rows.length - top, pasted.length)),
    unreadArrows: 0,
    columnsLeftOut: Math.max(
      0,
      ...pasted.map((cells) => left + filledWidth(cells) - grid.columns.length),
    ),
    longCells: [],
    badCharacterCells: [],
    longHeaders: (headers ?? []).flatMap((header, index) =>
      header.length > DIRECTORY_LIMITS.header ? [{ index, length: header.length }] : [],
    ),
  };
  pasted.forEach((cells, offset) => {
    const row = top + offset;
    const target = rows[row];
    cells.forEach((value, step) => {
      const column = left + step;
      const kind = grid.columns[column]?.kind;
      if (target === undefined || kind === undefined) return;
      if (kind === 'arrow') {
        const arrow = arrowFromText(value);
        if (arrow === null) summary.unreadArrows += 1;
        target[column] = arrow ?? 'none';
        return;
      }
      target[column] = value;
      if (value.length > DIRECTORY_LIMITS.cell) {
        summary.longCells.push({ row, column, length: value.length });
      }
      if (!CELL_CHARACTERS.safeParse(value).success) {
        summary.badCharacterCells.push({ row, column });
      }
    });
  });
  return { ok: true, rows, headers, summary };
}

/** The text of a `.csv` or `.tsv` file the operator chose, with the separator its name gives. */
export async function readTableFile(
  file: File,
): Promise<{ ok: true; text: string; separator: Separator } | { ok: false; message: string }> {
  const name = file.name.toLowerCase();
  const separator = name.endsWith('.tsv') ? '\t' : name.endsWith('.csv') ? ',' : null;
  if (separator === null) return { ok: false, message: 'Choose a .csv or .tsv file.' };
  if (file.size > FILE_MAX_BYTES) {
    return { ok: false, message: 'That file is over 1 MB, too large for a directory.' };
  }
  try {
    const bytes = await file.arrayBuffer();
    const text = new TextDecoder().decode(bytes);
    // Excel on Windows saves "CSV (Comma delimited)" as Windows-1252, which is not UTF-8.
    return {
      ok: true,
      text: text.includes(REPLACEMENT_CHARACTER)
        ? new TextDecoder('windows-1252').decode(bytes)
        : text,
      separator,
    };
  } catch {
    return { ok: false, message: 'That file could not be read. Choose it again.' };
  }
}
