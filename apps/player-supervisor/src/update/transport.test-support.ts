// The two ways the updater's requests leave (http.ts): this process's own fetch, or the image's
// fetcher (src/fetcher/, design section 15). A test file that sets `through.fetcher` and then
// imports another test file runs that whole file again with a real relay between the code under
// test and the fake hosts, so every case of the download holds on an image with a fetcher too.
import { startFetcher } from '../fetcher/fetcher.test-support.ts';
import { routeThroughFetcher } from './http.ts';

/** Set before the tests of a file are defined; read by routeFor. */
export const through = { fetcher: false };

/**
 * When `through.fetcher` is set: starts a fetcher for these two addresses and sends every request
 * through it. Returns what undoes it.
 */
export async function routeFor(host: {
  readonly apiOrigin: string;
  readonly fileBase: string;
}): Promise<() => Promise<void>> {
  if (!through.fetcher) return () => Promise.resolve();
  const fetcher = await startFetcher({ apiOrigin: host.apiOrigin, fileBase: host.fileBase });
  routeThroughFetcher(fetcher.socketPath);
  return async () => {
    routeThroughFetcher(null);
    await fetcher.close();
  };
}
