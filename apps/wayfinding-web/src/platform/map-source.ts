import { WAYFINDING_FILES, type WayfindingFile } from '@tinnox/contracts';
import { checkWayfindingImport, type WayfindingImportResult } from '@tinnox/domain';
import type { LoadProblem } from '../core/findings.ts';

// Where the page gets its map. Stage 1A only: three same-origin files next to the page.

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

/** How long one map file may take, body included, before the page gives it up. */
export const MAP_FILE_DEADLINE_MS = 15_000;

export type MapLoad =
  | { readonly kind: 'checked'; readonly result: WayfindingImportResult }
  | { readonly kind: 'unreadable'; readonly problems: readonly LoadProblem[] };

/**
 * The only addresses this module asks for: the three map files, relative to the page, so each
 * request goes to the page's own origin (connect-src 'self').
 */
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
 * The body as text, or null when it is larger than MAX_MAP_FILE_BYTES. A declared length over
 * the limit is refused before any of the body is read; the body is then read piece by piece and
 * given up at the piece that passes the limit, so no more than that is ever held. (The declared
 * length counts the bytes as sent, compressed or not; the pieces are counted as decoded.)
 */
async function readCapped(response: Response): Promise<string | null> {
  if (Number(response.headers.get('content-length') ?? '0') > MAX_MAP_FILE_BYTES) {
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
    if (bytes > MAX_MAP_FILE_BYTES) {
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

async function readFile(
  file: WayfindingFile,
): Promise<{ ok: true; value: unknown } | { ok: false; problem: LoadProblem }> {
  const name = `${file}.geojson`;
  const problem = (message: string) => ({ ok: false as const, problem: { file: name, message } });
  let text: string | null;
  try {
    // GET with no cookie, no referrer, no cache and no redirect. The deadline covers the body
    // too: once it has passed, the read of the body fails as the request would.
    const response = await fetch(MAP_PATHS[file], {
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: AbortSignal.timeout(MAP_FILE_DEADLINE_MS),
    });
    if (!response.ok) {
      await discard(response.body);
      return problem(`could not be fetched (HTTP ${response.status})`);
    }
    text = await readCapped(response);
  } catch (error) {
    return problem(
      isTimeout(error)
        ? `could not be fetched within ${MAP_FILE_DEADLINE_MS / 1000} seconds`
        : 'could not be fetched (no network, or the server refused)',
    );
  }
  if (text === null) {
    return problem(
      'is larger than 1 MB, too large to be a map: a map has at most 500 features in a file and 5,000 coordinates in all',
    );
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    // A fixed sentence: the parser's own message quotes the text of the file.
    return problem('is not valid JSON. Export it again as GeoJSON.');
  }
}

/**
 * Fetches map/roads.geojson, map/places.geojson and map/areas.geojson and runs the import checker
 * on them, the same checker the portal and the API will run.
 *
 * Stage 1B replaces this function with one POST to the API carrying the link token from the QR
 * code; the rest of the page stays as it is.
 */
export async function loadMap(): Promise<MapLoad> {
  const [roads, places, areas] = await Promise.all(WAYFINDING_FILES.map((file) => readFile(file)));
  const problems = [roads, places, areas].flatMap((read) =>
    read === undefined ? [] : read.ok ? [] : [read.problem],
  );
  if (roads?.ok !== true || places?.ok !== true || areas?.ok !== true) {
    return { kind: 'unreadable', problems };
  }
  return {
    kind: 'checked',
    result: checkWayfindingImport({ roads: roads.value, places: places.value, areas: areas.value }),
  };
}
