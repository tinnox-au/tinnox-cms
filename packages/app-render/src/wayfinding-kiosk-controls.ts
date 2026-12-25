import type { WayfindingKioskAction, WayfindingKioskMapText } from '@tinnox/contracts';
import { graphemes } from './directory-layout.ts';
import { div, px, setStyles, type Styles } from './dom.ts';
import { KIOSK, KIOSK_LINE, type KioskRect } from './wayfinding-kiosk-layout.ts';
import { COLOURS, isolated, NAME_MAX } from './wayfinding-look.ts';

// What the screens of a touch session are made of (CMS-118; docs/wayfinding-kiosk-design.md
// sections 7 and 8.4): its controls, with the action each sends and how each looks, and its texts,
// cut to the boxes they are in. One for a drawing, emptied at every screen.

/** White or amber controls on the directory's dark blue; the pressed one is a blue of its own. */
export const CONTROL = {
  fill: '#ffffff',
  ink: '#111111',
  done: '#ffd24a',
  // The route's blue a little darker: white on it is 7 to 1.
  pressed: '#0950b5',
  pressedInk: '#ffffff',
} as const;

type Look = 'plain' | 'done' | 'off' | 'showing';

/** One line that ends where its box ends: `fitted` text is cut to it. */
export const ONE_LINE: Styles = { overflow: 'hidden', 'white-space': 'nowrap', 'min-width': '0' };

/** At most two lines, the same. */
export const TWO_LINES: Styles = {
  'max-height': `${String(2 * KIOSK_LINE)}em`,
  overflow: 'hidden',
  'overflow-wrap': 'anywhere',
  'min-width': '0',
};

export const NBSP = '\u00a0';

/** The first `max` of `letters`, each whole whatever it is made of, with an ellipsis when cut. */
const cutLetters = (letters: readonly string[], max: number): string =>
  letters.length <= max ? letters.join('') : `${letters.slice(0, max).join('')}…`;

export const span = (text: string, styles: Styles = {}): HTMLSpanElement => {
  const el = document.createElement('span');
  setStyles(el, styles);
  el.textContent = text;
  return el;
};
export const mapText = (
  text: WayfindingKioskMapText,
  max = NAME_MAX,
  styles: Styles = {},
): HTMLElement => isolated(span('', styles), cutLetters(graphemes(text.map), max));

export interface KioskControls {
  readonly pxPerMm: number;
  /** Millimetres of the panel, as CSS pixels. */
  readonly mm: (n: number) => string;
  readonly place: (el: HTMLElement | SVGElement, rect: KioskRect) => void;
  /** A control: `id` is ours, never text of the map. A null action draws one that is off. */
  readonly control: (
    id: string,
    action: WayfindingKioskAction | null,
    styles: Styles,
    children: (Node | string)[],
    look?: Look,
  ) => HTMLButtonElement;
  /** "Done", over the shade of the warning, which never covers it. */
  readonly done: (action: WayfindingKioskAction, height: number) => HTMLElement;
  /** `previous`, a word or two in the middle, and `next`, each in its own place. */
  readonly pagingRow: (
    previous: HTMLElement | null,
    middle: string,
    next: HTMLElement | null,
    height: number,
  ) => HTMLElement;
  /**
   * `el`, whose text `cutNames` cuts to what `box` shows of it once both are on the page; `short`
   * stands in its place first, where there is one.
   */
  readonly fitted: <E extends HTMLElement>(el: E, box?: HTMLElement, short?: string | null) => E;
  /** Cuts each name on the page to its box: the most of it that fits, and an ellipsis. */
  readonly cutNames: () => void;
  /** What a control sends now; null for one that is off, or for what is no control. */
  readonly actionOf: (el: HTMLElement) => WayfindingKioskAction | null;
  readonly paint: (el: HTMLElement, pressed: boolean) => void;
  /** The control keeps its action and has no look of its own any more. */
  readonly bare: (el: HTMLElement) => void;
  /** Nothing can be used any more, by a finger or by a key, but "Done". */
  readonly onlyDone: () => void;
  readonly focus: (id: string) => void;
  /** A control that leaves the page, and the names in it. */
  readonly forget: (el: Element) => void;
  readonly clear: () => void;
}

export function kioskControls(pxPerMm: number): KioskControls {
  /** The controls on the screen and what each sends; null for one that cannot be used now. */
  const actions = new Map<HTMLElement, WayfindingKioskAction | null>();
  const looks = new Map<HTMLElement, Look>();
  /** Names that may be longer than their boxes, until they are cut to them. */
  let names: { el: HTMLElement; box: HTMLElement; text: string; short: string | null }[] = [];

  const mm = (n: number): string => px(n * pxPerMm);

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

  return {
    pxPerMm,
    mm,
    place: (el, rect) => {
      setStyles(el, {
        position: 'absolute',
        left: mm(rect.x),
        top: mm(rect.y),
        width: mm(rect.w),
        height: mm(rect.h),
      });
    },
    control,
    done: (action, height) =>
      control(
        'done',
        action,
        { flex: 'none', height: mm(height), position: 'relative', 'z-index': '2' },
        ['Done'],
        'done',
      ),
    pagingRow: (previous, middle, next, height) => {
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
    },
    fitted: (el, box = el, short = null) => {
      names.push({ el, box, text: el.textContent, short });
      return el;
    },
    cutNames: () => {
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
    },
    actionOf: (el) => actions.get(el) ?? null,
    paint,
    bare: (el) => {
      looks.delete(el);
    },
    onlyDone: () => {
      for (const [el, action] of actions) if (action?.kind !== 'done') actions.set(el, null);
    },
    focus: (id) => {
      for (const el of actions.keys())
        if (el.dataset['kiosk'] === id) el.focus({ preventScroll: true });
    },
    forget: (el) => {
      actions.delete(el as HTMLElement);
      looks.delete(el as HTMLElement);
      names = names.filter((name) => !el.contains(name.el));
    },
    clear: () => {
      actions.clear();
      looks.clear();
      names = [];
    },
  };
}
