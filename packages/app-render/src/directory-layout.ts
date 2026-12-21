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

/**
 * A text's size, and whether it is too long even at the floor; a cut one comes with `text`, the
 * longest start of it that fits with an ellipsis, which the builder draws in its place.
 */
export type DirectoryTextFit =
  | { readonly size: number; readonly cut: false }
  | { readonly size: number; readonly cut: true; readonly text: string };

let segmenter: Intl.Segmenter | undefined;

/** The graphemes of `text`, or its code points where there is no `Intl.Segmenter`. */
function graphemes(text: string): string[] {
  if (!('Segmenter' in Intl)) return Array.from(text);
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  return Array.from(segmenter.segment(text), (g) => g.segment);
}

export interface DirectoryLayout {
  /** The height of the title bar, of the header row and of every row slot. */
  readonly slotHeight: number;
  /** The title's own text size, or null with no title. `cut`: too long even at the floor. */
  readonly title: DirectoryTextFit | null;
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
  readonly header: DirectoryTextFit;
  /**
   * The width kept at the right of the header row for the "1 / 2" page marker, drawn at `size`
   * with its padding; 0 with one page.
   */
  readonly marker: number;
  /**
   * Per row, for its cell in the last text column: its size (under `size` only when the name
   * was shrunk on its own) and whether it is still too long and is cut with an ellipsis.
   */
  readonly rows: readonly DirectoryTextFit[];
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
  /** The widths of `list` at `px`, measuring those not yet known in one call. */
  const measuredAll = (list: readonly string[], px: number): number[] => {
    let widths = bySize.get(px);
    if (widths === undefined) {
      widths = new Map();
      bySize.set(px, widths);
    }
    const seen = widths;
    const unknown = [...new Set(list.filter((t) => !seen.has(t)))];
    if (unknown.length > 0) {
      const found = measure(unknown, px);
      unknown.forEach((t, i) => seen.set(t, found[i] ?? 0));
    }
    return list.map((t) => seen.get(t) ?? 0);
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
  /** The texts cut even at the floor, each with the room it has: searched together below. */
  const cuts: { text: string; px: number; room: number }[] = [];
  /** Fits `text` from `largest` down to the floor; a text that is cut joins `cuts`. */
  const fit = (text: string, space: (px: number) => number, largest: number) => {
    const fits = (px: number): boolean => measured(text, px) <= space(px);
    const px = searchFontSize(fits, floor, largest);
    if (fits(px)) return () => ({ size: px, cut: false as const });
    const at = cuts.push({ text, px, room: space(px) }) - 1;
    return () => ({ size: px, cut: true as const, text: cutTexts[at] ?? '…' });
  };
  const rowFits = input.rows.map((row) =>
    wide === -1 ? () => ({ size, cut: false as const }) : fit(row[wide] ?? '', () => room, size),
  );

  // So does the wide column's header, in what the page marker leaves of its row.
  const headerFit =
    wide === -1
      ? () => ({ size, cut: false as const })
      : fit(input.columns[wide]?.header ?? '', () => room - marker(size), size);

  const titleFit = input.title === '' ? null : fit(input.title, (px) => width - pad * px, tallest);

  const cutTexts = ellipsized(cuts, measuredAll);
  const rows: DirectoryTextFit[] = rowFits.map((f) => f());
  const header: DirectoryTextFit = headerFit();
  const title: DirectoryTextFit | null = titleFit?.() ?? null;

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
 * The longest start of each text that fits its room with an ellipsis, spaces before the ellipsis
 * dropped; an ellipsis alone when none does. One binary search over the graphemes of each text,
 * run in step for all of them: each step measures every text still being searched at one size in
 * one call.
 */
function ellipsized(
  cuts: readonly { readonly text: string; readonly px: number; readonly room: number }[],
  measureAll: (texts: readonly string[], px: number) => readonly number[],
): string[] {
  const parts = cuts.map((cut) => graphemes(cut.text));
  const lo = cuts.map(() => 0);
  // The whole text does not fit, so at most all but its last grapheme.
  const hi = parts.map((p) => Math.max(0, p.length - 1));
  const candidate = (k: number, n: number): string =>
    `${(parts[k] ?? []).slice(0, n).join('').trimEnd()}…`;
  for (;;) {
    const byPx = new Map<number, number[]>();
    cuts.forEach((cut, k) => {
      if ((lo[k] ?? 0) < (hi[k] ?? 0)) byPx.set(cut.px, [...(byPx.get(cut.px) ?? []), k]);
    });
    if (byPx.size === 0) break;
    for (const [px, open] of byPx) {
      const mids = open.map((k) => Math.ceil(((lo[k] ?? 0) + (hi[k] ?? 0)) / 2));
      const widths = measureAll(
        open.map((k, i) => candidate(k, mids[i] ?? 0)),
        px,
      );
      open.forEach((k, i) => {
        const mid = mids[i] ?? 0;
        if ((widths[i] ?? Infinity) <= (cuts[k]?.room ?? 0)) lo[k] = mid;
        else hi[k] = mid - 1;
      });
    }
  }
  return cuts.map((_, k) => candidate(k, lo[k] ?? 0));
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
