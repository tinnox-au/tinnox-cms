/**
 * The CSV writer of the API: the first CSV it makes (the playback report, CMS-16 section 7.3).
 *
 * - Every text cell is quoted, with an inner quote doubled, so a comma, a quote or a line end in
 *   a name stays inside its cell.
 * - A text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return
 *   (`PLAYBACK_CSV_FORMULA_PREFIXES`) is prefixed with a single quote, so a name a member typed
 *   cannot run as a formula in the reader's spreadsheet (section 6.2, formula injection).
 * - A number is written bare; only whole numbers are accepted.
 * - Lines end with CRLF. The byte-order mark that opens a file is the caller's
 *   (`PLAYBACK_CSV_BOM`), written once before the header.
 */
import { PLAYBACK_CSV_FORMULA_PREFIXES, PLAYBACK_CSV_LINE_END } from '@tinnox/contracts';

export type CsvCell = string | number;

const FORMULA_PREFIXES: readonly string[] = PLAYBACK_CSV_FORMULA_PREFIXES;

/** One text cell, quoted and guarded against formula injection. */
export function csvText(value: string): string {
  const guarded = FORMULA_PREFIXES.some((prefix) => value.startsWith(prefix)) ? `'${value}` : value;
  return `"${guarded.replaceAll('"', '""')}"`;
}

/** One number cell: a safe whole number, written bare. */
export function csvNumber(value: number): string {
  if (!Number.isSafeInteger(value)) throw new Error('a CSV number cell takes a whole number');
  return String(value);
}

/** One line of cells, ended with CRLF. */
export function csvLine(cells: readonly CsvCell[]): string {
  return (
    cells.map((cell) => (typeof cell === 'number' ? csvNumber(cell) : csvText(cell))).join(',') +
    PLAYBACK_CSV_LINE_END
  );
}
