// UTX-05 (adoption plan step 42a): the one module of the portal that writes the address bar.
// The router keeps its own copy of the location (`router.state.location`), so a hand-written
// `history.replaceState` leaves the router, the Back button and the leave guard disagreeing with
// what the address bar shows. A one-time marker (`?state=signed_out`, `?authError=…`, the token
// in the fragment of a confirmation link) is read and removed here, through the router once App.tsx
// has bound it, and by `history.replaceState` only while no router exists. tinnox/no-raw-address
// (scripts/eslint-rules/no-raw-address.ts) refuses the same calls in every other portal file.
//
// Removing a marker is a replace of the same path, so it adds no history entry and Back does not
// bring the marker back; it changes the query or the fragment only, which DraftLeaveGuard does not
// count as leaving, so a page with unsaved changes is not asked a question by it.

/** What this module needs of the router: `Router.navigate` of react-router, as App.tsx has it. */
export interface MarkerRouter {
  navigate(to: string, options: { replace: boolean; preventScrollReset: boolean }): Promise<void>;
}

let router: MarkerRouter | null = null;
/**
 * The address a navigation of the router has not reached yet. The router writes the address bar
 * when its navigation completes, not when it starts, so a second marker consumed in the same task
 * (the session load takes two) must build on this, not on the address bar, or its navigation would
 * put the first marker back.
 */
let pending: URL | null = null;

/**
 * Binds the router that removes markers from now on. App.tsx calls it once, with the router it
 * gives to RouterProvider; `null` unbinds it (tests).
 */
export function bindMarkerRouter(next: MarkerRouter | null): void {
  router = next;
  pending = null;
}

function currentAddress(): URL {
  return new URL((pending ?? new URL(window.location.href)).href);
}

/** Replaces the current history entry with `next`, through the router when one is bound. */
function replaceAddress(next: URL): void {
  if (router === null) {
    // Before the router exists: keep the state a router wrote into the entry, if one did.
    window.history.replaceState(window.history.state, '', next);
    return;
  }
  pending = next;
  const settled = () => {
    if (pending === next) pending = null;
  };
  void router
    .navigate(`${next.pathname}${next.search}${next.hash}`, {
      replace: true,
      preventScrollReset: true,
    })
    .then(settled, settled);
}

/**
 * Reads the query parameter `name` from the address and removes it, keeping the path, the other
 * parameters and the fragment. Returns its value, or null when it is not there. With `expected`,
 * only a parameter of exactly that value is read and removed; any other value is left alone (the
 * `state` of the sign-in callback is not the portal's to take).
 */
export function consumeUrlMarker(name: string, expected?: string): string | null {
  const address = currentAddress();
  const value = address.searchParams.get(name);
  if (value === null || (expected !== undefined && value !== expected)) return null;
  address.searchParams.delete(name);
  replaceAddress(address);
  return value;
}

/**
 * Reads the fragment of the address (without the `#`) and removes it, keeping the path and the
 * query. A fragment never reaches a server log, which is why a confirmation link carries its token
 * there. Returns '' when there is none.
 */
export function consumeUrlFragment(): string {
  const address = currentAddress();
  const value = address.hash.slice(1);
  if (address.hash === '') return '';
  address.hash = '';
  replaceAddress(address);
  return value;
}

/**
 * Leaves the portal for `url`, a full page load (after sign-out, to the identity provider's end
 * of session), and returns true. The router is not involved: nothing of the portal is left to keep
 * consistent. Follows only an absolute http or https address and otherwise stays and returns
 * false (SEC-4): lint sends every author who would write to the location here, so the check is
 * here and not at a caller. A javascript: or data: address would run code or show a page in the
 * portal's place, and a relative or scheme-relative one is no address the API sends.
 */
export function leaveTo(url: string): boolean {
  let target: URL;
  try {
    // No base: a relative or scheme-relative address does not parse.
    target = new URL(url);
  } catch {
    return false;
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return false;
  window.location.assign(target.href);
  return true;
}
