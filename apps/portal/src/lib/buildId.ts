/**
 * The build the portal is running, and how it learns that the server serves another (EAX-10,
 * adoption plan step 44a). The build writes an id into the page it serves, as
 * `<meta name="tinnox-build" content="…">` (vite.config.ts, `buildIdMeta`); the id is made from
 * the names of the build's files, which carry a hash of their content, so it changes with any
 * change to the portal and with nothing else. The running page keeps the id it was loaded with;
 * `hooks/useNewerBuild.ts` reads the page again now and then and compares. Pure, no DOM.
 *
 * Why the page and not the API: every response the API sends is strict, so a release that adds
 * a field breaks a tab opened before it. The same release changes the page the web server
 * serves, which is what a tab can look at without a new route or a changed response. A tab opened
 * before this notice existed cannot show it: the first release that carries it is the first
 * that can tell its tabs.
 */

/** The name of the `<meta>` element that carries the id. */
export const BUILD_META_NAME = 'tinnox-build';

const BUILD_ID = /^[0-9a-f]{12}$/;

/** cyrb53: a quick 53-bit hash. The id says "different", it protects nothing. */
function hash53(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * The id of a build: twelve hexadecimal digits from the names of its files, in any order. Source
 * maps are left out, since a deployment may strip them without the portal changing.
 */
export function buildIdOfFiles(fileNames: readonly string[]): string {
  const names = fileNames.filter((name) => !name.endsWith('.map')).sort();
  return hash53(names.join('\n')).toString(16).padStart(14, '0').slice(-12);
}

/** True for an id `buildIdOfFiles` could have made. */
export function isBuildId(value: string): boolean {
  return BUILD_ID.test(value);
}

const META_TAG = new RegExp(`<meta\\s+name="${BUILD_META_NAME}"\\s+content="([^"]*)"\\s*/?>`, 'i');

/**
 * The id a page of HTML carries, or null when it carries none or one that is not an id (a
 * proxy's error page, a sign-in page of a network, a development page).
 */
export function buildIdOfPage(html: string): string | null {
  const found = META_TAG.exec(html)?.[1];
  return found !== undefined && isBuildId(found) ? found : null;
}

/**
 * True when the server serves a build other than this one. An id says "different", not "newer"
 * (a release rolled back looks the same); a tab on an older build than the server's is the case
 * that matters, and a tab on a newer one is rare and harmless to reload. Unknown on either side
 * is never a difference.
 * A rollback shows the notice too: residual RES-61 in docs/security/controls.json.
 */
export function isDifferentBuild(own: string | null, served: string | null): boolean {
  return own !== null && served !== null && own !== served;
}
