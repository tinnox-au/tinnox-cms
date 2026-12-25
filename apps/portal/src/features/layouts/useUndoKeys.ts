import { useEffect, useEffectEvent } from 'react';

export interface UndoKeysOptions {
  /** Null when there is nothing to take back or to do again, or the page takes no edit now. */
  readonly undo: (() => void) | null;
  readonly redo: (() => void) | null;
  /** The control that had the focus went with the change. */
  readonly onFocusLost: () => void;
}

/** Fields keep the browser's own undo of their text; a select, a radio button or a checkbox has none. */
const FIELD =
  'input:not([type="radio"], [type="checkbox"]), textarea, [contenteditable]:not([contenteditable="false"])';

const OPEN_LAYER = 'dialog[open], [role="dialog"], [role="menu"]';

/**
 * Control or Command and Z undoes, with Shift it redoes, as Control and Y does, wherever the focus
 * is on the page but in a field. A menu or a dialog that is open, and anything that has already
 * taken the key, comes first. With nothing to do the key is left to the browser.
 */
export function useUndoKeys({ undo, redo, onFocusLost }: UndoKeysOptions): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey === event.metaKey) return;
    const key = event.key.toLowerCase();
    const run =
      key === 'z'
        ? event.shiftKey
          ? redo
          : undo
        : key === 'y' && event.ctrlKey && !event.shiftKey
          ? redo
          : null;
    if (run === null) return;
    if (event.target instanceof Element && event.target.closest(FIELD) !== null) return;
    if (document.querySelector(OPEN_LAYER) !== null) return;
    event.preventDefault();
    const held = document.activeElement;
    run();
    // After the change has rendered.
    window.requestAnimationFrame(() => {
      if (held?.isConnected === false) onFocusLost();
    });
  });
  useEffect(() => {
    // On the window, after every handler of the page.
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);
}
