import { buildIdOfPage } from '../lib/buildId.ts';
import { WORKER_POLICY } from '../lib/workerPolicy.ts';
import type { FetchLike } from './client.ts';

// The build id is read from the page, with no API header for it: residual RES-96 in
// docs/security/controls.json.
/** The page every address of the portal answers with, which carries the build id. */
const PORTAL_PAGE = '/';

/** How much of the page is read: the id is in the head, which is a few kilobytes at most. */
const MAX_PAGE_CHARS = 256 * 1024;

/**
 * The browser's fetch for the two reads of the build's own files here (lint, eslint.config.js TRANSPORT_FILES). Not
 * the API client's: they are no API route, carry no CSRF token and no member, and a failure
 * here must not count as an API failure. Kept in this module and not exported (SEC-2), so no
 * other module reaches the network through it.
 */
const fetchPage: FetchLike = (input, init) => fetch(input, init);

/**
 * The build id of the page the server serves now, or null when it serves none (a development
 * server, a proxy's error page, an answer that is not a page). Reads the page itself, not the
 * API: it needs no route, and it asks the same server that holds the files a reload would load.
 * A failed read throws as `network_error` would not: the caller (useNewerBuild) treats a
 * failure as "no news" and asks again later.
 */
export async function loadServedBuildId(
  signal: AbortSignal,
  fetcher: FetchLike = fetchPage,
): Promise<string | null> {
  const response = await fetcher(PORTAL_PAGE, {
    method: 'GET',
    headers: { accept: 'text/html' },
    credentials: 'omit',
    // The page is the thing that must not come from a cache: that is how a release shows.
    cache: 'no-store',
    signal,
  });
  if (!response.ok) return null;
  const html = (await response.text()).slice(0, MAX_PAGE_CHARS);
  return buildIdOfPage(html);
}

/**
 * Whether the file of a worker is sent with the workers' policy. The browser gives a worker the
 * policy of its own file and none without one, so the page asks before it starts any. No answer
 * within five seconds is a no.
 */
export async function servedWithWorkerPolicy(
  workerUrl: string,
  fetcher: FetchLike = fetchPage,
): Promise<boolean> {
  const late = new AbortController();
  const timer = setTimeout(() => {
    late.abort();
  }, 5_000);
  try {
    const { ok, headers } = await fetcher(workerUrl, {
      method: 'HEAD',
      credentials: 'omit',
      signal: late.signal,
    });
    return ok && headers.get('content-security-policy') === WORKER_POLICY;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
