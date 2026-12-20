import { afterEach, describe, expect, it, vi } from 'vitest';
import { devMapText, shoppingCentreDocument } from '../core/site.test-support.ts';
import { checkSite } from '../core/site.ts';
import {
  loadMap,
  logoAddress,
  MAP_FILE_DEADLINE_MS,
  MAX_MAP_FILE_BYTES,
  MAX_SITE_FILE_BYTES,
  type MapLoad,
} from './map-source.ts';

type Answer = Response | Error;
interface Asked {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

/**
 * A fake server in place of the global fetch: the answer for each address, 404 for any other,
 * and what was asked for.
 */
function serve(answers: Record<string, () => Answer>): Asked[] {
  const asked: Asked[] = [];
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : 'not a plain address';
    asked.push({ url, init });
    const answer = answers[url]?.() ?? new Response('Not found', { status: 404 });
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
  return asked;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ok = (text: string) => (): Answer => new Response(text);
const DEV = {
  'map/roads.geojson': ok(devMapText('roads')),
  'map/places.geojson': ok(devMapText('places')),
  'map/areas.geojson': ok(devMapText('areas')),
};

/** A body of `total` bytes in pieces of `size`, handed over only as each is asked for. */
function pieces(total: number, size: number): { body: ReadableStream<Uint8Array>; seen: Seen } {
  const seen: Seen = { bytes: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (seen.bytes >= total) {
          controller.close();
          return;
        }
        const piece = new Uint8Array(Math.min(size, total - seen.bytes)).fill(0x20);
        seen.bytes += piece.byteLength;
        controller.enqueue(piece);
      },
      cancel() {
        seen.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { body, seen };
}
interface Seen {
  bytes: number;
  cancelled: boolean;
}

/** What a load read, checked as the page checks it: the map's place names, or the faults. */
function checked(load: MapLoad): { places: string[]; faults: string[] } {
  if (load.kind !== 'files') throw new Error('expected files');
  const result = checkSite(load.files);
  return result.ok
    ? {
        places: result.checked.map.places.features.map((place) => place.properties.name),
        faults: [],
      }
    : { places: [], faults: [...result.faults] };
}

const SITE_PATH = 'map/site.json';
const SHOPPING_CENTRE = JSON.stringify(shoppingCentreDocument());

describe('loadMap: one format 2 file, or else the three format 1 files', () => {
  it('asks for the one format 2 file first, and takes it when it is there', async () => {
    const asked = serve({ [SITE_PATH]: ok(SHOPPING_CENTRE) });
    const load = await loadMap();
    expect(asked.map((ask) => ask.url)).toEqual([SITE_PATH]);
    expect(load.kind).toBe('files');
    if (load.kind !== 'files') return;
    expect(load.files.kind).toBe('v2');
    expect(checked(load).places).toContain('Information Desk');
  });

  it('falls back to the three files of format 1 when there is no format 2 file (404)', async () => {
    const asked = serve(DEV);
    const load = await loadMap();
    expect(asked.map((ask) => ask.url).sort()).toEqual([
      'map/areas.geojson',
      'map/places.geojson',
      'map/roads.geojson',
      SITE_PATH,
    ]);
    if (load.kind !== 'files') throw new Error('expected files');
    expect(load.files.kind).toBe('v1');
    expect(checked(load).faults).toEqual([]);
    expect(checked(load).places).toHaveLength(6);
  });

  it('asks only for those four addresses, relative to the page, with a deadline', async () => {
    const asked = serve(DEV);
    await loadMap();
    for (const { url, init } of asked) {
      expect(url).toMatch(/^map\/(site\.json|(roads|places|areas)\.geojson)$/);
      expect(init).toMatchObject({
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
      });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('gives each request the deadline, as the signal it was sent with', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const asked = serve(DEV);
    await loadMap();
    expect(timeout).toHaveBeenCalledWith(MAP_FILE_DEADLINE_MS);
    expect(timeout).toHaveBeenCalledTimes(asked.length);
    asked.forEach(({ init }, at) => expect(init?.signal).toBe(timeout.mock.results[at]?.value));
  });

  it('takes a web page where a file should be as no file there, not as a broken one', async () => {
    const page = () =>
      new Response('<!doctype html><title>A page</title>', {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    serve({
      [SITE_PATH]: page,
      'map/roads.geojson': page,
      'map/places.geojson': page,
      'map/areas.geojson': page,
    });
    const load = await loadMap();
    expect(load).toMatchObject({ kind: 'unreadable', absent: true });
    expect(JSON.stringify(load)).not.toContain('valid JSON');
  });

  it('does not fall back for a format 2 file that is there but wrong: it says what is wrong', async () => {
    const asked = serve({ ...DEV, [SITE_PATH]: ok('{"format": 2, "levels"') });
    expect(await loadMap()).toEqual({
      kind: 'unreadable',
      problems: [{ file: 'site.json', message: 'is not valid JSON. Export it again.' }],
    });
    expect(asked.map((ask) => ask.url)).toEqual([SITE_PATH]);
    serve({ ...DEV, [SITE_PATH]: () => new Response('', { status: 500 }) });
    expect(await loadMap()).toEqual({
      kind: 'unreadable',
      problems: [{ file: 'site.json', message: 'could not be fetched (HTTP 500)' }],
    });
    serve({ ...DEV, [SITE_PATH]: () => new Error('network down') });
    expect((await loadMap()).kind).toBe('unreadable');
  });

  it('gives a format 2 file the size the format allows, and no more', async () => {
    expect(MAX_SITE_FILE_BYTES).toBe(8 * 1024 * 1024);
    const { body, seen } = pieces(100, 10);
    serve({
      [SITE_PATH]: () =>
        new Response(body, { headers: { 'Content-Length': String(MAX_SITE_FILE_BYTES + 1) } }),
    });
    const load = await loadMap();
    if (load.kind !== 'unreadable') throw new Error('expected an unreadable file');
    expect(load.problems[0]).toEqual({
      file: 'site.json',
      message: 'is larger than 8 MB, the most a map can be',
    });
    expect(seen).toEqual({ bytes: 0, cancelled: true });
    // A format 2 file over the format 1 limit is read.
    const padded = SHOPPING_CENTRE + ' '.repeat(MAX_MAP_FILE_BYTES);
    serve({ [SITE_PATH]: ok(padded) });
    expect((await loadMap()).kind).toBe('files');
  });
});

describe('loadMap: the three files of format 1', () => {
  it('reads a body that arrives in small pieces', async () => {
    const roads = new TextEncoder().encode(devMapText('roads'));
    const inPieces = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < roads.byteLength; at += 100) {
          controller.enqueue(roads.slice(at, at + 100));
        }
        controller.close();
      },
    });
    serve({ ...DEV, 'map/roads.geojson': () => new Response(inPieces) });
    expect(checked(await loadMap()).faults).toEqual([]);
  });

  it('reads the files and leaves the checker faults to the checker', async () => {
    serve({ ...DEV, 'map/roads.geojson': ok('{"type":"FeatureCollection","features":[]}') });
    const faults = checked(await loadMap()).faults;
    expect(faults.length).toBeGreaterThan(0);
    expect(faults.join('\n')).toContain('no_roads');
  });

  it('reports each file that is unreachable, not JSON or too slow, in fixed words', async () => {
    serve({
      'map/roads.geojson': () => new Error('network down'),
      'map/places.geojson': ok('{"type": "FeatureCollection", "secret-looking text"'),
      'map/areas.geojson': () => new DOMException('The operation timed out.', 'TimeoutError'),
    });
    expect(await loadMap()).toEqual({
      kind: 'unreadable',
      problems: [
        {
          file: 'roads.geojson',
          message: 'could not be fetched (no network, or the server refused)',
        },
        // Not the parser's message, which quotes the file.
        { file: 'places.geojson', message: 'is not valid JSON. Export it again as GeoJSON.' },
        {
          file: 'areas.geojson',
          message: `could not be fetched within ${MAP_FILE_DEADLINE_MS / 1000} seconds`,
        },
      ],
    });
    expect(MAP_FILE_DEADLINE_MS).toBe(15_000);
  });

  it('names the HTTP status of a file the server refused', async () => {
    serve({ ...DEV, 'map/areas.geojson': () => new Response('', { status: 404 }) });
    expect(await loadMap()).toEqual({
      kind: 'unreadable',
      problems: [{ file: 'areas.geojson', message: 'could not be fetched (HTTP 404)' }],
    });
  });

  it('refuses a file whose declared length is over the limit, and reads none of it', async () => {
    const { body, seen } = pieces(100, 10);
    serve({
      ...DEV,
      'map/areas.geojson': () =>
        new Response(body, { headers: { 'Content-Length': String(MAX_MAP_FILE_BYTES + 1) } }),
    });
    const load = await loadMap();
    if (load.kind !== 'unreadable') throw new Error('expected an unreadable file');
    expect(load.problems.map((problem) => problem.file)).toEqual(['areas.geojson']);
    expect(load.problems[0]?.message).toMatch(/^is larger than 1 MB, too large/);
    expect(seen).toEqual({ bytes: 0, cancelled: true });
  });

  it('stops reading a file of no declared length at the piece that passes the limit', async () => {
    expect(MAX_MAP_FILE_BYTES).toBe(1_000_000);
    const size = 64 * 1024;
    const { body, seen } = pieces(50 * MAX_MAP_FILE_BYTES, size);
    serve({ ...DEV, 'map/areas.geojson': () => new Response(body) });
    const load = await loadMap();
    if (load.kind !== 'unreadable') throw new Error('expected an unreadable file');
    expect(load.problems[0]?.message).toMatch(/^is larger than 1 MB, too large/);
    expect(seen.cancelled).toBe(true);
    expect(seen.bytes).toBeGreaterThan(MAX_MAP_FILE_BYTES);
    expect(seen.bytes).toBeLessThanOrEqual(MAX_MAP_FILE_BYTES + size);
  });

  it('takes a file of exactly the limit', async () => {
    const areas = devMapText('areas');
    const padded = areas + ' '.repeat(MAX_MAP_FILE_BYTES - new TextEncoder().encode(areas).length);
    serve({ ...DEV, 'map/areas.geojson': ok(padded) });
    expect((await loadMap()).kind).toBe('files');
  });
});

describe('the address of a logo', () => {
  it('is map/logos/<ref>.svg beside map/site.json, relative to the page', () => {
    expect(logoAddress('bean-theory')).toBe('map/logos/bean-theory.svg');
  });

  it('stays in the folder and on the page origin whatever the reference holds', () => {
    const page = 'https://wayfinding.example/site/index.html';
    for (const ref of ['../../evil', '//other.example/x', 'a/b', 'https://x.example', '?q=1#h']) {
      const address = new URL(logoAddress(ref), page);
      expect(address.origin).toBe('https://wayfinding.example');
      expect(address.pathname.startsWith('/site/map/logos/')).toBe(true);
      expect(address.pathname.slice('/site/map/logos/'.length)).not.toContain('/');
      expect(address.search).toBe('');
      expect(address.hash).toBe('');
    }
  });
});
