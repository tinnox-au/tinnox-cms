import { afterEach, describe, expect, it, vi } from 'vitest';
import { PAGE_MESSAGES, type PageMessageKey } from '../core/page-messages.ts';
import { parseFragment } from '../core/fragment.ts';
import { devMapText, shoppingCentreDocument } from '../core/site.test-support.ts';
import { loadPage, type PageLoad } from './page-source.ts';

// How the page gets its map for the address it was opened with: through the link, or, with no
// link, from the development files. Against a stand-in for the route and for the files.

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO-_';
const LINK = parseFragment(`#t=${TOKEN}`);
const NO_LINK = parseFragment('');

const answer = (map: unknown, over: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      publicTitle: 'Test Centre',
      startRef: null,
      closures: [],
      map,
      ...over,
    }),
    { headers: { 'content-type': 'application/json' } },
  );

/** A stand-in for the page's own origin: the answer for each address, 404 for any other. */
function origin(answers: Record<string, () => Response | Error>): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === 'string' ? input : 'not a plain address';
    asked.push(url);
    const result = answers[url]?.() ?? new Response('Not found', { status: 404 });
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  });
  return asked;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function messageOf(load: PageLoad): PageMessageKey {
  if (load.kind !== 'message') throw new Error(`expected a message, got ${load.kind}`);
  return load.message;
}

describe('a page opened through a link', () => {
  it('opens the map, checks it and hands over the title, the start and the closures', async () => {
    origin({
      '/map/v1/open': () =>
        answer(shoppingCentreDocument(), {
          startRef: 'desk',
          closures: [
            {
              pathRefs: ['g-380_14-380_0'],
              connectorRefs: [],
              reason: 'cleaning',
              endsAt: '2026-12-19T03:00:00.000Z',
            },
          ],
        }),
    });
    const load = await loadPage(LINK);
    if (load.kind !== 'link') throw new Error(`expected a link, got ${load.kind}`);
    expect(load.publicTitle).toBe('Test Centre');
    expect(load.startRef).toBe('desk');
    expect(load.closures).toEqual([
      {
        pathRefs: ['g-380_14-380_0'],
        connectorRefs: [],
        reason: 'cleaning',
        endsAtMs: Date.parse('2026-12-19T03:00:00.000Z'),
      },
    ]);
    expect(load.checked.map.places.features.length).toBeGreaterThan(0);
  });

  it('asks for the one address and reads no file', async () => {
    const asked = origin({ '/map/v1/open': () => answer(shoppingCentreDocument()) });
    await loadPage(LINK);
    expect(asked).toEqual(['/map/v1/open']);
  });

  it('asks for nothing when the link has no token in it, and says it does not answer', async () => {
    const asked = origin({});
    for (const hash of ['#t=', '#t=short', `#t=${TOKEN}x`, '#t=<script>', `#${'a'.repeat(2000)}`]) {
      const load = await loadPage(parseFragment(hash));
      expect(messageOf(load)).toBe('not_answering');
    }
    expect(asked).toEqual([]);
  });

  it('says one thing for a link that does not answer, whatever the route said', async () => {
    const messages = new Set<PageMessageKey>();
    for (const body of ['{"error":"not_found"}', '', 'revoked', 'deleted']) {
      origin({ '/map/v1/open': () => new Response(body, { status: 404 }) });
      messages.add(messageOf(await loadPage(LINK)));
    }
    expect([...messages]).toEqual(['not_answering']);
  });

  it('says to try again for no connection and for 429', async () => {
    origin({ '/map/v1/open': () => new TypeError('Failed to fetch') });
    expect(messageOf(await loadPage(LINK))).toBe('try_again');
    origin({ '/map/v1/open': () => new Response('{}', { status: 429 }) });
    expect(messageOf(await loadPage(LINK))).toBe('try_again');
    origin({ '/map/v1/open': () => new Response('', { status: 503 }) });
    expect(messageOf(await loadPage(LINK))).toBe('try_again');
  });

  it('says the map cannot be shown for an answer that is not of the contract', async () => {
    origin({ '/map/v1/open': () => new Response('{"hello":1}') });
    expect(messageOf(await loadPage(LINK))).toBe('cannot_show');
    origin({ '/map/v1/open': () => new Response('<html>', { status: 200 }) });
    expect(messageOf(await loadPage(LINK))).toBe('cannot_show');
  });

  it('says the map cannot be shown for a map the checker refuses, and keeps the faults apart', async () => {
    const document = shoppingCentreDocument() as Record<string, unknown>;
    origin({ '/map/v1/open': () => answer({ ...document, levels: 'not a layer' }) });
    const load = await loadPage(LINK);
    expect(messageOf(load)).toBe('cannot_show');
    if (load.kind !== 'message') throw new Error('unreachable');
    // The faults are there for a developer; the visitor's sentences hold none of them.
    expect(load.detail.length).toBeGreaterThan(0);
    const visitor = JSON.stringify(PAGE_MESSAGES.cannot_show);
    for (const line of load.detail) expect(visitor).not.toContain(line);
  });

  it('says the same for a map that is not a map at all', async () => {
    origin({ '/map/v1/open': () => answer({}) });
    expect(messageOf(await loadPage(LINK))).toBe('cannot_show');
  });
});

describe('the visitor’s sentences', () => {
  it('say what to do, and name no checker, token, status or file', () => {
    for (const [key, message] of Object.entries(PAGE_MESSAGES)) {
      const text = `${message.heading} ${message.body}`;
      expect(text, key).not.toMatch(
        /\b(404|429|500|HTTP|JSON|token|checker|fault|geojson|revoked|deleted|expired)\b/i,
      );
      expect(message.body.length, key).toBeGreaterThan(40);
    }
  });

  it('are four, and each is different', () => {
    const bodies = Object.values(PAGE_MESSAGES).map((message) => message.body);
    expect(new Set(bodies).size).toBe(4);
  });

  it('keep a link that does not answer apart from a bad connection, and have no sentence for a revoked link', () => {
    expect(PAGE_MESSAGES.not_answering.body).not.toBe(PAGE_MESSAGES.try_again.body);
    expect(Object.keys(PAGE_MESSAGES).sort()).toEqual([
      'cannot_show',
      'no_link',
      'not_answering',
      'try_again',
    ]);
  });
});

describe('a page opened with no link (development and preview)', () => {
  it('reads the map files, as it did before', async () => {
    const asked = origin({
      'map/roads.geojson': () => new Response(devMapText('roads')),
      'map/places.geojson': () => new Response(devMapText('places')),
      'map/areas.geojson': () => new Response(devMapText('areas')),
    });
    const load = await loadPage(NO_LINK);
    expect(load.kind).toBe('files');
    expect(asked).toContain('map/site.json');
    expect(asked).not.toContain('/map/v1/open');
  });

  it('reads a format 2 file first', async () => {
    origin({ 'map/site.json': () => new Response(JSON.stringify(shoppingCentreDocument())) });
    expect((await loadPage(NO_LINK)).kind).toBe('files');
  });

  it('says to open a link when the server has no map file at all', async () => {
    origin({});
    expect(messageOf(await loadPage(NO_LINK))).toBe('no_link');
  });

  it('says to open a link when the host answers every address with its own web page', async () => {
    const page = () =>
      new Response('<!doctype html><title>The map</title>', {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    origin(
      Object.fromEntries(
        ['site.json', 'roads.geojson', 'places.geojson', 'areas.geojson'].map((name) => [
          `map/${name}`,
          page,
        ]),
      ),
    );
    const load = await loadPage(NO_LINK);
    expect(messageOf(load)).toBe('no_link');
    expect(load).toMatchObject({ detail: [] });
  });

  it('keeps the file problems of a file that is there but cannot be read', async () => {
    origin({ 'map/site.json': () => new Response('not json') });
    const load = await loadPage(NO_LINK);
    expect(load.kind).toBe('unreadable');
    origin({
      'map/roads.geojson': () => new Response('{}', { status: 500 }),
      'map/places.geojson': () => new Response(devMapText('places')),
      'map/areas.geojson': () => new Response(devMapText('areas')),
    });
    expect((await loadPage(NO_LINK)).kind).toBe('unreadable');
  });
});
