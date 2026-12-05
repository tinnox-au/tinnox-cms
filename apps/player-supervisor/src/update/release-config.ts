// The release's own configuration (docs/linux-player-update-design.md, sections 2 and 9): what the
// supervisor needs that the launcher cannot hand it, because the launcher's environment for its
// child is frozen in the image. Today that is the file host's base URL, where the download finds
// releases and key sets. The release builder (scripts/player-release/) writes the file into the
// tree before the manifest, so it is listed, hashed and signed like every other file; the
// supervisor reads it beside its own main.js.
//
// The file is one line, exactly `{"fileBase":"<base>"}` and a line feed, with the base in the one
// form fileBaseOf gives. The reader takes those bytes and nothing else: the builder is its only
// writer, so any other form is damage. Imports nothing, so the builder and the supervisor both
// load it on its own.

/** The file's name, beside the supervisor's main.js. */
export const RELEASE_CONFIG_FILE = 'release-config.json';
/** Its path in a release tree. */
export const RELEASE_CONFIG_PATH = `supervisor/${RELEASE_CONFIG_FILE}`;

/** Far above one URL: the reader refuses anything longer before it looks. */
const MAX_BYTES = 4096;

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * The file host's base URL in its one form, or null: https, or http on loopback only (tests); an
 * origin and an optional path, with no query, fragment or user, and no trailing slash. The one
 * copy of the rule: the download applies it again to the base it is given, and the API origin's
 * scheme is held to it too (http.ts, originOf).
 */
export function fileBaseOf(value: string): string | null {
  if (value.includes('?') || value.includes('#')) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const scheme =
    url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
  if (!scheme || url.username !== '' || url.password !== '') return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** The bytes of the file for `base`, which must already be in fileBaseOf's form. */
export function releaseConfigBytes(base: string): Buffer | null {
  if (fileBaseOf(base) !== base) return null;
  const bytes = Buffer.from(`${JSON.stringify({ fileBase: base })}\n`, 'utf8');
  return bytes.length <= MAX_BYTES ? bytes : null;
}

/** The file host's base URL from the file's bytes, or null when they are not exactly the form. */
export function readReleaseConfig(bytes: Uint8Array): string | null {
  if (bytes.length > MAX_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const base: unknown = (value as Record<string, unknown>)['fileBase'];
  if (typeof base !== 'string') return null;
  // Written back, it must be the same bytes: no other field, key twice, space or escape.
  const again = releaseConfigBytes(base);
  return again !== null && Buffer.from(bytes).equals(again) ? base : null;
}
