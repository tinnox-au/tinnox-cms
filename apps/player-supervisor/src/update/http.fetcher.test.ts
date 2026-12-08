// The updater's GET through the image's fetcher (http.ts, routeThroughFetcher; design section
// 15): the rules of http.ts applied to the fetcher's answer, and the fetcher's own refusals and
// its absence as failures with a code. The relay is the real one (src/fetcher/relay.ts) on a Unix
// socket; the hosts are on loopback. download.fetcher.test.ts runs every case of the download
// through it; pointer and trial cases that differ through a fetcher are here.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startFetcher, startHost, type TestHost } from '../fetcher/fetcher.test-support.ts';
import { USER_AGENT } from '../fetcher/relay.ts';
import { systemClock } from './clock.ts';
import { fetcherRoute, httpGet, HttpFailure, readBody, routeThroughFetcher } from './http.ts';
import { fetchPointer } from './pointer.ts';
import { RELEASE_FILE } from './release.ts';
import { TEST_PRODUCT } from './release.test-support.ts';
import { verifyFileHost } from './trial.ts';

const TOKEN = 'A'.repeat(43);
const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  routeThroughFetcher(null);
  for (const close of closers.splice(0).reverse()) await close();
});

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

async function host(handler: Handler): Promise<TestHost> {
  const made = await startHost(handler);
  closers.push(() => made.close());
  return made;
}

/** Two hosts behind a fetcher that every request now goes through. */
async function rig(handlers: { api?: Handler; files?: Handler } = {}) {
  const ok: Handler = (_req, res) => res.end('ok');
  const api = await host(handlers.api ?? ok);
  const files = await host(handlers.files ?? ok);
  const fetcher = await startFetcher({
    apiOrigin: api.origin,
    fileBase: `${files.origin}/releases`,
  });
  closers.push(() => fetcher.close());
  routeThroughFetcher(fetcher.socketPath);
  return { api, files, fetcher, fileBase: `${files.origin}/releases` };
}

const get = (url: string, options: Partial<Parameters<typeof httpGet>[1]> = {}) =>
  httpGet(new URL(url), { clock: systemClock, deadlineMs: 10_000, ...options });

const failureOf = async (promise: Promise<unknown>): Promise<[string, string | null]> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpFailure) return [error.code, error.causeCode];
    throw error;
  }
  throw new Error('the request did not fail');
};

describe('the route', () => {
  it('is this process’s own fetch until a fetcher is named', () => {
    expect(fetcherRoute()).toBeNull();
    routeThroughFetcher('/run/tinnox-fetcher/fetcher.sock');
    expect(fetcherRoute()).toBe('/run/tinnox-fetcher/fetcher.sock');
  });
});

describe('a GET through the fetcher', () => {
  it("gives the host's status, headers and body, and the host saw the fetcher ask", async () => {
    const { files, fileBase } = await rig({
      files: (_req, res) => {
        res.writeHead(206, { 'content-range': 'bytes 2-4/5', 'content-type': 'text/plain' });
        res.end('cde');
      },
    });
    const answer = await get(`${fileBase}/p/1/file`, { headers: { range: 'bytes=2-' } });
    expect(answer.status).toBe(206);
    expect(answer.headers.get('content-range')).toBe('bytes 2-4/5');
    expect(answer.headers.get('content-type')).toBe('text/plain');
    expect([...answer.headers.keys()].filter((name) => name.startsWith('tinnox-'))).toEqual([]);
    expect((await readBody(answer, 100))?.toString()).toBe('cde');
    expect(files.requests[0]?.headers).toMatchObject({
      range: 'bytes=2-',
      'user-agent': USER_AGENT,
    });
  });

  it('[B19.7] refuses a redirect the fetcher handed back, and the place it names is not asked', async () => {
    const elsewhere = await host((_req, res) => res.end('elsewhere'));
    const { fileBase } = await rig({
      files: (_req, res) => {
        res.writeHead(307, { location: `${elsewhere.origin}/releases/p/1/file` });
        res.end();
      },
    });
    expect(await failureOf(get(`${fileBase}/p/1/file`))).toEqual(['redirect', null]);
    expect(elsewhere.requests).toEqual([]);
  });

  it('refuses a compressed body', async () => {
    const { fileBase } = await rig({
      files: (_req, res) => {
        res.writeHead(200, { 'content-encoding': 'gzip' });
        res.end('x');
      },
    });
    expect(await failureOf(get(`${fileBase}/p/1/file`))).toEqual(['encoding', null]);
  });

  it('[B19.9] cannot name an address the image does not: the fetcher refuses, and says why', async () => {
    const { api, files } = await rig();
    const other = await host((_req, res) => res.end('other'));
    expect(await failureOf(get(`${other.origin}/releases/p/1/file`))).toEqual([
      'fetcher',
      'FETCHER_DESTINATION',
    ]);
    expect([...api.requests, ...files.requests, ...other.requests]).toEqual([]);
  });

  it('says that a host gave no answer as it would without a fetcher', async () => {
    const { api } = await rig();
    await api.close();
    expect(await failureOf(get(`${api.origin}/player/update`))).toEqual([
      'network',
      'ECONNREFUSED',
    ]);
  });

  it('says that the fetcher could not be reached, with the socket’s own code, never as a host’s refusal', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tf-'));
    closers.push(() => rm(dir, { recursive: true, force: true }));
    routeThroughFetcher(join(dir, 'none'));
    expect(await failureOf(get('https://api.example.test/player/update'))).toEqual([
      'fetcher',
      'FETCHER_ENOENT',
    ]);
    // A file that is not a listening socket: the socket's own refusal (ECONNREFUSED on Linux,
    // ENOTSOCK on macOS), not any host's.
    await writeFile(join(dir, 'left'), '');
    routeThroughFetcher(join(dir, 'left'));
    const [code, cause] = await failureOf(get('https://api.example.test/player/update'));
    expect(code).toBe('fetcher');
    expect(cause).toMatch(/^FETCHER_E(CONNREFUSED|NOTSOCK)$/);
  });

  it('ends a request whose host sends no byte, as a stall', async () => {
    const { api } = await rig({ api: () => undefined });
    expect(await failureOf(get(`${api.origin}/player/update`, { stallMs: 100 }))).toEqual([
      'stall',
      null,
    ]);
    await expect.poll(() => api.open()).toBe(0);
  });

  it('ends a request at its deadline, in the middle of a body too', async () => {
    const { fileBase, files } = await rig({
      files: (_req, res) => {
        res.writeHead(200, { 'content-length': '1000' });
        res.write('some');
      },
    });
    const answer = await get(`${fileBase}/p/1/file`, { deadlineMs: 150 });
    expect(await failureOf(readBody(answer, 1000))).toEqual(['deadline', null]);
    await expect.poll(() => files.open()).toBe(0);
  });

  it('ends a request its caller stops', async () => {
    const { api } = await rig({ api: () => undefined });
    const stop = new AbortController();
    const asked = failureOf(get(`${api.origin}/player/update`, { signal: stop.signal }));
    await expect.poll(() => api.requests.length).toBe(1);
    stop.abort();
    expect(await asked).toEqual(['aborted', null]);
  });

  it('fails when a body breaks off before its end', async () => {
    const { fileBase } = await rig({
      files: (_req, res) => {
        res.writeHead(200, { 'content-length': '1000' });
        res.write('some', () => res.destroy());
      },
    });
    const answer = await get(`${fileBase}/p/1/file`);
    expect((await failureOf(readBody(answer, 1000)))[0]).toBe('network');
  });
});

describe('the pointer through the fetcher', () => {
  it('sends the token to the API, and takes the API’s own time from its answer', async () => {
    const date = 'Tue, 08 Dec 2026 03:00:00 GMT';
    const { api, files } = await rig({
      api: (_req, res) => {
        res.sendDate = false;
        res.writeHead(200, {
          date,
          'cache-control': 'no-store',
          'content-type': 'application/json',
        });
        res.end(JSON.stringify({ product: TEST_PRODUCT, target: null, keysetVersion: 1 }));
      },
    });
    const result = await fetchPointer({
      apiOrigin: api.origin,
      token: TOKEN,
      product: TEST_PRODUCT,
      clock: systemClock,
    });
    expect(result).toMatchObject({
      kind: 'pointer',
      pointer: { target: null, keysetVersion: 1 },
      time: { dateMs: Date.parse(date) },
    });
    expect(api.requests.map((request) => request.headers.authorization)).toEqual([
      `Bearer ${TOKEN}`,
    ]);
    expect(files.requests).toEqual([]);
  });

  it('keeps a 401 and a 404 apart, as without a fetcher', async () => {
    let status = 401;
    const { api } = await rig({ api: (_req, res) => res.writeHead(status).end() });
    const ask = () =>
      fetchPointer({
        apiOrigin: api.origin,
        token: TOKEN,
        product: TEST_PRODUCT,
        clock: systemClock,
      });
    expect((await ask()).kind).toBe('refused');
    status = 404;
    expect((await ask()).kind).toBe('not_offered');
  });
});

describe("the trial's file host check through the fetcher", () => {
  async function releaseDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'tinnox-release-'));
    closers.push(() => rm(dir, { recursive: true, force: true }));
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, RELEASE_FILE), 'not a signed file\n');
    return dir;
  }

  it('says the release was built for another file host than the image names', async () => {
    const { api, files } = await rig();
    const other = await host((_req, res) => res.end('x'));
    const check = await verifyFileHost({
      fileBase: `${other.origin}/releases`,
      product: TEST_PRODUCT,
      sequence: 13,
      releaseDir: await releaseDir(),
    });
    expect(check).toBe('not_the_images');
    expect([...api.requests, ...files.requests, ...other.requests]).toEqual([]);
  });

  it('says nothing of the release when the fetcher is busy or gone', async () => {
    const { fileBase, fetcher } = await rig();
    await fetcher.close();
    const check = await verifyFileHost({
      fileBase,
      product: TEST_PRODUCT,
      sequence: 13,
      releaseDir: await releaseDir(),
    });
    expect(check).toBe('unreachable');
  });
});
