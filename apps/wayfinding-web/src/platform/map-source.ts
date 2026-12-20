import {
  MAP_OPEN_PATH,
  WAYFINDING_CLOSURE_MAX_REFS,
  WAYFINDING_FILES,
  WAYFINDING_OPEN_MAX_CLOSURES,
  WAYFINDING_PUBLIC_TITLE_MAX_LENGTH,
  WAYFINDING_V2_LIMITS,
  WayfindingOpenResponseSchema,
  type WayfindingFile,
  type WayfindingRef,
} from '@tinnox/contracts';
import type { ClosureWindow } from '../core/closures.ts';
import type { LoadProblem } from '../core/findings.ts';
import type { SiteFiles } from '../core/site.ts';

// Where the page gets its map, and the only two ways it talks to its own origin:
// - through a link (openMap): one POST of the token to /map/v1/open, which is how a visitor's
//   page gets a map (plan 6.3 and 6.4);
// - from same-origin files next to the page, by fixed names only (loadMap): one format 2 file
//   (map/site.json), or, when the server has none, the three format 1 files. The development
//   and preview servers serve them (README.md); a deployed host has none.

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
  | {
      readonly kind: 'unreadable';
      readonly problems: readonly LoadProblem[];
      /** True when the server has no map file at all: every file asked for answered 404. */
      readonly absent?: true;
    };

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
    // A host that answers an address it has no file for with its own page (a single-page host)
    // has no such file: say so, so a visitor never reads "not valid JSON" about a web page.
    if (response.headers.get('content-type')?.toLowerCase().startsWith('text/html') === true) {
      await discard(response.body);
      return problem('is not there (the server answered with a web page)', true);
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
 * This is the development and preview mode (README.md): a visitor's page opens a link instead
 * (`openMap`), and never reads files.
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
    const absent = [roads, places, areas].every((read) => read?.ok === false && read.notFound);
    return absent ? { kind: 'unreadable', problems, absent } : { kind: 'unreadable', problems };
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

// ------------------------------------------------------------------------- through a link

/**
 * What an open that did not give a map is, as far as the visitor is told (the page says no more,
 * so nothing here tells an unknown link from a revoked one):
 * - `not_answering`: the route's one 404, or a token the page never sent for its shape;
 * - `try_again`: no connection, a deadline, 429, 408 or a server error: the same link may work
 *   in a moment;
 * - `bad_answer`: the server answered, but not with an answer of the contract (another status, a
 *   body that is not JSON, too large or of the wrong shape).
 */
export type OpenFailure = 'not_answering' | 'try_again' | 'bad_answer';

/** What the open answered, once checked against the contract (`WayfindingOpenResponseSchema`). */
export interface OpenedMap {
  readonly publicTitle: string;
  readonly startRef: WayfindingRef | null;
  readonly closures: readonly ClosureWindow[];
  /** The public map document as the answer carries it: for the checker, not yet checked. */
  readonly document: unknown;
  /**
   * The server's clock less the phone's, from the answer's `Date` header (0 when it has none): a
   * closure ends at the server's time, and a phone's own clock may be minutes out.
   */
  readonly clockOffsetMs: number;
}

export type OpenResult =
  | { readonly kind: 'opened'; readonly opened: OpenedMap }
  | { readonly kind: 'failed'; readonly failure: OpenFailure };

/**
 * The most an answer can hold: the largest public document, the most closures each at the most
 * references (a reference at most 64 characters, quoted and separated), the title at its
 * longest (every character escaped, six bytes), and the keys around them. Larger is not from the
 * route.
 */
export const MAX_OPEN_ANSWER_BYTES =
  WAYFINDING_V2_LIMITS.maxDocumentBytes +
  WAYFINDING_OPEN_MAX_CLOSURES *
    (WAYFINDING_CLOSURE_MAX_REFS * (WAYFINDING_V2_LIMITS.maxRefLength + 3) + 128) +
  WAYFINDING_PUBLIC_TITLE_MAX_LENGTH * 6 +
  1024;

/** The failure of an answer that is not a 200: only the 404 means the link does not answer. */
function failureOfStatus(status: number): OpenFailure {
  if (status === 404) return 'not_answering';
  if (status === 408 || status === 429 || status >= 500) return 'try_again';
  return 'bad_answer';
}

/**
 * Opens the link: `POST /map/v1/open` on the page's own origin with the token alone in the body,
 * no cookie, no referrer, no cache and no redirect. Nothing else of the address goes with it (the
 * fragment never leaves the page), and the token is in no URL. The answer is checked against the
 * contract; the map in it is for `src/core/site.ts` to check. Never throws.
 */
export async function openMap(token: string, now: () => number = Date.now): Promise<OpenResult> {
  const failed = (failure: OpenFailure): OpenResult => ({ kind: 'failed', failure });
  let text: string | null;
  let serverDate: string | null;
  let receivedAt: number;
  try {
    const response = await fetch(MAP_OPEN_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: AbortSignal.timeout(MAP_FILE_DEADLINE_MS),
    });
    receivedAt = now();
    serverDate = response.headers.get('date');
    if (!response.ok) {
      await discard(response.body);
      return failed(failureOfStatus(response.status));
    }
    text = await readCapped(response, MAX_OPEN_ANSWER_BYTES);
  } catch {
    return failed('try_again');
  }
  if (text === null) return failed('bad_answer');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return failed('bad_answer');
  }
  const answer = WayfindingOpenResponseSchema.safeParse(json);
  if (!answer.success) return failed('bad_answer');
  const server = serverDate === null ? Number.NaN : Date.parse(serverDate);
  return {
    kind: 'opened',
    opened: {
      publicTitle: answer.data.publicTitle,
      startRef: answer.data.startRef,
      closures: answer.data.closures.map((closure) => ({
        pathRefs: closure.pathRefs,
        connectorRefs: closure.connectorRefs,
        reason: closure.reason,
        endsAtMs: Date.parse(closure.endsAt),
      })),
      document: answer.data.map,
      clockOffsetMs: Number.isFinite(server) ? server - receivedAt : 0,
    },
  };
}
