// Rows of cells from the text of a spreadsheet: what it puts on the clipboard (tab-separated) or
// saves as a CSV file (commas; semicolons in some regions). Used by the Directory app's paste and
// import and by the place list of a wayfinding map. It judges nothing: a caller holds the size of
// the text before it calls, and decides what a cell may say.

export type CellSeparator = '\t' | ',' | ';';

export interface DelimitedText {
  /**
   * Every row of the text, blank ones too, so that a row's place in the list is its row number
   * in the spreadsheet less one. A text that ends in a line break has a blank row after it.
   */
  readonly rows: string[][];
  /**
   * The first row, by its place in `rows`, with a quote that is not closed in its own cell, or
   * null: nothing closed it, or a quote of a later row did, inside a cell there. The rows from
   * the one quote to the other are then in one cell, so a caller refuses the text.
   */
  readonly openQuoteRow: number | null;
  /**
   * The cells that held a line break, each by its row's and its own place in `rows`. Quotes held
   * all of such a cell, so it may be one cell of two lines, or two rows that a stray quote and a
   * later one joined: the text cannot say which. A caller that reads one line from a cell judges.
   */
  readonly twoLineCells: readonly (readonly [row: number, cell: number])[];
}

const BYTE_ORDER_MARK = '\uFEFF';

/**
 * Reads `text`: double-quoted cells with `""` for a quote, line breaks inside quotes, CRLF, LF or
 * CR between rows. A cell is quoted only when its quotes hold all of it (`"A" Block` is plain
 * text). Cells are trimmed, and a line break inside one becomes a space, since a cell is one
 * line. One pass, in time that grows with the length of the text and no faster.
 */
export function parseDelimitedText(text: string, separator: CellSeparator): DelimitedText {
  const body = text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let fieldStart = 0;
  let quoted = false;
  let openQuoteRow: number | null = null;
  const twoLineCells: [number, number][] = [];
  let atFieldStart = true;
  const endCell = (next: number) => {
    // Only the line breaks: `\s*[\r\n]+\s*` backtracks quadratically on a long run of spaces.
    const oneLine = cell.replace(/[\r\n]+/gu, ' ');
    if (oneLine !== cell) twoLineCells.push([rows.length, row.length]);
    row.push(oneLine.trim());
    cell = '';
    fieldStart = next;
    atFieldStart = true;
  };
  /** Whether only spaces lie between `index` and the end of the field. */
  const endsField = (index: number) => {
    let next = index;
    while (body.charAt(next) === ' ') next += 1;
    const char = body.charAt(next);
    return char === '' || char === separator || char === '\n' || char === '\r';
  };
  for (let index = 0; index < body.length; index += 1) {
    const char = body.charAt(index);
    if (quoted) {
      if (char !== '"') cell += char;
      else if (body.charAt(index + 1) === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = false;
        // The quotes do not hold the whole field (`"A" Block`), so it is plain text.
        if (!endsField(index + 1)) {
          cell = body.slice(fieldStart, index + 1);
          if (/[\r\n]/u.test(cell)) openQuoteRow ??= rows.length;
        }
      }
    } else if (char === '"' && atFieldStart) {
      quoted = true;
      atFieldStart = false;
    } else if (char === separator) endCell(index + 1);
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && body.charAt(index + 1) === '\n') index += 1;
      endCell(index + 1);
      rows.push(row);
      row = [];
    } else {
      cell += char;
      // Spaces before an opening quote (`1, "Smith, Jones"`) still let it open the field.
      if (char.trim() !== '') atFieldStart = false;
    }
  }
  if (quoted) openQuoteRow ??= rows.length;
  endCell(body.length);
  rows.push(row);
  return { rows, openQuoteRow, twoLineCells };
}
