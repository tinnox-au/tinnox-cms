// The pointer (pointer.ts): its strict read, the trusted time from `Date`, and the request to the
// API with the device token, against the fake API of fake-host.test-support.ts.
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  PLAYER_UPDATE_MAX_SEQUENCE,
  PLAYER_UPDATE_PATH,
  PLAYER_UPDATE_PRODUCT,
  PlayerUpdatePointerSchema,
} from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startFakeHost, VirtualClock, type FakeHost } from './fake-host.test-support.ts';
import { deadlineFor, originOf, STALL_MS } from './http.ts';
import {
  fetchPointer,
  parseHttpDate,
  POINTER_MAX_BYTES,
  POINTER_PATH,
  readPointer,
} from './pointer.ts';
import { TEST_PRODUCT } from './release.test-support.ts';
import { MAX_SEQUENCE, PRODUCT } from './release.ts';

const TOKEN = 'A'.repeat(43);
const HASH = 'a'.repeat(64);
const bytes = (value: unknown) =>
  Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
const good = {
  product: TEST_PRODUCT,
  target: { sequence: 13, manifestSha256: HASH },
  keysetVersion: 2,
};

describe('readPointer', () => {
  it('reads a pointer with a target and one without', () => {
    expect(readPointer(bytes(good), TEST_PRODUCT)).toEqual({
      product: TEST_PRODUCT,
      target: { sequence: 13, manifestHash: HASH },
      keysetVersion: 2,
    });
    expect(readPointer(bytes({ ...good, target: null }), TEST_PRODUCT)).toMatchObject({
      target: null,
    });
  });

  it.each([
    ['not JSON', '{'],
    ['an array', '[]'],
    ['an unknown field', { ...good, channel: 'beta' }],
    ['a missing field', { product: TEST_PRODUCT, target: null }],
    ['a target with an unknown field', { ...good, target: { ...good.target, extra: 1 } }],
    ['a sequence of 0', { ...good, target: { sequence: 0, manifestSha256: HASH } }],
    ['a fractional sequence', { ...good, target: { sequence: 1.5, manifestSha256: HASH } }],
    ['an upper-case hash', { ...good, target: { sequence: 1, manifestSha256: 'A'.repeat(64) } }],
    ['a short hash', { ...good, target: { sequence: 1, manifestSha256: 'a'.repeat(63) } }],
    ['a key set version of 0', { ...good, keysetVersion: 0 }],
    ['a key set version as a string', { ...good, keysetVersion: '2' }],
    ['a product that is no name', { ...good, product: 'Player Device' }],
    ['bytes that are not UTF-8', Buffer.from([0x7b, 0xff, 0x7d])],
  ])('refuses %s', (_name, body) => {
    expect(readPointer(Buffer.isBuffer(body) ? body : bytes(body), TEST_PRODUCT)).toBe('pointer');
  });

  it('refuses a pointer for another product', () => {
    expect(readPointer(bytes({ ...good, product: 'player-other' }), TEST_PRODUCT)).toBe(
      'wrong_product',
    );
  });
});

describe('the pointer contract (@tinnox/contracts)', () => {
  it("holds the release format's product names and largest sequence, and the path asked", () => {
    // The contract cannot import the frozen release format, so it has its own copy of each.
    expect(PLAYER_UPDATE_PRODUCT.source).toBe(PRODUCT.source);
    expect(PLAYER_UPDATE_MAX_SEQUENCE).toBe(MAX_SEQUENCE);
    expect(`/${POINTER_PATH.join('/')}`).toBe(PLAYER_UPDATE_PATH);
  });

  it('is the shape the device reads: what the schema takes, the device takes', () => {
    expect(PlayerUpdatePointerSchema.safeParse(good).success).toBe(true);
    expect(PlayerUpdatePointerSchema.safeParse({ ...good, target: null }).success).toBe(true);
    const largest = { ...good, target: { sequence: MAX_SEQUENCE, manifestSha256: HASH } };
    expect(readPointer(bytes(largest), TEST_PRODUCT)).toMatchObject({
      target: { sequence: MAX_SEQUENCE },
    });
    const past = { ...good, target: { sequence: MAX_SEQUENCE + 1, manifestSha256: HASH } };
    expect(readPointer(bytes(past), TEST_PRODUCT)).toBe('pointer');
  });

  it('never grows: a field added to the answer is refused by every device', () => {
    // Why the contract says a new fact gets a new path.
    expect(PlayerUpdatePointerSchema.safeParse({ ...good, channel: 'beta' }).success).toBe(false);
    expect(readPointer(bytes({ ...good, channel: 'beta' }), TEST_PRODUCT)).toBe('pointer');
  });
});

describe('parseHttpDate', () => {
  it('reads IMF-fixdate', () => {
    expect(parseHttpDate('Fri, 04 Dec 2026 01:02:03 GMT')).toBe(Date.UTC(2026, 11, 4, 1, 2, 3));
  });

  it.each([
    null,
    'Friday, 04-Dec-26 01:02:03 GMT',
    'Fri Dec  4 01:02:03 2026',
    'Thu, 04 Dec 2026 01:02:03 GMT',
    'Mon, 31 Nov 2026 01:02:03 GMT',
    'Fri, 04 Dec 2026 24:02:03 GMT',
    'Fri, 04 Dec 2026 01:02:03 UTC',
    '2026-12-04T01:02:03Z',
  ])('refuses %s', (value) => {
    expect(parseHttpDate(value)).toBeNull();
  });
});

describe('the origin check', () => {
  it('takes an https origin, and http on loopback only', () => {
    expect(originOf('https://api.example.test')?.origin).toBe('https://api.example.test');
    expect(originOf('http://127.0.0.1:8080')).not.toBeNull();
    for (const bad of [
      'http://api.example.test',
      'https://api.example.test/',
      'https://api.example.test/player',
      'https://user@api.example.test',
      'https://api.example.test?x=1',
      'ftp://api.example.test',
      'not a url',
    ]) {
      expect(originOf(bad)).toBeNull();
    }
  });
});

describe('fetchPointer', () => {
  let host: FakeHost;
  const clock = new VirtualClock();
  const ask = (token: string | null = TOKEN) =>
    fetchPointer({ apiOrigin: host.apiOrigin, token, product: TEST_PRODUCT, clock });

  beforeEach(async () => {
    host = await startFakeHost();
  });
  afterEach(async () => {
    await host.close();
  });

  it('sends the token to the API and takes the Date as the trusted time', async () => {
    host.offer({ sequence: 13, manifestHash: HASH }, 2);
    host.pointer.date = 'Fri, 04 Dec 2026 01:02:03 GMT';
    clock.advance(5_000);
    const result = await ask();
    expect(result).toEqual({
      kind: 'pointer',
      pointer: {
        product: TEST_PRODUCT,
        target: { sequence: 13, manifestHash: HASH },
        keysetVersion: 2,
      },
      time: { dateMs: Date.UTC(2026, 11, 4, 1, 2, 3), receivedAt: clock.now() },
    });
    expect(host.requests).toEqual([
      { server: 'api', path: '/player/update', range: null, authorization: `Bearer ${TOKEN}` },
    ]);
  });

  it('trusts no Date from an answer with an Age, without no-store, or with none', async () => {
    host.offer(null);
    host.pointer.age = '30';
    expect(await ask()).toMatchObject({ kind: 'pointer', time: null });
    host.pointer.age = null;
    host.pointer.cacheControl = 'max-age=60';
    expect(await ask()).toMatchObject({ kind: 'pointer', time: null });
    host.pointer.cacheControl = 'private, no-store';
    host.pointer.date = null;
    expect(await ask()).toMatchObject({ kind: 'pointer', time: null });
  });

  it('reads 401 as a refused token and 404 as no updates offered, both with the time', async () => {
    host.pointer = { status: 401, body: null };
    expect(await ask()).toMatchObject({ kind: 'refused', time: { receivedAt: clock.now() } });
    host.pointer = { status: 404, body: null };
    expect(await ask()).toMatchObject({ kind: 'not_offered', time: { receivedAt: clock.now() } });
  });

  it('sends nothing without a token, or with one that is not a token', async () => {
    expect(await ask(null)).toEqual({
      kind: 'failed',
      reason: 'no_token',
      status: null,
      cause: null,
    });
    expect(await ask('A'.repeat(42) + '\n')).toMatchObject({ reason: 'no_token' });
    expect(host.requests).toEqual([]);
  });

  it("says how a request that got no answer failed: the network stack's own code", async () => {
    // The API's port, with nothing listening on it any more.
    const origin = host.apiOrigin;
    await host.close();
    const result = await fetchPointer({
      apiOrigin: origin,
      token: TOKEN,
      product: TEST_PRODUCT,
      clock,
    });
    expect(result).toEqual({
      kind: 'failed',
      reason: 'network',
      status: null,
      cause: 'ECONNREFUSED',
    });
    host = await startFakeHost();
  });

  it('refuses an origin that is not one, and asks nothing', async () => {
    const result = await fetchPointer({
      apiOrigin: `${host.apiOrigin}/x`,
      token: TOKEN,
      product: TEST_PRODUCT,
      clock,
    });
    expect(result).toMatchObject({ kind: 'failed', reason: 'origin' });
    expect(host.requests).toEqual([]);
  });

  it('refuses a redirect, another status, a body over 16 KiB and one that is not JSON', async () => {
    host.pointer = { status: 302, body: null };
    expect(await ask()).toMatchObject({ kind: 'failed', reason: 'redirect' });
    host.pointer = { status: 500, body: null };
    expect(await ask()).toMatchObject({ kind: 'failed', reason: 'status', status: 500 });
    host.offer(null);
    host.pointer.body = `{"product":"${TEST_PRODUCT}","target":null,"keysetVersion":1${' '.repeat(POINTER_MAX_BYTES)}}`;
    expect(await ask()).toMatchObject({ kind: 'failed', reason: 'too_large' });
    host.offer(null);
    host.pointer.contentType = 'text/html';
    expect(await ask()).toMatchObject({ kind: 'failed', reason: 'content_type' });
    host.offer(null);
    host.pointer.body = { ...good, extra: true };
    expect(await ask()).toMatchObject({ kind: 'failed', reason: 'pointer', status: 200 });
  });

  it('fails as the network when nothing listens', async () => {
    const origin = host.apiOrigin;
    await host.close();
    const result = await fetchPointer({
      apiOrigin: origin,
      token: TOKEN,
      product: TEST_PRODUCT,
      clock,
    });
    expect(result).toMatchObject({ kind: 'failed', reason: 'network' });
    host = await startFakeHost();
  });

  it('ends an answer that trickles one byte inside each stall limit at its deadline', async () => {
    // A server that sends the headers, then one byte whenever the test says.
    let response: ServerResponse | null = null;
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.write('{');
      response = res;
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const pending = Symbol('pending');
    let settled: unknown = pending;
    void fetchPointer({
      apiOrigin: `http://127.0.0.1:${port}`,
      token: TOKEN,
      product: TEST_PRODUCT,
      clock,
    }).then((result) => (settled = result));
    const realWait = () => new Promise((resolve) => setTimeout(resolve, 50));
    try {
      while (response === null) await realWait();
      await realWait();
      const deadline = deadlineFor(POINTER_MAX_BYTES);
      // A byte every 50 s keeps the stall limit away; the deadline still ends it.
      for (let at = 0; at + 50_000 < deadline; at += 50_000) {
        clock.advance(50_000);
        (response as ServerResponse).write(' ');
        await realWait();
        expect(settled).toBe(pending);
      }
      // The last byte came at 50 s, so the stall limit would end it only at 50 s + STALL_MS.
      expect(50_000 + STALL_MS).toBeGreaterThan(100_000);
      clock.advance(50_000);
      await realWait();
      expect(settled).toEqual({
        kind: 'failed',
        reason: 'deadline',
        status: null,
        cause: null,
      });
    } finally {
      (response as ServerResponse | null)?.destroy();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
