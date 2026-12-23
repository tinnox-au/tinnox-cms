// The input rules I1 to I6 for the whole page (CMS-118; docs/wayfinding-kiosk-design.md, section
// 8.3): nothing a finger or a mouse does pans, zooms, selects, drags, opens a menu or goes back.
// They only take gestures away. A device holds them from its first script (index.ts), and their
// styles from its page (`class` on <html>, build/shell-plugin.mjs); a browser
// tab holds them while a map that takes touches is in the page.
//
// The styles are `.input-held` in styles.css. A `mousedown` of the main button is left alone here:
// the pairing and unregistered screens have a button of their own.

const CANCELLED = ['selectstart', 'contextmenu', 'dragstart', 'wheel', 'auxclick'] as const;
const MOUSE = ['mousedown', 'mouseup'] as const;

let holders = 0;

const cancel = (event: Event): void => {
  event.preventDefault();
};
/** The middle and side buttons: scroll, paste, back and forward. */
const cancelOther = (event: MouseEvent): void => {
  if (event.button !== 0) event.preventDefault();
};

/** Holds the rules until the returned call, and while anyone else holds them. */
export function holdInput(): () => void {
  const root = document.documentElement;
  const capture = { capture: true, passive: false } as const;
  holders += 1;
  if (holders === 1) {
    root.classList.add('input-held');
    for (const type of CANCELLED) addEventListener(type, cancel, capture);
    for (const type of MOUSE) addEventListener(type, cancelOther, capture);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders -= 1;
    if (holders > 0) return;
    root.classList.remove('input-held');
    for (const type of CANCELLED) removeEventListener(type, cancel, capture);
    for (const type of MOUSE) removeEventListener(type, cancelOther, capture);
  };
}
