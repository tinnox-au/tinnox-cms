import { afterEach, describe, expect, it, vi } from 'vitest';
import { shoppingCentreDocument } from '../core/site.test-support.ts';
import { checkSite } from '../core/site.ts';
import {
  loadMap,
  logoAddress,
  MAP_FILE_DEADLINE_MS,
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

describe('loadMap: the one map file', () => {
  it('asks for the one file, and takes it when it is there', async () => {
    const asked = serve({ [SITE_PATH]: ok(SHOPPING_CENTRE) });
    const load = await loadMap();
    expect(asked.map((ask) => ask.url)).toEqual([SITE_PATH]);
    expect(load.kind).toBe('files');
    if (load.kind !== 'files') return;
    expect(load.files.kind).toBe('v2');
    expect(checked(load).places).toContain('Information Desk');
  });

  it('has no map when the file is not there (404), and asks for nothing else', async () => {
    const asked = serve({});
    expect(await loadMap()).toEqual({
      kind: 'unreadable',
      absent: true,
      problems: [{ file: 'site.json', message: 'could not be fetched (HTTP 404)' }],
    });
    expect(asked.map((ask) => ask.url)).toEqual([SITE_PATH]);
  });

  it('asks only for that address, relative to the page, with a deadline', async () => {
    const asked = serve({ [SITE_PATH]: ok(SHOPPING_CENTRE) });
    await loadMap();
    expect(asked).toHaveLength(1);
    for (const { url, init } of asked) {
      expect(url).toBe('map/site.json');
      expect(init).toMatchObject({
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
      });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('gives the request the deadline, as the signal it was sent with', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const asked = serve({ [SITE_PATH]: ok(SHOPPING_CENTRE) });
    await loadMap();
    expect(timeout).toHaveBeenCalledWith(MAP_FILE_DEADLINE_MS);
    expect(timeout).toHaveBeenCalledTimes(asked.length);
    asked.forEach(({ init }, at) => expect(init?.signal).toBe(timeout.mock.results[at]?.value));
  });

  it('takes a web page where the file should be as no file there, not as a broken one', async () => {
    serve({
      [SITE_PATH]: () =>
        new Response('<!doctype html><title>A page</title>', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
    });
    const load = await loadMap();
    expect(load).toMatchObject({ kind: 'unreadable', absent: true });
    expect(JSON.stringify(load)).not.toContain('valid JSON');
  });

  it('says what is wrong with a file that is there but wrong, in fixed words', async () => {
    // Not the parser's message, which quotes the file.
    const asked = serve({ [SITE_PATH]: ok('{"format": 2, "secret-looking text"') });
    expect(await loadMap()).toEqual({
      kind: 'unreadable',
      problems: [{ file: 'site.json', message: 'is not valid JSON. Export it again.' }],
    });
    expect(asked.map((ask) => ask.url)).toEqual([SITE_PATH]);
    serve({ [SITE_PATH]: () => new Response('', { status: 500 }) });
    expect(await loadMap()).toEqual({
      kind: 'unreadable',
      problems: [{ file: 'site.json', message: 'could not be fetched (HTTP 500)' }],
    });
    serve({ [SITE_PATH]: () => new Error('network down') });
    expect(await loadMap()).toEqual({
      kind: 'unreadable',
      problems: [
        { file: 'site.json', message: 'could not be fetched (no network, or the server refused)' },
      ],
    });
    serve({ [SITE_PATH]: () => new DOMException('The operation timed out.', 'TimeoutError') });
    expect(await loadMap()).toEqual({
      kind: 'unreadable',
      problems: [
        {
          file: 'site.json',
          message: `could not be fetched within ${MAP_FILE_DEADLINE_MS / 1000} seconds`,
        },
      ],
    });
    expect(MAP_FILE_DEADLINE_MS).toBe(15_000);
  });

  it('gives the file the size the format allows, and no more', async () => {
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
  });

  it('reads a body that arrives in small pieces', async () => {
    const bytes = new TextEncoder().encode(SHOPPING_CENTRE);
    const inPieces = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < bytes.byteLength; at += 100) {
          controller.enqueue(bytes.slice(at, at + 100));
        }
        controller.close();
      },
    });
    serve({ [SITE_PATH]: () => new Response(inPieces) });
    expect(checked(await loadMap()).faults).toEqual([]);
  });

  it('reads the file and leaves the checker faults to the checker', async () => {
    serve({ [SITE_PATH]: ok('{"type":"FeatureCollection","features":[]}') });
    expect(checked(await loadMap()).faults.length).toBeGreaterThan(0);
  });

  it('stops reading a file of no declared length at the piece that passes the limit', async () => {
    const size = 64 * 1024;
    const { body, seen } = pieces(50 * MAX_SITE_FILE_BYTES, size);
    serve({ [SITE_PATH]: () => new Response(body) });
    const load = await loadMap();
    if (load.kind !== 'unreadable') throw new Error('expected an unreadable file');
    expect(load.problems[0]?.message).toBe('is larger than 8 MB, the most a map can be');
    expect(seen.cancelled).toBe(true);
    expect(seen.bytes).toBeGreaterThan(MAX_SITE_FILE_BYTES);
    expect(seen.bytes).toBeLessThanOrEqual(MAX_SITE_FILE_BYTES + size);
  });

  it('takes a file of exactly the limit', async () => {
    const length = new TextEncoder().encode(SHOPPING_CENTRE).length;
    serve({ [SITE_PATH]: ok(SHOPPING_CENTRE + ' '.repeat(MAX_SITE_FILE_BYTES - length)) });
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
