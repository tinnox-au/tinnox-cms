import { setStyles } from './dom.ts';

// How a touch on the kiosk's drawing becomes one press of one control (CMS-118;
// docs/wayfinding-kiosk-design.md section 8.3, rules I1 to I7). Only the first finger counts. It
// presses the control it went down on when it lifts there, and nothing otherwise. No clock is
// read: a finger held too long is forgotten by a timer, and a lift that reaches the page before
// a late timer is judged by the two events' own times.

/** A finger down for longer presses nothing, and no longer keeps the next one from working. */
const HOLD_MS = 5000;

interface KioskTouchHandlers {
  /** A finished press of `control`. */
  press(control: HTMLElement): void;
  /** A finger went down, on a control or on none. */
  down(control: HTMLElement | null): void;
  /** Whether `control` is to look pressed. */
  look(control: HTMLElement, pressed: boolean): void;
  /** Something above threw: whatever it was, it is not passed on. */
  fault(): void;
}

interface KioskTouches {
  /** A finger is down that may still press something. */
  readonly down: boolean;
  /** The drawing has changed: the finger that is down presses nothing when it lifts. */
  forget(): void;
  dispose(): void;
}

export function kioskTouches(root: HTMLElement, handlers: KioskTouchHandlers): KioskTouches {
  let finger: { id: number; control: HTMLElement | null; over: boolean; at: number } | null = null;
  let hold: ReturnType<typeof setTimeout> | undefined;
  const listening = new AbortController();

  /** The control under a point of the window, if it is one of this drawing's. */
  const controlAt = ({ clientX, clientY }: MouseEvent): HTMLElement | null => {
    const control = document.elementFromPoint(clientX, clientY)?.closest('button') ?? null;
    return control !== null && root.contains(control) ? control : null;
  };
  const forget = (): void => {
    clearTimeout(hold);
    const control = finger?.control ?? null;
    finger = null;
    if (control !== null) handlers.look(control, false);
  };

  /** The one way in: a throw below ends here, and its text with it. */
  function on<K extends keyof HTMLElementEventMap>(
    type: K,
    listen: (event: HTMLElementEventMap[K]) => void,
    where: HTMLElement | Document = root,
  ): void {
    where.addEventListener(
      type,
      (event) => {
        try {
          listen(event as HTMLElementEventMap[K]);
        } catch {
          handlers.fault();
        }
      },
      { signal: listening.signal, passive: false },
    );
  }

  on('pointerdown', (event) => {
    // A finger that has been down too long is forgotten now, when its timer has yet to run.
    if (finger !== null && event.timeStamp - finger.at > HOLD_MS) forget();
    if (finger !== null || event.button !== 0) return;
    const control = controlAt(event);
    finger = { id: event.pointerId, control, over: true, at: event.timeStamp };
    hold = setTimeout(forget, HOLD_MS);
    if (control !== null) handlers.look(control, true);
    handlers.down(control);
  });
  // The rest of a finger's way is followed on the document: it may lift outside the box.
  const follow = <K extends 'pointermove' | 'pointerup' | 'pointercancel'>(
    type: K,
    listen: (event: PointerEvent, down: NonNullable<typeof finger>) => void,
  ): void =>
    on(
      type,
      (event) => {
        if (finger !== null && finger.id === event.pointerId) listen(event, finger);
      },
      document,
    );
  follow('pointermove', (event, down) => {
    if (down.control === null) return;
    const over = controlAt(event) === down.control;
    if (over !== down.over) handlers.look(down.control, over);
    down.over = over;
  });
  follow('pointerup', (event, { control, at }) => {
    forget();
    if (control === null || event.timeStamp - at > HOLD_MS) return;
    if (controlAt(event) === control) handlers.press(control);
  });
  follow('pointercancel', forget);
  // A keyboard's Enter or Space on a button (the browser player only: a device has no keys) is a
  // click with no count of clicks. A finger's or a mouse's click was a press already.
  on('click', (event) => {
    if (event.detail !== 0 || !(event.target instanceof Element)) return;
    const control = event.target.closest('button');
    if (control !== null) handlers.press(control);
  });
  on('keydown', (event) => {
    if (event.repeat) event.preventDefault();
  });

  // I1 and I6: the browser handles no touch itself. I2 to I5: no selection, menu, drag or zoom,
  // and nothing for the middle and side buttons of a mouse. The `mousedown` that a touch or a
  // mouse sends would also move the focus and start a selection.
  setStyles(root, {
    'touch-action': 'none',
    'overscroll-behavior': 'none',
    'user-select': 'none',
    '-webkit-user-select': 'none',
    '-webkit-tap-highlight-color': 'transparent',
  });
  const cancelled = ['selectstart', 'contextmenu', 'dragstart', 'wheel', 'auxclick'] as const;
  for (const type of [...cancelled, 'mousedown'] as const) on(type, (e) => e.preventDefault());
  on('mouseup', (event) => {
    if (event.button !== 0) event.preventDefault();
  });

  return {
    get down() {
      return finger !== null;
    },
    forget,
    dispose() {
      clearTimeout(hold);
      finger = null;
      listening.abort();
    },
  };
}
