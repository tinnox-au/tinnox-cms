// What a component test of a one-time URL marker needs (UTX-05, adoption plan step 42a): the test
// page put at an address with the marker as a new history entry (as following a link does), the
// address a reload would load, and a walk Back and Forward that shows whether the marker was
// removed by replacing the entry or left a trace in the history. Test files may write the address
// themselves; portal source may not (tinnox/no-raw-address).
import type { ReactElement } from 'react';
import { createBrowserRouter } from 'react-router-dom';
import { bindMarkerRouter } from './urlMarker.ts';

/** The address of the test page as a reload would load it. */
export function addressNow(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

/** The path of the test page with `rest` (a query, a fragment, or both) after it. */
export function atPage(rest: string): string {
  return `${window.location.pathname}${rest}`;
}

export interface Arrival {
  /** The address the test page had before the link was followed: where Back must lead. */
  readonly before: string;
  /** The number of history entries once the link was followed. */
  readonly entries: number;
}

/** Follows a link to `marked`: a new entry, so Back has somewhere to go. */
export function arriveAt(marked: string): Arrival {
  const before = addressNow();
  window.history.pushState(null, '', marked);
  return { before, entries: window.history.length };
}

/** Puts the test page back at `address` without adding an entry. */
export function restoreAddress(address: string): void {
  window.history.replaceState(window.history.state, '', address);
}

function traverse(go: () => void): Promise<string> {
  return new Promise((resolve) => {
    window.addEventListener('popstate', () => resolve(addressNow()), { once: true });
    go();
  });
}

/**
 * Presses Back, then Forward. A marker removed by replacing its entry leaves the page's own
 * entries as they were: Back reaches the address from before the link and Forward the address
 * without the marker. A marker removed by a push, or not removed from the entry, shows in one of
 * the two.
 */
export async function walkBackAndForward(): Promise<{ back: string; forward: string }> {
  const back = await traverse(() => {
    window.history.back();
  });
  const forward = await traverse(() => {
    window.history.forward();
  });
  return { back, forward };
}

/**
 * A router on the test page's own history, bound to remove markers as App.tsx binds its router.
 * The one route matches every path and renders `element`, so the router's location is the test
 * page's. `stop` unbinds and disposes it.
 */
export function bindTestRouter(element: ReactElement | null = null): {
  readonly router: ReturnType<typeof createBrowserRouter>;
  readonly stop: () => void;
} {
  const router = createBrowserRouter([{ path: '*', element }]);
  bindMarkerRouter(router);
  return {
    router,
    stop: () => {
      bindMarkerRouter(null);
      router.dispose();
    },
  };
}
