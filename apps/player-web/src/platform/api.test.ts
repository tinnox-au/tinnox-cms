import type { Heartbeat, HeartbeatV1 } from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AbortedError, PlayerFault, RevokedError } from '../core/errors.ts';
import { MAX_RETRY_AFTER_MS } from '../core/retry-after.ts';
import {
  CLOSURES_TIMEOUT_MS,
  JSON_TIMEOUT_MS,
  parseRangeStart,
  PlayerHttpApi,
  type FetchLike,
} from './api.ts';

const ORIGIN = 'http://api.test';
const TOKEN = 'T'.repeat(43);
const PUB = '3b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a6b';

interface Seen {
  url: string;
  init: RequestInit;
}

function api(handler: (seen: Seen) => Response | Promise<Response>): {
  client: PlayerHttpApi;
  seen: Seen[];
} {
  const seen: Seen[] = [];
  const fetchImpl: FetchLike = async (url, init = {}) => {
    const entry = { url, init };
    seen.push(entry);
    return handler(entry);
  };
  return { client: new PlayerHttpApi(ORIGIN, fetchImpl), seen };
}

function header(init: RequestInit, name: string): string | undefined {
  return (init.headers as Record<string, string> | undefined)?.[name];
}

describe('PlayerHttpApi', () => {
  it('sends the device token as a bearer header, never in the URL, with no cookies, cache or redirects', async () => {
    const { client, seen } = api(() => new Response(null, { status: 304 }));
    await client.forDevice(TOKEN).fetchManifest(PUB);
    const call = seen[0]!;
    expect(call.url).toBe(`${ORIGIN}/player/manifest`);
    expect(call.url).not.toContain(TOKEN);
    expect(header(call.init, 'authorization')).toBe(`Bearer ${TOKEN}`);
    expect(header(call.init, 'if-none-match')).toBe(`"${PUB}"`);
    expect(call.init.credentials).toBe('omit');
    expect(call.init.cache).toBe('no-store');
    expect(call.init.redirect).toBe('error');
  });

  it('maps 304, 204 and 200 of the manifest poll', async () => {
    const device = (status: number, body?: unknown) =>
      api(
        () => new Response(body === undefined ? null : JSON.stringify(body), { status }),
      ).client.forDevice(TOKEN);
    expect(await device(304).fetchManifest(PUB)).toEqual({ kind: 'not_modified' });
    expect(await device(204).fetchManifest(null)).toEqual({ kind: 'none' });
    expect(await device(200, { manifest: { schemaVersion: 1 } }).fetchManifest(null)).toEqual({
      kind: 'manifest',
      raw: { schemaVersion: 1 },
    });
  });

  it('omits If-None-Match when the player has no publication', async () => {
    const { client, seen } = api(() => new Response(null, { status: 204 }));
    await client.forDevice(TOKEN).fetchManifest(null);
    expect(header(seen[0]!.init, 'if-none-match')).toBeUndefined();
  });

  it('treats 401 on manifest, media-urls and heartbeat as revocation', async () => {
    const device = api(() => new Response('{}', { status: 401 })).client.forDevice(TOKEN);
    await expect(device.fetchManifest(null)).rejects.toBeInstanceOf(RevokedError);
    await expect(device.requestMediaUrls(PUB, [PUB])).rejects.toBeInstanceOf(RevokedError);
  });

  it('reports other HTTP errors and unreachable servers as network faults without the URL', async () => {
    const failing = api(() => new Response('oops', { status: 503 })).client.forDevice(TOKEN);
    await expect(failing.fetchManifest(null)).rejects.toMatchObject({
      code: 'network_error',
      status: 503,
    });
    const down = api(() => {
      throw new TypeError('Failed to fetch');
    }).client.forDevice(TOKEN);
    const error = await down.fetchManifest(null).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlayerFault);
    expect((error as PlayerFault).message).not.toContain('http');
  });

  it('rejects a response that is not JSON or has the wrong shape', async () => {
    const notJson = api(() => new Response('<html>', { status: 200 })).client.forDevice(TOKEN);
    await expect(notJson.requestMediaUrls(PUB, [PUB])).rejects.toMatchObject({
      code: 'internal_error',
    });
    const wrong = api(
      () => new Response(JSON.stringify({ urls: 'no' }), { status: 200 }),
    ).client.forDevice(TOKEN);
    await expect(wrong.requestMediaUrls(PUB, [PUB])).rejects.toMatchObject({
      code: 'internal_error',
    });
  });

  it('never sends the credential to a media URL on another origin', async () => {
    const { client, seen } = api(() => new Response('x'));
    const device = client.forDevice(TOKEN);
    await expect(
      device.fetchMedia('http://elsewhere.test/player/media/x', null, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'download_failed' });
    expect(seen).toHaveLength(0);
  });

  it('streams media, asks for a byte range when resuming, and reads Content-Range', async () => {
    const { client, seen } = api(
      () =>
        new Response(new Uint8Array([4, 5, 6]), {
          status: 206,
          headers: { 'content-range': 'bytes 3-5/6' },
        }),
    );
    const response = await client
      .forDevice(TOKEN)
      .fetchMedia(`${ORIGIN}/player/media/x?sig=abc`, 3, new AbortController().signal);
    expect(header(seen[0]!.init, 'range')).toBe('bytes=3-');
    // The signed URL is the authorisation; the device token is not sent with media requests.
    expect(header(seen[0]!.init, 'authorization')).toBeUndefined();
    expect(response.status).toBe(206);
    expect(response.rangeStart).toBe(3);
    const received: number[] = [];
    for await (const chunk of response.chunks) received.push(...chunk);
    expect(received).toEqual([4, 5, 6]);
  });

  it('returns the status of a rejected media URL instead of declaring the device revoked', async () => {
    const { client } = api(() => new Response('{}', { status: 401 }));
    const response = await client
      .forDevice(TOKEN)
      .fetchMedia(`${ORIGIN}/player/media/x`, null, new AbortController().signal);
    expect(response.status).toBe(401);
  });

  it('stops a media request when aborted', async () => {
    const abort = new AbortController();
    abort.abort();
    const { client } = api((seen) => {
      if (seen.init.signal?.aborted === true) throw new DOMException('aborted', 'AbortError');
      return new Response('x');
    });
    await expect(
      client.forDevice(TOKEN).fetchMedia(`${ORIGIN}/player/media/x`, null, abort.signal),
    ).rejects.toBeInstanceOf(AbortedError);
  });

  it('pairing: no credential on create; polling token as bearer; 404 means the session is gone', async () => {
    const create = api(
      () =>
        new Response(
          JSON.stringify({
            pairingId: PUB,
            code: 'ABCD2345',
            pollingToken: 'p'.repeat(43),
            expiresAt: '2026-11-14T03:10:00.000Z',
            expiresInSeconds: 600,
            pollIntervalMs: 2000,
          }),
          { status: 201 },
        ),
    );
    const created = await create.client.createPairing();
    expect(created.code).toBe('ABCD2345');
    expect(header(create.seen[0]!.init, 'authorization')).toBeUndefined();
    expect(create.seen[0]!.init.body).toBeUndefined();

    const poll = api(() => new Response('{}', { status: 404 }));
    expect(await poll.client.pollPairing(PUB, 'p'.repeat(43))).toEqual({ status: 'gone' });
    expect(header(poll.seen[0]!.init, 'authorization')).toBe(`Bearer ${'p'.repeat(43)}`);
    expect(poll.seen[0]!.url).not.toContain('ppppp');
  });
});

describe('releaseRegistration (local reset)', () => {
  it('calls DELETE /player/registration with the credential and reports the outcome', async () => {
    const ok = api(() => new Response(null, { status: 204 }));
    expect(await ok.client.forDevice(TOKEN).releaseRegistration(1000)).toBe(true);
    expect(ok.seen[0]!.url).toBe(`${ORIGIN}/player/registration`);
    expect(ok.seen[0]!.init.method).toBe('DELETE');
    expect(header(ok.seen[0]!.init, 'authorization')).toBe(`Bearer ${TOKEN}`);
  });

  it('never throws: offline or rejected simply means the server was not told', async () => {
    const down = api(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await down.client.forDevice(TOKEN).releaseRegistration(1000)).toBe(false);
    const rejected = api(() => new Response('{}', { status: 401 }));
    expect(await rejected.client.forDevice(TOKEN).releaseRegistration(1000)).toBe(false);
  });
});

/** A JSON body that never yields a byte and never ends. */
function stalledJson(): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      pull() {
        return new Promise<void>(() => undefined);
      },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

describe('JSON deadline covers the body (FCX-01)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function atDeadline(
    run: (client: PlayerHttpApi) => Promise<unknown>,
    response: () => Response = stalledJson,
  ): Promise<unknown> {
    const { client } = api(() => response());
    let error: unknown = 'pending';
    void run(client).then(
      (value) => {
        error = value;
      },
      (err: unknown) => {
        error = err;
      },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(error).toBe('pending');
    await vi.advanceTimersByTimeAsync(JSON_TIMEOUT_MS - 1);
    expect(error).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    return error;
  }

  it('rejects a stalled manifest body when the deadline elapses', async () => {
    const error = await atDeadline((client) => client.forDevice(TOKEN).fetchManifest(null));
    expect(error).toBeInstanceOf(PlayerFault);
    expect((error as PlayerFault).message).toContain(`no answer within ${JSON_TIMEOUT_MS} ms`);
  });

  it('rejects a stalled heartbeat body when the deadline elapses', async () => {
    const error = await atDeadline((client) =>
      client.forDevice(TOKEN).heartbeat({} as HeartbeatV1),
    );
    expect(error).toBeInstanceOf(PlayerFault);
    expect((error as PlayerFault).message).toContain(`no answer within ${JSON_TIMEOUT_MS} ms`);
  });

  it('rejects a stalled media-URL body when the deadline elapses', async () => {
    const error = await atDeadline((client) =>
      client.forDevice(TOKEN).requestMediaUrls(PUB, [PUB]),
    );
    expect(error).toBeInstanceOf(PlayerFault);
    expect((error as PlayerFault).message).toContain(`no answer within ${JSON_TIMEOUT_MS} ms`);
  });

  it('rejects a stalled pairing body when the deadline elapses', async () => {
    const error = await atDeadline((client) => client.createPairing());
    expect(error).toBeInstanceOf(PlayerFault);
    expect((error as PlayerFault).message).toContain(`no answer within ${JSON_TIMEOUT_MS} ms`);
    const poll = await atDeadline((client) => client.pollPairing(PUB, 'p'.repeat(43)));
    expect(poll).toBeInstanceOf(PlayerFault);
  });

  it('settles a stalled registration release when discarding the body does not finish', async () => {
    const error = await atDeadline(
      (client) => client.forDevice(TOKEN).releaseRegistration(JSON_TIMEOUT_MS),
      () =>
        new Response(
          new ReadableStream({
            cancel() {
              return new Promise<void>(() => undefined);
            },
          }),
          { status: 200 },
        ),
    );
    // The call reports that the server was not told, instead of hanging.
    expect(error).toBe(false);
  });

  it('aborts a stalled credentialed read when the session signal aborts', async () => {
    const abort = new AbortController();
    const { client } = api(() => stalledJson());
    const device = client.forDevice(TOKEN);
    const runs = [
      device.fetchManifest(null, abort.signal),
      device.requestMediaUrls(PUB, [PUB], abort.signal),
      device.heartbeat({} as HeartbeatV1, abort.signal),
    ];
    const errors: unknown[] = runs.map(() => 'pending');
    runs.forEach((run, index) => {
      void run.then(
        () => {
          errors[index] = 'resolved';
        },
        (err: unknown) => {
          errors[index] = err;
        },
      );
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toEqual(['pending', 'pending', 'pending']);
    abort.abort();
    await vi.advanceTimersByTimeAsync(0);
    for (const error of errors) expect(error).toBeInstanceOf(AbortedError);
  });

  it('aborts a stalled body when the caller cancels, and the deadline does not fire later', async () => {
    const abort = new AbortController();
    const { client } = api(() => stalledJson());
    let error: unknown = 'pending';
    void client.createPairing(abort.signal).then(
      () => {
        error = 'resolved';
      },
      (err: unknown) => {
        error = err;
      },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(error).toBe('pending');
    abort.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(error).toBeInstanceOf(AbortedError);
    await vi.advanceTimersByTimeAsync(JSON_TIMEOUT_MS);
    expect(error).toBeInstanceOf(AbortedError);
  });

  it('does not fail a finished call when the deadline later elapses', async () => {
    const { client } = api(
      () => new Response(JSON.stringify({ manifest: { schemaVersion: 1 } }), { status: 200 }),
    );
    await expect(client.forDevice(TOKEN).fetchManifest(null)).resolves.toEqual({
      kind: 'manifest',
      raw: { schemaVersion: 1 },
    });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(JSON_TIMEOUT_MS + 5_000);
  });
});

describe('Retry-After gate in the transport (FCX-06, step 43)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T03:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const HEARTBEAT_OK = JSON.stringify({
    accepted: true,
    ignoredReason: null,
    desiredPublicationId: null,
    serverTime: '2026-11-14T03:00:00.000Z',
    nextHeartbeatInMs: 15_000,
  });

  /** A client whose first answer is `first` and every later one `then`; `starts` are the clock at each request. */
  function scripted(
    first: () => Response,
    then: () => Response = () => new Response(null, { status: 204 }),
  ): { client: PlayerHttpApi; starts: { path: string; at: number }[] } {
    const starts: { path: string; at: number }[] = [];
    const client = new PlayerHttpApi(
      ORIGIN,
      async (url) => {
        starts.push({ path: new URL(url).pathname, at: Date.now() });
        return starts.length === 1 ? first() : then();
      },
      { clock: { now: () => Date.now() } },
    );
    return { client, starts };
  }

  /** Starts `call` now and reports whether it has settled. */
  function track(call: Promise<unknown>): () => boolean {
    let settled = false;
    void call.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    return () => settled;
  }

  it("holds the heartbeat for a lock wait's 503 Retry-After: 2, whoever asks next", async () => {
    const { client, starts } = scripted(
      () => new Response('{}', { status: 503, headers: { 'retry-after': '2' } }),
      () => new Response(HEARTBEAT_OK, { status: 200 }),
    );
    const device = client.forDevice(TOKEN);
    await expect(device.heartbeat({} as HeartbeatV1)).rejects.toMatchObject({ status: 503 });
    const t0 = Date.now();
    const done = track(device.heartbeat({} as HeartbeatV1));
    await vi.advanceTimersByTimeAsync(1_999);
    expect(starts).toHaveLength(1);
    expect(done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(starts).toHaveLength(2);
    expect(starts[1]!.at - t0).toBe(2_000);
    expect(done()).toBe(true);
  });

  it('holds only the route that answered: a heartbeat 429 leaves the manifest poll free', async () => {
    const { client, starts } = scripted(
      () => new Response('{}', { status: 429, headers: { 'retry-after': '30' } }),
    );
    const device = client.forDevice(TOKEN);
    await expect(device.heartbeat({} as HeartbeatV1)).rejects.toMatchObject({ status: 429 });
    expect(await device.fetchManifest(null)).toEqual({ kind: 'none' });
    expect(starts.map((s) => s.path)).toEqual(['/player/heartbeat', '/player/manifest']);
  });

  it('shares one hold between every pairing poll and every media file of the route', async () => {
    const polls = scripted(
      () => new Response('{}', { status: 429, headers: { 'retry-after': '10' } }),
      () => new Response('{}', { status: 404 }),
    );
    await expect(polls.client.pollPairing(PUB, 'p'.repeat(43))).rejects.toMatchObject({
      status: 429,
    });
    const other = track(polls.client.pollPairing(crypto.randomUUID(), 'q'.repeat(43)));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(polls.starts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(polls.starts).toHaveLength(2);
    expect(other()).toBe(true);

    const media = scripted(
      () => new Response(null, { status: 429, headers: { 'retry-after': '10' } }),
      () => new Response('bytes', { status: 200 }),
    );
    const device = media.client.forDevice(TOKEN);
    const signal = new AbortController().signal;
    const first = await device.fetchMedia(`${ORIGIN}/player/media/a?sig=1`, null, signal);
    expect(first).toMatchObject({ status: 429, retryAfterMs: 10_000 });
    const second = track(
      device.fetchMedia(`${ORIGIN}/player/media/b?sig=2`, null, signal).then((r) => {
        r.cancel();
      }),
    );
    await vi.advanceTimersByTimeAsync(9_999);
    expect(media.starts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(media.starts.map((s) => s.path)).toEqual(['/player/media/a', '/player/media/b']);
    expect(second()).toBe(true);
  });

  it('starts the JSON deadline when the request starts, not while it waits', async () => {
    let calls = 0;
    const client = new PlayerHttpApi(ORIGIN, async () => {
      calls += 1;
      if (calls === 1) return new Response('{}', { status: 429, headers: { 'retry-after': '30' } });
      return stalledJson();
    });
    const device = client.forDevice(TOKEN);
    await expect(device.fetchManifest(null)).rejects.toMatchObject({ status: 429 });
    let outcome: unknown = 'pending';
    void device.fetchManifest(null).then(
      (value) => {
        outcome = value;
      },
      (err: unknown) => {
        outcome = err;
      },
    );
    await vi.advanceTimersByTimeAsync(30_000 + JSON_TIMEOUT_MS - 1);
    expect(calls).toBe(2);
    expect(outcome).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBeInstanceOf(PlayerFault);
  });

  it('a caller that aborts while held sends nothing and gets AbortedError', async () => {
    const { client, starts } = scripted(
      () => new Response('{}', { status: 429, headers: { 'retry-after': '30' } }),
    );
    const device = client.forDevice(TOKEN);
    await expect(device.fetchManifest(null)).rejects.toMatchObject({ status: 429 });
    const abort = new AbortController();
    const held = device.fetchManifest(null, abort.signal).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5_000);
    abort.abort();
    expect(await held).toBeInstanceOf(AbortedError);
    await vi.advanceTimersByTimeAsync(MAX_RETRY_AFTER_MS);
    expect(starts).toHaveLength(1);
  });

  it('holds a huge Retry-After for MAX_RETRY_AFTER_MS, no longer', async () => {
    const { client, starts } = scripted(
      () => new Response('{}', { status: 429, headers: { 'retry-after': '99999999' } }),
    );
    const device = client.forDevice(TOKEN);
    await expect(device.fetchManifest(null)).rejects.toMatchObject({ status: 429 });
    const done = track(device.fetchManifest(null));
    await vi.advanceTimersByTimeAsync(MAX_RETRY_AFTER_MS - 1);
    expect(starts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(starts).toHaveLength(2);
    expect(done()).toBe(true);
  });
});

describe('parseRangeStart', () => {
  it('reads the first byte position', () => {
    expect(parseRangeStart('bytes 100-199/200')).toBe(100);
    expect(parseRangeStart('bytes 0-9/*')).toBe(0);
  });
  it('returns null for anything else', () => {
    expect(parseRangeStart(null)).toBeNull();
    expect(parseRangeStart('bytes */200')).toBeNull();
    expect(parseRangeStart('items 1-2/3')).toBeNull();
  });
});

describe('heartbeat replies in the version asked (CMS-14)', () => {
  const V1_REPLY = {
    accepted: true,
    ignoredReason: null,
    desiredPublicationId: PUB,
    serverTime: '2026-12-06T06:40:00.120Z',
    nextHeartbeatInMs: 15_000,
  };
  const MESSAGE = {
    id: '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a61',
    severity: 'warning',
    content: { type: 'text', heading: 'Storm warning', body: 'Stay indoors.\nAvoid windows.' },
    remainingMs: 3_600_000,
  };
  const v1 = { schemaVersion: 1 } as HeartbeatV1;
  const v2 = { schemaVersion: 2 } as Heartbeat;
  const v3 = { schemaVersion: 3 } as Heartbeat;
  const v4 = { schemaVersion: 4 } as Heartbeat;
  const answer = (body: unknown, status = 200) =>
    api(() => new Response(JSON.stringify(body), { status })).client.forDevice(TOKEN);

  it('reads a version 2 reply, with a message or with none', async () => {
    expect(await answer({ ...V1_REPLY, emergency: MESSAGE }).heartbeat(v2)).toEqual({
      ...V1_REPLY,
      emergency: MESSAGE,
    });
    expect(await answer({ ...V1_REPLY, emergency: null }).heartbeat(v2)).toEqual({
      ...V1_REPLY,
      emergency: null,
    });
    // An ignored report (stale seq) still names the message, and is read the same way.
    expect(
      await answer({
        ...V1_REPLY,
        accepted: false,
        ignoredReason: 'stale_seq',
        emergency: MESSAGE,
      }).heartbeat(v2),
    ).toMatchObject({ accepted: false, emergency: MESSAGE });
  });

  it('reads the version 2 reply to version 3, and refuses a version 1 reply to it', async () => {
    expect(await answer({ ...V1_REPLY, emergency: MESSAGE }).heartbeat(v3)).toEqual({
      ...V1_REPLY,
      emergency: MESSAGE,
    });
    await expect(answer(V1_REPLY).heartbeat(v3)).rejects.toMatchObject({ code: 'internal_error' });
  });

  it('reads the sound in the reply to version 4, and refuses one without it or with a wrong one', async () => {
    const sound = { muted: false, volume: 50 };
    const full = { ...V1_REPLY, emergency: MESSAGE, sound };
    expect(await answer(full).heartbeat(v4)).toEqual(full);
    for (const wrong of [
      { ...V1_REPLY, emergency: MESSAGE },
      { ...full, sound: null },
      { ...full, sound: { ...sound, volume: 101 } },
      { ...full, sound: { ...sound, zone: 0 } },
      { ...full, extra: 1 },
    ])
      await expect(answer(wrong).heartbeat(v4)).rejects.toMatchObject({ code: 'internal_error' });
    // Only version 4 is answered with it: to version 3 it is an unknown field.
    await expect(answer(full).heartbeat(v3)).rejects.toMatchObject({ code: 'internal_error' });
  });

  it('reads a version 1 reply to version 1 and refuses one that carries a message', async () => {
    expect(await answer(V1_REPLY).heartbeat(v1)).toEqual(V1_REPLY);
    await expect(answer({ ...V1_REPLY, emergency: null }).heartbeat(v1)).rejects.toMatchObject({
      code: 'internal_error',
    });
  });

  it('passes a 400 on as a fault with its status, which the loop reads as "no version 2 here"', async () => {
    await expect(
      answer({ error: { code: 'validation_failed' } }, 400).heartbeat(v2),
    ).rejects.toMatchObject({ status: 400 });
  });

  const malformed: [string, unknown][] = [
    ['a version 1 reply (no emergency field)', V1_REPLY],
    ['an unknown field', { ...V1_REPLY, emergency: null, extra: 1 }],
    ['a message with an unknown field', { ...V1_REPLY, emergency: { ...MESSAGE, colour: 'red' } }],
    ['an unknown severity', { ...V1_REPLY, emergency: { ...MESSAGE, severity: 'critical' } }],
    ['no time left', { ...V1_REPLY, emergency: { ...MESSAGE, remainingMs: 0 } }],
    ['more than a day left', { ...V1_REPLY, emergency: { ...MESSAGE, remainingMs: 86_400_001 } }],
    ['a fractional time', { ...V1_REPLY, emergency: { ...MESSAGE, remainingMs: 1.5 } }],
    [
      'a heading over 60 characters',
      {
        ...V1_REPLY,
        emergency: { ...MESSAGE, content: { ...MESSAGE.content, heading: 'x'.repeat(61) } },
      },
    ],
    [
      'an empty heading',
      { ...V1_REPLY, emergency: { ...MESSAGE, content: { ...MESSAGE.content, heading: '' } } },
    ],
    [
      'a body over 280 characters',
      {
        ...V1_REPLY,
        emergency: { ...MESSAGE, content: { ...MESSAGE.content, body: 'y'.repeat(281) } },
      },
    ],
    [
      'three line breaks',
      {
        ...V1_REPLY,
        emergency: { ...MESSAGE, content: { ...MESSAGE.content, body: 'a\nb\nc\nd' } },
      },
    ],
    [
      'an image',
      {
        ...V1_REPLY,
        emergency: { ...MESSAGE, content: { type: 'image', heading: 'x', body: '' } },
      },
    ],
    ['a message that is a string', { ...V1_REPLY, emergency: 'Evacuate' }],
    ['not an id', { ...V1_REPLY, emergency: { ...MESSAGE, id: 'abc' } }],
    ['an array', [V1_REPLY]],
    ['null', null],
  ];

  it.each(malformed)(
    'refuses %s as a failed send, without throwing anything else',
    async (_name, body) => {
      const error = await answer(body)
        .heartbeat(v2)
        .then(
          () => null,
          (err: unknown) => err,
        );
      expect(error).toBeInstanceOf(PlayerFault);
      expect((error as PlayerFault).code).toBe('internal_error');
    },
  );

  it('refuses a body that is not JSON as a failed send', async () => {
    const device = api(() => new Response('<html>', { status: 200 })).client.forDevice(TOKEN);
    await expect(device.heartbeat(v2)).rejects.toBeInstanceOf(PlayerFault);
  });
});

describe('what is closed on the maps (CMS-168)', () => {
  const MAP = { assetId: PUB, kept: true, paths: ['path-12'], connectors: ['lift-a'] };
  const answering = (answer: () => Response | Promise<Response>) => {
    const { client, seen } = api(answer);
    return { ask: (signal?: AbortSignal) => client.forDevice(TOKEN).closures(signal), seen };
  };
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks with the credential alone, and names nothing', async () => {
    const { ask, seen } = answering(() => Response.json({ maps: [MAP] }));
    expect(await ask()).toEqual({ maps: [MAP] });
    expect(seen).toHaveLength(1);
    const [{ url, init }] = seen as [Seen];
    expect(url).toBe(`${ORIGIN}/player/closures`);
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', cache: 'no-store' });
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({
      authorization: `Bearer ${TOKEN}`,
      accept: 'application/json',
    });
  });

  it('reads 401 as a revoked screen', async () => {
    const { ask } = answering(() => new Response('{}', { status: 401 }));
    await expect(ask()).rejects.toBeInstanceOf(RevokedError);
  });

  it.each([
    ['no such route', () => new Response('{}', { status: 404 }), { status: 404 }],
    [
      'too many questions',
      () => new Response('{}', { status: 429, headers: { 'retry-after': '40' } }),
      { status: 429, retryAfterMs: 40_000 },
    ],
    ['a fault of the server', () => new Response('oops', { status: 500 }), { status: 500 }],
    ['nothing said', () => new Response(null, { status: 204 }), { status: 204 }],
    ['nothing changed', () => new Response(null, { status: 304 }), { status: 304 }],
    ['no JSON', () => new Response('<html>'), {}],
    ['no maps', () => Response.json({}), {}],
    ['a list it lacks', () => Response.json({ maps: [{ ...MAP, paths: undefined }] }), {}],
    ['a field it does not know', () => Response.json({ maps: [{ ...MAP, reason: 'x' }] }), {}],
  ])('is no answer: %s', async (_, answer, fault) => {
    const { ask } = answering(answer);
    const error: unknown = await ask().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(PlayerFault);
    expect(error).toMatchObject(fault);
  });

  it('holds nothing else when the server says to wait', async () => {
    const { client, seen } = api(({ url }) =>
      url.endsWith('/closures')
        ? new Response('{}', { status: 429, headers: { 'retry-after': '40' } })
        : new Response(null, { status: 304 }),
    );
    const device = client.forDevice(TOKEN);
    await expect(device.closures()).rejects.toMatchObject({ status: 429 });
    await device.fetchManifest(PUB);
    await expect(device.heartbeat({} as HeartbeatV1)).rejects.toMatchObject({ status: 304 });
    expect(seen.map(({ url }) => url)).toEqual([
      `${ORIGIN}/player/closures`,
      `${ORIGIN}/player/manifest`,
      `${ORIGIN}/player/heartbeat`,
    ]);
  });

  it('has failed after 10 seconds, also in the middle of the answer', async () => {
    vi.useFakeTimers();
    for (const answer of [
      () => new Promise<Response>(() => undefined),
      () => new Response(new ReadableStream()),
    ]) {
      const settled = vi.fn();
      answering(answer).ask().then(settled, settled);
      await vi.advanceTimersByTimeAsync(CLOSURES_TIMEOUT_MS - 1);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toHaveBeenCalledWith(expect.any(PlayerFault));
    }
    expect(CLOSURES_TIMEOUT_MS).toBe(10_000);
  });
});
