// The fetcher's relay (docs/linux-player-update-design.md, section 15): what it passes on, what it
// refuses, and that a request never leaves for an address under neither of its two bases.
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import { connect, createServer as createNetServer, type AddressInfo, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { FetcherConfig } from './config.ts';
import {
  askFetcher,
  startFetcher,
  startHost,
  type TestFetcher,
  type TestHost,
} from './fetcher.test-support.ts';
import {
  ABOUT_PATH,
  answerHeaders,
  CAUSE_HEADER,
  FAILURE_HEADER,
  RELAY_LIMITS,
  requestOptions,
  STATUS_HEADER,
  targetOf,
  upstreamHeaders,
  USER_AGENT,
} from './relay.ts';

const TOKEN = `Bearer ${'t'.repeat(43)}`;
const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

async function host(handler: Handler): Promise<TestHost> {
  const made = await startHost(handler);
  closers.push(() => made.close());
  return made;
}

const plain: Handler = (req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end(`asked ${req.url ?? ''}`);
};

/** An API host, a file host (under `/releases`) and a third host the fetcher was never told of. */
async function rig(
  handlers: { api?: Handler; files?: Handler } = {},
  limits: Parameters<typeof startFetcher>[1] = {},
  now?: () => number,
): Promise<{ api: TestHost; files: TestHost; other: TestHost; fetcher: TestFetcher }> {
  const api = await host(handlers.api ?? plain);
  const files = await host(handlers.files ?? plain);
  const other = await host(plain);
  const fetcher = await startFetcher(
    { apiOrigin: api.origin, fileBase: `${files.origin}/releases` },
    limits,
    now,
  );
  closers.push(() => fetcher.close());
  return { api, files, other, fetcher };
}

const CONFIG: FetcherConfig = {
  socketPath: '/run/tinnox-fetcher/fetcher.sock',
  apiOrigin: 'https://api.example.test',
  fileBase: 'https://files.example.test/releases',
};

describe('[B19.9] the address a request may name', () => {
  it.each([
    ['the pointer', 'https://api.example.test/player/update', true],
    ['a later route of the API', 'https://api.example.test/player/update/v2?since=12', true],
    [
      'a release file',
      `https://files.example.test/releases/player-device-linux/13/${'a'.repeat(64)}`,
      false,
    ],
    ['a key set', 'https://files.example.test/releases/player-device-linux/keyset-2', false],
  ])('takes %s', (_name, address, api) => {
    const target = targetOf(CONFIG, address);
    expect(target).toMatchObject({ api });
    expect(typeof target === 'string' ? null : target.url.href).toBe(address);
  });

  it('takes a query as long as an address a host signs', () => {
    const signed = `https://files.example.test/releases/p/13/file?X-Amz-Security-Token=${'A'.repeat(3000)}&X-Amz-Signature=${'0'.repeat(64)}`;
    expect(targetOf(CONFIG, signed)).toMatchObject({ api: false });
  });

  it.each([
    ['another host', 'https://evil.example.test/player/update'],
    ['a host that only starts like the API', 'https://api.example.test.evil.example/player/update'],
    ['the API on another port', 'https://api.example.test:8443/player/update'],
    ['the API over http', 'http://api.example.test/player/update'],
    ['the file host outside its base', 'https://files.example.test/other/13/release.json'],
    [
      'the file host, a path that only starts like its base',
      'https://files.example.test/releases-old/13',
    ],
    ['the file base itself', 'https://files.example.test/releases'],
    ['a loopback address', 'http://127.0.0.1:7421/local/state'],
  ])('refuses %s as a destination', (_name, address) => {
    expect(targetOf(CONFIG, address)).toBe('destination');
  });

  it.each([
    ['no address', undefined],
    ['an empty address', ''],
    ['something that is not an address', 'player/update'],
    ['a user before the host', 'https://user@api.example.test/player/update'],
    [
      'the API named before another host',
      'https://api.example.test@evil.example.test/player/update',
    ],
    ['a path that climbs out', 'https://files.example.test/releases/../secret'],
    ['an encoded slash', 'https://files.example.test/releases/a%2Fb'],
    ['an empty segment', 'https://api.example.test/player//update'],
    ['a trailing slash', 'https://api.example.test/player/update/'],
    ['the origin alone', 'https://api.example.test/'],
    ['a host in capitals', 'https://API.example.test/player/update'],
    ['the default port written out', 'https://api.example.test:443/player/update'],
    ['a backslash', 'https://api.example.test\\player\\update'],
    ['a fragment', 'https://api.example.test/player/update#x'],
    ['an empty query', 'https://api.example.test/player/update?'],
    ['two queries', 'https://api.example.test/player/update?a=1?b=2'],
    [
      'a query with an address in it',
      'https://api.example.test/player/update?to=https://evil.example',
    ],
    ['a space', 'https://api.example.test/player/up date'],
    ['a line feed', 'https://api.example.test/player/update\nx: y'],
    ['seventeen segments', `https://api.example.test/${Array(17).fill('a').join('/')}`],
    ['a segment of 3,000 characters', `https://api.example.test/${'a'.repeat(3000)}`],
    ['a query of 4,097 characters', `https://api.example.test/player/update?${'a'.repeat(4097)}`],
  ])('refuses %s as a request', (_name, address) => {
    expect(targetOf(CONFIG, address)).toBe('request');
  });
});

describe('[B19.9] the headers sent to a host', () => {
  const api = { url: new URL('https://api.example.test/player/update'), api: true };
  const file = { url: new URL('https://files.example.test/releases/p/1/release.json'), api: false };

  it('sends its own name and asks for no compression, whatever the request held', () => {
    expect(
      upstreamHeaders(
        { 'user-agent': 'x', 'accept-encoding': 'gzip', cookie: 'a=b', host: 'h' },
        file,
      ),
    ).toEqual({ 'accept-encoding': 'identity', 'user-agent': USER_AGENT });
  });

  it('passes a token on to the API origin only', () => {
    expect(upstreamHeaders({ authorization: TOKEN }, api)).toMatchObject({ authorization: TOKEN });
    expect(upstreamHeaders({ authorization: TOKEN }, file)).toBe('authorization');
  });

  it('passes a range and an accept on', () => {
    expect(upstreamHeaders({ range: 'bytes=4096-', accept: 'application/json' }, file)).toEqual({
      'accept-encoding': 'identity',
      'user-agent': USER_AGENT,
      range: 'bytes=4096-',
      accept: 'application/json',
    });
  });

  it('passes on the three headers that make a request conditional', () => {
    const conditional = {
      'if-range': '"abc123"',
      'if-none-match': 'W/"abc123"',
      'if-modified-since': 'Tue, 08 Dec 2026 03:00:00 GMT',
    };
    expect(upstreamHeaders(conditional, file)).toMatchObject(conditional);
  });

  it('asks on a connection of its own, and gives each address of a host seconds, not Node’s 250 ms', () => {
    expect(requestOptions({ accept: 'a/b' }, RELAY_LIMITS)).toEqual({
      method: 'GET',
      headers: { accept: 'a/b' },
      agent: false,
      autoSelectFamilyAttemptTimeout: 5_000,
    });
  });

  it.each([
    ['a token that is not a bearer token', { authorization: 'Basic dXNlcjpwYXNz' }],
    ['a token with a line break', { authorization: 'Bearer abc\r\nx-injected: 1' }],
    ['a range of two parts', { range: 'bytes=0-1,5-9' }],
    ['a range in another unit', { range: 'items=0-1' }],
    ['an accept with a control character', { accept: 'text/plain\u0001' }],
    ['a condition with a line break', { 'if-none-match': '"a"\r\nx-injected: 1' }],
  ])('refuses %s', (_name, headers) => {
    expect(upstreamHeaders(headers, api)).toBe('request');
  });
});

describe('the headers of an answer', () => {
  it("are the host's own, without those of one connection, cookies or any of the fetcher's names", () => {
    expect(
      answerHeaders(206, {
        date: 'Tue, 08 Dec 2026 03:00:00 GMT',
        'cache-control': 'no-store',
        'content-range': 'bytes 5-9/10',
        'content-length': '5',
        connection: 'keep-alive',
        'transfer-encoding': 'chunked',
        'set-cookie': ['a=b'],
        'tinnox-fetcher-status': '200',
        'tinnox-fetcher-failure': 'network',
      }),
    ).toEqual({
      date: 'Tue, 08 Dec 2026 03:00:00 GMT',
      'cache-control': 'no-store',
      'content-range': 'bytes 5-9/10',
      'content-length': '5',
      [STATUS_HEADER]: '206',
      connection: 'close',
    });
  });

  it("keep a host's header named __proto__ as a header, never as the object's prototype", () => {
    // Code scanning alert 29 (js/remote-property-injection): the names are the host's.
    const headers = JSON.parse('{"__proto__": ["x"], "date": "d"}') as IncomingHttpHeaders;
    const out = answerHeaders(200, headers);
    expect(Object.getPrototypeOf(out)).toBeNull();
    expect(Object.entries(out)).toEqual([
      ['__proto__', ['x']],
      ['date', 'd'],
      [STATUS_HEADER, '200'],
      ['connection', 'close'],
    ]);
  });

  it('name no length for a status that has no body', () => {
    expect(answerHeaders(304, { 'content-length': '120' })).toEqual({
      [STATUS_HEADER]: '304',
      connection: 'close',
    });
  });
});

describe('[B19.9] the relay', () => {
  it('asks the API with the token and hands back its status, its headers and its body', async () => {
    const date = 'Tue, 08 Dec 2026 03:00:00 GMT';
    const { api, fetcher } = await rig({
      api: (_req, res) => {
        res.sendDate = false;
        res.writeHead(200, {
          date,
          'cache-control': 'no-store',
          'content-type': 'application/json',
        });
        res.end('{"product":"p"}');
      },
    });
    const answer = await askFetcher(fetcher.socketPath, {
      url: `${api.origin}/player/update`,
      headers: { authorization: TOKEN, accept: 'application/json' },
    });
    expect(answer.status).toBe(200);
    expect(answer.headers[STATUS_HEADER]).toBe('200');
    // The API's own time, which the schedule trusts: not the fetcher's.
    expect(answer.headers.date).toBe(date);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.headers['content-type']).toBe('application/json');
    expect(answer.body.toString()).toBe('{"product":"p"}');
    expect(api.requests).toHaveLength(1);
    expect(api.requests[0]).toMatchObject({ method: 'GET', url: '/player/update' });
    expect(api.requests[0]?.headers).toMatchObject({
      authorization: TOKEN,
      accept: 'application/json',
      'accept-encoding': 'identity',
      'user-agent': USER_AGENT,
    });
    expect(api.requests[0]?.headers).not.toHaveProperty('tinnox-fetch-url');
  });

  it('adds no date of its own to an answer that has none', async () => {
    const { api, fetcher } = await rig({
      api: (_req, res) => {
        res.sendDate = false;
        res.writeHead(200);
        res.end('x');
      },
    });
    const answer = await askFetcher(fetcher.socketPath, { url: `${api.origin}/player/update` });
    expect(answer.headers).not.toHaveProperty('date');
  });

  it('passes a range on and hands back the part, byte for byte', async () => {
    const file = Buffer.from(Array.from({ length: 200_000 }, (_, i) => i % 251));
    const { files, fetcher } = await rig({
      files: (req, res) => {
        const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? '')?.[1] ?? 0);
        res.writeHead(from > 0 ? 206 : 200, {
          'content-length': String(file.length - from),
          ...(from > 0
            ? { 'content-range': `bytes ${from}-${file.length - 1}/${file.length}` }
            : {}),
        });
        res.end(file.subarray(from));
      },
    });
    const url = `${files.origin}/releases/player-device-linux/13/${'a'.repeat(64)}`;
    const whole = await askFetcher(fetcher.socketPath, { url });
    expect(whole.headers[STATUS_HEADER]).toBe('200');
    expect(whole.body.equals(file)).toBe(true);
    const part = await askFetcher(fetcher.socketPath, { url, headers: { range: 'bytes=150000-' } });
    expect(part.headers[STATUS_HEADER]).toBe('206');
    expect(part.headers['content-range']).toBe('bytes 150000-199999/200000');
    expect(part.body.equals(file.subarray(150_000))).toBe(true);
    expect(files.requests.map((request) => request.headers.range)).toEqual([
      undefined,
      'bytes=150000-',
    ]);
  });

  it('hands back a status that is not 200 as the answer it is', async () => {
    const { files, fetcher } = await rig({
      files: (_req, res) => {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('no such file');
      },
    });
    const answer = await askFetcher(fetcher.socketPath, {
      url: `${files.origin}/releases/player-device-linux/keyset-9`,
    });
    expect(answer.status).toBe(200);
    expect(answer.headers[STATUS_HEADER]).toBe('404');
    expect(answer.headers).not.toHaveProperty(FAILURE_HEADER);
    expect(answer.body.toString()).toBe('no such file');
  });

  it('never follows a redirect: it is handed back, and the place it names is not asked', async () => {
    const elsewhere = await host(plain);
    const { files, fetcher } = await rig({
      files: (_req, res) => {
        res.writeHead(302, { location: `${elsewhere.origin}/releases/p/1/release.json` });
        res.end();
      },
    });
    const answer = await askFetcher(fetcher.socketPath, {
      url: `${files.origin}/releases/p/1/release.json`,
    });
    expect(answer.headers[STATUS_HEADER]).toBe('302');
    expect(elsewhere.requests).toEqual([]);
    expect(files.requests).toHaveLength(1);
  });

  it('sends nothing to an address under neither base', async () => {
    const { api, files, other, fetcher } = await rig();
    const asked = [
      `${other.origin}/player/update`,
      `${files.origin}/elsewhere/p/1/release.json`,
      `${api.origin.replace('127.0.0.1', 'localhost')}/player/update`,
    ];
    for (const url of asked) {
      const answer = await askFetcher(fetcher.socketPath, { url });
      expect(answer.status).toBe(403);
      expect(answer.headers[FAILURE_HEADER]).toBe('destination');
      expect(answer.headers).not.toHaveProperty(STATUS_HEADER);
    }
    expect([...api.requests, ...files.requests, ...other.requests]).toEqual([]);
  });

  it('sends no token to the file host: the request is refused whole', async () => {
    const { files, fetcher } = await rig();
    const answer = await askFetcher(fetcher.socketPath, {
      url: `${files.origin}/releases/p/1/release.json`,
      headers: { authorization: TOKEN },
    });
    expect(answer.status).toBe(403);
    expect(answer.headers[FAILURE_HEADER]).toBe('authorization');
    expect(files.requests).toEqual([]);
  });

  it.each([
    ['no address', {}, 400],
    ['a POST', { method: 'POST', url: 'x' }, 405],
    ['another path', { path: '/v1/post' }, 404],
    ['a later version of the path', { path: '/v2/get' }, 404],
  ])('refuses %s', async (_name, options, status) => {
    const { api, files, fetcher } = await rig();
    const answer = await askFetcher(fetcher.socketPath, options);
    expect(answer.status).toBe(status);
    expect(answer.headers[FAILURE_HEADER]).toBe('request');
    expect([...api.requests, ...files.requests]).toEqual([]);
  });

  it('says that a host gave no answer, with the network stack’s code', async () => {
    const { api, fetcher } = await rig();
    await api.close();
    const answer = await askFetcher(fetcher.socketPath, { url: `${api.origin}/player/update` });
    expect(answer.status).toBe(502);
    expect(answer.headers[FAILURE_HEADER]).toBe('network');
    expect(answer.headers[CAUSE_HEADER]).toBe('ECONNREFUSED');
  });

  it('gives up on a host that sends no headers', async () => {
    const { api, fetcher } = await rig({ api: () => undefined }, { headersMs: 100 });
    const answer = await askFetcher(fetcher.socketPath, { url: `${api.origin}/player/update` });
    expect(answer.status).toBe(502);
    expect(answer.headers[FAILURE_HEADER]).toBe('stall');
    await expect.poll(() => api.open()).toBe(0);
  });

  it('breaks the answer off when the body breaks off, and never ends it cleanly short', async () => {
    const { files, fetcher } = await rig({
      files: (_req, res) => {
        res.writeHead(200, { 'content-length': '1000' });
        res.write(Buffer.alloc(400), () => res.destroy());
      },
    });
    await expect(
      askFetcher(fetcher.socketPath, { url: `${files.origin}/releases/p/1/${'b'.repeat(64)}` }),
    ).rejects.toThrow();
  });

  it('breaks the answer off when a body stops arriving', async () => {
    const { files, fetcher } = await rig(
      {
        files: (_req, res) => {
          res.writeHead(200, { 'content-length': '1000' });
          res.write(Buffer.alloc(400));
        },
      },
      { idleMs: 100 },
    );
    await expect(
      askFetcher(fetcher.socketPath, { url: `${files.origin}/releases/p/1/${'b'.repeat(64)}` }),
    ).rejects.toThrow();
    await expect.poll(() => files.open()).toBe(0);
  });

  it("ends the host's side when the supervisor goes away", async () => {
    const { files, fetcher } = await rig({
      files: (_req, res) => {
        res.writeHead(200, { 'content-length': '1000000' });
        res.write(Buffer.alloc(1000));
      },
    });
    await expect(
      askFetcher(
        fetcher.socketPath,
        { url: `${files.origin}/releases/p/1/${'b'.repeat(64)}` },
        (res) => res.destroy(),
      ),
    ).rejects.toThrow();
    await expect.poll(() => files.open()).toBe(0);
  });

  it('gives its place back when the supervisor goes away: the next request is taken', async () => {
    let asked = 0;
    const { files, fetcher } = await rig(
      {
        files: (_req, res) => {
          asked += 1;
          if (asked > 1) {
            res.end('second');
            return;
          }
          res.writeHead(200, { 'content-length': '1000000' });
          res.write(Buffer.alloc(1000));
        },
      },
      // One place only: a place left counted would answer the second request `busy`.
      { maxActive: 1 },
    );
    const url = `${files.origin}/releases/p/1/${'b'.repeat(64)}`;
    await expect(askFetcher(fetcher.socketPath, { url }, (res) => res.destroy())).rejects.toThrow();
    await expect.poll(() => files.open()).toBe(0);
    const next = await askFetcher(fetcher.socketPath, { url });
    expect(next.headers[STATUS_HEADER]).toBe('200');
    expect(next.body.toString()).toBe('second');
  });

  it('keeps no place for requests sent together on one connection: later requests are taken', async () => {
    // Only the first answer is given the connection, and it closes it; the others never are, and
    // their places must come back when the connection closes
    // (docs/reviews/2026-12-08-cms-63-fetcher/review-fable.md, finding 1).
    const { api, fetcher } = await rig({}, { maxActive: 2 });
    const get = `GET /v1/get HTTP/1.1\r\nhost: x\r\ntinnox-fetch-url: ${api.origin}/player/update\r\n\r\n`;
    const socket = connect(fetcher.socketPath);
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.once('close', () => resolve());
      socket.resume();
      socket.write(`GET /v1/about HTTP/1.1\r\nhost: x\r\n\r\n${get.repeat(4)}`);
    });
    await expect
      .poll(
        async () =>
          (await askFetcher(fetcher.socketPath, { url: `${api.origin}/player/update` })).status,
      )
      .toBe(200);
    // And again: both places are free, not one.
    const two = await Promise.all([
      askFetcher(fetcher.socketPath, { url: `${api.origin}/player/update` }),
      askFetcher(fetcher.socketPath, { url: `${api.origin}/player/update` }),
    ]);
    expect(two.map((answer) => answer.headers[STATUS_HEADER])).toEqual(['200', '200']);
  });

  it('ends a request whose reader takes no byte for the idle limit: the host is not read meanwhile', async () => {
    const { files, fetcher } = await rig(
      {
        files: (_req, res) => {
          res.writeHead(200, { 'content-length': String(64 * 1024 * 1024) });
          res.write(Buffer.alloc(8 * 1024 * 1024));
        },
      },
      { idleMs: 200 },
    );
    let reader: IncomingMessage | null = null;
    const asked = askFetcher(
      fetcher.socketPath,
      { url: `${files.origin}/releases/p/1/${'b'.repeat(64)}` },
      (res) => {
        reader = res;
        res.pause();
      },
    ).catch(() => 'broke off');
    // The relay gives the host up once its side has been idle that long, the paused reader's fault.
    await expect.poll(() => reader !== null && files.open() === 0, { timeout: 3_000 }).toBe(true);
    (reader as IncomingMessage | null)?.resume();
    expect(await asked).toBe('broke off');
  });

  it('gives a client that shuts its sending side after the request no answer, and keeps no place for it', async () => {
    const { api, fetcher } = await rig({}, { maxActive: 1 });
    const said = await new Promise<string>((resolve, reject) => {
      const socket = connect(fetcher.socketPath);
      let text = '';
      socket.once('error', reject);
      socket.on('data', (chunk: Buffer) => (text += chunk.toString('latin1')));
      socket.once('close', () => resolve(text));
      socket.end(
        `GET /v1/get HTTP/1.1\r\nhost: x\r\ntinnox-fetch-url: ${api.origin}/player/update\r\n\r\n`,
      );
    });
    // A rule of protocol 1 (design 15.4): the client keeps its sending side open.
    expect(said).toBe('');
    const next = await askFetcher(fetcher.socketPath, { url: `${api.origin}/player/update` });
    expect(next.headers[STATUS_HEADER]).toBe('200');
  });

  it('answers that a host gave no answer when it switches protocols unasked, and keeps no place for it', async () => {
    // A 101 to a request that asked for no upgrade: Node ends the request with no response and
    // no error.
    const sockets = new Set<Socket>();
    const odd = createNetServer((socket) => {
      sockets.add(socket);
      socket.once('data', () =>
        socket.write(
          'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n',
        ),
      );
    });
    await new Promise<void>((resolve) => odd.listen(0, '127.0.0.1', resolve));
    closers.push(
      () =>
        new Promise((resolve) => {
          for (const socket of sockets) socket.destroy();
          odd.close(() => resolve());
        }),
    );
    const origin = `http://127.0.0.1:${(odd.address() as AddressInfo).port}`;
    const fetcher = await startFetcher(
      { apiOrigin: origin, fileBase: `${origin}/releases` },
      { maxActive: 1 },
    );
    closers.push(() => fetcher.close());
    for (let i = 0; i < 2; i += 1) {
      const answer = await askFetcher(fetcher.socketPath, { url: `${origin}/player/update` });
      expect(answer.status).toBe(502);
      expect(answer.headers[FAILURE_HEADER]).toBe('network');
    }
  });

  it('answers busy past its limit of requests under way, and takes requests again after', async () => {
    const held: ServerResponse[] = [];
    const { api, fetcher } = await rig({ api: (_req, res) => held.push(res) }, { maxActive: 2 });
    const url = `${api.origin}/player/update`;
    const first = askFetcher(fetcher.socketPath, { url });
    const second = askFetcher(fetcher.socketPath, { url });
    await expect.poll(() => held.length).toBe(2);
    const third = await askFetcher(fetcher.socketPath, { url });
    expect(third.status).toBe(503);
    expect(third.headers[FAILURE_HEADER]).toBe('busy');
    for (const res of held) res.end('done');
    expect((await first).body.toString()).toBe('done');
    expect((await second).body.toString()).toBe('done');
    const fourth = askFetcher(fetcher.socketPath, { url });
    await expect.poll(() => held.length).toBe(3);
    held[2]?.end('again');
    expect((await fourth).headers[STATUS_HEADER]).toBe('200');
  });

  it('says what it is and which two addresses it asks', async () => {
    const { api, files, fetcher } = await rig();
    const answer = await askFetcher(fetcher.socketPath, { path: ABOUT_PATH });
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body.toString())).toEqual({
      format: 'tinnox-fetcher',
      version: 1,
      apiOrigin: api.origin,
      fileBase: `${files.origin}/releases`,
    });
  });

  it('logs a refusal by its reason, once in ten minutes, and never the address', async () => {
    let time = 0;
    const { other, fetcher } = await rig({}, {}, () => time);
    const url = `${other.origin}/secret-path`;
    await askFetcher(fetcher.socketPath, { url });
    await askFetcher(fetcher.socketPath, { url });
    await askFetcher(fetcher.socketPath, { url });
    expect(fetcher.lines).toEqual([
      { event: 'request_refused', fields: { reason: 'destination', count: 1 } },
    ]);
    time = 10 * 60_000;
    await askFetcher(fetcher.socketPath, { url });
    expect(fetcher.lines[1]).toEqual({
      event: 'request_refused',
      fields: { reason: 'destination', count: 3 },
    });
    expect(JSON.stringify(fetcher.lines)).not.toContain('secret-path');
  });

  it('logs nothing for a request it passed on', async () => {
    const { api, fetcher } = await rig();
    await askFetcher(fetcher.socketPath, { url: `${api.origin}/player/update` });
    expect(fetcher.lines).toEqual([]);
  });
});
