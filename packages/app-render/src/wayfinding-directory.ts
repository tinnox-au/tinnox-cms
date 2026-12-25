import {
  isWayfindingEmergencyKind,
  WAYFINDING_EMERGENCY_HEADING,
  WAYFINDING_EMERGENCY_NOTE,
  wayfindingEmergencyLabel,
  wayfindingRefKey,
  type WayfindingDirectoryRow,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import { div, px, setStyles, svg } from './dom.ts';
import {
  CATEGORY_FILLS,
  CATEGORY_NAMES,
  COLOURS,
  cut,
  isolated,
  KIND_NAMES,
  lookup,
  NAME_MAX,
  num,
  OTHER_FILL,
  OTHER_NAME,
  symbolMark,
} from './wayfinding-look.ts';

// The directory of the resting screen: its rows under their headings, cut into pages that fit the
// room it has, and the pages going round by themselves.

/** A page stays up this long, and this much more for each row it shows. */
const PAGE_BASE_MS = 3000;
const PAGE_PER_ROW_MS = 1200;
const FADE_MS = 400;

/** The way to set off, in words, for each step of 45 degrees clockwise from ahead. */
const ARROW_WORDS = [
  'ahead',
  'ahead right',
  'right',
  'behind right',
  'behind',
  'behind left',
  'left',
  'ahead left',
] as const;

/** One row of the directory. An emergency place also says what it is, by its symbol and in words. */
function directoryRow(
  row: WayfindingDirectoryRow,
  levelName: string,
  sizes: { readonly row: number; readonly detail: number; readonly u: number },
): HTMLDivElement {
  const { u } = sizes;
  const el = div({
    display: 'grid',
    'grid-template-columns': 'minmax(0, 1fr) auto auto',
    'column-gap': px(1.5 * u),
    'align-items': 'center',
    padding: `${px(0.5 * u)} 0`,
    'border-bottom': `${px(Math.max(1, 0.15 * u))} solid ${COLOURS.rule}`,
  });
  el.dataset['wayfinding'] = 'row';
  const text = div({ 'min-width': '0' });
  const nowrap = { 'white-space': 'nowrap', overflow: 'hidden' };
  const name = isolated(
    div({ ...nowrap, 'font-size': px(sizes.row), 'font-weight': '700' }),
    cut(row.name, NAME_MAX),
  );
  name.dataset['wayfinding'] = 'name';
  const detail = div({ ...nowrap, 'font-size': px(sizes.detail), color: COLOURS.panelSoft });
  detail.dataset['wayfinding'] = 'detail';
  const what = wayfindingEmergencyLabel(row);
  if (what !== null) detail.append(document.createTextNode(`${what} · `));
  const level = isolated(document.createElement('span'), cut(levelName, NAME_MAX));
  detail.append(level);
  text.append(name, detail);
  if (row.walkMinutes !== null && row.stepFreeMinutes !== row.walkMinutes) {
    const more =
      row.stepFreeMinutes === null
        ? 'No step-free route'
        : `Step-free ${String(row.stepFreeMinutes)} min`;
    // On a line of its own under what an emergency place is, which leaves it no room.
    if (what === null) detail.append(document.createTextNode(` · ${more}`));
    else
      text.append(
        div({ ...nowrap, 'font-size': px(sizes.detail), color: COLOURS.panelSoft }, more),
      );
  }
  if (isWayfindingEmergencyKind(row.kind)) {
    // Only the level's name gives way: the words beside it keep their width.
    setStyles(detail, { display: 'flex', 'white-space': 'pre' });
    setStyles(level, { 'min-width': '0', overflow: 'hidden' });
    el.style.setProperty('grid-template-columns', 'auto minmax(0, 1fr) auto auto');
    el.append(symbolMark(row.kind, 4.6 * u));
  }
  el.append(text);
  if (row.walkMinutes !== null && row.arrowDegrees !== null) {
    const step = ((Math.round(row.arrowDegrees / 45) % 8) + 8) % 8;
    const arrow = svg('svg', {
      viewBox: '-10 -10 20 20',
      width: num(4 * u),
      height: num(4 * u),
      role: 'img',
      'aria-label': ARROW_WORDS[step] ?? 'ahead',
    });
    arrow.dataset['wayfinding'] = 'arrow';
    arrow.append(
      svg('path', {
        d: 'M0 -9L7 -1H2.5V9H-2.5V-1H-7Z',
        fill: COLOURS.panelInk,
        transform: `rotate(${String(step * 45)})`,
      }),
    );
    el.append(arrow);
  } else {
    el.append(div({}));
  }
  const time = div(
    { 'font-size': px(sizes.row), 'font-weight': '700', 'white-space': 'nowrap' },
    row.walkMinutes === null ? 'No route' : `${String(row.walkMinutes)} min`,
  );
  time.dataset['wayfinding'] = 'time';
  el.append(time);
  return el;
}

/**
 * The heading of a group of rows: a category with its swatch and its name, or, for places with
 * no category, a kind with its symbol and its name. Never a colour or a symbol alone. The
 * emergency places have one of their own, with what a visitor must know of them under it.
 */
function groupHeading(row: WayfindingDirectoryRow, size: number, u: number): HTMLDivElement {
  const el = div({
    display: 'flex',
    'align-items': 'center',
    gap: px(u),
    padding: `${px(0.9 * u)} 0 ${px(0.2 * u)}`,
    'font-size': px(size),
    'font-weight': '800',
  });
  if (isWayfindingEmergencyKind(row.kind)) {
    el.dataset['wayfinding'] = 'emergency';
    const words = div({ 'min-width': '0' });
    words.append(
      WAYFINDING_EMERGENCY_HEADING,
      div({ 'font-size': px(2.4 * u), 'font-weight': '600' }, WAYFINDING_EMERGENCY_NOTE),
    );
    el.append(words);
    return el;
  }
  if (row.category === null) {
    el.dataset['wayfinding'] = 'kind';
    el.append(
      symbolMark(row.kind, 2.8 * u),
      document.createTextNode(lookup(KIND_NAMES, row.kind, OTHER_NAME)),
    );
    return el;
  }
  el.dataset['wayfinding'] = 'category';
  const swatch = div({
    width: px(2.6 * u),
    height: px(2.6 * u),
    flex: 'none',
    'background-color': lookup(CATEGORY_FILLS, row.category, OTHER_FILL),
    border: `${px(Math.max(1, 0.25 * u))} solid ${COLOURS.panelInk}`,
    'box-sizing': 'border-box',
  });
  swatch.dataset['wayfinding'] = 'swatch';
  el.append(swatch, document.createTextNode(lookup(CATEGORY_NAMES, row.category, OTHER_NAME)));
  return el;
}

/**
 * What rows share a heading: being an emergency place, their category, or for those with none,
 * their kind.
 */
const groupOf = (row: WayfindingDirectoryRow): string =>
  isWayfindingEmergencyKind(row.kind) ? 'emergency' : (row.category ?? `kind ${row.kind}`);

/** A row to measure a heading by when the directory has none. */
const SAMPLE_ROW: WayfindingDirectoryRow = {
  ref: 'sample',
  name: '',
  kind: 'shop',
  category: 'fashion',
  level: '',
  walkMinutes: null,
  stepFreeMinutes: null,
  arrowDegrees: null,
};

const isEmergency = (row: WayfindingDirectoryRow): boolean => isWayfindingEmergencyKind(row.kind);

/** `n` more places than are listed, in the words both notes say it with. */
export const moreElsewhere = (view: WayfindingScreenView, n: number, what: string): string =>
  `${String(n)} more ${what}${n === 1 ? 'place' : 'places'} ${view.code === null ? 'not listed' : 'on the map on your phone'}`;

/** A page of the directory: the rows it shows, and whether each opens with its heading. */
type Page = { row: number; heading: boolean }[];

/**
 * Cuts the rows into pages of `room`: each has a heading where its group begins, and on top. A page
 * shows at least one row, under its heading, also where the list is too low for that.
 */
function pagesOf(
  rows: readonly WayfindingDirectoryRow[],
  rowHeights: readonly number[],
  headingHeight: (row: WayfindingDirectoryRow) => number,
  room: number,
): Page[] {
  const pages: Page[] = [];
  let page: Page = [];
  let used = 0;
  let last: string | null = null;
  rows.forEach((row, index) => {
    const rowH = rowHeights[index] ?? 0;
    const headingH = headingHeight(row);
    let opens = groupOf(row) !== last;
    if (page.length > 0 && used + (opens ? headingH : 0) + rowH > room) {
      pages.push(page);
      page = [];
      used = 0;
      opens = true;
    }
    page.push({ row: index, heading: opens });
    used += (opens ? headingH : 0) + rowH;
    last = groupOf(row);
  });
  if (page.length > 0) pages.push(page);
  return pages;
}

interface DirectoryList {
  readonly list: HTMLElement;
  /** "2 / 5". Its line is kept when it is empty, so the list's height does not change with it. */
  readonly pageMark: HTMLElement;
  /**
   * Writes every row for a screen whose 1% is `u` and measures them, the list being laid out:
   * how much too low it is for its tallest row under its heading, or 0.
   */
  measure(u: number): number;
  /** Shows the first page of what was measured, and then the others in turn. */
  start(): void;
  stop(): void;
}

export function directoryList(view: WayfindingScreenView, reducedMotion: boolean): DirectoryList {
  const { directory } = view;
  const levelNames = new Map(view.levels.map((l) => [wayfindingRefKey(l.ref), l.name]));
  const list = div({ flex: '1', 'min-height': '0', overflow: 'hidden' });
  const pageMark = div({
    flex: 'none',
    color: COLOURS.panelSoft,
    'text-align': 'end',
    'min-height': '1.2em',
  });
  pageMark.dataset['wayfinding'] = 'page';

  let timer: ReturnType<typeof setTimeout> | undefined;
  let fade: Animation | null = null;
  let measured: { u: number; rows: HTMLElement[]; pages: Page[] } | null = null;

  const sizesFor = (u: number) => ({ row: 3.2 * u, detail: 2.4 * u, heading: 2.8 * u, u });

  function rowsFor(u: number): HTMLElement[] {
    const sizes = sizesFor(u);
    const rows = directory.map((row) =>
      directoryRow(row, levelNames.get(wayfindingRefKey(row.level)) ?? '', sizes),
    );
    if (view.emergencyNotListed !== undefined) {
      // With the last of those listed, so that no page parts them.
      const last = directory.findLastIndex(isEmergency);
      const rest = div(
        { padding: `${px(0.5 * u)} 0`, 'font-size': px(sizes.detail), color: COLOURS.panelSoft },
        moreElsewhere(view, view.emergencyNotListed, 'emergency '),
      );
      rest.dataset['wayfinding'] = 'emergency-rest';
      const lastRow = rows[last];
      if (lastRow !== undefined) {
        const both = div({});
        both.append(lastRow, rest);
        rows[last] = both;
      }
    }
    return rows;
  }

  function showPage(n: number, animate: boolean): void {
    if (measured === null) return;
    const { u, rows, pages } = measured;
    const shown = pages[n] ?? [];
    list.replaceChildren(
      ...shown.flatMap(({ row, heading: opens }) => {
        const el = rows[row];
        const entry = directory[row];
        if (el === undefined || entry === undefined) return [];
        return opens ? [groupHeading(entry, sizesFor(u).heading, u), el] : [el];
      }),
    );
    pageMark.textContent = pages.length > 1 ? `${String(n + 1)} / ${String(pages.length)}` : '';
    if (animate && !reducedMotion) {
      fade = list.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: FADE_MS,
        easing: 'ease-out',
      });
    }
    if (pages.length > 1) {
      timer = setTimeout(
        () => {
          showPage((n + 1) % pages.length, true);
        },
        PAGE_BASE_MS + PAGE_PER_ROW_MS * shown.length,
      );
    }
  }

  return {
    list,
    pageMark,
    measure(u) {
      const rows = rowsFor(u);
      // All in one column, once. A heading is one line, but for the emergency places', which has
      // a sentence under it.
      const [plain, emergency] = [
        directory.find((row) => !isEmergency(row)) ?? SAMPLE_ROW,
        directory.find(isEmergency),
      ].map((row) => row && groupHeading(row, sizesFor(u).heading, u));
      list.replaceChildren(...[plain, emergency].filter((el) => el !== undefined), ...rows);
      const [plainH, emergencyH] = [plain?.offsetHeight ?? 0, emergency?.offsetHeight ?? 0];
      const headingHeight = (row: WayfindingDirectoryRow): number =>
        isEmergency(row) ? emergencyH : plainH;
      const heights = rows.map((el) => el.offsetHeight);
      const room = list.clientHeight;
      measured = { u, rows, pages: pagesOf(directory, heights, headingHeight, room) };
      const tallest = Math.max(
        0,
        ...directory.map((row, index) => headingHeight(row) + (heights[index] ?? 0)),
      );
      return Math.max(0, tallest - room);
    },
    start() {
      if (measured === null) return;
      if (measured.pages.length > 0) {
        showPage(0, false);
        return;
      }
      list.replaceChildren(
        div(
          { color: COLOURS.panelSoft, 'font-size': px(sizesFor(measured.u).row) },
          'No places are listed.',
        ),
      );
      pageMark.textContent = '';
    },
    stop() {
      clearTimeout(timer);
      fade?.cancel();
    },
  };
}
