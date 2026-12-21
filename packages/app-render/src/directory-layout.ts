/**
 * The Directory app's layout, without the DOM (docs/portal-v2/directory-app-plan.md sections 4.1
 * to 4.3): the boxes, one text size for the whole table, and the pages. The builder measures
 * text and draws what this returns.
 */
import { searchFontSize } from './fit.ts';

// shortcut: a directory's readability floor is 1/40 of the short side; confirm on a real screen (1/32 is to be tried too).
export const DIRECTORY_FLOOR_SHARE = 1 / 40;
/** The package's line height (render.ts): a line of text is this many times its size. */
export const DIRECTORY_LINE_HEIGHT = 1.15;
/** Padding left and right of every cell and of the title, in em of its text size. */
export const DIRECTORY_CELL_PADDING_EM = 0.5;
/** The width of an arrow, in em. */
export const DIRECTORY_ARROW_EM = 1;

/** What the layout reads of a directory's settings. */
export interface DirectoryInput {
  /** Empty leaves the title bar out. */
  readonly title: string;
  readonly columns: readonly { readonly kind: 'text' | 'arrow'; readonly header: string }[];
  /** One cell per column; an arrow column's cells are not read. */
  readonly rows: readonly (readonly string[])[];
  readonly rowSlots: 'auto' | number;
  /** `auto`, or a fixed size as a share of the slot height. */
  readonly textSize: 'auto' | number;
}

/** The width in px of one line of `text` at a font size of `px`, in the directory's font. */
export type MeasureText = (text: string, px: number) => number;

export interface DirectoryLayout {
  /** The root's padding. */
  readonly padding: number;
  /** The width of the box inside the padding. */
  readonly width: number;
  /** The height of the title bar, of the header row and of every row slot. */
  readonly slotHeight: number;
  /** The title's own text size, or null with no title. `cut`: too long even at the floor. */
  readonly title: { readonly size: number; readonly cut: boolean } | null;
  /** Row slots drawn on every page; those with no row are drawn striped and empty. */
  readonly slotCount: number;
  /** Page `p` shows rows `p * slotCount` up to `(p + 1) * slotCount`. */
  readonly pageCount: number;
  /** The text size of the header and of every row. */
  readonly size: number;
  /** Column widths, padding included; with a text column they sum to `width`. */
  readonly columns: readonly number[];
  /**
   * Per row, for its cell in the last text column: its size (under `size` only when the name
   * was shrunk on its own) and whether it is still too long and is cut with an ellipsis.
   */
  readonly rows: readonly { readonly size: number; readonly cut: boolean }[];
  /** Something does not fit at the floor: a slot is too short for a line, or a text is cut. */
  readonly overflow: boolean;
}

/** `box` is the root's border box, as `renderApp` reads it. */
export function layoutDirectory(
  input: DirectoryInput,
  box: { readonly width: number; readonly height: number },
  measure: MeasureText,
): DirectoryLayout {
  const short = Math.min(box.width, box.height);
  const padding = Math.round(0.04 * short);
  const width = box.width - 2 * padding;
  const height = box.height - 2 * padding;
  const floor = short * DIRECTORY_FLOOR_SHARE;
  const pad = 2 * DIRECTORY_CELL_PADDING_EM;

  const headBands = input.title === '' ? 1 : 2;
  // Decision Q6 a: `auto` pages once the rows no longer fit at the floor. A fixed count is kept.
  const atFloor = Math.floor(height / (floor * DIRECTORY_LINE_HEIGHT)) - headBands;
  const slotCount =
    input.rowSlots === 'auto' ? Math.max(1, Math.min(input.rows.length, atFloor)) : input.rowSlots;
  const slotHeight = height / (slotCount + headBands);
  const tallest = slotHeight / DIRECTORY_LINE_HEIGHT;

  // The last text column is the wide one; the others take their content's width.
  const wide = input.columns.findLastIndex((column) => column.kind === 'text');
  const content = (index: number, px: number): number => {
    let most = 0;
    const column = input.columns[index];
    if (column !== undefined) most = measure(column.header, px);
    if (column?.kind === 'arrow') most = Math.max(most, DIRECTORY_ARROW_EM * px);
    else for (const row of input.rows) most = Math.max(most, measure(row[index] ?? '', px));
    return most + pad * px;
  };
  const narrow = (px: number): number =>
    input.columns.reduce((sum, _, index) => (index === wide ? sum : sum + content(index, px)), 0);
  const table = (px: number): number => narrow(px) + (wide === -1 ? 0 : content(wide, px));

  const size =
    input.textSize === 'auto'
      ? searchFontSize((px) => table(px) <= width, floor, tallest)
      : Math.max(floor, input.textSize * slotHeight);

  const taken = narrow(size);
  const rest = Math.max(0, width - taken);
  const columns = input.columns.map((_, index) => (index === wide ? rest : content(index, size)));

  // A name too long for the wide column shrinks on its own, down to the floor, then is cut.
  const room = rest - pad * size;
  const rows = input.rows.map((row) => {
    const fits = (px: number): boolean => wide === -1 || measure(row[wide] ?? '', px) <= room;
    const own = searchFontSize(fits, floor, size);
    return { size: own, cut: !fits(own) };
  });

  const titleFits = (px: number): boolean => measure(input.title, px) + pad * px <= width;
  const titleSize = searchFontSize(titleFits, floor, tallest);
  const title = input.title === '' ? null : { size: titleSize, cut: !titleFits(titleSize) };

  // A hair of tolerance: both sides are quotients.
  const over = (a: number, b: number): boolean => a > b + 1e-6;
  return {
    padding,
    width,
    slotHeight,
    title,
    slotCount,
    pageCount: Math.max(1, Math.ceil(input.rows.length / slotCount)),
    size,
    columns,
    rows,
    overflow:
      over(size * DIRECTORY_LINE_HEIGHT, slotHeight) ||
      over(taken, width) ||
      rows.some((row) => row.cut) ||
      title?.cut === true,
  };
}

/**
 * The page to show: the clock's, so two zones turn together and a new turn carries on, or the
 * portal preview's `override` (the last page when it is past the end).
 */
export function directoryPage(
  pageCount: number,
  pageSeconds: number,
  nowMs: number,
  override?: number,
): number {
  if (override !== undefined) return Math.max(0, Math.min(override, pageCount - 1));
  return Math.floor(nowMs / (pageSeconds * 1000)) % pageCount;
}
