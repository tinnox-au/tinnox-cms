import {
  type WayfindingKioskAction,
  type WayfindingKioskEnv,
  type WayfindingKioskFindView,
  type WayfindingKioskRouteView,
  type WayfindingKioskView,
  type WayfindingPathsNotice,
  type WayfindingScreenRoute,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import { div, setStyles } from './dom.ts';
import { FONT } from './render.ts';
import { CONTROL, kioskControls, NBSP } from './wayfinding-kiosk-controls.ts';
import { findControls } from './wayfinding-kiosk-find.ts';
import {
  KIOSK,
  kioskFont,
  KIOSK_LINE,
  kioskBox,
  kioskLayout,
  type KioskLayout,
} from './wayfinding-kiosk-layout.ts';
import { drawCode, kioskMap } from './wayfinding-kiosk-map.ts';
import { fitRoute, routeControls, titleHeight, type StepsCuts } from './wayfinding-kiosk-route.ts';
import { kioskTouches } from './wayfinding-kiosk-touch.ts';
import { COLOURS } from './wayfinding-look.ts';
import { renderWayfinding, type WayfindingAppView } from './wayfinding.ts';

// What a touch kiosk draws (CMS-118; docs/wayfinding-kiosk-design.md sections 3, 7, 8.4, 8.6 and
// 11.2): the resting screen of phase 3 with its invitation, Find, Route, and "Are you still
// there?" over either. It is given plain views and draws them, and a finished touch on a control
// hands back that control's own action, the value the view gave. It holds nothing of a visitor
// but what is on the screen, reads no clock and knows no engine.
//
// Every control is a `button`, and nothing else on the page can be used. Text of the map (`{ map }`
// in the view) reaches the page as the resting screen writes it: through `isolated`, as text, in
// an element of its own.
//
// Here is the drawing as a whole: what is on the screen, when it is drawn again and what is left
// after it. Its parts: Find (wayfinding-kiosk-find.ts) and Route (wayfinding-kiosk-route.ts), the
// map and the code (wayfinding-kiosk-map.ts), what they are all made of
// (wayfinding-kiosk-controls.ts), the figures (wayfinding-kiosk-layout.ts) and the touches
// (wayfinding-kiosk-touch.ts).

export interface WayfindingKioskDrawing {
  readonly element: HTMLElement;
  /** Settled when the resting view is drawn, or is known not to be: after the first `update`. */
  readonly ready: Promise<void>;
  /** False when the resting view could not be drawn and the plain state stands in for it. */
  readonly drawn: boolean;
  /** A finger is down on the drawing, and has not been for so long that it is forgotten. */
  readonly touched: boolean;
  /**
   * Draws `view`, and what the screen says of closed paths: on the resting view and on a route,
   * not on Find, which shows no way. Never throws: a fault takes the session off the screen and
   * calls `onFault`.
   */
  update(view: WayfindingKioskView, notice?: WayfindingPathsNotice | null): void;
  dispose(): void;
}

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

  const ui = kioskControls(env.pxPerMm);
  const { mm, place, control } = ui;
  const sessionMap = kioskMap(root, ui, env.reducedMotion);
  const cuts: StepsCuts = new WeakMap();
  let view: WayfindingKioskView | null = null;
  let paths: WayfindingPathsNotice | null = null;
  let key = '';
  let size = { width: 0, height: 0 };
  let seconds: HTMLElement | null = null;
  let rest: WayfindingAppView | null = null;
  let observer: ResizeObserver | null = null;
  let telling = false;
  let disposed = false;
  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => (resolveReady = resolve));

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
        ? findControls(ui, session, layout)
        : routeControls(ui, session, layout, paths)),
    );
    layer.append(band, controls);
    ui.cutNames();
    if (session.screen === 'route') fitRoute(ui, controls, session, layout, paths, cuts);

    // The code, and the map in what it leaves.
    const { map } = session;
    const [content, words, always] =
      session.screen === 'route'
        ? [session.code, 'Scan to take this route with you', true]
        : [map.code, 'Scan for the way on your phone', false];
    const room =
      content === null ? layout.map : drawCode(ui, layer, { content, words, always }, map, layout);
    const found = session.screen === 'route' ? session.route : null;
    const shown = {
      map,
      level: found?.levels.find((level) => level.showing)?.ref ?? map.here.level,
      line: lineOf(session),
      to: session.screen === 'route' ? session.to.ref : null,
    };
    layer.prepend(sessionMap.draw(shown, room, size, sizes.font));
    ui.cutNames();
    sessionMap.travel();

    if (session.warning !== null) drawWarning(session.warning, layout);
  }

  function drawWarning(
    warning: NonNullable<WayfindingKioskFindView['warning']>,
    layout: KioskLayout,
  ): void {
    // Nothing under the shade can be used, by a finger or by a key, but "Done".
    ui.onlyDone();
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
    ui.bare(el);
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

  /** Takes off everything but the resting view: no element, text or attribute of a session stays. */
  function clear(): void {
    touches.forget();
    ui.clear();
    seconds = null;
    layer.replaceChildren();
    root.replaceChildren(restBox);
  }

  function draw(): void {
    if (view === null) return;
    if (size.width === 0 || size.height === 0) {
      // A box with no size shows nothing, and nothing of a session waits in it for one.
      if (view.screen === 'rest') {
        sessionMap.forget();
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
      sessionMap.forget();
      drawRest(view.open);
    } else {
      drawSession(view);
    }
    // A keyboard's place is kept from one screen to the next, where the control is still there.
    if (focus !== undefined) ui.focus(focus);
  }

  /**
   * One rule for every fault: the session is off the screen, and what was thrown is dropped. Told
   * once: whoever is told draws the resting view, and a fault in that would come straight back.
   */
  function fault(): void {
    view = null;
    key = '';
    sessionMap.forget();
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
      const action = ui.actionOf(el);
      if (action !== null) onAction(action);
    },
    down(el) {
      // At rest a touch is the control's. Under the warning a touch on one of its two controls
      // must not close it first.
      const action = el === null ? null : ui.actionOf(el);
      if (view === null || view.screen === 'rest') return;
      if (view.warning === null || action === null) onTouch();
    },
    look: (el, pressed) => {
      if (ui.actionOf(el) !== null) ui.paint(el, pressed);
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
  function start(map: WayfindingScreenView): WayfindingAppView {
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
    return drawing;
  }

  return {
    element: root,
    ready,
    get drawn() {
      return rest?.drawn ?? false;
    },
    get touched() {
      return touches.down;
    },
    update(next, notice = null) {
      if (disposed) return;
      const before = view;
      view = next;
      paths = notice;
      try {
        const resting = rest ?? start(next.map);
        // Another directory takes the place of the old one in the resting view, under a finger too:
        // the control over it stays. Under a session it waits for the end of that.
        if (next.screen === 'rest') resting.update(next.map, notice);
        const known = key;
        key = keyOf(next) + (next.screen === 'route' ? String(notice) : '');
        const resized = measure();
        const alike =
          before !== null &&
          !resized &&
          known === key &&
          (next.screen === 'rest' ? resting.drawn : before.map === next.map) &&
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
      sessionMap.forget();
      clear();
    },
  };
}
