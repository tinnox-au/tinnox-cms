import { DIRECTORY_TEXT_SIZE_SHARES, type DirectorySettings } from '@tinnox/contracts';
import {
  DIRECTORY_ARROW_EM,
  DIRECTORY_CELL_PADDING_EM,
  DIRECTORY_LINE_HEIGHT,
  directoryPage,
  layoutDirectory,
  type DirectoryInput,
  type DirectoryLayout,
  type MeasureText,
} from './directory-layout.ts';
import { div, px, setStyles, svg, type Styles } from './dom.ts';
import type { Box, Ctx, DirectoryFit, Drawn } from './render.ts';

/**
 * The Directory app drawn in the DOM (docs/portal-v2/directory-app-plan.md sections 4.1 to 4.3):
 * the title bar, the header row and the row slots as `layoutDirectory` sizes them, every second
 * slot striped, arrows as SVG, and the page chosen by the clock (or by the portal preview).
 */

/** A new page's text fades in over this long, unless motion is reduced. */
const PAGE_FADE_MS = 400;
/** An arrow pointing right in a 24-unit box; the other directions turn it (degrees, clockwise). */
const ARROW_PATH = 'M2 10h12V4l8 8-8 8v-6H2z';
const ARROW_TURNS: ReadonlyMap<string, number> = new Map([
  ['right', 0],
  ['down', 90],
  ['left', 180],
  ['up', -90],
  ['up-left', -135],
  ['up-right', -45],
]);

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Cuts the text of `el`, in the DOM and laid out, to the longest start that fits with an
 * ellipsis, and puts the whole text in its title. The ellipsis is text, not `text-overflow`,
 * which the stylesheet scan refuses inline (FCU-03, scripts/lib/stylesheet-scan.ts).
 */
function ellipsize(el: HTMLElement): void {
  if (el.scrollWidth <= el.clientWidth) return;
  const text = el.textContent;
  const parts = [...GRAPHEMES.segment(text)].map((g) => g.segment);
  const show = (n: number) => (el.textContent = `${parts.slice(0, n).join('').trimEnd()}…`);
  let lo = 0;
  let hi = parts.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    show(mid);
    if (el.scrollWidth <= el.clientWidth) lo = mid;
    else hi = mid - 1;
  }
  show(lo);
  el.title = text;
}

function part<T extends Element>(el: T, name: string): T {
  el.setAttribute('data-part', name);
  return el;
}

/** The arrow for a cell, or null for `none`. Never a character: its look would depend on fonts. */
function arrow(direction: string, size: number): SVGSVGElement | null {
  const turn = ARROW_TURNS.get(direction);
  if (turn === undefined) return null;
  const el = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', 'data-arrow': direction });
  el.append(
    svg('path', {
      d: ARROW_PATH,
      fill: 'currentColor',
      transform: `rotate(${String(turn)} 12 12)`,
    }),
  );
  const side = px(DIRECTORY_ARROW_EM * size);
  setStyles(el, { width: side, height: side, display: 'block' });
  return el;
}

/**
 * One hidden element holding a line per text: each size is set once on it, and every width is
 * read after a single layout. `clear` empties it once a layout is done.
 */
function measurer(parent: HTMLElement): { measure: MeasureText; clear(): void } {
  const probe = div({
    position: 'absolute',
    left: '0',
    top: '0',
    visibility: 'hidden',
    'white-space': 'nowrap',
  });
  probe.setAttribute('aria-hidden', 'true');
  parent.append(probe);
  let lines: readonly string[] = [];
  return {
    measure(texts, size) {
      if (texts !== lines) {
        lines = texts;
        probe.replaceChildren(...texts.map((text) => div({ width: 'max-content' }, text)));
      }
      probe.style.setProperty('font-size', px(size));
      // The used width, with its fraction and in layout pixels: getBoundingClientRect would
      // include the transform the player rotates its stage with.
      // A root with no box (detached, or display:none) gives no px width: 0, as if every text
      // fitted, rather than NaN; its next resize lays it out again.
      return [...probe.children].map((line) => {
        const width = parseFloat(getComputedStyle(line).width);
        return Number.isFinite(width) ? width : 0;
      });
    },
    clear() {
      lines = [];
      probe.replaceChildren();
    },
  };
}

export function directory(root: HTMLElement, s: DirectorySettings, ctx: Ctx): Drawn {
  const input: DirectoryInput = {
    ...s,
    textSize: s.textSize === 'auto' ? 'auto' : DIRECTORY_TEXT_SIZE_SHARES[s.textSize],
  };
  const wide = s.columns.map((c) => c.kind).lastIndexOf('text');
  const table = div({
    width: '100%',
    height: '100%',
    'min-width': '0',
    display: 'flex',
    'flex-direction': 'column',
    'text-align': 'left',
  });
  root.append(table);
  const probe = measurer(root);
  const slots = div({ flex: 'none', display: 'flex', 'flex-direction': 'column' });
  const marker = part(div({ flex: 'none', 'text-align': 'right' }), 'marker');
  let drawn: DirectoryLayout | null = null;
  let shown = 0;
  let override: number | undefined;
  let fade: Animation | null = null;
  let reported = '';
  /** Texts the layout cuts, ellipsized once they are in the DOM (`cutPending`). */
  let pending: HTMLElement[] = [];
  const cutLater = <T extends HTMLElement>(el: T, cut: boolean): T => {
    if (cut) pending.push(el);
    return el;
  };
  const cutPending = (): void => {
    for (const el of pending) ellipsize(el);
    pending = [];
  };

  const page = (l: DirectoryLayout): number =>
    directoryPage(l.pageCount, s.pageSeconds, ctx.env.now(), override);

  /** A cell as wide as its column; its text gets an ellipsis only when the layout says it is cut. */
  const cell = (l: DirectoryLayout, index: number, cut = false): HTMLDivElement => {
    const kind = s.columns[index]?.kind;
    const el = div({
      flex: 'none',
      'box-sizing': 'border-box',
      width: px(l.columns[index] ?? 0),
      padding: `0 ${px(DIRECTORY_CELL_PADDING_EM * l.size)}`,
      'white-space': 'nowrap',
      overflow: 'hidden',
      // The level lines up by its last digit (tabular digits); the arrow sits in the middle.
      'text-align': kind === 'arrow' ? 'center' : index === wide ? 'left' : 'right',
    });
    return cutLater(el, cut);
  };

  /**
   * A header row or row slot, as tall as the title bar. Its cells share one baseline, so a name
   * shrunk on its own stays on the level's line; the line of text at `size` is centred.
   */
  const band = (l: DirectoryLayout, name: string, colours: Styles = {}): HTMLElement =>
    part(
      div({
        flex: 'none',
        display: 'flex',
        'align-items': 'baseline',
        'box-sizing': 'border-box',
        height: px(l.slotHeight),
        'padding-top': px(Math.max(0, (l.slotHeight - DIRECTORY_LINE_HEIGHT * l.size) / 2)),
        overflow: 'hidden',
        'font-size': px(l.size),
        ...colours,
      }),
      name,
    );

  function titleBar(l: DirectoryLayout, title: { size: number; cut: boolean }): HTMLElement {
    const bar = part(
      div({
        flex: 'none',
        display: 'flex',
        'align-items': 'center',
        height: px(l.slotHeight),
        overflow: 'hidden',
        padding: `0 ${px(DIRECTORY_CELL_PADDING_EM * title.size)}`,
        'background-color': s.titleBarColour,
        color: s.titleTextColour,
      }),
      'title',
    );
    bar.append(
      cutLater(
        div(
          {
            'min-width': '0',
            'white-space': 'nowrap',
            overflow: 'hidden',
            'font-size': px(title.size),
          },
          s.title,
        ),
        title.cut,
      ),
    );
    return bar;
  }

  function headerRow(l: DirectoryLayout): HTMLElement {
    const row = band(l, 'header', {
      'background-color': s.headerRowColour,
      color: s.headerTextColour,
    });
    s.columns.forEach((column, index) => {
      const el = cell(l, index);
      if (index !== wide) {
        el.textContent = column.header;
        row.append(el);
        return;
      }
      // The wide header shares its cell with the page marker, in the room the layout kept for it.
      setStyles(el, { display: 'flex', 'align-items': 'baseline' });
      const text = cutLater(
        div(
          { flex: '1 1 0', 'min-width': '0', overflow: 'hidden', 'font-size': px(l.header.size) },
          column.header,
        ),
        l.header.cut,
      );
      el.append(text);
      if (l.pageCount > 1) {
        marker.style.setProperty('width', px(l.marker));
        el.append(marker);
      }
      row.append(el);
    });
    return row;
  }

  /** Fills the slots with page `p`'s rows; slots past the last row stay empty. */
  function drawPage(l: DirectoryLayout, p: number): void {
    marker.textContent = `${String(p + 1)} / ${String(l.pageCount)}`;
    const drawnSlots: HTMLElement[] = [];
    for (let i = 0; i < l.slotCount; i++) {
      const slot = band(l, 'slot', i % 2 === 1 ? { 'background-color': s.rowStripeColour } : {});
      const index = p * l.slotCount + i;
      const row = s.rows[index];
      const fit = l.rows[index];
      if (row !== undefined && fit !== undefined) {
        s.columns.forEach((column, k) => {
          const el = cell(l, k, k === wide && fit.cut);
          if (column.kind === 'arrow') {
            // A box one line tall, at the top of the line, with the arrow in its middle.
            setStyles(el, {
              'align-self': 'flex-start',
              height: px(DIRECTORY_LINE_HEIGHT * l.size),
              display: 'flex',
              'align-items': 'center',
              'justify-content': 'center',
            });
            const shape = arrow(row[k] ?? 'none', l.size);
            if (shape !== null) el.append(shape);
          } else {
            el.textContent = row[k] ?? '';
            if (k === wide) el.style.setProperty('font-size', px(fit.size));
          }
          slot.append(el);
        });
      }
      drawnSlots.push(slot);
    }
    slots.replaceChildren(...drawnSlots);
  }

  /** Draws the rows again when the page to show has changed, and only then. */
  function turn(): void {
    if (drawn === null) return;
    const p = page(drawn);
    if (p === shown) return;
    shown = p;
    drawPage(drawn, p);
    cutPending();
    fade?.cancel();
    // The text fades in; the stripes stay.
    fade = ctx.env.reducedMotion
      ? null
      : slots.animate([{ color: 'transparent' }, { color: s.textColour }], {
          duration: PAGE_FADE_MS,
        });
  }

  ctx.everySecond(() => {
    turn();
    return true;
  });

  return {
    layout(b: Box) {
      fade?.cancel();
      fade = null;
      const l = layoutDirectory(input, b, probe.measure);
      probe.clear();
      drawn = l;
      shown = page(l);
      const bands = l.title === null ? [] : [titleBar(l, l.title)];
      bands.push(headerRow(l));
      drawPage(l, shown);
      table.replaceChildren(...bands, slots);
      cutPending();

      const fit: DirectoryFit = {
        pageCount: l.pageCount,
        shrunkRows: l.rows.flatMap((r, i) => (!r.cut && r.size < l.size ? [i] : [])),
        cutRows: l.rows.flatMap((r, i) => (r.cut ? [i] : [])),
      };
      const key = JSON.stringify(fit);
      if (key !== reported) {
        reported = key;
        ctx.env.onDirectoryLayout?.(fit);
      }
      return l.overflow;
    },
    setPage(p) {
      override = p;
      turn();
    },
    dispose: () => fade?.cancel(),
  };
}
