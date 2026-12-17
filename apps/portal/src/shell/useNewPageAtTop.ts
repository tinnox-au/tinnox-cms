import { useEffect, useRef } from 'react';
import { NavigationType, useLocation, useNavigationType } from 'react-router-dom';

/**
 * Starts a new page at its top: after a navigation, the window scrolls to the top, except
 *
 * - Back and Forward, which keep the position the browser restores;
 * - a replace on the same path, which is the page writing its own state into the address (a
 *   tab, a filter, a one-time marker it removes) or a link to the address already shown: the
 *   page stays where it is.
 *
 * Decided once per navigation, by that navigation alone: what the one before it was changes
 * nothing.
 */
export function useNewPageAtTop(): void {
  const { key, pathname } = useLocation();
  const navigationType = useNavigationType();
  // The location shown at mount counts as handled: a first render keeps the browser's position.
  const handled = useRef({ key, pathname });

  useEffect(() => {
    const previous = handled.current;
    if (previous.key === key) return;
    handled.current = { key, pathname };
    if (navigationType === NavigationType.Pop) return;
    if (navigationType === NavigationType.Replace && previous.pathname === pathname) return;
    window.scrollTo(0, 0);
  }, [key, pathname, navigationType]);
}
