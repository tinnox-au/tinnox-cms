import {
  isWayfindingEmergencyKind,
  WAYFINDING_EMERGENCY_CALL,
  WAYFINDING_EMERGENCY_HEADING,
  WAYFINDING_EMERGENCY_HEADING_SHORT,
  WAYFINDING_EMERGENCY_NOTE,
  WAYFINDING_NEAREST_KINDS,
  WAYFINDING_NEAREST_WORDS,
  wayfindingEmergencyLabel,
  type WayfindingKioskAction,
  type WayfindingKioskEnv,
  type WayfindingKioskFindView,
  type WayfindingKioskGroup,
  type WayfindingKioskMapText,
  type WayfindingKioskRouteView,
  type WayfindingKioskView,
  type WayfindingScreenRoute,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import { graphemes } from './directory-layout.ts';
import { div, px, setStyles, svg, type Styles } from './dom.ts';
import { FONT } from './render.ts';
import {
  CATEGORY_FILLS,
  CATEGORY_NAMES,
  codePicture,
  COLOURS,
  cut,
  isolated,
  KIND_NAMES,
  lookup,
  NAME_MAX,
  OTHER_FILL,
  OTHER_NAME,
  same,
  symbolMark,
} from './wayfinding-look.ts';
import { drawMap, turnFor } from './wayfinding-map.ts';
import { renderWayfinding, type WayfindingAppView } from './wayfinding.ts';
import {
  KIOSK,
  kioskFont,
  KIOSK_LINE,
  kioskBox,
  kioskLayout,
  placeCode,
  stepPages,
  type KioskLayout,
  type KioskRect,
} from './wayfinding-kiosk-layout.ts';
import { kioskTouches } from './wayfinding-kiosk-touch.ts';

// What a touch kiosk draws (CMS-118; docs/wayfinding-kiosk-design.md sections 3, 7, 8.4, 8.6 and
// 11.2): the resting screen of phase 3 with its invitation, Find, Route, and "Are you still
// there?" over either. It is given plain views and draws them, and a finished touch on a control
// hands back that control's own action, the value the view gave. It holds nothing of a visitor
// but what is on the screen, reads no clock and knows no engine.
//
// Every control is a `button`, and nothing else on the page can be used. Text of the map (`{ map }`
// in the view) reaches the page as `wayfinding.ts` writes it: through `isolated`, as text, in an
// element of its own. The words are here; the figures are in wayfinding-kiosk-layout.ts.

export interface WayfindingKioskDrawing {
  readonly element: HTMLElement;
  /** Settled when the resting view is drawn, or is known not to be: after the first `update`. */
  readonly ready: Promise<void>;
  /** False when the resting view could not be drawn and the plain state stands in for it. */
  readonly drawn: boolean;
  /** Draws `view`. Never throws: a fault takes the session off the screen and calls `onFault`. */
  update(view: WayfindingKioskView): void;
  dispose(): void;
}

/** The route's line is drawn along its way once, in this time. */
const DRAW_MS = 1500;
/** On Find the link's code shows where the map beside it is this much of its size without. */
const FIND_CODE_ROOM = 0.75;
/** The most of a destination's name: about two lines. */
const TITLE_MAX = 80;

/** White or amber controls on the directory's dark blue; the pressed one is a blue of its own. */
const CONTROL = {
  fill: '#ffffff',
  ink: '#111111',
  done: '#ffd24a',
  // The route's blue a little darker: white on it is 7 to 1.
  pressed: '#0950b5',
  pressedInk: '#ffffff',
} as const;

type Look = 'plain' | 'done' | 'off' | 'showing';

/** One line that ends where its box ends: `fitted` text is cut to it. */
const ONE_LINE: Styles = { overflow: 'hidden', 'white-space': 'nowrap', 'min-width': '0' };

/** At most two lines, the same. */
const TWO_LINES: Styles = {
  'max-height': `${String(2 * KIOSK_LINE)}em`,
  overflow: 'hidden',
  'overflow-wrap': 'anywhere',
  'min-width': '0',
};

const NBSP = '\u00a0';
const minutes = (n: number): string => `${String(n)}${NBSP}min`;
const distance = (metres: number): string =>
  metres >= 1000 ? `${(metres / 1000).toFixed(1)}${NBSP}km` : `${String(metres)}${NBSP}m`;

const groupName = (group: WayfindingKioskGroup): string =>
  group.by === 'category'
    ? lookup(CATEGORY_NAMES, group.category, OTHER_NAME)
    : group.by === 'kind'
      ? lookup(KIND_NAMES, group.kind, OTHER_NAME)
      : WAYFINDING_EMERGENCY_HEADING;

/** The place `ref` of the map when it is an emergency one. */
const emergencyPlace = (map: WayfindingScreenView, ref: string) =>
  map.levels
    .flatMap((level) => level.places)
    .find((place) => isWayfindingEmergencyKind(place.kind) && same(place.ref, ref));

/** What a view draws, less the map, the line and the seconds: two alike are one drawing. */
const keyOf = (view: WayfindingKioskView): string =>
  JSON.stringify(view, (name, value: unknown) =>
    name === 'secondsLeft' || ((name === 'map' || name === 'line') && typeof value === 'object')
      ? undefined
      : value,
  );
const lineOf = (view: WayfindingKioskView): WayfindingScreenRoute | null =>
  view.screen === 'route' ? (view.route?.line ?? null) : null;

const secondsText = (seconds: number): string =>
  `This screen clears in ${String(seconds)}${NBSP}${seconds === 1 ? 'second' : 'seconds'}`;

/** The first `max` of `letters`, each whole whatever it is made of, with an ellipsis when cut. */
const cutLetters = (letters: readonly string[], max: number): string =>
  letters.length <= max ? letters.join('') : `${letters.slice(0, max).join('')}…`;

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

/**
 * Draws a touch kiosk into a new element that fills its container (which must be positioned).
 * `onAction` is given an action of the view last drawn, for each finished touch on its control;
 * `onTouch` is called when a finger goes down anywhere else, or on a control, which then has yet
 * to be pressed; `onFault` when a screen could not be drawn or what these call threw: the session
 * is then off the screen.
 */
export function renderWayfindingKiosk(
  env: WayfindingKioskEnv,
  onAction: (action: WayfindingKioskAction) => void,
  onTouch: () => void,
  onFault: () => void,
): WayfindingKioskDrawing {
  const root = div({
    position: 'absolute',
    inset: '0',
    overflow: 'hidden',
    'background-color': COLOURS.ground,
    color: COLOURS.ink,
    'font-family': FONT,
    'line-height': String(KIOSK_LINE),
    'font-variant-numeric': 'tabular-nums',
  });
  root.dataset['kiosk'] = 'root';
  const restBox = div({ position: 'absolute', left: '0', top: '0', right: '0', bottom: '0' });
  const layer = div({ position: 'absolute', inset: '0', isolation: 'isolate' });
  root.append(restBox);

  /** The controls on the screen and what each sends; null for one that cannot be used now. */
  const actions = new Map<HTMLElement, WayfindingKioskAction | null>();
  const looks = new Map<HTMLElement, Look>();
  let view: WayfindingKioskView | null = null;
  let key = '';
  let size = { width: 0, height: 0 };
  let seconds: HTMLElement | null = null;
  let rest: WayfindingAppView | null = null;
  let observer: ResizeObserver | null = null;
  let telling = false;
  let disposed = false;
  /** Names that may be longer than their boxes, until they are cut to them. */
  let names: { el: HTMLElement; box: HTMLElement; text: string; short: string | null }[] = [];
  /** The map of a session's screen, kept while it stays the same. */
  let mapDrawn: {
    of: unknown[];
    at: string;
    element: HTMLElement;
    /** The route's lines, until they are drawn along their way. */
    still: readonly SVGPolylineElement[];
  } | null = null;
  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => (resolveReady = resolve));

  const mm = (n: number): string => px(n * env.pxPerMm);

  // ---- Controls ----

  function paint(el: HTMLElement, pressed: boolean): void {
    const look = looks.get(el);
    if (look === undefined) return;
    const dark = look === 'off' || look === 'showing';
    // Pressed, a light control turns dark and a dark one light: 3 to 1 or more, either way.
    const [fill, ink] =
      pressed && dark
        ? [CONTROL.fill, CONTROL.ink]
        : pressed
          ? [CONTROL.pressed, CONTROL.pressedInk]
          : dark
            ? [COLOURS.panel, COLOURS.panelInk]
            : [look === 'done' ? CONTROL.done : CONTROL.fill, CONTROL.ink];
    setStyles(el, {
      'background-color': fill,
      color: ink,
      // Never by colour alone: a pressed control has a ring, one that is off a broken edge.
      border: `${mm(pressed || look === 'showing' ? 1 : 0.5)} ${look === 'off' ? 'dashed' : 'solid'} ${COLOURS.panelInk}`,
    });
  }

  /** A control: `id` is ours, never text of the map. A null action draws one that is off. */
  function control(
    id: string,
    action: WayfindingKioskAction | null,
    styles: Styles,
    children: (Node | string)[],
    look: Look = 'plain',
  ): HTMLButtonElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.dataset['kiosk'] = id;
    setStyles(el, {
      'box-sizing': 'border-box',
      margin: '0',
      padding: `0 ${mm(KIOSK.edge - 0.5)}`,
      font: 'inherit',
      'font-weight': '700',
      'border-radius': mm(2),
      cursor: 'default',
      'touch-action': 'none',
      ...styles,
    });
    el.append(...children);
    if (action === null) el.setAttribute('aria-disabled', 'true');
    actions.set(el, action);
    looks.set(el, action === null ? 'off' : look);
    paint(el, false);
    return el;
  }

  const span = (text: string, styles: Styles = {}): HTMLSpanElement => {
    const el = document.createElement('span');
    setStyles(el, styles);
    el.textContent = text;
    return el;
  };
  const mapText = (
    text: WayfindingKioskMapText,
    max = NAME_MAX,
    styles: Styles = {},
  ): HTMLElement => isolated(span('', styles), cutLetters(graphemes(text.map), max));

  /**
   * `el`, whose text is cut to what `box` shows of it once both are on the page; `short` stands
   * in its place first, where there is one.
   */
  function fitted<E extends HTMLElement>(
    el: E,
    box: HTMLElement = el,
    short: string | null = null,
  ): E {
    names.push({ el, box, text: el.textContent, short });
    return el;
  }

  /** Cuts each name on the page to its box: the most of it that fits, and an ellipsis. */
  function cutNames(): void {
    for (const { el, box, text: whole, short } of names) {
      // A line's letters may stand a little over it: less than half a line more is no line more.
      const spare = 0.5 * Number.parseFloat(getComputedStyle(box).fontSize);
      const over = (): boolean =>
        box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight + spare;
      if (!over()) continue;
      if (short !== null) {
        el.textContent = short;
        if (!over()) continue;
      }
      const letters = graphemes(short ?? whole);
      let [fits, most] = [0, letters.length];
      while (fits < most - 1) {
        const half = Math.floor((fits + most) / 2);
        el.textContent = cutLetters(letters, half);
        if (over()) most = half;
        else fits = half;
      }
      el.textContent = cutLetters(letters, fits);
    }
    names = [];
  }

  /** `previous`, a word or two in the middle, and `next`, each in its own place. */
  function pagingRow(
    previous: HTMLElement | null,
    middle: string,
    next: HTMLElement | null,
    height: number,
  ): HTMLElement {
    const row = div({
      display: 'grid',
      flex: 'none',
      // The middle is in the middle where both words leave it there; neither word ever wraps.
      'grid-template-columns': 'minmax(max-content, 1fr) auto minmax(max-content, 1fr)',
      height: mm(height),
      gap: mm(KIOSK.gap),
      'align-items': 'stretch',
    });
    if (previous !== null) previous.style.setProperty('justify-self', 'start');
    if (next !== null) next.style.setProperty('justify-self', 'end');
    row.append(previous ?? div({}), span(middle, { 'align-self': 'center' }), next ?? div({}));
    return row;
  }

  // ---- Find ----

  function kindMark(kind: string): SVGSVGElement {
    const mark = symbolMark(kind, 12 * env.pxPerMm);
    setStyles(mark, { flex: 'none' });
    return mark;
  }

  /** A group's swatch or symbol, never without its name beside it. */
  function groupMark(group: WayfindingKioskGroup): HTMLElement | SVGSVGElement {
    // The emergency places' is a white cross on green, the usual sign for first aid.
    if (group.by === 'emergency') return kindMark('first_aid');
    if (group.by === 'kind') return kindMark(group.kind);
    return div({
      flex: 'none',
      'box-sizing': 'border-box',
      width: mm(12),
      height: mm(12),
      border: `${mm(0.5)} solid ${CONTROL.ink}`,
      'background-color': lookup(CATEGORY_FILLS, group.category, OTHER_FILL),
    });
  }

  /** What stands in the box: the typed letters, the open group, or the hint. */
  function typedBox(find: WayfindingKioskFindView): HTMLElement {
    const box = div({
      display: 'flex',
      flex: '1',
      'min-width': '0',
      'align-items': 'center',
      gap: mm(2),
      overflow: 'hidden',
      'box-sizing': 'border-box',
      'border-bottom': `${mm(0.7)} solid ${COLOURS.panelInk}`,
    });
    box.dataset['kiosk'] = 'typed';
    const group = find.list.of === 'places' ? find.list.group : null;
    if (find.typed === '' && group !== null) {
      box.append(
        groupMark(group),
        fitted(
          span(groupName(group), { 'font-weight': '700', ...ONE_LINE }),
          undefined,
          group.by === 'emergency' ? WAYFINDING_EMERGENCY_HEADING_SHORT : null,
        ),
      );
      return box;
    }
    const caret = div({
      flex: 'none',
      width: mm(0.7),
      height: mm(10),
      'background-color': COLOURS.panelInk,
    });
    if (find.typed === '') {
      box.append(caret, span('Type a name or number', ONE_LINE));
      return box;
    }
    // Longer than the box, the last letters show: the free space is after the caret, and with
    // none left the letters run out at the start.
    setStyles(box, { 'justify-content': 'flex-end' });
    setStyles(caret, { 'margin-right': 'auto' });
    box.append(
      span(find.typed, { flex: 'none', 'white-space': 'pre', 'font-weight': '700' }),
      caret,
    );
    return box;
  }

  /** The rows of the list in order, a sentence of ours among them where there is one. */
  function listItems(find: WayfindingKioskFindView): (() => HTMLElement)[] {
    const { list } = find;
    const place: Styles = {
      'box-sizing': 'border-box',
      width: '100%',
      height: '100%',
      'min-width': '0',
      display: 'flex',
      'align-items': 'center',
      gap: mm(3),
      'text-align': 'start',
    };
    const notice = (words: string) => () => {
      const el = div({ ...place, 'font-weight': '700', padding: `0 ${mm(1)}` }, words);
      el.dataset['kiosk'] = 'notice';
      return el;
    };
    const items: (() => HTMLElement)[] = [];
    if (find.full && !(list.of === 'groups' && list.noMatch))
      items.push(notice('That is as long as a name gets here.'));
    if (list.of === 'groups') {
      // Said alone, though the box may be full as well: more letters would not find it.
      if (list.noMatch) items.push(notice('No place matches. Pick a group below.'));
      for (const { kind, action, unsure } of list.nearest ?? []) {
        const words = WAYFINDING_NEAREST_WORDS[kind];
        const none = unsure === true ? words.unsure : words.none;
        items.push(() =>
          control(`nearest-${kind}`, action, place, [
            kindMark(kind),
            span(action === null ? none : words.ask, { ...TWO_LINES, flex: '1' }),
          ]),
        );
      }
      if (list.nearest !== undefined) items.push(notice(WAYFINDING_EMERGENCY_CALL));
      list.rows.forEach(({ group, count, action }, index) => {
        items.push(() =>
          control(`row-${String(index)}`, action, place, [
            groupMark(group),
            fitted(span(groupName(group), { ...TWO_LINES, flex: '1' })),
            span(`${String(count)}${NBSP}${count === 1 ? 'place' : 'places'}`, {
              flex: 'none',
              'font-weight': '400',
            }),
          ]),
        );
      });
    } else {
      if (list.group?.by === 'emergency') items.push(notice(WAYFINDING_EMERGENCY_NOTE));
      list.rows.forEach(({ name, level, action }, index) => {
        items.push(() => {
          const text = div({ 'min-width': '0', width: '100%' });
          const sign = emergencyPlace(find.map, action.ref);
          const what = sign === undefined ? null : wayfindingEmergencyLabel(sign);
          const where = fitted(
            mapText(level, NAME_MAX, { ...ONE_LINE, display: 'block', 'font-weight': '400' }),
          );
          text.append(fitted(mapText(name, NAME_MAX, { ...ONE_LINE, display: 'block' })));
          if (what === null) text.append(where);
          else {
            // What it is, then its level: only the level's name gives way.
            const line = div({ display: 'flex', 'white-space': 'pre', 'font-weight': '400' });
            line.append(span(`${what} · `, { flex: 'none' }), where);
            text.append(line);
          }
          return control(
            `row-${String(index)}`,
            action,
            place,
            sign === undefined ? [text] : [kindMark(sign.kind), text],
          );
        });
      });
      if (list.more && !find.full) items.push(notice('Keep typing to see fewer places.'));
    }
    if (items.length === 0) items.push(notice('No places are listed.'));
    return items;
  }

  function findControls(find: WayfindingKioskFindView, layout: KioskLayout): HTMLElement[] {
    const { sizes, columns } = layout;
    const top = div({
      display: 'flex',
      flex: 'none',
      height: mm(sizes.control),
      gap: mm(KIOSK.gap),
    });
    top.append(typedBox(find));
    if (find.clear !== null) {
      top.append(control('clear', find.clear, { flex: 'none' }, ['Clear']));
    }
    if (find.allGroups !== null) {
      top.append(control('all-groups', find.allGroups, { flex: 'none' }, ['All groups']));
    }
    top.append(doneControl(find.done, sizes.control));

    const items = listItems(find);
    const perPage = KIOSK.rows * columns;
    const pages = Math.ceil(items.length / perPage);
    const page = Math.min(find.listPage.page, pages - 1);
    const list = div({
      display: 'grid',
      flex: 'none',
      'grid-auto-flow': 'column',
      'grid-template-rows': `repeat(${String(KIOSK.rows)}, ${mm(KIOSK.row)})`,
      'grid-template-columns': `repeat(${String(columns)}, minmax(0, 1fr))`,
      gap: mm(KIOSK.gap),
    });
    list.dataset['kiosk'] = 'list';
    list.append(...items.slice(page * perPage, (page + 1) * perPage).map((item) => item()));
    const { previous, next } = find.listPage;
    const paging = pagingRow(
      previous === null || page === 0
        ? null
        : control('list-previous', previous, { flex: 'none' }, ['Previous']),
      pages > 1 ? `${String(page + 1)} of ${String(pages)}` : '',
      next === null || page === pages - 1
        ? null
        : control('list-next', next, { flex: 'none' }, ['More']),
      sizes.control,
    );

    const keys = div({ display: 'flex', 'flex-direction': 'column', gap: mm(KIOSK.gap) });
    keys.dataset['kiosk'] = 'keys';
    const across = 10 * sizes.key + 9 * KIOSK.gap;
    find.keys.forEach((row, index) => {
      const el = div({ display: 'flex', 'justify-content': 'center', gap: mm(KIOSK.gap) });
      const last = index === find.keys.length - 1;
      // As wide as the row of ten, or as "Delete" needs beside a space that is a key's width.
      if (last) {
        setStyles(el, { width: 'max-content', 'min-width': mm(across), 'align-self': 'center' });
      }
      const shape: Styles = {
        flex: 'none',
        width: mm(sizes.key),
        height: mm(sizes.key),
        padding: '0',
      };
      for (const { key: letter, action } of row) {
        if (letter === ' ') {
          const space = control(
            'key-space',
            action,
            { ...shape, flex: '1', width: 'auto', 'min-width': mm(sizes.key) },
            [spaceSign()],
          );
          space.setAttribute('aria-label', 'Space');
          el.append(space);
        } else {
          el.append(control(`key-${letter}`, action, shape, [letter]));
        }
      }
      if (last) {
        el.append(
          control(
            'delete',
            find.delete,
            { ...shape, width: 'auto', padding: `0 ${mm(0.5)}`, 'font-weight': '400' },
            ['Delete'],
          ),
        );
      }
      keys.append(el);
    });
    return [top, list, paging, keys];
  }

  /** The space's sign, drawn: a shape, so that it needs no letter the device's fonts may lack. */
  function spaceSign(): SVGSVGElement {
    const sign = svg('svg', { viewBox: '0 0 10 4', 'aria-hidden': 'true' });
    setStyles(sign, { width: mm(9), height: mm(3.6), display: 'block', margin: '0 auto' });
    sign.append(
      svg('path', {
        d: 'M0.6 0V3.2H9.4V0',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '1.2',
      }),
    );
    return sign;
  }

  // ---- Route ----

  function routeControls(route: WayfindingKioskRouteView, layout: KioskLayout): HTMLElement[] {
    const { sizes } = layout;
    const found = route.route;
    const top = div({
      display: 'flex',
      flex: 'none',
      gap: mm(KIOSK.gap),
      'align-items': 'flex-start',
      'justify-content': 'space-between',
      'min-height': mm(sizes.control),
    });
    const name = mapText(route.to.name, TITLE_MAX, {
      ...TWO_LINES,
      'font-weight': '800',
      flex: '1',
      // One line stands level with "Done".
      'margin-top': 'auto',
      'margin-bottom': 'auto',
    });
    name.dataset['kiosk'] = 'to';
    top.append(fitted(name), doneControl(route.done, sizes.control));

    // The level, then the time and the distance: only the level's name gives way.
    const about = div({ display: 'flex', flex: 'none', 'white-space': 'pre' });
    about.dataset['kiosk'] = 'about';
    const sign = emergencyPlace(route.map, route.to.ref);
    const { avoidSteps } = route;
    // Not where the sentence about another one says it: a low panel has no line for both.
    const what =
      sign === undefined || avoidSteps?.other === true ? null : wayfindingEmergencyLabel(sign);
    if (what !== null) about.append(span(`${what} · `, { flex: 'none' }));
    about.append(fitted(mapText(route.to.level, NAME_MAX, ONE_LINE)));
    const lines: HTMLElement[] = [top, about];
    if (found !== null) {
      const way = `About ${minutes(found.minutes)} · ${distance(found.metres)}`;
      // On a line of its own under what an emergency place is, which leaves it no room.
      if (what === null) about.append(span(` · ${way}`, { flex: 'none' }));
      else lines.push(div({ flex: 'none' }, way));
    }
    const say = (words: string): void => {
      const el = div({ flex: 'none' }, words);
      el.dataset['kiosk'] = 'says';
      lines.push(el);
    };
    if (sign !== undefined) say(WAYFINDING_EMERGENCY_CALL);
    const nearestKind = WAYFINDING_NEAREST_KINDS.find((kind) => kind === sign?.kind);
    if (found === null) say('There is no route to this place from here.');
    else if (avoidSteps?.other === true && nearestKind !== undefined) {
      const { another, isAnother } = WAYFINDING_NEAREST_WORDS[nearestKind];
      say(avoidSteps.on ? isAnother : another);
    } else if (avoidSteps !== null && avoidSteps.action === null)
      say('No step-free route to this place from here.');
    else if (avoidSteps !== null && avoidSteps.times !== null) {
      const { walkMinutes, stepFreeMinutes } = avoidSteps.times;
      say(`${minutes(walkMinutes)}, or ${minutes(stepFreeMinutes)} avoiding steps`);
    }

    const ways = div({
      display: 'flex',
      flex: 'none',
      height: mm(sizes.control),
      gap: mm(KIOSK.gap),
      'justify-content': 'space-between',
    });
    if (avoidSteps !== null) {
      const avoid = control(
        'avoid-steps',
        avoidSteps.action,
        { flex: 'none' },
        [`Avoid steps: ${avoidSteps.on ? 'on' : 'off'}`],
        avoidSteps.on ? 'showing' : 'plain',
      );
      avoid.setAttribute('aria-pressed', String(avoidSteps.on));
      ways.append(avoid);
    }
    ways.append(control('back', route.back, { flex: 'none', 'margin-left': 'auto' }, ['Back']));
    lines.push(ways);
    if (found === null) return lines;

    const levels = div({
      display: 'flex',
      flex: 'none',
      'flex-wrap': 'wrap',
      gap: mm(KIOSK.gap),
    });
    levels.dataset['kiosk'] = 'levels';
    const steps = div({ flex: '1', 'min-height': '0', overflow: 'hidden' });
    steps.dataset['kiosk'] = 'steps';
    lines.push(levels, steps, div({ flex: 'none' }, 'Done clears this route from the screen.'));
    return lines;
  }

  /** The most the first row takes, on Route with a name of two lines: the warning starts under it. */
  const titleHeight = ({ sizes }: KioskLayout): number =>
    Math.max(sizes.control, 2 * sizes.font * KIOSK_LINE);

  /**
   * The parts of Route that only measured text can settle, once its controls are on the page: the
   * level buttons, by name where the names fit in one row, and the steps, cut into pages.
   */
  function fitRoute(
    controls: HTMLElement,
    route: WayfindingKioskRouteView,
    layout: KioskLayout,
  ): void {
    const levels = controls.querySelector<HTMLElement>('[data-kiosk="levels"]');
    const steps = controls.querySelector<HTMLElement>('[data-kiosk="steps"]');
    const found = route.route;
    if (levels === null || steps === null || found === null) return;
    const { control: tall } = layout.sizes;

    const showing = Math.max(
      0,
      found.levels.findIndex((level) => level.showing),
    );
    const buttons = (short: boolean, from: number, to: number): void => {
      for (const el of levels.children) forgetControl(el);
      names = [];
      levels.replaceChildren(
        ...found.levels.slice(from, to).map((level, n) => {
          const name = mapText(short ? level.shortName : level.name);
          const el = control(
            `level-${String(from + n)}`,
            level.action,
            {
              flex: 'none',
              'min-width': mm(tall),
              'max-width': '100%',
              height: mm(tall),
              ...ONE_LINE,
            },
            [name],
            level.showing ? 'showing' : 'plain',
          );
          if (level.showing) el.append(' showing');
          fitted(name, el);
          el.setAttribute('aria-pressed', String(level.showing));
          return el;
        }),
      );
    };
    const rows = (): number =>
      Math.round((levels.offsetHeight / env.pxPerMm + KIOSK.gap) / (tall + KIOSK.gap));
    buttons(false, 0, found.levels.length);
    if (rows() > 1) buttons(true, 0, found.levels.length);
    // More than two rows of short names: the ones about the level that is showing. Never that
    // level alone: only a level's button changes the level, so the levels beside it must stay.
    for (let about = found.levels.length - 1; rows() > 2 && about > 0; about -= 1) {
      buttons(true, Math.max(0, showing - about), showing + about + 1);
    }

    const line = layout.sizes.font * KIOSK_LINE * env.pxPerMm;
    const all = found.steps.map((parts) => {
      const el = div({ 'overflow-wrap': 'anywhere' });
      el.append(
        ...parts.map((part) =>
          'own' in part
            ? document.createTextNode(part.own)
            : mapText(part, NAME_MAX, { 'font-weight': '700' }),
        ),
      );
      return el;
    });
    steps.replaceChildren(...all);
    const counts = all.map((el) => Math.max(1, Math.round(el.offsetHeight / line)));
    const cutUp = () =>
      stepPages(counts, { room: steps.clientHeight + 0.5, line, gap: KIOSK.gap * env.pxPerMm });
    let pages = cutUp();
    let page = 0;
    if (pages.length > 1) {
      const paging = pagingRow(null, '', null, tall);
      steps.before(paging);
      pages = cutUp();
      page = Math.min(found.stepsPage.page, pages.length - 1);
      const { previous, next } = found.stepsPage;
      paging.replaceWith(
        pagingRow(
          previous === null || page === 0
            ? null
            : control('steps-previous', previous, { flex: 'none' }, ['Previous steps']),
          '',
          next === null || page === pages.length - 1
            ? null
            : control('steps-next', next, { flex: 'none' }, ['More steps']),
          tall,
        ),
      );
    }
    steps.replaceChildren(
      ...(pages[page] ?? []).map(({ step, from, lines }, n) => {
        const window = div({
          height: px(lines * line),
          overflow: 'hidden',
          'margin-top': n === 0 ? '0' : mm(KIOSK.gap),
        });
        window.dataset['kiosk'] = 'step';
        const el = all[step];
        if (el !== undefined) {
          setStyles(el, { 'margin-top': px(-from * line) });
          window.append(el);
        }
        return window;
      }),
    );
  }

  const forgetControl = (el: Element): void => {
    actions.delete(el as HTMLElement);
    looks.delete(el as HTMLElement);
  };

  // ---- Both ----

  function doneControl(action: WayfindingKioskAction, height: number): HTMLElement {
    return control(
      'done',
      action,
      // Over the shade of the warning, which never covers it.
      { flex: 'none', height: mm(height), position: 'relative', 'z-index': '2' },
      ['Done'],
      'done',
    );
  }

  const place = (el: HTMLElement | SVGElement, rect: KioskRect): void =>
    setStyles(el, {
      position: 'absolute',
      left: mm(rect.x),
      top: mm(rect.y),
      width: mm(rect.w),
      height: mm(rect.h),
    });

  /** The map of `level`, with the line of a route on it. Kept while nothing about it changes. */
  function sessionMap(
    map: WayfindingScreenView,
    levelRef: string,
    line: WayfindingScreenRoute | null,
    to: string | null,
    rect: KioskRect,
    font: number,
  ): HTMLElement {
    const of = [map, levelRef, line, to];
    const at = JSON.stringify([rect, size]);
    const known = mapDrawn !== null && mapDrawn.of.every((part, n) => part === of[n]);
    if (mapDrawn !== null && known && mapDrawn.at === at) return mapDrawn.element;
    const level = map.levels.find((l) => same(l.ref, levelRef));
    if (level === undefined) throw new Error('no level');
    const box = div({ overflow: 'hidden' });
    place(box, rect);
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
    box.append(picture, fitted(title));
    // Measured in the drawing's own font: the names are on no page yet.
    const pen = document.createElement('canvas').getContext('2d');
    const { fontFamily } = getComputedStyle(root);
    const widthOf =
      pen &&
      ((text: string, px: number, bold: boolean): number => {
        pen.font = `${bold ? '800' : '600'} ${String(px)}px ${fontFamily}`;
        return pen.measureText(text).width;
      });
    const lines = drawMap(
      picture,
      map,
      level,
      line,
      {
        width: rect.w * env.pxPerMm,
        height: rect.h * env.pxPerMm,
        top: titleRoom(font) * env.pxPerMm,
        u: Math.min(size.width, size.height) / 100,
      },
      to,
      widthOf,
    );
    mapDrawn = { of, at, element: box, still: known ? [] : lines };
    return box;
  }

  function drawSession(session: WayfindingKioskFindView | WayfindingKioskRouteView): void {
    const layout = kioskLayout(kioskBox(size, env));
    // The player turns touch on only where a session fits; a box that shrank since ends it.
    if (layout === null) throw new Error('no room');
    const { controls: at, sizes, over } = layout;
    setStyles(layer, { 'font-size': mm(sizes.font) });
    layer.replaceChildren();
    if (layer.parentNode === null) root.append(layer);

    const band = div({ 'background-color': COLOURS.panel });
    const [width, height] = [size.width / env.pxPerMm, size.height / env.pxPerMm];
    place(
      band,
      over === null
        ? { x: 0, y: at.y, w: width, h: height - at.y }
        : { x: at.x, y: 0, w: at.w, h: height },
    );
    const controls = div({
      display: 'flex',
      'flex-direction': 'column',
      gap: mm(KIOSK.gap),
      padding: mm(KIOSK.edge),
      'box-sizing': 'border-box',
      color: COLOURS.panelInk,
    });
    controls.dataset['kiosk'] = 'controls';
    place(controls, at);
    controls.append(
      ...(session.screen === 'find'
        ? findControls(session, layout)
        : routeControls(session, layout)),
    );
    layer.append(band, controls);
    cutNames();
    if (session.screen === 'route') fitRoute(controls, session, layout);

    // The code, and the map in what it leaves.
    let mapRect = layout.map;
    const content = session.screen === 'route' ? session.code : session.map.code;
    if (content !== null) {
      const { picture, modules } = codePicture(content);
      const words = div(
        { 'font-weight': '700' },
        session.screen === 'route'
          ? 'Scan to take this route with you'
          : 'Scan for the way on your phone',
      );
      words.dataset['kiosk'] = 'code-words';
      setStyles(words, { position: 'absolute' });
      layer.append(words);
      const linesIn = (w: number): number => {
        words.style.setProperty('width', mm(w));
        return Math.round(words.offsetHeight / (sizes.font * KIOSK_LINE * env.pxPerMm));
      };
      const [wide, high] = extent(session.map);
      const sizeIn = ({ w, h }: KioskRect): number =>
        Math.min(w / wide, (h - titleRoom(sizes.font)) / high);
      const placed = placeCode(layout, modules, env.pxPerMm, linesIn, sizeIn);
      if (session.screen === 'route' || sizeIn(placed.map) >= FIND_CODE_ROOM * sizeIn(layout.map)) {
        mapRect = placed.map;
        place(picture, placed.square);
        // Whole pixels, so that the edges of its modules are sharp.
        for (const side of ['left', 'top'] as const) {
          const mms = side === 'left' ? placed.square.x : placed.square.y;
          picture.style.setProperty(side, px(Math.floor(mms * env.pxPerMm)));
        }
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
      } else {
        words.remove();
      }
    }

    const showing =
      session.screen === 'route'
        ? (session.route?.levels.find((level) => level.showing)?.ref ?? session.map.here.level)
        : session.map.here.level;
    const to = session.screen === 'route' ? session.to.ref : null;
    layer.prepend(sessionMap(session.map, showing, lineOf(session), to, mapRect, sizes.font));
    cutNames();
    // Once they are on the page: a line has no length before.
    if (mapDrawn !== null) {
      if (!env.reducedMotion) drawAlong(mapDrawn.still);
      mapDrawn.still = [];
    }

    if (session.warning !== null) drawWarning(session.warning, layout);
  }

  function drawWarning(
    warning: NonNullable<WayfindingKioskFindView['warning']>,
    layout: KioskLayout,
  ): void {
    // Nothing under the shade can be used, by a finger or by a key, but "Done".
    for (const [el, action] of actions) if (action?.kind !== 'done') actions.set(el, null);
    const { controls: at } = layout;
    const shade = div({
      position: 'absolute',
      inset: '0',
      'z-index': '1',
      'background-color': 'rgba(0, 0, 0, 0.6)',
    });
    const panel = div({
      display: 'flex',
      'flex-direction': 'column',
      gap: mm(KIOSK.edge),
      'z-index': '2',
      'box-sizing': 'border-box',
      padding: mm(2 * KIOSK.edge),
      'border-radius': mm(2),
      border: `${mm(1)} solid ${COLOURS.panelInk}`,
      'background-color': COLOURS.panel,
      color: COLOURS.panelInk,
    });
    panel.dataset['kiosk'] = 'warning';
    panel.setAttribute('role', 'alertdialog');
    panel.setAttribute('aria-label', 'Are you still there?');
    setStyles(panel, {
      position: 'absolute',
      left: mm(at.x + KIOSK.edge),
      top: mm(at.y + KIOSK.edge + titleHeight(layout) + KIOSK.gap),
      width: mm(at.w - 2 * KIOSK.edge),
    });
    seconds = div({}, secondsText(warning.secondsLeft));
    seconds.dataset['kiosk'] = 'seconds';
    const stay = control(
      'stay',
      warning.stay,
      { width: '100%', height: mm(Math.max(26, layout.sizes.control)) },
      ['I am still here'],
      'done',
    );
    panel.append(div({ 'font-weight': '800' }, 'Are you still there?'), seconds, stay);
    layer.append(shade, panel);
  }

  /** The resting view, and over it one control as large as the box: a touch anywhere opens Find. */
  function drawRest(open: WayfindingKioskAction): void {
    const usable = rest?.drawn === true && kioskLayout(kioskBox(size, env)) !== null;
    const invites = usable && env.touchPanel;
    const u = Math.min(size.width, size.height) / 100 / env.pxPerMm;
    const font = Math.max(kioskFont(env.pxPerMm), 4.5 * u);
    const strip = invites ? Math.max(KIOSK.control, 2 * font) : 0;
    restBox.style.setProperty('bottom', mm(strip));
    if (!usable) return;
    const el = control(
      'open',
      open,
      {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        padding: '0',
        display: 'flex',
        'align-items': 'flex-end',
      },
      [],
    );
    // No look of its own: what it covers is the resting view.
    looks.delete(el);
    setStyles(el, { 'background-color': 'transparent', border: 'none', 'border-radius': '0' });
    el.setAttribute('aria-label', 'Touch to find your way');
    if (invites) {
      const words = div(
        {
          width: '100%',
          height: mm(strip),
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'center',
          'font-size': mm(font),
          'font-weight': '800',
          'background-color': CONTROL.pressed,
          color: CONTROL.pressedInk,
        },
        'Touch to find your way',
      );
      words.dataset['kiosk'] = 'invitation';
      el.append(words);
    }
    root.append(el);
  }

  // ---- The screen as a whole ----

  /** Takes off everything but the resting view: no element, text or attribute of a session stays. */
  function clear(): void {
    touches.forget();
    actions.clear();
    looks.clear();
    seconds = null;
    names = [];
    layer.replaceChildren();
    root.replaceChildren(restBox);
  }

  function draw(): void {
    if (view === null) return;
    if (size.width === 0 || size.height === 0) {
      // A box with no size shows nothing, and nothing of a session waits in it for one.
      if (view.screen === 'rest') {
        mapDrawn = null;
        clear();
      }
      return;
    }
    const focused = document.activeElement;
    const focus =
      focused instanceof HTMLElement && root.contains(focused)
        ? focused.dataset['kiosk']
        : undefined;
    clear();
    // Never `visible`: that would show through a layer the player still holds hidden.
    if (view.screen === 'rest') restBox.style.removeProperty('visibility');
    else restBox.style.setProperty('visibility', 'hidden');
    if (view.screen === 'rest') {
      mapDrawn = null;
      drawRest(view.open);
    } else {
      drawSession(view);
    }
    // A keyboard's place is kept from one screen to the next, where the control is still there.
    if (focus === undefined) return;
    for (const el of actions.keys())
      if (el.dataset['kiosk'] === focus) el.focus({ preventScroll: true });
  }

  /**
   * One rule for every fault: the session is off the screen, and what was thrown is dropped. Told
   * once: whoever is told draws the resting view, and a fault in that would come straight back.
   */
  function fault(): void {
    view = null;
    key = '';
    mapDrawn = null;
    clear();
    restBox.style.removeProperty('visibility');
    if (disposed || telling) return;
    telling = true;
    try {
      onFault();
    } finally {
      telling = false;
    }
  }

  function measure(): boolean {
    const { clientWidth: width, clientHeight: height } = root;
    if (width === size.width && height === size.height) return false;
    size = { width, height };
    return true;
  }

  const touches = kioskTouches(root, {
    press(el) {
      const action = actions.get(el) ?? null;
      if (action !== null) onAction(action);
    },
    down(el) {
      // At rest a touch is the control's. Under the warning a touch on one of its two controls
      // must not close it first.
      const action = el === null ? null : (actions.get(el) ?? null);
      if (view === null || view.screen === 'rest') return;
      if (view.warning === null || action === null) onTouch();
    },
    look: (el, pressed) => {
      if ((actions.get(el) ?? null) !== null) paint(el, pressed);
    },
    fault,
  });
  root.addEventListener('focusin', ({ target }) => {
    if (target instanceof HTMLElement && target.matches(':focus-visible')) {
      setStyles(target, { outline: `${mm(1)} solid ${CONTROL.done}`, 'outline-offset': mm(0.6) });
    }
  });
  root.addEventListener('focusout', ({ target }) => {
    if (target instanceof HTMLElement) target.style.removeProperty('outline');
  });

  /** The resting view, drawn once and kept under a session, so that its directory goes on. */
  function start(map: WayfindingScreenView): void {
    const drawing = renderWayfinding({ ok: true, view: map }, { reducedMotion: env.reducedMotion });
    rest = drawing;
    restBox.append(drawing.element);
    const settle = (): void => {
      if (disposed) return;
      try {
        if (!drawing.drawn && view?.screen === 'rest') draw();
      } catch {
        fault();
      } finally {
        resolveReady();
      }
    };
    void drawing.ready.then(settle, settle);
    // After the resting view's own, so that this one sees whether that could be laid out.
    observer = new ResizeObserver(() => {
      if (disposed) return;
      try {
        if (measure() || !drawing.drawn) draw();
      } catch {
        fault();
      }
    });
    observer.observe(root);
  }

  return {
    element: root,
    ready,
    get drawn() {
      return rest?.drawn ?? false;
    },
    update(next) {
      if (disposed) return;
      const before = view;
      view = next;
      try {
        if (rest === null) start(next.map);
        const known = key;
        key = keyOf(next);
        const resized = measure();
        const alike =
          before !== null &&
          !resized &&
          known === key &&
          before.map === next.map &&
          lineOf(before) === lineOf(next);
        if (!alike) draw();
        else if (next.screen !== 'rest' && next.warning !== null && seconds !== null) {
          // A second has passed and nothing else: a finger that is down keeps its control.
          seconds.textContent = secondsText(next.warning.secondsLeft);
        }
      } catch {
        fault();
      }
    },
    dispose() {
      disposed = true;
      observer?.disconnect();
      touches.dispose();
      rest?.dispose();
      view = null;
      key = '';
      mapDrawn = null;
      clear();
    },
  };
}
