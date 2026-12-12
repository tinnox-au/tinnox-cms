// The loopback server's refusals, proved by real requests to a listening server
// (docs/linux-player-build-plan.md, section 2.3; step 6). Every answer any test here receives is
// also checked for Access-Control-* headers.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import {
  LOCAL_REQUEST_HEADER,
  LOCAL_REQUEST_HEADER_VALUE,
  PLAYER_SECURITY_HEADERS,
} from '@tinnox/player-state';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createLog } from './log.ts';
import type { LocalRoute, RouteHeaders } from './routes.ts';
import { SLOW_REQUEST_MS, startSupervisorServer, type RunningSupervisor } from './server.ts';
import {
  request as rawRequest,
  sendRaw,
  type RawResponse,
  type RequestParts,
} from './test-http.test-support.ts';

const SECRET = 'OUTSIDE-THE-BUNDLE';
const INDEX = '<!doctype html><title>player</title>';

const testRoutes: readonly LocalRoute[] = [
  {
    method: 'POST',
    path: '/local/echo',
    name: 'echo',
    body: { kind: 'buffered', maxBytes: 16 },
    handle: async (request) => ({ status: 200, json: { length: request.body?.length ?? -1 } }),
  },
  {
    method: 'PUT',
    path: '/local/upload/:name',
    name: 'upload',
    body: { kind: 'stream', maxBytes: 32 },
    handle: async (request) => {
      let length = 0;
      for await (const chunk of request.stream ?? []) {
        length += Buffer.isBuffer(chunk) ? chunk.length : 0;
      }
      return { status: 200, json: { name: request.params['name'] ?? null, length } };
    },
  },
  {
    // A route the page calls on a timer; `fail` in the body makes it refuse.
    method: 'POST',
    path: '/local/tick',
    name: 'tick',
    routine: true,
    body: { kind: 'buffered', maxBytes: 16 },
    handle: async (request) =>
      request.body?.toString('utf8') === 'fail'
        ? { status: 400, json: { error: 'invalid_request' } }
        : { status: 200, json: {} },
  },
  {
    // A read; `?wait=<ms>` makes it slow, `?missing` makes it answer 404.
    method: 'GET',
    path: '/local/peek',
    name: 'peek',
    body: { kind: 'none' },
    handle: async (request) => {
      const wait = Number(request.query.get('wait') ?? '0');
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      return request.query.has('missing')
        ? { status: 404, json: { error: 'not_found' } }
        : { status: 200, json: {} };
    },
  },
  {
    // A read the client takes at its own pace, like a video element's; the same options.
    method: 'GET',
    path: '/local/stream',
    name: 'stream',
    paced: true,
    body: { kind: 'none' },
    handle: async (request) => {
      const wait = Number(request.query.get('wait') ?? '0');
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      return request.query.has('missing')
        ? { status: 404, json: { error: 'not_found' } }
        : { status: 200, json: {} };
    },
  },
  {
    method: 'GET',
    path: '/local/boom',
    name: 'boom',
    body: { kind: 'none' },
    handle: async () => {
      throw new Error('route failed');
    },
  },
  {
    // A video element's read: a 206 whose body never ends, so only the client can end it.
    method: 'GET',
    path: '/local/endless',
    name: 'endless',
    paced: true,
    body: { kind: 'none' },
    handle: async () => ({
      status: 206,
      headers: { 'Content-Type': 'video/mp4' },
      stream: new Readable({
        read() {
          this.push(Buffer.alloc(64 * 1024, 1));
        },
      }),
    }),
  },
  {
    // A stream that fails after its headers and first bytes went out, as a read of the disk may.
    method: 'GET',
    path: '/local/broken',
    name: 'broken',
    paced: true,
    body: { kind: 'none' },
    handle: async () => {
      let pushed = false;
      const stream = new Readable({
        read() {
          if (pushed) return;
          pushed = true;
          this.push('first bytes');
          setTimeout(() => stream.destroy(new Error('disk read failed')), 20);
        },
      });
      return { status: 206, headers: { 'Content-Type': 'video/mp4' }, stream };
    },
  },
  {
    method: 'GET',
    path: '/local/cors',
    name: 'cors',
    body: { kind: 'none' },
    handle: async () => {
      // What a cast could pass past the types: reply.ts must still refuse it.
      const headers: RouteHeaders = Object.fromEntries([['Access-Control-Allow-Origin', '*']]);
      return { status: 200, headers, stream: Readable.from(['x']) };
    },
  },
];

let dir: string;
let server: RunningSupervisor;
let host: string;
let origin: string;
const logLines: string[] = [];
const responses: RawResponse[] = [];

async function send(parts: RequestParts): Promise<RawResponse> {
  const response = await rawRequest(server.port, parts);
  responses.push(response);
  return response;
}

/** A request with the server's own Host, and any other headers given. */
function get(target: string, headers: readonly (readonly [string, string])[] = [], method = 'GET') {
  return send({ method, target, headers: [['Host', host], ...headers] });
}

const LOCAL: readonly [string, string] = [LOCAL_REQUEST_HEADER, LOCAL_REQUEST_HEADER_VALUE];

const errorOf = (response: RawResponse): unknown =>
  response.body === '' ? null : (JSON.parse(response.body) as { error?: unknown }).error;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'supervisor-server-'));
  const real = join(dir, 'bundle-v1');
  await mkdir(join(real, 'assets', 'sub'), { recursive: true });
  await mkdir(join(real, 'local'), { recursive: true });
  await mkdir(join(dir, 'outside'), { recursive: true });
  await writeFile(join(real, 'index.html'), INDEX);
  await writeFile(join(real, 'assets', 'app-abc.js'), 'console.log(1);');
  await writeFile(join(real, 'assets', 'app-abc.css'), 'body{}');
  await writeFile(join(real, 'assets', 'data.unknownext'), 'bytes');
  await writeFile(join(real, 'local', 'secret.txt'), SECRET);
  await writeFile(join(real, '.hidden'), SECRET);
  await writeFile(join(dir, 'outside.txt'), SECRET);
  await writeFile(join(dir, 'outside', 'secret.txt'), SECRET);
  await symlink(join(dir, 'outside.txt'), join(real, 'link.js'));
  await symlink(join(dir, 'outside'), join(real, 'linked'));
  await symlink(join(real, 'index.html'), join(real, 'inside-link.html'));
  // A named pipe: opening it for reading would wait for a writer that never comes.
  execFileSync('mkfifo', [join(real, 'pipe.js')]);
  // The bundle directory itself is a link, as a later step may swap it to a new bundle.
  await symlink(real, join(dir, 'bundle'));
  server = await startSupervisorServer({
    host: '127.0.0.1',
    port: 0,
    bundleDir: join(dir, 'bundle'),
    log: createLog((line) => logLines.push(line)),
    routes: testRoutes,
    closeGraceMs: 100,
  });
  host = `127.0.0.1:${server.port}`;
  origin = `http://${host}`;
});

afterAll(async () => {
  await server.close();
  await rm(dir, { recursive: true, force: true });
});

describe('the Host header', () => {
  it('serves a request whose Host is exactly the server’s own', async () => {
    expect((await get('/')).status).toBe(200);
    expect((await get('/local/health')).status).toBe(200);
    expect(server.origin).toBe(origin);
  });

  it.each([
    ['another name for the same address (DNS rebinding)', 'evil.example:PORT'],
    ['another name without the port', 'evil.example'],
    ['localhost', 'localhost:PORT'],
    ['the address without the port', '127.0.0.1'],
    ['another port', '127.0.0.1:1'],
    ['the IPv6 loopback', '[::1]:PORT'],
    ['a trailing dot', '127.0.0.1.:PORT'],
    ['an empty value', ''],
  ])('refuses %s, for the bundle and for /local/', async (_name, value) => {
    const hostValue = value.replace('PORT', String(server.port));
    for (const target of ['/', '/index.html', '/local/health']) {
      const response = await send({ target, headers: [['Host', hostValue], LOCAL] });
      expect(response.status).toBe(421);
      expect(errorOf(response)).toBe('host_refused');
      expect(response.body).not.toContain('player');
    }
  });

  it('refuses a Host sent twice, whichever comes first', async () => {
    for (const pair of [
      [host, 'evil.example'],
      ['evil.example', host],
      [host, host],
    ]) {
      const response = await send({ target: '/', headers: pair.map((value) => ['Host', value]) });
      expect(response.status).toBe(421);
    }
  });

  it('refuses a request with no Host', async () => {
    // HTTP/1.0 may leave Host out, so the server's own check refuses it; Node refuses an HTTP/1.1
    // request without one before it reaches the server.
    const old = await send({ target: '/', version: '1.0' });
    expect(old.status).toBe(421);
    const current = await send({ target: '/' });
    expect(current.status).toBe(400);
    expect(current.body).not.toContain('player');
  });

  it('refuses the absolute form of a request target, which names its own host', async () => {
    for (const target of [`http://${host}/`, 'http://evil.example/local/health', '*']) {
      const response = await get(target);
      expect(response.status).toBe(400);
      expect(errorOf(response)).toBe('bad_target');
    }
  });
});

describe('same-origin requests to /local/', () => {
  it('accepts an Origin equal to the server’s and a same-origin Sec-Fetch-Site', async () => {
    const response = await get('/local/health', [
      ['Origin', origin],
      ['Sec-Fetch-Site', 'same-origin'],
    ]);
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ status: 'ok', alive: null });
  });

  it.each([
    'http://evil.example',
    'null',
    'http://localhost:PORT',
    'https://127.0.0.1:PORT',
    'http://127.0.0.1:PORT/',
    'http://127.0.0.1',
  ])('refuses the Origin %s', async (value) => {
    const response = await get('/local/health', [
      ['Origin', value.replace('PORT', String(server.port))],
    ]);
    expect(response.status).toBe(403);
    expect(errorOf(response)).toBe('origin_refused');
  });

  it('refuses an Origin sent twice, even when both are its own', async () => {
    const response = await get('/local/health', [
      ['Origin', origin],
      ['Origin', origin],
    ]);
    expect(response.status).toBe(403);
  });

  it.each(['cross-site', 'same-site', 'none', ''])('refuses Sec-Fetch-Site: %s', async (value) => {
    const response = await get('/local/health', [['Sec-Fetch-Site', value]]);
    expect(response.status).toBe(403);
    expect(errorOf(response)).toBe('fetch_site_refused');
  });

  it('checks every /local/ route, not only the health answer', async () => {
    const response = await get('/local/echo', [LOCAL, ['Origin', 'http://evil.example']], 'POST');
    expect(response.status).toBe(403);
    expect(errorOf(response)).toBe('origin_refused');
  });

  it('leaves the bundle to any site, since the kiosk opens it as a top-level page', async () => {
    const response = await get('/', [
      ['Sec-Fetch-Site', 'none'],
      ['Origin', 'http://evil.example'],
    ]);
    expect(response.status).toBe(200);
  });
});

describe(`the ${LOCAL_REQUEST_HEADER} header`, () => {
  it('lets a GET of the health answer through without it', async () => {
    expect((await get('/local/health')).status).toBe(200);
  });

  it('refuses every other /local/ request without it', async () => {
    for (const [method, target] of [
      ['POST', '/local/echo'],
      ['PUT', '/local/upload/a'],
      ['GET', '/local/boom'],
      ['GET', '/local/nope'],
      ['HEAD', '/local/health'],
      ['POST', '/local/health'],
    ] as const) {
      const response = await get(target, [], method);
      expect(response.status).toBe(403);
      if (method !== 'HEAD') expect(errorOf(response)).toBe('local_header_refused');
    }
  });

  it('refuses a wrong value and a repeated header', async () => {
    for (const headers of [
      [[LOCAL_REQUEST_HEADER, '0']],
      [[LOCAL_REQUEST_HEADER, 'true']],
      [LOCAL, LOCAL],
    ] as const) {
      const response = await get('/local/echo', headers, 'POST');
      expect(response.status).toBe(403);
    }
  });

  it('lets a request with it reach its route', async () => {
    const response = await send({
      method: 'POST',
      target: '/local/echo',
      headers: [['Host', host], LOCAL],
      body: 'hello',
    });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ length: 5 });
  });
});

describe('CORS', () => {
  it('refuses every preflight', async () => {
    for (const target of ['/local/echo', '/local/health', '/']) {
      const response = await get(
        target,
        [
          ['Origin', 'http://evil.example'],
          ['Access-Control-Request-Method', 'POST'],
          ['Access-Control-Request-Headers', LOCAL_REQUEST_HEADER.toLowerCase()],
        ],
        'OPTIONS',
      );
      expect(response.status).toBe(405);
      expect(errorOf(response)).toBe('options_refused');
    }
  });

  it('refuses a route that tries to send an Access-Control-* header', async () => {
    const response = await get('/local/cors', [LOCAL]);
    expect(response.status).toBe(500);
  });
});

describe('methods and paths', () => {
  it.each(['PATCH', 'PROPFIND', 'TRACE', 'MKCOL'])('refuses the method %s', async (method) => {
    for (const target of ['/', '/local/health']) {
      const response = await get(target, [LOCAL], method);
      expect(response.status).toBe(405);
      expect(errorOf(response)).toBe('method_refused');
    }
  });

  it('answers a CONNECT with nothing', async () => {
    await expect(
      sendRaw(server.port, `CONNECT ${host} HTTP/1.1\r\nHost: ${host}\r\n\r\n`),
    ).rejects.toThrow(/no complete answer/);
  });

  it('refuses a method a path does not answer', async () => {
    expect((await get('/local/health', [LOCAL], 'POST')).status).toBe(405);
    expect((await get('/local/echo', [LOCAL], 'GET')).status).toBe(405);
    expect((await get('/', [], 'POST')).status).toBe(405);
    expect((await get('/index.html', [], 'DELETE')).status).toBe(405);
  });

  it('answers 404 for a path nothing serves', async () => {
    for (const target of ['/local/nope', '/local', '/local/', '/local/health/x', '/nope.html']) {
      const response = await get(target, [LOCAL]);
      expect(response.status).toBe(404);
      expect(errorOf(response)).toBe('not_found');
    }
  });

  it('hands a route its path parameters, and refuses one with a dot or an escape', async () => {
    const ok = await send({
      method: 'PUT',
      target: '/local/upload/abc_DEF-1',
      headers: [['Host', host], LOCAL],
      body: '',
    });
    expect(JSON.parse(ok.body)).toEqual({ name: 'abc_DEF-1', length: 0 });
    for (const name of ['a.b', '..', '%2e%2e', 'a%2fb']) {
      const response = await get(`/local/upload/${name}`, [LOCAL], 'PUT');
      expect(response.status).toBe(404);
    }
  });
});

describe('request bodies', () => {
  const post = (target: string, body: string, method = 'POST') =>
    send({ method, target, headers: [['Host', host], LOCAL], body });

  it('takes a body up to the route’s limit and refuses a larger one', async () => {
    expect((await post('/local/echo', 'x'.repeat(16))).status).toBe(200);
    const large = await post('/local/echo', 'x'.repeat(17));
    expect(large.status).toBe(413);
    expect(errorOf(large)).toBe('body_too_large');
  });

  it('refuses a chunked body that passes the limit while it is read', async () => {
    const chunk = 'x'.repeat(10);
    const chunked = `${[1, 2].map(() => `a\r\n${chunk}\r\n`).join('')}0\r\n\r\n`;
    const response = await sendRaw(
      server.port,
      `POST /local/echo HTTP/1.1\r\nHost: ${host}\r\n${LOCAL_REQUEST_HEADER}: 1\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n${chunked}`,
    );
    responses.push(response);
    expect(response.status).toBe(413);
  });

  it('gives a stream route its body, and refuses one past the limit', async () => {
    const ok = await post('/local/upload/a', 'y'.repeat(32), 'PUT');
    expect(JSON.parse(ok.body)).toEqual({ name: 'a', length: 32 });
    expect((await post('/local/upload/a', 'y'.repeat(33), 'PUT')).status).toBe(413);
    // A chunked upload has no declared length: the limit stops it while the route reads.
    const chunk = 'y'.repeat(20);
    const response = await sendRaw(
      server.port,
      `PUT /local/upload/a HTTP/1.1\r\nHost: ${host}\r\n${LOCAL_REQUEST_HEADER}: 1\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n14\r\n${chunk}\r\n14\r\n${chunk}\r\n0\r\n\r\n`,
    );
    responses.push(response);
    expect(response.status).toBe(413);
  });

  it('refuses a body on a route or a file that takes none', async () => {
    expect((await post('/local/health', 'x', 'GET')).status).toBe(413);
    expect((await send({ target: '/', headers: [['Host', host]], body: 'x' })).status).toBe(413);
  });
});

describe('the bundle', () => {
  it('serves index.html for / with its content type and the player’s security headers', async () => {
    const response = await get('/');
    expect(response.status).toBe(200);
    expect(response.body).toBe(INDEX);
    expect(response.headers.get('content-type')).toEqual(['text/html; charset=utf-8']);
    expect(response.headers.get('cache-control')).toEqual(['no-cache']);
    for (const [name, value] of Object.entries(PLAYER_SECURITY_HEADERS)) {
      expect(response.headers.get(name.toLowerCase())).toEqual([value]);
    }
  });

  it('sends the security headers with every answer, a refusal too', async () => {
    for (const response of [
      await get('/local/health'),
      await get('/nope'),
      await get('/', [], 'PATCH'),
    ]) {
      for (const [name, value] of Object.entries(PLAYER_SECURITY_HEADERS)) {
        expect(response.headers.get(name.toLowerCase())).toEqual([value]);
      }
    }
  });

  it.each([
    ['/assets/app-abc.js', 'text/javascript; charset=utf-8'],
    ['/assets/app-abc.css', 'text/css; charset=utf-8'],
    ['/index.html', 'text/html; charset=utf-8'],
    ['/assets/data.unknownext', 'application/octet-stream'],
  ])('serves %s as %s', async (target, type) => {
    const response = await get(target);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toEqual([type]);
  });

  it('answers HEAD with the headers only', async () => {
    const response = await get('/assets/app-abc.js', [], 'HEAD');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-length')).toEqual([String('console.log(1);'.length)]);
    expect(response.body).toBe('');
  });

  it('lists no directory', async () => {
    for (const target of ['/assets', '/assets/', '/assets/sub', '/assets/sub/', '/linked/']) {
      const response = await get(target);
      expect(response.status).toBe(404);
      expect(response.body).not.toContain('app-abc');
    }
  });

  it.each([
    '/../outside.txt',
    '/assets/../../outside.txt',
    '/%2e%2e/outside.txt',
    '/%2E%2E/outside.txt',
    '/assets/%2e%2e/%2e%2e/outside.txt',
    '/%2e%2e%2foutside.txt',
    '/assets%2f..%2f..%2foutside.txt',
    '/..%5coutside.txt',
    '/%2fetc%2fpasswd',
    `/${encodeURIComponent(join(tmpdir(), 'outside.txt'))}`,
    '/.hidden',
    '/./index.html',
    '/link.js',
    '/linked/secret.txt',
    '/inside-link.html',
    '/index.html%00.js',
    '/%',
    '/assets//app-abc.js',
  ])('never serves %s', async (target) => {
    const response = await get(target);
    expect(response.status).toBe(404);
    expect(response.body).not.toContain(SECRET);
  });

  it('answers 404 for a named pipe at once, and goes on serving', async () => {
    // More requests than the file system's thread pool has threads (four by default): each one
    // that waited on the pipe would hold a thread, and the last request would never be answered.
    const pipes = await Promise.all(Array.from({ length: 6 }, () => get('/pipe.js')));
    expect(pipes.map((response) => response.status)).toEqual([404, 404, 404, 404, 404, 404]);
    expect((await get('/index.html')).status).toBe(200);
  }, 3_000);

  it('refuses a path that starts with two slashes', async () => {
    const response = await get('//etc/passwd');
    expect(response.status).toBe(400);
  });

  it('never serves a bundle file under /local/, however the path is written', async () => {
    for (const target of ['/local/secret.txt', '/%6cocal/secret.txt', '/LOCAL/secret.txt']) {
      const response = await get(target, [LOCAL]);
      expect(response.status).toBe(404);
      expect(response.body).not.toContain(SECRET);
    }
  });
});

describe('route errors', () => {
  it('answers 500 when a route fails, and logs the error’s name only', async () => {
    const response = await get('/local/boom', [LOCAL]);
    expect(response.status).toBe(500);
    expect(errorOf(response)).toBe('internal');
    expect(logLines.some((line) => line.includes('"route_failed"'))).toBe(true);
    expect(logLines.join('')).not.toContain('route failed');
  });
});

describe('the log', () => {
  it('writes no line for a read or a timer call that went well, and one when it fails or is slow', async () => {
    const logged = async (parts: RequestParts): Promise<unknown[]> => {
      const before = logLines.length;
      await send(parts);
      return logLines.slice(before).map((line): unknown => JSON.parse(line));
    };
    const local = [['Host', host], LOCAL] as const;
    // The requests of a page that plays: nothing reaches the journal.
    expect(await logged({ target: '/local/peek', headers: local })).toEqual([]);
    expect(await logged({ target: '/local/health', headers: [['Host', host]] })).toEqual([]);
    expect(await logged({ target: '/', headers: [['Host', host]] })).toEqual([]);
    expect(await logged({ method: 'HEAD', target: '/', headers: [['Host', host]] })).toEqual([]);
    expect(
      await logged({ method: 'POST', target: '/local/tick', headers: local, body: 'ok' }),
    ).toEqual([]);
    // The same requests when they do not go well.
    expect(await logged({ target: '/local/peek?missing', headers: local })).toMatchObject([
      { event: 'request', method: 'GET', route: 'peek', status: 404 },
    ]);
    expect(
      await logged({ method: 'POST', target: '/local/tick', headers: local, body: 'fail' }),
    ).toMatchObject([{ event: 'request', method: 'POST', route: 'tick', status: 400 }]);
    expect(await logged({ target: '/missing.js', headers: [['Host', host]] })).toMatchObject([
      { event: 'request', route: 'bundle', status: 404, code: 'not_found' },
    ]);
    expect(await logged({ target: '/local/peek', headers: [['Host', host]] })).toMatchObject([
      { event: 'request', route: 'refused', status: 403, code: 'local_header_refused' },
    ]);
    const [slow] = await logged({
      target: `/local/peek?wait=${SLOW_REQUEST_MS + 50}`,
      headers: local,
    });
    expect(slow).toMatchObject({ event: 'request', route: 'peek', status: 200 });
    expect((slow as { ms: number }).ms).toBeGreaterThanOrEqual(SLOW_REQUEST_MS);
  });

  it('writes no line for a read the client paces, however long it takes, but one when it fails', async () => {
    const before = logLines.length;
    const local = [['Host', host], LOCAL] as const;
    await send({ target: `/local/stream?wait=${SLOW_REQUEST_MS + 50}`, headers: local });
    expect(logLines.slice(before)).toEqual([]);
    await send({ target: '/local/stream?missing', headers: local });
    expect(logLines.slice(before).map((line): unknown => JSON.parse(line))).toMatchObject([
      { event: 'request', route: 'stream', status: 404 },
    ]);
  });

  it('writes one JSON line for a request that changed something, and for one it refused, with no header value, body, query or token', async () => {
    const before = logLines.length;
    await send({
      method: 'POST',
      target: '/local/echo?token=QUERY-SECRET',
      headers: [
        ['Host', host],
        LOCAL,
        ['Authorization', 'Bearer HEADER-SECRET'],
        ['Origin', origin],
        ['Cookie', 'session=COOKIE-SECRET'],
      ],
      body: 'BODY-SECRET',
    });
    await send({ target: '/index.html?x=QUERY-SECRET', headers: [['Host', 'evil.example']] });
    const lines = logLines.slice(before);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      const entry: unknown = JSON.parse(line);
      expect(entry).toMatchObject({ event: 'request' });
      for (const secret of ['QUERY-SECRET', 'HEADER-SECRET', 'COOKIE-SECRET', 'BODY-SECRET']) {
        expect(line).not.toContain(secret);
      }
      expect(line).not.toContain('evil.example');
      expect(line).not.toContain('/local/echo');
    }
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ route: 'echo', status: 200 });
    expect(JSON.parse(lines[1] ?? '')).toMatchObject({
      route: 'refused',
      status: 421,
      code: 'host_refused',
    });
  });
});

describe('Access-Control-* headers', () => {
  // Declared last, so it reads every answer the tests above received.
  it('appear in no answer the server sent', () => {
    expect(responses.length).toBeGreaterThan(50);
    for (const response of responses) {
      const names = [...response.headers.keys()].filter((name) =>
        name.startsWith('access-control-'),
      );
      expect(names).toEqual([]);
    }
  });
});

describe('the start gate of a trial (step 15, S3)', () => {
  it('answers /local/ 503 while starting, but the health answer, and every route after', async () => {
    let starting = true;
    const gated = await startSupervisorServer({
      host: '127.0.0.1',
      port: 0,
      bundleDir: join(dir, 'bundle'),
      log: () => undefined,
      routes: testRoutes,
      closeGraceMs: 100,
      starting: () => starting,
    });
    const own = `127.0.0.1:${gated.port}`;
    const at = (target: string, headers: readonly (readonly [string, string])[] = []) =>
      rawRequest(gated.port, { target, headers: [['Host', own], ...headers] });
    try {
      expect((await at('/local/health')).status).toBe(200);
      const held = await at('/local/cors', [LOCAL]);
      expect(held.status).toBe(503);
      expect(errorOf(held)).toBe('starting');
      // The refusals still come first, and the bundle is served.
      expect((await at('/local/cors')).status).toBe(403);
      expect((await at('/')).status).toBe(200);
      starting = false;
      expect((await at('/local/boom', [LOCAL])).status).toBe(500);
    } finally {
      await gated.close();
    }
  });
});

describe('a fixed page in place of the bundle (repair mode)', () => {
  it('serves the page at / and /index.html, and nothing of the bundle', async () => {
    const page = '<!doctype html><title>holding</title>';
    const holding = await startSupervisorServer({
      host: '127.0.0.1',
      port: 0,
      bundleDir: join(dir, 'bundle'),
      log: () => undefined,
      closeGraceMs: 100,
      page,
    });
    const own = `127.0.0.1:${holding.port}`;
    const at = (target: string) => rawRequest(holding.port, { target, headers: [['Host', own]] });
    try {
      for (const target of ['/', '/index.html']) {
        const answer = await at(target);
        expect(answer.status).toBe(200);
        expect(answer.body).toBe(page);
        expect(answer.headers.get('content-type')).toEqual(['text/html; charset=utf-8']);
        for (const [name, value] of Object.entries(PLAYER_SECURITY_HEADERS)) {
          expect(answer.headers.get(name.toLowerCase())).toEqual([value]);
        }
      }
      expect((await at('/assets/app-abc.js')).status).toBe(404);
      expect((await at('/local/health')).status).toBe(200);
    } finally {
      await holding.close();
    }
  });
});

/**
 * Sends a GET with the server's own Host and `headers`, and returns the first bytes of the answer.
 * With `abort`, the connection is closed as soon as they arrive, as a video element drops its
 * stream; without, the answer is read until the server closes the connection.
 */
function readStart(
  target: string,
  headers: readonly (readonly [string, string])[],
  abort: boolean,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port: server.port });
    let first = '';
    socket.on('data', (chunk: Buffer) => {
      if (first === '') first = chunk.toString('latin1');
      if (abort) {
        socket.destroy();
        resolve(first);
      }
    });
    socket.on('close', () => resolve(first));
    socket.on('error', reject);
    const lines = [`GET ${target} HTTP/1.1`, `Host: ${host}`];
    for (const [name, value] of headers) lines.push(`${name}: ${value}`);
    socket.write(`${lines.join('\r\n')}\r\n\r\n`, 'latin1');
  });
}

/** The log entries written since `before`, once one of them is a `request` line. */
async function requestLogged(before: number): Promise<Record<string, unknown>[]> {
  const entries = () =>
    logLines.slice(before).map((line) => JSON.parse(line) as Record<string, unknown>);
  await vi.waitFor(() => {
    expect(entries().some((entry) => entry['event'] === 'request')).toBe(true);
  });
  return entries();
}

describe('a client that closes the connection mid-stream (MC-B)', () => {
  it('logs the route, the status it sent and client_closed, not a failed request or a 500', async () => {
    const before = logLines.length;
    const start = await readStart('/local/endless', [LOCAL], true);
    expect(start).toMatch(/^HTTP\/1\.1 206 /);
    const entries = await requestLogged(before);
    expect(entries).toEqual([
      expect.objectContaining({
        event: 'request',
        method: 'GET',
        route: 'endless',
        status: 206,
        code: 'client_closed',
      }),
    ]);
  });

  it('logs a bundle file the same way, its client gone before the file was sent', async () => {
    // Larger than the loopback connection buffers, so the client leaves mid-file.
    await writeFile(join(dir, 'bundle-v1', 'assets', 'large.js'), Buffer.alloc(32 * 1024 * 1024));
    const before = logLines.length;
    const start = await readStart('/assets/large.js', [], true);
    expect(start).toMatch(/^HTTP\/1\.1 200 /);
    expect(await requestLogged(before)).toEqual([
      expect.objectContaining({
        event: 'request',
        route: 'bundle',
        status: 200,
        code: 'client_closed',
      }),
    ]);
  });

  it('still logs a stream that fails after its headers as a failed request', async () => {
    const before = logLines.length;
    const start = await readStart('/local/broken', [LOCAL], false);
    expect(start).toMatch(/^HTTP\/1\.1 206 /);
    const entries = await requestLogged(before);
    expect(entries).toMatchObject([
      { event: 'request_failed', error: 'Error' },
      { event: 'request', route: 'refused', status: 500, code: 'internal' },
    ]);
    expect(logLines.slice(before).join('')).not.toContain('disk read failed');
  });

  it('goes on serving after a client left', async () => {
    const response = await get('/local/peek', [LOCAL]);
    expect(response.status).toBe(200);
  });
});
