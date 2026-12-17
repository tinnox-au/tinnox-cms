import { WAYFINDING_FILES, WAYFINDING_V2_LIMITS, type WayfindingFile } from '@tinnox/contracts';
import type { LoadProblem } from '../core/findings.ts';
import type { SiteFiles } from '../core/site.ts';

// Where the page gets its map. Same-origin files next to the page, by fixed names only: one
// format 2 file (map/site.json), or, when the server has none, the three format 1 files.

/**
 * A map file larger than this is refused, and no more of it is read. The format's own limits
 * (WAYFINDING_LIMITS) put any file the checker can accept well under it: a map holds at most
 * 5,000 coordinates in its three files together, each about 30 bytes at the 7 decimals the
 * checker keeps and under 50 as QGIS writes one at full precision, so under 250 kB; and a file
 * holds at most 500 features, each a name of at most 120 characters (4 bytes a character at
 * most) and some 200 bytes of GeoJSON around it, so under 350 kB. The rest of the megabyte is
 * room for indentation.
 */
export const MAX_MAP_FILE_BYTES = 1_000_000;

/**
 * The format 2 file's own limit: the largest document the format allows (the limit holds the
 * normalised text as it is, so a file over it cannot be a map).
 */
export const MAX_SITE_FILE_BYTES = WAYFINDING_V2_LIMITS.maxDocumentBytes;

/** How long one map file may take, body included, before the page gives it up. */
export const MAP_FILE_DEADLINE_MS = 15_000;

/** What was read, not yet checked (src/core/site.ts checks it), or what could not be read. */
export type MapLoad =
  | { readonly kind: 'files'; readonly files: SiteFiles }
  | { readonly kind: 'unreadable'; readonly problems: readonly LoadProblem[] };

/**
 * The only addresses this module asks for: the format 2 file and the three format 1 files,
 * relative to the page, so each request goes to the page's own origin (connect-src 'self').
 */
const SITE_PATH = 'map/site.json';
const MAP_PATHS = {
  roads: 'map/roads.geojson',
  places: 'map/places.geojson',
  areas: 'map/areas.geojson',
} as const satisfies Record<WayfindingFile, string>;

/**
 * Stops a download that is no longer wanted: `source` is the body, or its reader once it has one
 * (a body that is being read can be stopped only through its reader). Failing to stop it changes
 * nothing here.
 */
async function discard(source: { cancel(): Promise<void> } | null): Promise<void> {
  try {
    await source?.cancel();
  } catch {
    return;
  }
}

/**
 * The body as text, or null when it is larger than `maxBytes`. A declared length over
 * the limit is refused before any of the body is read; the body is then read piece by piece and
 * given up at the piece that passes the limit, so no more than that is ever held. (The declared
 * length counts the bytes as sent, compressed or not; the pieces are counted as decoded.)
 */
async function readCapped(response: Response, maxBytes: number): Promise<string | null> {
  if (Number(response.headers.get('content-length') ?? '0') > maxBytes) {
    await discard(response.body);
    return null;
  }
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  let piece = await reader.read();
  while (!piece.done) {
    bytes += piece.value.byteLength;
    if (bytes > maxBytes) {
      await discard(reader);
      return null;
    }
    text += decoder.decode(piece.value, { stream: true });
    piece = await reader.read();
  }
  return text + decoder.decode();
}

/** The reason of an AbortSignal.timeout that has passed. */
function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'TimeoutError';
}

type Read =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly notFound: boolean; readonly problem: LoadProblem };

async function readFile(
  address: string,
  name: string,
  maxBytes: number,
  tooLarge: string,
  notJson: string,
): Promise<Read> {
  const problem = (message: string, notFound = false): Read => ({
    ok: false,
    notFound,
    problem: { file: name, message },
  });
  let text: string | null;
  try {
    // GET with no cookie, no referrer, no cache and no redirect. The deadline covers the body
    // too: once it has passed, the read of the body fails as the request would.
    const response = await fetch(address, {
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: AbortSignal.timeout(MAP_FILE_DEADLINE_MS),
    });
    if (!response.ok) {
      await discard(response.body);
      return problem(`could not be fetched (HTTP ${response.status})`, response.status === 404);
    }
    text = await readCapped(response, maxBytes);
  } catch (error) {
    return problem(
      isTimeout(error)
        ? `could not be fetched within ${MAP_FILE_DEADLINE_MS / 1000} seconds`
        : 'could not be fetched (no network, or the server refused)',
    );
  }
  if (text === null) return problem(tooLarge);
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    // A fixed sentence: the parser's own message quotes the text of the file.
    return problem(notJson);
  }
}

/**
 * Fetches map/site.json (a format 2 map, one file); when the server has none (404), the three
 * format 1 files map/roads.geojson, map/places.geojson and map/areas.geojson. It reads and
 * checks nothing: src/core/site.ts runs the checkers on what it returns, the same checkers the
 * portal and the API will run.
 *
 * A later stage replaces this function with one POST to the API carrying the link token; the
 * rest of the page stays as it is.
 */
export async function loadMap(): Promise<MapLoad> {
  const site = await readFile(
    SITE_PATH,
    'site.json',
    MAX_SITE_FILE_BYTES,
    `is larger than ${MAX_SITE_FILE_BYTES / (1024 * 1024)} MB, the most a map can be`,
    'is not valid JSON. Export it again.',
  );
  if (site.ok) return { kind: 'files', files: { kind: 'v2', document: site.value } };
  if (!site.notFound) return { kind: 'unreadable', problems: [site.problem] };
  const [roads, places, areas] = await Promise.all(
    WAYFINDING_FILES.map((file) =>
      readFile(
        MAP_PATHS[file],
        `${file}.geojson`,
        MAX_MAP_FILE_BYTES,
        'is larger than 1 MB, too large to be a map: a map has at most 500 features in a file and 5,000 coordinates in all',
        'is not valid JSON. Export it again as GeoJSON.',
      ),
    ),
  );
  const problems = [roads, places, areas].flatMap((read) =>
    read === undefined ? [] : read.ok ? [] : [read.problem],
  );
  if (roads?.ok !== true || places?.ok !== true || areas?.ok !== true) {
    return { kind: 'unreadable', problems };
  }
  return {
    kind: 'files',
    files: { kind: 'v1', roads: roads.value, places: places.value, areas: areas.value },
  };
}

/**
 * The address of a place's logo: by rule `map/logos/<ref>.svg` beside map/site.json, relative to
 * the page, so it is fetched from the page's own origin (img-src 'self'). The reference is a
 * reference of the map format, never an address; it is encoded all the same, so no character of
 * it can leave the folder or the origin.
 */
export function logoAddress(ref: string): string {
  return `map/logos/${encodeURIComponent(ref)}.svg`;
}
