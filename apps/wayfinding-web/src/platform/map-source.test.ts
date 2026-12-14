import { afterEach, describe, expect, it, vi } from 'vitest';
import { devMapText } from '../core/site.test-support.ts';
import { loadMap, MAP_FILE_DEADLINE_MS, MAX_MAP_FILE_BYTES } from './map-source.ts';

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

describe('loadMap (stage 1A: three files next to the page)', () => {
  it('asks for the three files only, by relative path, with a deadline, and checks them', async () => {
    const asked = serve(DEV);
    const load = await loadMap();
    expect(asked.map((ask) => ask.url).sort()).toEqual([
      'map/areas.geojson',
      'map/places.geojson',
      'map/roads.geojson',
    ]);
    for (const { init } of asked) {
      expect(init).toMatchObject({
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
      });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(init?.signal?.aborted).toBe(false);
    }
    if (load.kind !== 'checked') throw new Error('expected a checked map');
    expect(load.result.faults).toEqual([]);
    expect(load.result.map?.places.features).toHaveLength(6);
  });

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
    const load = await loadMap();
    if (load.kind !== 'checked') throw new Error('expected a checked map');
    expect(load.result.faults).toEqual([]);
  });

  it('passes the checker faults through, with no map', async () => {
    serve({ ...DEV, 'map/roads.geojson': ok('{"type":"FeatureCollection","features":[]}') });
    const load = await loadMap();
    if (load.kind !== 'checked') throw new Error('expected a checked map');
    expect(load.result.map).toBeNull();
    expect(load.result.faults.map((fault) => fault.code)).toContain('no_roads');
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
    expect((await loadMap()).kind).toBe('checked');
  });
});
