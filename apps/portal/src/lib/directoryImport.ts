/**
 * Apps › Directory: paste and CSV import into the grid (CMS-142 slice 6b;
 * docs/portal-v2/directory-app-plan.md section 5.3). Pure but for `readTableFile`, which reads a
 * file the operator chose, in their own browser: nothing is uploaded, and the result goes only
 * to the draft, which the server validates as any save.
 *
 * The grid types mirror the plan's section 3.1 until the contract's own (slice 1b) land.
 */

export type DirectoryArrow = 'none' | 'left' | 'right' | 'up' | 'down' | 'up-left' | 'up-right';

export interface DirectoryColumn {
  kind: 'text' | 'arrow';
  header: string;
}

/** One cell per column in each row; an arrow cell holds a `DirectoryArrow`. */
export interface DirectoryGrid {
  columns: DirectoryColumn[];
  rows: string[][];
}

export type Separator = '\t' | ',';

/** Plan section 9. */
export const DIRECTORY_MAX_ROWS = 100;
export const DIRECTORY_CELL_MAX_LENGTH = 80;
const FILE_MAX_BYTES = 1_048_576;

/**
 * Rows of trimmed cells from text as a spreadsheet puts it on the clipboard (tab-separated) or
 * as a CSV file holds it: double-quoted fields with `""` for a quote, line breaks inside quotes,
 * CRLF, LF or CR between rows. Without a `separator` a tab anywhere means tab-separated, and
 * otherwise commas. A line break inside a cell becomes a space, since a cell is one line. Blank
 * lines before the first row and after the last are dropped.
 */
export function parseTable(text: string, separator?: Separator): string[][] {
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  const sep = separator ?? (body.includes('\t') ? '\t' : ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let atFieldStart = true;
  const endCell = () => {
    row.push(cell.replace(/\s*[\r\n]+\s*/gu, ' ').trim());
    cell = '';
    atFieldStart = true;
  };
  for (let index = 0; index < body.length; index += 1) {
    const char = body.charAt(index);
    if (quoted) {
      if (char !== '"') cell += char;
      else if (body[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"' && atFieldStart) {
      quoted = true;
      atFieldStart = false;
    } else if (char === sep) endCell();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && body[index + 1] === '\n') index += 1;
      endCell();
      rows.push(row);
      row = [];
    } else {
      cell += char;
      // Spaces before an opening quote (`1, "Smith, Jones"`) still let it open the field.
      if (char.trim() !== '') atFieldStart = false;
    }
  }
  endCell();
  rows.push(row);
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
  separator?: Separator;
}

export interface ImportSummary {
  /** New rows below the grid's last row. */
  added: number;
  /** Existing rows the import writes into. */
  replaced: number;
  /** Arrow cells whose text named no arrow, left as `none`. */
  unreadArrows: number;
  /** Pasted columns past the grid's last column, left out. */
  columnsLeftOut: number;
  /** Cells over `DIRECTORY_CELL_MAX_LENGTH`, kept whole for the operator to shorten. */
  longCells: { row: number; column: number; length: number }[];
}

export type ImportResult =
  | { ok: true; rows: string[][]; headers: string[] | null; summary: ImportSummary }
  | { ok: false; message: string };

/**
 * The grid's rows with `text` filled in from `options.at`, to the right and down, adding rows
 * as needed; the grid itself is not changed. Refuses past `DIRECTORY_MAX_ROWS` rows in total.
 */
export function importTable(
  grid: DirectoryGrid,
  text: string,
  options: ImportOptions,
): ImportResult {
  const parsed = parseTable(text, options.separator);
  const headers = options.firstRowIsHeaders ? (parsed[0] ?? null) : null;
  const pasted = options.firstRowIsHeaders ? parsed.slice(1) : parsed;
  if (pasted.length === 0) return { ok: false, message: 'There are no rows to add.' };
  const { row: top, column: left } = options.at;
  const total = Math.max(grid.rows.length, top + pasted.length);
  if (total > DIRECTORY_MAX_ROWS) {
    return {
      ok: false,
      message: `That would make ${top + pasted.length} rows. A directory holds at most ${DIRECTORY_MAX_ROWS}.`,
    };
  }
  const empty = grid.columns.map((column) => (column.kind === 'arrow' ? 'none' : ''));
  const rows = Array.from({ length: total }, (_, index) => [...(grid.rows[index] ?? empty)]);
  const summary: ImportSummary = {
    added: total - grid.rows.length,
    replaced: Math.max(0, Math.min(grid.rows.length - top, pasted.length)),
    unreadArrows: 0,
    columnsLeftOut: Math.max(
      0,
      ...pasted.map((cells) => left + cells.length - grid.columns.length),
    ),
    longCells: [],
  };
  pasted.forEach((cells, offset) => {
    const target = rows[top + offset];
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
      if (value.length > DIRECTORY_CELL_MAX_LENGTH) {
        summary.longCells.push({ row: top + offset, column, length: value.length });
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
    return { ok: true, text: await file.text(), separator };
  } catch {
    return { ok: false, message: 'That file could not be read. Choose it again.' };
  }
}
