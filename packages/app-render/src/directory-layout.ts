/**
 * The Directory app's layout, without the DOM (docs/portal-v2/directory-app-plan.md sections 4.1
 * to 4.3): the boxes, one text size for the whole table, and the pages. The builder measures
 * text and draws what this returns.
 *
 * With `textSize: 'auto'` one long name pulls the size of every row on every page down, to the
 * floor at worst: the size is the largest at which the longest cell of each column fits.
 */
import { LINE_HEIGHT, searchFontSize } from './fit.ts';

// shortcut: a directory's readability floor is 1/40 of the short side; confirm on a real screen (1/32 is to be tried too).
export const DIRECTORY_FLOOR_SHARE = 1 / 40;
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
 * The widths in px of one line of each of `texts`, each at its font size in `sizes`, in the
 * directory's font, in order. The layout asks with every text it needs at a step, each once, so a
 * DOM measure lays them all out together.
 */
export type MeasureText = (texts: readonly string[], sizes: readonly number[]) => readonly number[];

/**
 * A text's size, and whether it is too long even at the floor; a cut one comes with `text`, the
 * longest start of it that fits with an ellipsis, which the builder draws in its place.
 */
export type DirectoryTextFit =
  | { readonly size: number; readonly cut: false }
  | { readonly size: number; readonly cut: true; readonly text: string };

let segmenter: Intl.Segmenter | undefined;

/** The graphemes of `text`, or its code points where there is no `Intl.Segmenter`. */
export function graphemes(text: string): string[] {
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
  const atFloor = Math.floor(height / (floor * LINE_HEIGHT)) - headBands;
  const slotCount =
    input.rowSlots === 'auto' ? Math.max(1, Math.min(input.rows.length, atFloor)) : input.rowSlots;
  const slotHeight = height / (slotCount + headBands);
  const tallest = slotHeight / LINE_HEIGHT;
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
  /** Widths already measured, by size and text. */
  const known = new Map<string, number>();
  const key = (text: string, px: number): string => `${String(px)} ${text}`;
  /** The widths of `list`, each at its size in `sizes`, measuring those not yet known in one call. */
  const widthsAt = (list: readonly string[], sizes: readonly number[]): number[] => {
    const unknown = new Map<string, [string, number]>();
    list.forEach((text, i) => {
      const k = key(text, sizes[i] ?? 0);
      if (!known.has(k)) unknown.set(k, [text, sizes[i] ?? 0]);
    });
    if (unknown.size > 0) {
      const todo = [...unknown.values()];
      // The same array when every text is new, so the DOM measure keeps its lines.
      const lines = todo.length === list.length ? list : todo.map(([text]) => text);
      const found = measure(
        lines,
        todo.map(([, px]) => px),
      );
      todo.forEach(([text, px], i) => known.set(key(text, px), found[i] ?? 0));
    }
    return list.map((text, i) => known.get(key(text, sizes[i] ?? 0)) ?? 0);
  };
  // The table's search needs every text at each size it tries: the first ask at a size measures them all.
  const measured = (text: string, px: number): number => {
    if (!known.has(key(text, px)))
      widthsAt(
        textList,
        textList.map(() => px),
      );
    return known.get(key(text, px)) ?? 0;
  };
  const marker = (px: number): number =>
    pageCount === 1 ? 0 : measured(markerText, px) + pad * px;
  const content = (index: number, px: number): number => {
    let most = 0;
    const column = input.columns[index];
    if (column !== undefined) most = measured(column.header, px);
    // The page marker sits in the header row, beside the wide column's header.
    if (index === wide) most += marker(px);
    if (column?.kind === 'arrow') most = Math.max(most, DIRECTORY_ARROW_EM * px);
    else for (const row of input.rows) most = Math.max(most, measured(row[index] ?? '', px));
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

  // A name too long for the wide column shrinks on its own, down to the floor, then is cut;
  // so does the wide column's header, in what the page marker leaves of its row, and the title.
  const room = rest - pad * size;
  const searches: TextSearch[] = [
    ...input.rows.map((row) => ({
      text: wide === -1 ? '' : (row[wide] ?? ''),
      space: () => room,
      largest: size,
    })),
    {
      text: wide === -1 ? '' : (input.columns[wide]?.header ?? ''),
      space: () => room - marker(size),
      largest: size,
    },
    ...(input.title === ''
      ? []
      : [{ text: input.title, space: (px: number) => width - pad * px, largest: tallest }]),
  ];
  const sized = searchTextSizes(searches, floor, widthsAt);
  const cuts = sized.filter((t) => !t.fits);
  const cutTexts = ellipsized(cuts, widthsAt);
  const fits: DirectoryTextFit[] = sized.map((t) => {
    const at = cuts.indexOf(t);
    return at === -1
      ? { size: t.size, cut: false }
      : { size: t.size, cut: true, text: cutTexts[at] ?? '…' };
  });
  const rows = fits.slice(0, input.rows.length);
  const header = fits[input.rows.length] ?? { size, cut: false };
  const title = input.title === '' ? null : (fits[input.rows.length + 1] ?? null);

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
      over(size * LINE_HEIGHT, slotHeight) ||
      over(taken, width) ||
      rows.some((row) => row.cut) ||
      // The page marker wider than its room, even beside an empty header, is clipped.
      (pageCount > 1 && over(marker(size), room)) ||
      header.cut ||
      title?.cut === true,
  };
}

/** A text to size: it shrinks from `largest` down to the floor while it is wider than its `space`. */
interface TextSearch {
  readonly text: string;
  readonly space: (px: number) => number;
  readonly largest: number;
}

/** A searched text: its size, and whether it fits there. */
interface SizedText extends TextSearch {
  size: number;
  fits: boolean;
}

/** The widths of texts, each at its own size, in order. */
type WidthsAt = (texts: readonly string[], sizes: readonly number[]) => readonly number[];

/**
 * `searchFontSize` for every text at once, run in step: each step measures every text still being
 * searched, each at its own size, in one call. An empty or blank text fits at any size, however
 * little room it has, and is not measured.
 */
function searchTextSizes(
  searches: readonly TextSearch[],
  floor: number,
  widthsAt: WidthsAt,
): SizedText[] {
  const sized: SizedText[] = searches.map((search) => ({
    ...search,
    size: Math.max(floor, search.largest),
    fits: search.text.trim() === '',
  }));
  /** Measures each of `list` at the size `at` gives it, and hands `then` whether it fits there. */
  const step = (
    list: readonly SizedText[],
    at: (t: SizedText) => number,
    then: (t: SizedText, px: number, fits: boolean) => void,
  ): void => {
    if (list.length === 0) return;
    const sizes = list.map(at);
    const widths = widthsAt(
      list.map((t) => t.text),
      sizes,
    );
    list.forEach((t, i) => {
      const px = sizes[i] ?? floor;
      then(t, px, (widths[i] ?? Infinity) <= t.space(px));
    });
  };
  // The largest size first, then ten halvings down to the floor, as searchFontSize does.
  const searched = sized.filter((t) => !t.fits && t.largest > floor);
  step(
    searched,
    (t) => t.largest,
    (t, _, fits) => (t.fits = fits),
  );
  const open = searched.filter((t) => !t.fits);
  const high = new Map(open.map((t) => [t, t.largest]));
  for (const t of open) t.size = floor;
  for (let halving = 0; halving < 10; halving++) {
    step(
      open,
      (t) => (t.size + (high.get(t) ?? floor)) / 2,
      (t, px, fits) => {
        if (!fits) high.set(t, px);
        else [t.size, t.fits] = [px, true];
      },
    );
  }
  // A text that fitted at no size tried is measured at the floor itself.
  step(
    sized.filter((t) => !t.fits),
    (t) => t.size,
    (t, _, fits) => (t.fits = fits),
  );
  return sized;
}

/**
 * The longest start of each text that fits its room at its size with an ellipsis, spaces before
 * the ellipsis dropped; an ellipsis alone when none does. One binary search over the graphemes of
 * each text, run in step for all of them: each step measures every text still being searched in
 * one call.
 */
function ellipsized(cuts: readonly SizedText[], widthsAt: WidthsAt): string[] {
  const parts = cuts.map((cut) => graphemes(cut.text));
  const room = cuts.map((cut) => cut.space(cut.size));
  const lo = cuts.map(() => 0);
  // The whole text does not fit, so at most all but its last grapheme.
  const hi = parts.map((p) => Math.max(0, p.length - 1));
  const candidate = (k: number, n: number): string =>
    `${(parts[k] ?? []).slice(0, n).join('').trimEnd()}…`;
  for (;;) {
    const open = cuts.flatMap((_, k) => ((lo[k] ?? 0) < (hi[k] ?? 0) ? [k] : []));
    if (open.length === 0) break;
    const mids = open.map((k) => Math.ceil(((lo[k] ?? 0) + (hi[k] ?? 0)) / 2));
    const widths = widthsAt(
      open.map((k, i) => candidate(k, mids[i] ?? 0)),
      open.map((k) => cuts[k]?.size ?? 0),
    );
    open.forEach((k, i) => {
      const mid = mids[i] ?? 0;
      if ((widths[i] ?? Infinity) <= (room[k] ?? 0)) lo[k] = mid;
      else hi[k] = mid - 1;
    });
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
