import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAP_FILE_DEADLINE_MS,
  MAX_OPEN_ANSWER_BYTES,
  openMap,
  type OpenResult,
} from './map-source.ts';

// The one request of a link's page: POST /map/v1/open, against a stand-in for the route.

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO-_';
const MAP = { format: 2, anything: ['the contract holds the document to an object only'] };
const ANSWER = {
  publicTitle: 'Test Centre',
  startRef: 'desk-1',
  closures: [
    {
      pathRefs: ['p1'],
      connectorRefs: [],
      reason: 'works',
      endsAt: '2026-12-19T03:00:00.000Z',
    },
  ],
  map: MAP,
};

interface Asked {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

/** A stand-in for fetch that answers once, and records what it was asked. */
function route(answer: () => Response | Error): Asked[] {
  const asked: Asked[] = [];
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    asked.push({ url: typeof input === 'string' ? input : 'not a plain address', init });
    const result = answer();
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  });
  return asked;
}

const json = (body: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    ...init,
  });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const failure = (result: OpenResult): string => (result.kind === 'failed' ? result.failure : 'no');

describe('the request', () => {
  it('posts the token alone to the page’s own origin, with nothing that identifies the visitor', async () => {
    const asked = route(() => json(ANSWER));
    await openMap(TOKEN);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.url).toBe('/map/v1/open');
    const init = asked[0]?.init;
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({ token: TOKEN }));
    expect(init?.credentials).toBe('omit');
    expect(init?.referrerPolicy).toBe('no-referrer');
    expect(init?.redirect).toBe('error');
    expect(init?.cache).toBe('no-store');
    expect(init?.headers).toEqual({ 'content-type': 'application/json' });
    // The token is in no address.
    expect(asked[0]?.url).not.toContain(TOKEN);
  });

  it('gives the request the deadline, as the signal it was sent with', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const asked = route(() => json(ANSWER));
    await openMap(TOKEN);
    expect(timeout).toHaveBeenCalledExactlyOnceWith(MAP_FILE_DEADLINE_MS);
    expect(asked[0]?.init?.signal).toBe(timeout.mock.results[0]?.value);
  });
});

describe('an answer', () => {
  it('is taken apart: the title, the start, the closures with their end times, the map', async () => {
    route(() => json(ANSWER));
    const result = await openMap(TOKEN);
    expect(result).toEqual({
      kind: 'opened',
      opened: {
        publicTitle: 'Test Centre',
        startRef: 'desk-1',
        closures: [
          {
            pathRefs: ['p1'],
            connectorRefs: [],
            reason: 'works',
            endsAtMs: Date.parse('2026-12-19T03:00:00.000Z'),
          },
        ],
        document: MAP,
        clockOffsetMs: 0,
      },
    });
  });

  it('may have no starting place and no closures', async () => {
    route(() => json({ ...ANSWER, startRef: null, closures: [] }));
    const result = await openMap(TOKEN);
    expect(result).toMatchObject({
      kind: 'opened',
      opened: { startRef: null, closures: [] },
    });
  });

  it('takes the server’s clock from the Date header, so a phone’s own clock does not move a closure', async () => {
    // The phone says 03:00:00 and the server 03:04:00 at the moment of the answer.
    const phone = Date.parse('2026-12-19T03:00:00.000Z');
    route(() => json(ANSWER, { headers: { date: 'Sat, 19 Dec 2026 03:04:00 GMT' } }));
    const result = await openMap(TOKEN, () => phone);
    expect(result).toMatchObject({ kind: 'opened', opened: { clockOffsetMs: 4 * 60_000 } });
  });

  it('uses no offset when the Date header is missing or not a date', async () => {
    route(() => json(ANSWER, { headers: { date: 'not a date' } }));
    expect(await openMap(TOKEN)).toMatchObject({ opened: { clockOffsetMs: 0 } });
  });
});

describe('what is not an answer', () => {
  it('is “not answering” for the 404, whatever its body says', async () => {
    for (const body of ['{"error":"not_found"}', '', 'revoked', '{"error":"revoked"}']) {
      route(() => new Response(body, { status: 404 }));
      expect(failure(await openMap(TOKEN))).toBe('not_answering');
    }
  });

  it('is “try again” for 429, 408 and a server error', async () => {
    for (const status of [429, 408, 500, 502, 503, 504]) {
      route(() => new Response('{}', { status }));
      expect(failure(await openMap(TOKEN))).toBe('try_again');
    }
  });

  it('is “try again” for no connection, a refused redirect and a deadline', async () => {
    route(() => new TypeError('Failed to fetch'));
    expect(failure(await openMap(TOKEN))).toBe('try_again');
    route(() => new DOMException('aborted', 'TimeoutError'));
    expect(failure(await openMap(TOKEN))).toBe('try_again');
  });

  it('is a bad answer for another status', async () => {
    for (const status of [400, 403, 413, 415]) {
      route(() => new Response('{}', { status }));
      expect(failure(await openMap(TOKEN))).toBe('bad_answer');
    }
  });

  it('is a bad answer when the body is not JSON, or empty', async () => {
    route(() => new Response('<html>a proxy’s page</html>'));
    expect(failure(await openMap(TOKEN))).toBe('bad_answer');
    route(() => new Response(null, { status: 204 }));
    expect(failure(await openMap(TOKEN))).toBe('bad_answer');
  });

  it('is a bad answer when the JSON is not of the contract', async () => {
    const wrong: unknown[] = [
      null,
      [],
      'text',
      {},
      { ...ANSWER, publicTitle: '' },
      { ...ANSWER, publicTitle: 'x'.repeat(81) },
      { ...ANSWER, startRef: 'has a space' },
      { ...ANSWER, closures: [{ ...ANSWER.closures[0], reason: 'because' }] },
      { ...ANSWER, closures: [{ ...ANSWER.closures[0], endsAt: 'tomorrow' }] },
      { ...ANSWER, map: [] },
      { ...ANSWER, map: 'a string' },
      { ...ANSWER, extra: 1 },
      { ...ANSWER, map: undefined },
    ];
    for (const body of wrong) {
      route(() => json(body));
      expect(failure(await openMap(TOKEN))).toBe('bad_answer');
    }
  });

  it('is a bad answer when the answer is larger than any real one, and reads no more of it', async () => {
    let pulled = 0;
    route(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              pulled += 1;
              controller.enqueue(new Uint8Array(1024 * 1024).fill(0x20));
            },
          }),
        ),
    );
    expect(failure(await openMap(TOKEN))).toBe('bad_answer');
    // Given up at the piece that passes the limit, not after reading without end.
    expect(pulled).toBeLessThanOrEqual(Math.ceil(MAX_OPEN_ANSWER_BYTES / (1024 * 1024)) + 2);
  });

  it('refuses a declared length over the limit before reading', async () => {
    route(
      () =>
        new Response('{}', {
          headers: { 'content-length': String(MAX_OPEN_ANSWER_BYTES + 1) },
        }),
    );
    expect(failure(await openMap(TOKEN))).toBe('bad_answer');
  });

  it('never throws, and tells no more than three things', async () => {
    const kinds = new Set<string>();
    for (const make of [
      () => new Response('', { status: 404 }),
      () => new Response('', { status: 429 }),
      () => new Response('', { status: 403 }),
      () => new Error('boom'),
    ]) {
      route(make);
      kinds.add(failure(await openMap(TOKEN)));
    }
    expect([...kinds].sort()).toEqual(['bad_answer', 'not_answering', 'try_again']);
  });
});
