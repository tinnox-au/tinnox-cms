import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/** How long the click of the press that closed a menu, and a quick second one, can take. */
const AFTER_MENU_MS = 1_000;

/**
 * `value` as it was when a row menu opened, until a second after the last open menu closed, or
 * `release()` once none is open. Anything else that moved the rows would put another item of the
 * open menu under a resting pointer. The time after closing covers the press that closes the menu
 * (it closes on pointerdown) and a quick second one. It is a time and not "the next answer", as in
 * useHeldRows: where a list is read only while something is processed, that comes at once or never.
 */
export function useMenuHold<T>(value: T) {
  const [held, setHeld] = useState<{ readonly value: T } | null>(null);
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  }, [value]);

  // Two menus can be open at once (useHeldRows says how).
  const openMenus = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  const release = useCallback(() => {
    if (openMenus.current === 0) setHeld(null);
  }, []);

  const onMenuOpenChange = useCallback(
    (open: boolean) => {
      window.clearTimeout(timer.current);
      openMenus.current += open ? 1 : -1;
      if (open) {
        const now = { value: latest.current };
        setHeld((current) => current ?? now);
      } else {
        timer.current = window.setTimeout(release, AFTER_MENU_MS);
      }
    },
    [release],
  );

  return { shown: held === null ? value : held.value, onMenuOpenChange, release };
}
