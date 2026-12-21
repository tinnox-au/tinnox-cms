/**
 * The Directory app's layout, without the DOM (docs/portal-v2/directory-app-plan.md sections 4.1
 * to 4.3): the boxes, one text size for the whole table, and the pages. The builder measures
 * text and draws what this returns.
 *
 * With `textSize: 'auto'` one long name pulls the size of every row on every page down, to the
 * floor at worst: the size is the largest at which the longest cell of each column fits.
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

/**
 * The widths in px of one line of each of `texts` at a font size of `px`, in the directory's font,
 * in order. The layout asks once per size with every text it needs, each once, so a DOM measure
 * lays them all out together.
 */
export type MeasureText = (texts: readonly string[], px: number) => readonly number[];

export interface DirectoryLayout {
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
  /** Column widths, padding included; with a text column they sum to the box's width. */
  readonly columns: readonly number[];
  /**
   * The last text column's header: its size (under `size` only when it was shrunk on its own)
   * and whether it is still too long and is cut with an ellipsis.
   */
  readonly header: { readonly size: number; readonly cut: boolean };
  /**
   * The width kept at the right of the header row for the "1 / 2" page marker, drawn at `size`
   * with its padding; 0 with one page.
   */
  readonly marker: number;
  /**
   * Per row, for its cell in the last text column: its size (under `size` only when the name
   * was shrunk on its own) and whether it is still too long and is cut with an ellipsis.
   */
  readonly rows: readonly { readonly size: number; readonly cut: boolean }[];
  /** Something does not fit at the floor: a slot is too short for a line, or a text is cut. */
  readonly overflow: boolean;
}

/**
 * `box` is the box inside the root's padding, as `renderApp` gives its builders, and `short` the
 * short side of the root itself.
 */
export function layoutDirectory(
  input: DirectoryInput,
  box: { readonly width: number; readonly height: number; readonly short: number },
  measure: MeasureText,
): DirectoryLayout {
  const { width, height } = box;
  const floor = box.short * DIRECTORY_FLOOR_SHARE;
  const pad = 2 * DIRECTORY_CELL_PADDING_EM;

  const headBands = input.title === '' ? 1 : 2;
  // Decision Q6 a: `auto` pages once the rows no longer fit at the floor. A fixed count is kept.
  const atFloor = Math.floor(height / (floor * DIRECTORY_LINE_HEIGHT)) - headBands;
  const slotCount =
    input.rowSlots === 'auto' ? Math.max(1, Math.min(input.rows.length, atFloor)) : input.rowSlots;
  const slotHeight = height / (slotCount + headBands);
  const tallest = slotHeight / DIRECTORY_LINE_HEIGHT;
  const pageCount = Math.max(1, Math.ceil(input.rows.length / slotCount));
  // The marker's widest text: no page's has more digits.
  const pages = String(pageCount);
  const markerText = `${pages} / ${pages}`;

  // The last text column is the wide one; the others take their content's width.
  let wide = -1;
  input.columns.forEach((column, index) => {
    if (column.kind === 'text') wide = index;
  });

  const texts = new Set([input.title, markerText, ...input.columns.map((c) => c.header)]);
  input.columns.forEach((column, index) => {
    if (column.kind === 'text') for (const row of input.rows) texts.add(row[index] ?? '');
  });
  const textList = [...texts];
  const bySize = new Map<number, Map<string, number>>();
  // The table's search needs every text at each size it tries; the searches of one name, the
  // wide header or the title only theirs, so `all` is false there.
  const measured = (text: string, px: number, all = false): number => {
    let widths = bySize.get(px);
    if (widths === undefined) {
      widths = new Map();
      bySize.set(px, widths);
    }
    const known = widths.get(text);
    if (known !== undefined) return known;
    const seen = widths;
    const list = !all ? [text] : seen.size === 0 ? textList : textList.filter((t) => !seen.has(t));
    const found = measure(list, px);
    list.forEach((t, i) => seen.set(t, found[i] ?? 0));
    return seen.get(text) ?? 0;
  };
  const marker = (px: number): number =>
    pageCount === 1 ? 0 : measured(markerText, px, true) + pad * px;
  const content = (index: number, px: number): number => {
    let most = 0;
    const column = input.columns[index];
    if (column !== undefined) most = measured(column.header, px, true);
    // The page marker sits in the header row, beside the wide column's header.
    if (index === wide) most += marker(px);
    if (column?.kind === 'arrow') most = Math.max(most, DIRECTORY_ARROW_EM * px);
    else for (const row of input.rows) most = Math.max(most, measured(row[index] ?? '', px, true));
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
    const fits = (px: number): boolean => wide === -1 || measured(row[wide] ?? '', px) <= room;
    const own = searchFontSize(fits, floor, size);
    return { size: own, cut: !fits(own) };
  });

  // So does the wide column's header, in what the page marker leaves of its row.
  const wideHeader = input.columns[wide]?.header ?? '';
  const headerFits = (px: number): boolean =>
    wide === -1 || measured(wideHeader, px) <= room - marker(size);
  const headerSize = searchFontSize(headerFits, floor, size);
  const header = { size: headerSize, cut: !headerFits(headerSize) };

  const titleFits = (px: number): boolean => measured(input.title, px) + pad * px <= width;
  const titleSize = searchFontSize(titleFits, floor, tallest);
  const title = input.title === '' ? null : { size: titleSize, cut: !titleFits(titleSize) };

  // A hair of tolerance: both sides are quotients.
  const over = (a: number, b: number): boolean => a > b + 1e-6;
  return {
    slotHeight,
    title,
    slotCount,
    pageCount,
    size,
    columns,
    header,
    marker: marker(size),
    rows,
    overflow:
      over(size * DIRECTORY_LINE_HEIGHT, slotHeight) ||
      over(taken, width) ||
      rows.some((row) => row.cut) ||
      header.cut ||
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
