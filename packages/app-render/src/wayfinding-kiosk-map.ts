import type { WayfindingScreenRoute, WayfindingScreenView } from '@tinnox/contracts';
import { div, px, setStyles, svg } from './dom.ts';
import { ONE_LINE, type KioskControls } from './wayfinding-kiosk-controls.ts';
import {
  KIOSK,
  KIOSK_LINE,
  placeCode,
  type KioskLayout,
  type KioskRect,
} from './wayfinding-kiosk-layout.ts';
import { widthsIn } from './wayfinding-labels.ts';
import { codePicture, COLOURS, cut, isolated, NAME_MAX, same } from './wayfinding-look.ts';
import { drawMap, turnFor } from './wayfinding-map.ts';

// The map of a touch session with the route on it, and the code that stands beside it (CMS-118;
// docs/wayfinding-kiosk-design.md sections 7.5 and 8.6).

/** The route's line is drawn along its way once, in this time. */
const DRAW_MS = 1500;
/** On Find the link's code shows where the map beside it is this much of its size without. */
const FIND_CODE_ROOM = 0.75;

/** What the level's name takes above the map, in millimetres. */
const titleRoom = (font: number): number => KIOSK.edge + 1 + font * KIOSK_LINE;

/** The width and height of the map as it is turned, over all its levels: the code stays put. */
function extent(map: WayfindingScreenView): [number, number] {
  const points = map.levels.flatMap((level) => level.outline.flat()).map(turnFor(map));
  const span = (axis: 0 | 1): number => {
    let [low, high] = [Infinity, -Infinity];
    for (const point of points) {
      low = Math.min(low, point[axis]);
      high = Math.max(high, point[axis]);
    }
    return Math.max(1, high - low);
  };
  return [span(0), span(1)];
}

/** Draws each line of a route from its start to its end, one after the other, once. */
function drawAlong(lines: readonly SVGPolylineElement[]): void {
  const lengths = lines.map((line) => line.getTotalLength());
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let before = 0;
  lines.forEach((line, index) => {
    const length = lengths[index] ?? 0;
    if (length <= 0) return;
    const dash = `${String(length)} ${String(length)}`;
    line.animate(
      [
        { strokeDasharray: dash, strokeDashoffset: String(length) },
        { strokeDasharray: dash, strokeDashoffset: '0' },
      ],
      {
        delay: (before / total) * DRAW_MS,
        duration: (length / total) * DRAW_MS,
        fill: 'backwards',
      },
    );
    before += length;
  });
}

/** What a session's map shows. */
export interface KioskMapShown {
  readonly map: WayfindingScreenView;
  readonly level: string;
  readonly line: WayfindingScreenRoute | null;
  /** The place the route ends at, by reference. */
  readonly to: string | null;
}

export interface KioskMap {
  /** The map in `rect`, in a box of `size` pixels: the last one while nothing about it changes. */
  readonly draw: (
    shown: KioskMapShown,
    rect: KioskRect,
    size: { readonly width: number; readonly height: number },
    font: number,
  ) => HTMLElement;
  /** Draws a new route's line along its way, once the map is on the page. */
  readonly travel: () => void;
  readonly forget: () => void;
}

/** `root` gives the font its names are measured in: they are on no page yet when they are. */
export function kioskMap(root: HTMLElement, ui: KioskControls, reducedMotion: boolean): KioskMap {
  const { mm } = ui;
  let drawn: {
    of: KioskMapShown;
    at: string;
    element: HTMLElement;
    /** The route's lines, until they are drawn along their way. */
    still: readonly SVGPolylineElement[];
  } | null = null;

  const isDrawn = (of: KioskMapShown): boolean =>
    drawn !== null &&
    drawn.of.map === of.map &&
    drawn.of.level === of.level &&
    drawn.of.line === of.line &&
    drawn.of.to === of.to;

  return {
    draw: (shown, rect, size, font) => {
      const { map, line, to } = shown;
      const at = JSON.stringify([rect, size]);
      const known = isDrawn(shown);
      if (drawn !== null && known && drawn.at === at) return drawn.element;
      const level = map.levels.find((l) => same(l.ref, shown.level));
      if (level === undefined) throw new Error('no level');
      const box = div({ overflow: 'hidden' });
      ui.place(box, rect);
      const picture = svg('svg', {});
      picture.dataset['wayfinding'] = 'map';
      setStyles(picture, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
      const title = isolated(
        div({
          position: 'absolute',
          left: mm(KIOSK.edge),
          top: mm(KIOSK.edge),
          'max-width': mm(rect.w - 2 * KIOSK.edge),
          'box-sizing': 'border-box',
          padding: `${mm(0.5)} ${mm(2)}`,
          'border-radius': mm(1.5),
          'font-weight': '800',
          'background-color': COLOURS.halo,
          ...ONE_LINE,
        }),
        cut(level.name, NAME_MAX),
      );
      title.dataset['kiosk'] = 'level';
      box.append(picture, ui.fitted(title));
      const lines = drawMap(
        picture,
        map,
        level,
        line,
        {
          width: rect.w * ui.pxPerMm,
          height: rect.h * ui.pxPerMm,
          top: titleRoom(font) * ui.pxPerMm,
          u: Math.min(size.width, size.height) / 100,
        },
        to,
        widthsIn(getComputedStyle(root).fontFamily),
      );
      drawn = { of: shown, at, element: box, still: known ? [] : lines };
      return box;
    },
    travel: () => {
      if (drawn === null) return;
      // Only now: a line has no length before it is on the page.
      if (!reducedMotion) drawAlong(drawn.still);
      drawn.still = [];
    },
    forget: () => {
      drawn = null;
    },
  };
}

/**
 * Puts the code of `content` and its words into `layer`, and returns the room they leave the map.
 * Without `always` they are left out where the map would be drawn too small beside them.
 */
export function drawCode(
  ui: KioskControls,
  layer: HTMLElement,
  code: { readonly content: string; readonly words: string; readonly always: boolean },
  map: WayfindingScreenView,
  layout: KioskLayout,
): KioskRect {
  const { mm, place, pxPerMm } = ui;
  const { sizes, over } = layout;
  const { picture, modules } = codePicture(code.content);
  const words = div({ 'font-weight': '700' }, code.words);
  words.dataset['kiosk'] = 'code-words';
  setStyles(words, { position: 'absolute' });
  layer.append(words);
  const linesIn = (w: number): number => {
    words.style.setProperty('width', mm(w));
    return Math.round(words.offsetHeight / (sizes.font * KIOSK_LINE * pxPerMm));
  };
  const [wide, high] = extent(map);
  const sizeIn = ({ w, h }: KioskRect): number =>
    Math.min(w / wide, (h - titleRoom(sizes.font)) / high);
  const placed = placeCode(layout, modules, pxPerMm, linesIn, sizeIn);
  const shown = code.always || sizeIn(placed.map) >= FIND_CODE_ROOM * sizeIn(layout.map);
  if (!shown) {
    words.remove();
    return layout.map;
  }
  place(picture, placed.square);
  // Whole pixels, so that the edges of its modules are sharp.
  picture.style.setProperty('left', px(Math.floor(placed.square.x * pxPerMm)));
  picture.style.setProperty('top', px(Math.floor(placed.square.y * pxPerMm)));
  place(words, placed.words);
  const onPanel = over !== null && placed.square.x >= over.x;
  setStyles(words, {
    display: 'flex',
    'align-items': 'center',
    'justify-content': 'flex-end',
    'text-align': 'end',
    color: onPanel ? COLOURS.panelInk : COLOURS.ink,
  });
  layer.append(picture);
  return placed.map;
}
