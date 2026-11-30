/**
 * The service worker's answer to a navigation (FCX-01, adoption plan step 43). It prefers the
 * network so a new build is picked up, and falls back to the cached shell when the server is
 * unreachable, slow or failing.
 *
 * The page is read whole inside the deadline before it is passed on: fetchWithDeadline's deadline
 * covers the body, so passing the answer on at its headers would hand the page a document that
 * breaks off at the deadline (perhaps before its script tag) when the body stalls. Read first, a
 * stalled or failed body falls back to the cached shell like any other failure. index.html is
 * about 1 KB, so holding it whole costs nothing.
 *
 * Imported by sw.ts only, so the build inlines it into the one self-contained sw.js
 * (build/shell-plugin.mjs refuses a worker bundle that imports anything).
 */
import { fetchWithDeadline, type Send } from './deadline.ts';

/** A navigation's deadline: past it the cached shell is served. */
export const NAVIGATION_TIMEOUT_MS = 4_000;

export async function answerNavigation(
  request: Request,
  cachedShell: () => Promise<Response | undefined>,
  send?: Send,
): Promise<Response> {
  // Offline or timed out before the headers is a network error, which is not ok.
  const response = await fetchWithDeadline(request, NAVIGATION_TIMEOUT_MS, send);
  if (response.ok) {
    try {
      const body = await response.arrayBuffer();
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    } catch {
      // The body stalled past the deadline or broke off: serve the cached shell instead.
    }
  }
  const cached = await cachedShell();
  if (cached !== undefined) return cached;
  return new Response('The player is offline and its files are not cached yet.', {
    status: 503,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
