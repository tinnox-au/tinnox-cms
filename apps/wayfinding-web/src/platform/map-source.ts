import { WAYFINDING_FILES, type WayfindingFile } from '@tinnox/contracts';
import { checkWayfindingImport, type WayfindingImportResult } from '@tinnox/domain';
import type { LoadProblem } from '../core/findings.ts';

// Where the page gets its map. Stage 1A only: three same-origin files next to the page.

/** A map file longer than this is refused before it is parsed (the checker's caps fit well inside). */
export const MAX_MAP_FILE_CHARS = 8_000_000;

export type MapLoad =
  | { readonly kind: 'checked'; readonly result: WayfindingImportResult }
  | { readonly kind: 'unreadable'; readonly problems: readonly LoadProblem[] };

/** What loadMap needs from fetch: one GET of a path relative to the page. */
export type FetchText = (path: string) => Promise<{ ok: boolean; status: number; text: string }>;

/**
 * GET with no cookie, no referrer, no cache and no redirect. The path is relative to the page,
 * so the request goes to the page's own origin (connect-src 'self').
 */
export const fetchSameOrigin: FetchText = async (path) => {
  const response = await fetch(path, {
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
  });
  return { ok: response.ok, status: response.status, text: await response.text() };
};

async function readFile(
  fetchText: FetchText,
  file: WayfindingFile,
): Promise<{ ok: true; value: unknown } | { ok: false; problem: LoadProblem }> {
  const name = `${file}.geojson`;
  let answer: Awaited<ReturnType<FetchText>>;
  try {
    answer = await fetchText(`map/${name}`);
  } catch {
    return {
      ok: false,
      problem: { file: name, message: 'could not be fetched (no network, or the server refused)' },
    };
  }
  if (!answer.ok) {
    return {
      ok: false,
      problem: { file: name, message: `could not be fetched (HTTP ${answer.status})` },
    };
  }
  if (answer.text.length > MAX_MAP_FILE_CHARS) {
    return {
      ok: false,
      problem: { file: name, message: 'is longer than 8 million characters, too large to check' },
    };
  }
  try {
    return { ok: true, value: JSON.parse(answer.text) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'not JSON';
    return {
      ok: false,
      problem: {
        file: name,
        message: `is not valid JSON (${reason}). Export it again as GeoJSON.`,
      },
    };
  }
}

/**
 * Fetches map/roads.geojson, map/places.geojson and map/areas.geojson and runs the import checker
 * on them, the same checker the portal and the API will run.
 *
 * Stage 1B replaces this function with one POST to the API carrying the link token from the QR
 * code; the rest of the page stays as it is.
 */
export async function loadMap(fetchText: FetchText = fetchSameOrigin): Promise<MapLoad> {
  const [roads, places, areas] = await Promise.all(
    WAYFINDING_FILES.map((file) => readFile(fetchText, file)),
  );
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
