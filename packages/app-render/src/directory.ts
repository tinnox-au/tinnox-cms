import { DIRECTORY_TEXT_SIZE_SHARES, type DirectorySettings } from '@tinnox/contracts';
import {
  DIRECTORY_ARROW_EM,
  DIRECTORY_CELL_PADDING_EM,
  directoryPage,
  layoutDirectory,
  type DirectoryInput,
  type DirectoryLayout,
  type MeasureText,
} from './directory-layout.ts';
import type { Box, Ctx, Drawn } from './render.ts';

/**
 * The Directory app drawn in the DOM (docs/portal-v2/directory-app-plan.md sections 4.1 to 4.3):
 * the title bar, the header row and the row slots as `layoutDirectory` sizes them, every second
 * slot striped, arrows as SVG, and the page chosen by the clock (or by the portal preview).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
/** A new page fades in over this long, unless motion is reduced. */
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

type Styles = Record<string, string>;

const px = (n: number): string => `${String(n)}px`;

function div(styles: Styles, text?: string): HTMLDivElement {
  const el = document.createElement('div');
  for (const [name, value] of Object.entries(styles)) el.style.setProperty(name, value);
  if (text !== undefined) el.textContent = text;
  return el;
}

function part<T extends Element>(el: T, name: string): T {
  el.setAttribute('data-part', name);
  return el;
}

/** The arrow for a cell, or null for `none`. Never a character: its look would depend on fonts. */
function arrow(direction: string, size: number): SVGSVGElement | null {
  const turn = ARROW_TURNS.get(direction);
  if (turn === undefined) return null;
  const el = document.createElementNS(SVG_NS, 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('data-arrow', direction);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ARROW_PATH);
  path.setAttribute('fill', 'currentColor');
  path.setAttribute('transform', `rotate(${String(turn)} 12 12)`);
  el.append(path);
  const side = px(DIRECTORY_ARROW_EM * size);
  el.style.setProperty('width', side);
  el.style.setProperty('height', side);
  el.style.setProperty('display', 'block');
  return el;
}

/** One hidden element, reused: the width of a line of text at a size, in layout pixels. */
function measurer(parent: HTMLElement): MeasureText {
  const probe = div({ position: 'absolute', left: '0', top: '0', visibility: 'hidden' });
  probe.style.setProperty('white-space', 'nowrap');
  probe.setAttribute('aria-hidden', 'true');
  parent.append(probe);
  return (text, size) => {
    probe.style.setProperty('font-size', px(size));
    probe.textContent = text;
    // Layout pixels, not getBoundingClientRect: the player rotates its stage with a transform.
    return probe.offsetWidth;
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
  const measure = measurer(root);
  const slots = div({ flex: 'none', display: 'flex', 'flex-direction': 'column' });
  const marker = part(div({ flex: 'none', 'text-align': 'right' }), 'marker');
  let drawn: DirectoryLayout | null = null;
  let shown = 0;
  let fade: Animation | null = null;

  const page = (l: DirectoryLayout): number =>
    directoryPage(l.pageCount, s.pageSeconds, ctx.env.now(), ctx.env.page);

  /** A cell as wide as its column; its text gets an ellipsis only when the layout says it is cut. */
  const cell = (l: DirectoryLayout, index: number, cut = false): HTMLDivElement => {
    const kind = s.columns[index]?.kind;
    return div({
      flex: 'none',
      'box-sizing': 'border-box',
      width: px(l.columns[index] ?? 0),
      padding: `0 ${px(DIRECTORY_CELL_PADDING_EM * l.size)}`,
      'white-space': 'nowrap',
      overflow: 'hidden',
      'text-overflow': cut ? 'ellipsis' : 'clip',
      // The level lines up by its last digit (tabular digits); the arrow sits in the middle.
      'text-align': kind === 'arrow' ? 'center' : index === wide ? 'left' : 'right',
    });
  };

  /** A title bar, header row or row slot: all are as tall. */
  const band = (l: DirectoryLayout, name: string, colours: Styles = {}): HTMLElement =>
    part(
      div({
        flex: 'none',
        display: 'flex',
        'align-items': 'center',
        height: px(l.slotHeight),
        overflow: 'hidden',
        ...colours,
      }),
      name,
    );

  function titleBar(l: DirectoryLayout, title: { size: number; cut: boolean }): HTMLElement {
    const bar = band(l, 'title', {
      'background-color': s.titleBarColour,
      color: s.titleTextColour,
    });
    bar.style.setProperty('padding', `0 ${px(DIRECTORY_CELL_PADDING_EM * title.size)}`);
    const text = div({ 'min-width': '0', 'white-space': 'nowrap', overflow: 'hidden' }, s.title);
    text.style.setProperty('font-size', px(title.size));
    text.style.setProperty('text-overflow', title.cut ? 'ellipsis' : 'clip');
    bar.append(text);
    return bar;
  }

  function headerRow(l: DirectoryLayout): HTMLElement {
    const row = band(l, 'header', {
      'background-color': s.headerRowColour,
      color: s.headerTextColour,
    });
    row.style.setProperty('font-size', px(l.size));
    s.columns.forEach((column, index) => {
      const el = cell(l, index);
      if (index !== wide) {
        el.textContent = column.header;
        row.append(el);
        return;
      }
      // The wide header shares its cell with the page marker, in the room the layout kept for it.
      el.style.setProperty('display', 'flex');
      el.style.setProperty('align-items', 'center');
      const text = div({ flex: '1 1 0', 'min-width': '0', overflow: 'hidden' }, column.header);
      text.style.setProperty('font-size', px(l.header.size));
      text.style.setProperty('text-overflow', l.header.cut ? 'ellipsis' : 'clip');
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
      slot.style.setProperty('font-size', px(l.size));
      const index = p * l.slotCount + i;
      const row = s.rows[index];
      const fit = l.rows[index];
      if (row !== undefined && fit !== undefined) {
        s.columns.forEach((column, k) => {
          const el = cell(l, k, k === wide && fit.cut);
          if (column.kind === 'arrow') {
            el.style.setProperty('display', 'flex');
            el.style.setProperty('justify-content', 'center');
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

  // The page is the clock's; rows are drawn again only when it changes.
  ctx.everySecond(() => {
    if (drawn === null) return true;
    const p = page(drawn);
    if (p === shown) return true;
    shown = p;
    drawPage(drawn, p);
    fade?.cancel();
    if (!ctx.env.reducedMotion) {
      fade = slots.animate([{ opacity: 0 }, { opacity: 1 }], { duration: PAGE_FADE_MS });
    }
    return true;
  });

  return {
    layout(b: Box) {
      const l = layoutDirectory(input, b, measure);
      drawn = l;
      shown = page(l);
      const bands = l.title === null ? [] : [titleBar(l, l.title)];
      bands.push(headerRow(l));
      drawPage(l, shown);
      table.replaceChildren(...bands, slots);
      return l.overflow;
    },
    dispose: () => fade?.cancel(),
  };
}
