// The asset interface over HTTP (docs/linux-player-build-plan.md, section 2.3; step 8): the shared
// AssetStore contract through real requests, then what the routes add: the checks of a store
// name, a hash and an upload, the ranges of a read, and the proof that every route sits behind
// the refusals of guard.ts.
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOCAL_REQUEST_HEADER, PLAYER_SECURITY_HEADERS } from '@tinnox/player-state';
import {
  ASSET_PART_MAX_BYTES,
  ASSET_PATH_PREFIX,
  ASSET_ROUTES,
  assetRoutePath,
  assetStoreName,
  MEDIA_PATH_PREFIX,
  mediaElementPath,
  type AssetRouteName,
} from '@tinnox/player-state/asset-routes';
import {
  blobOf,
  CONTRACT_ORG_A,
  CONTRACT_ORG_B,
  CONTRACT_REGISTRATION_A,
  CONTRACT_REGISTRATION_B,
  contractAsset,
  describeAssetStoreContract,
  type ContractAsset,
} from '@tinnox/player-state/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assetRequest,
  errorCodeOf,
  loopbackAssetStore,
  putTarget,
} from './asset-client.test-support.ts';
import { ASSET_PUT_MAX_BYTES, assetRoutes, MEDIA_ELEMENT_LOG_NAME } from './asset-routes.ts';
import { MEDIA_DIR_NAME, MediaDirectory, PARTIAL_PREFIX } from './file-asset-store.ts';
import { createRouter } from './routes.ts';
import { startSupervisorServer, type RunningSupervisor } from './server.ts';
import { sameOriginHeaders } from './state-client.test-support.ts';
import { captureLog, type CapturedLog } from './state.test-support.ts';

const NAMES = Object.keys(ASSET_ROUTES) as AssetRouteName[];
const STORE = assetStoreName(CONTRACT_ORG_A, CONTRACT_REGISTRATION_A);
const OTHER_STORE = assetStoreName(CONTRACT_ORG_B, CONTRACT_REGISTRATION_B);
const GIB = 1024 * 1024 * 1024;
/** The routes that take a body, with the query each needs to be well formed. */
const BODY_QUERY: Partial<Record<AssetRouteName, string>> = {
  put: '?bytes=10000',
  appendPart: '?bytes=10000&offset=0',
};

/** A media directory that fails the test if any route reaches it. */
const untouchableMedia = (): MediaDirectory =>
  new Proxy({} as MediaDirectory, {
    get: (_target, method) =>
      method === 'then'
        ? undefined
        : () => {
            throw new Error(`the media directory was reached: ${String(method)}`);
          },
  });

interface Running {
  readonly server: RunningSupervisor;
  readonly port: number;
  close(): Promise<void>;
}

async function serve(
  media: MediaDirectory | PromiseLike<MediaDirectory>,
  log = captureLog().log,
): Promise<Running> {
  const bundleDir = await mkdtemp(join(tmpdir(), 'supervisor-asset-bundle-'));
  const server = await startSupervisorServer({
    host: '127.0.0.1',
    port: 0,
    bundleDir,
    log,
    routes: assetRoutes(media),
    closeGraceMs: 100,
  });
  return {
    server,
    port: server.port,
    close: async () => {
      await server.close();
      await rm(bundleDir, { recursive: true, force: true });
    },
  };
}

describeAssetStoreContract('FileAssetStore through the loopback routes', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'supervisor-media-'));
  let running: Running | null = null;
  return {
    // A restart of the supervisor: the media directory opened again behind a new server.
    open: async (orgId, registrationId) => {
      running ??= await serve(
        MediaDirectory.open(join(dataDir, MEDIA_DIR_NAME), {
          log: () => undefined,
          reserveBytes: 0,
        }),
      );
      return loopbackAssetStore(running.port, assetStoreName(orgId, registrationId));
    },
    close: async () => {
      await running?.close();
      running = null;
    },
    dispose: () => rm(dataDir, { recursive: true, force: true }),
  };
});

/** Resolves once `check` is true, or fails after a second. */
async function eventually(check: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 100; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('the condition did not become true');
}

describe('the asset routes', () => {
  let dataDir: string;
  let mediaDir: string;
  let captured: CapturedLog;
  let free: number;
  let media: MediaDirectory;
  let running: Running;
  let port: number;
  let asset: ContractAsset;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'supervisor-media-'));
    mediaDir = join(dataDir, MEDIA_DIR_NAME);
    captured = captureLog();
    free = 10 * GIB;
    media = await MediaDirectory.open(mediaDir, {
      log: captured.log,
      reserveBytes: GIB,
      freeBytes: async () => free,
    });
    running = await serve(media, captured.log);
    port = running.port;
    asset = await contractAsset(1, 10_000, 'video/mp4');
  });

  afterEach(async () => {
    await running.close();
    await media.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const namesIn = async (store = STORE): Promise<string[]> => {
    try {
      return (await readdir(join(mediaDir, store))).sort();
    } catch {
      return [];
    }
  };

  const putAsset = (parts: {
    sha256?: string;
    bytes?: number | string;
    body?: Uint8Array;
    type?: string;
    headers?: readonly (readonly [string, string])[];
  }) =>
    assetRequest(port, {
      method: 'PUT',
      target: putTarget(STORE, parts.sha256 ?? asset.sha256, parts.bytes ?? asset.bytes.length),
      headers: [['Content-Type', parts.type ?? asset.mediaType], ...(parts.headers ?? [])],
      body: parts.body ?? asset.bytes,
    });

  const read = (range?: string) =>
    assetRequest(port, {
      target: assetRoutePath('read', { store: STORE, sha256: asset.sha256 }),
      ...(range === undefined ? {} : { headers: [['Range', range]] }),
    });

  it('has one route for each entry of the shared table, under /local/assets/, and one for a media element', () => {
    const routes = assetRoutes(media);
    expect(routes).toHaveLength(NAMES.length + 1);
    const router = createRouter(routes);
    const element = mediaElementPath(STORE, asset.sha256);
    expect(element.startsWith(MEDIA_PATH_PREFIX)).toBe(true);
    expect(element.startsWith(ASSET_PATH_PREFIX)).toBe(false);
    const found = router.match('GET', element);
    expect(found.kind === 'found' ? found.route.name : found.kind).toBe(MEDIA_ELEMENT_LOG_NAME);
    // An element reads for as long as the video plays: never logged as slow (server.ts).
    expect(found.kind === 'found' && found.route.paced).toBe(true);
    expect(routes.filter((route) => route.paced === true)).toHaveLength(1);
    // Nothing else is under the media prefix, and the element's path takes no other method.
    expect(
      routes.filter((route) => route.path.startsWith(MEDIA_PATH_PREFIX)).map((r) => r.method),
    ).toEqual(['GET']);
    for (const name of NAMES) {
      const { method } = ASSET_ROUTES[name];
      const path = assetRoutePath(name, { store: STORE, sha256: asset.sha256 });
      expect(path.startsWith(ASSET_PATH_PREFIX), name).toBe(true);
      const match = router.match(method, path);
      expect(match.kind === 'found' ? match.route.name : match.kind, name).toBe(
        `asset_${name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`,
      );
    }
  });

  describe('a read', () => {
    beforeEach(async () => {
      expect((await putAsset({})).status).toBe(200);
    });

    it('answers the whole file with its media type and length, and says ranges are served', async () => {
      const response = await read();
      expect(response.status).toBe(200);
      expect(response.bytes).toEqual(Buffer.from(asset.bytes));
      expect(response.headers.get('content-type')).toEqual(['video/mp4']);
      expect(response.headers.get('content-length')).toEqual([String(asset.bytes.length)]);
      expect(response.headers.get('accept-ranges')).toEqual(['bytes']);
      expect(response.headers.get('content-range')).toBeUndefined();
      // Content of one registration: nothing may keep a copy.
      expect(response.headers.get('cache-control')).toEqual(['no-store']);
      for (const [header, value] of Object.entries(PLAYER_SECURITY_HEADERS)) {
        expect(response.headers.get(header.toLowerCase()), header).toEqual([value]);
      }
    });

    it.each([
      ['bytes=0-0', 0, 0],
      ['bytes=100-1099', 100, 1099],
      ['bytes=9000-', 9000, 9999],
      ['bytes=9999-9999', 9999, 9999],
      ['bytes=9990-20000', 9990, 9999],
      ['bytes=-1', 9999, 9999],
      ['bytes=-250', 9750, 9999],
      ['bytes=-20000', 0, 9999],
    ])('answers %s with 206 and exactly that part', async (range, start, end) => {
      const response = await read(range);
      expect(response.status).toBe(206);
      expect(response.headers.get('content-range')).toEqual([`bytes ${start}-${end}/10000`]);
      expect(response.headers.get('content-length')).toEqual([String(end - start + 1)]);
      expect(response.headers.get('content-type')).toEqual(['video/mp4']);
      expect(response.bytes).toEqual(Buffer.from(asset.bytes.subarray(start, end + 1)));
    });

    it.each(['bytes=10000-', 'bytes=10000-10001', 'bytes=-0', `bytes=${'9'.repeat(20)}-`])(
      'answers %s with 416 and the length of the file',
      async (range) => {
        const response = await read(range);
        expect(response.status).toBe(416);
        expect(response.headers.get('content-range')).toEqual(['bytes */10000']);
        expect(errorCodeOf(response)).toBe('range_not_satisfiable');
      },
    );

    it('answers several ranges, or a range it cannot read, with the whole file', async () => {
      for (const range of ['bytes=0-1,5-6', 'bytes=5-1', 'lines=1-2']) {
        const response = await read(range);
        expect(response.status, range).toBe(200);
        expect(response.bytes.length, range).toBe(10_000);
      }
    });

    it('answers 404 for a hash that is not stored, and for the same hash in another store', async () => {
      const other = await contractAsset(2);
      const missing = await assetRequest(port, {
        target: assetRoutePath('read', { store: STORE, sha256: other.sha256 }),
      });
      expect([missing.status, errorCodeOf(missing)]).toEqual([404, 'not_found']);
      const elsewhere = await assetRequest(port, {
        target: assetRoutePath('read', { store: OTHER_STORE, sha256: asset.sha256 }),
      });
      expect([elsewhere.status, errorCodeOf(elsewhere)]).toEqual([404, 'not_found']);
      const entry = await assetRequest(port, {
        target: assetRoutePath('entry', { store: OTHER_STORE, sha256: asset.sha256 }),
      });
      expect(JSON.parse(entry.bytes.toString('utf8'))).toEqual({ entry: null });
    });
  });

  // A <video> or <img> element of the page: it cannot send the local header, and the browser
  // says for it that the request is same-origin and what it is for (guard.ts).
  describe('a media element\u2019s read', () => {
    /** What Chromium sends for an element of the device's own page: no Origin, no local header. */
    const element = (dest = 'video', site = 'same-origin', to = port): [string, string][] => [
      ['Host', `127.0.0.1:${to}`],
      ['Sec-Fetch-Site', site],
      ['Sec-Fetch-Mode', 'no-cors'],
      ['Sec-Fetch-Dest', dest],
    ];
    const at = (to: number, dest = 'video', site = 'same-origin') => element(dest, site, to);
    const load = (
      headers: readonly (readonly [string, string])[],
      parts: { method?: string; sha256?: string; store?: string } = {},
    ) =>
      assetRequest(port, {
        bare: true,
        ...(parts.method === undefined ? {} : { method: parts.method }),
        target: mediaElementPath(parts.store ?? STORE, parts.sha256 ?? asset.sha256),
        headers,
      });

    beforeEach(async () => {
      expect((await putAsset({})).status).toBe(200);
    });

    it.each(['video', 'image'])(
      'answers a <%s> element the whole file, to be kept nowhere',
      async (dest) => {
        const response = await load(element(dest));
        expect(response.status).toBe(200);
        expect(response.bytes).toEqual(Buffer.from(asset.bytes));
        expect(response.headers.get('content-type')).toEqual(['video/mp4']);
        expect(response.headers.get('accept-ranges')).toEqual(['bytes']);
        // The browser's cache must not write the file to the card a second time.
        expect(response.headers.get('cache-control')).toEqual(['no-store']);
        expect(
          [...response.headers.keys()].filter((header) => header.startsWith('access-control-')),
        ).toEqual([]);
      },
    );

    it('answers a range as the read of a script does', async () => {
      const part = await load([...element(), ['Range', 'bytes=100-1099']]);
      expect(part.status).toBe(206);
      expect(part.headers.get('content-range')).toEqual(['bytes 100-1099/10000']);
      expect(part.bytes).toEqual(Buffer.from(asset.bytes.subarray(100, 1100)));
      const open = await load([...element(), ['Range', 'bytes=0-']]);
      expect(open.status).toBe(206);
      expect(open.bytes).toEqual(Buffer.from(asset.bytes));
      const past = await load([...element(), ['Range', 'bytes=10000-']]);
      expect([past.status, errorCodeOf(past)]).toEqual([416, 'range_not_satisfiable']);
    });

    it('answers 404 for a hash that is not stored, and for the same hash in another store', async () => {
      const other = await contractAsset(2);
      const missing = await load(element(), { sha256: other.sha256 });
      expect([missing.status, errorCodeOf(missing)]).toEqual([404, 'not_found']);
      const elsewhere = await load(element(), { store: OTHER_STORE });
      expect([elsewhere.status, errorCodeOf(elsewhere)]).toEqual([404, 'not_found']);
    });

    it('answers 404 for a map, as for a file it does not have, while the page\u2019s own read gives it', async () => {
      const bytes = new TextEncoder().encode('{"format":2}');
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const stored = await putAsset({
        sha256,
        bytes: bytes.length,
        body: bytes,
        type: 'application/json',
      });
      expect(stored.status).toBe(200);
      const missing = await load(element(), { sha256: 'ab'.repeat(32) });
      // Every file the refusals open is closed again: a device answers for months.
      let open = 0;
      let opened = 0;
      const storeOf = media.store.bind(media);
      const watched = vi.spyOn(media, 'store').mockImplementation((name) => {
        const store = storeOf(name);
        const openRead = store.openRead.bind(store);
        vi.spyOn(store, 'openRead').mockImplementation(async (hash) => {
          const file = await openRead(hash);
          if (file === null) return null;
          opened += 1;
          open += 1;
          return {
            ...file,
            close: async () => {
              await file.close();
              open -= 1;
            },
          };
        });
        return store;
      });
      for (const headers of [
        element(),
        element('image'),
        [...element(), ['Range', 'bytes=0-3'] as [string, string]],
        [...element(), ['Range', 'bytes=999-'] as [string, string]],
      ]) {
        const response = await load(headers, { sha256 });
        expect([response.status, response.bytes.toString('utf8')]).toEqual([
          404,
          missing.bytes.toString('utf8'),
        ]);
      }
      watched.mockRestore();
      expect([opened, open]).toEqual([4, 0]);
      const read = await assetRequest(port, {
        target: assetRoutePath('read', { store: STORE, sha256 }),
      });
      expect([read.status, read.headers.get('content-type')]).toEqual([200, ['application/json']]);
      expect(read.bytes).toEqual(Buffer.from(bytes));
    });

    it.each<[string, number, string, (p: number) => [string, string][]]>([
      // A client that is not a browser, or a browser that does not say.
      [
        'no Sec-Fetch-Site',
        403,
        'fetch_site_refused',
        (p) => at(p).filter(([n]) => n !== 'Sec-Fetch-Site'),
      ],
      ['a page of another site', 403, 'fetch_site_refused', (p) => at(p, 'video', 'cross-site')],
      [
        'a page of another port of this host',
        403,
        'fetch_site_refused',
        (p) => at(p, 'video', 'same-site'),
      ],
      // The address typed or opened by the browser itself.
      ['a request no page made', 403, 'fetch_site_refused', (p) => at(p, 'document', 'none')],
      [
        'Sec-Fetch-Site sent twice',
        403,
        'fetch_site_refused',
        (p) => [...at(p), ['Sec-Fetch-Site', 'same-origin']],
      ],
      [
        'no Sec-Fetch-Dest',
        403,
        'fetch_dest_refused',
        (p) => at(p).filter(([n]) => n !== 'Sec-Fetch-Dest'),
      ],
      ['a navigation', 403, 'fetch_dest_refused', (p) => at(p, 'document')],
      ['a frame', 403, 'fetch_dest_refused', (p) => at(p, 'iframe')],
      ['a script\u2019s fetch', 403, 'fetch_dest_refused', (p) => at(p, 'empty')],
      [
        'Sec-Fetch-Dest sent twice',
        403,
        'fetch_dest_refused',
        (p) => [...at(p), ['Sec-Fetch-Dest', 'video']],
      ],
      [
        'the Origin of another site',
        403,
        'origin_refused',
        (p) => [...at(p), ['Origin', 'http://evil.example']],
      ],
      [
        'the Host of another name (DNS rebinding)',
        421,
        'host_refused',
        (p) =>
          at(p).map(([n, v]): [string, string] =>
            n === 'Host' ? [n, `evil.example:${p}`] : [n, v],
          ),
      ],
      // The local header opens the other routes, not this one.
      [
        'the local header in place of the browser\u2019s word',
        403,
        'fetch_site_refused',
        (p) => sameOriginHeaders(p).filter(([n]) => n !== 'Sec-Fetch-Site'),
      ],
    ])('refuses %s', async (_what, status, code, headers) => {
      const guarded = await serve(untouchableMedia());
      try {
        const response = await assetRequest(guarded.port, {
          bare: true,
          target: mediaElementPath(STORE, asset.sha256),
          headers: headers(guarded.port),
        });
        expect([response.status, errorCodeOf(response)]).toEqual([status, code]);
      } finally {
        await guarded.close();
      }
    });

    it('lets an element reach nothing else: not another method, not another /local/ path', async () => {
      const guarded = await serve(untouchableMedia());
      try {
        const as = (method: string, target: string) =>
          assetRequest(guarded.port, {
            bare: true,
            method,
            target,
            headers: at(guarded.port),
          });
        const path = mediaElementPath(STORE, asset.sha256);
        for (const method of ['PUT', 'DELETE', 'POST']) {
          const response = await as(method, path);
          expect([response.status, errorCodeOf(response)], method).toEqual([
            403,
            'local_header_refused',
          ]);
        }
        for (const name of NAMES.filter((n) => ASSET_ROUTES[n].method === 'GET')) {
          const response = await as(
            'GET',
            assetRoutePath(name, { store: STORE, sha256: asset.sha256 }),
          );
          expect([response.status, errorCodeOf(response)], name).toEqual([
            403,
            'local_header_refused',
          ]);
        }
        // A path that only starts like the prefix, or climbs out of it, is not a media path.
        for (const target of [
          '/local/media',
          `/local/mediax/${STORE}/${asset.sha256}`,
          `/local/media/../assets/stores/${STORE}/${asset.sha256}`,
          `/local/media/%2e%2e/assets/stores`,
        ]) {
          const response = await as('GET', target);
          expect(response.status === 403 || response.status === 404, target).toBe(true);
          expect(response.bytes.toString('utf8'), target).not.toContain('hashes');
        }
      } finally {
        await guarded.close();
      }
    });

    it('logs no read that went well, and a read that did not by its route name, with no store or hash', async () => {
      captured.lines.length = 0;
      await load(element());
      await load([...element(), ['Range', 'bytes=0-']]);
      expect(captured.lines).toEqual([]);
      await load(element(), { sha256: (await contractAsset(2)).sha256 });
      await load(element('document'));
      const requests = captured.events().filter((event) => event.event === 'request');
      expect(requests.map((event) => [event['route'], event['status']])).toEqual([
        [MEDIA_ELEMENT_LOG_NAME, 404],
        ['refused', 403],
      ]);
      const log = captured.lines.join('');
      expect(log).not.toContain(asset.sha256);
      expect(log).not.toContain(STORE);
      expect(log).not.toContain(MEDIA_PATH_PREFIX);
    });
  });

  describe('a store', () => {
    it('keeps the bytes the request declared, under their hash', async () => {
      const response = await putAsset({});
      expect([response.status, JSON.parse(response.bytes.toString('utf8'))]).toEqual([200, {}]);
      expect(await namesIn()).toEqual([`${asset.sha256}.mp4`]);
      const entry = await assetRequest(port, {
        target: assetRoutePath('entry', { store: STORE, sha256: asset.sha256 }),
      });
      expect(JSON.parse(entry.bytes.toString('utf8'))).toEqual({
        entry: { bytes: 10_000, mediaType: 'video/mp4' },
      });
    });

    it('takes a media type with parameters or in another case', async () => {
      expect((await putAsset({ type: 'Video/MP4; codecs="avc1"' })).status).toBe(200);
      expect((await read()).headers.get('content-type')).toEqual(['video/mp4']);
    });

    it('[B18] refuses bytes with another SHA-256 than the path, and leaves no file', async () => {
      const other = await contractAsset(2, asset.bytes.length);
      const response = await putAsset({ sha256: other.sha256 });
      expect([response.status, errorCodeOf(response)]).toEqual([422, 'hash_mismatch']);
      expect(await namesIn()).toEqual([]);
      expect((await read()).status).toBe(404);
    });

    it('refuses a body with another length than the declared count, and leaves no file', async () => {
      // A Content-Length that says so: refused before a byte is read.
      const shorter = await putAsset({ bytes: asset.bytes.length + 1 });
      expect([shorter.status, errorCodeOf(shorter)]).toEqual([422, 'length_mismatch']);
      const longer = await putAsset({ bytes: asset.bytes.length - 1 });
      expect([longer.status, errorCodeOf(longer)]).toEqual([422, 'length_mismatch']);
      // A chunked body, whose length nothing declares but the count.
      for (const body of [asset.bytes.subarray(0, 9999), asset.bytes, new Uint8Array(0)]) {
        const chunked = await chunkedPut(
          port,
          putTarget(STORE, asset.sha256, body === asset.bytes ? 9999 : 10_000),
          body,
        );
        expect([chunked.status, errorCodeOf(chunked)]).toEqual([422, 'length_mismatch']);
      }
      expect(await namesIn()).toEqual([]);
    });

    it('stores a chunked body of the declared count', async () => {
      const response = await chunkedPut(port, putTarget(STORE, asset.sha256, 10_000), asset.bytes);
      expect(response.status).toBe(200);
      expect((await read()).bytes).toEqual(Buffer.from(asset.bytes));
    });

    it('refuses a count, a media type or a store that is not well formed, and stores nothing', async () => {
      const cases: readonly (readonly [string, Promise<{ status: number; bytes: Buffer }>])[] = [
        [
          'no count',
          assetRequest(port, {
            method: 'PUT',
            target: assetRoutePath('put', { store: STORE, sha256: asset.sha256 }),
            headers: [['Content-Type', 'video/mp4']],
            body: asset.bytes,
          }),
        ],
        ['count 0', putAsset({ bytes: 0, body: new Uint8Array(0) })],
        ['count -1', putAsset({ bytes: '-1' })],
        ['count 1e4', putAsset({ bytes: '1e4' })],
        ['count past the largest asset', putAsset({ bytes: ASSET_PUT_MAX_BYTES + 1 })],
        [
          'no media type',
          assetRequest(port, {
            method: 'PUT',
            target: putTarget(STORE, asset.sha256, asset.bytes.length),
            body: asset.bytes,
          }),
        ],
        ['text/html', putAsset({ type: 'text/html' })],
        ['image/svg+xml', putAsset({ type: 'image/svg+xml' })],
        [
          'a store in upper case',
          assetRequest(port, {
            method: 'PUT',
            target: `${ASSET_PATH_PREFIX}stores/${STORE.toUpperCase()}/${asset.sha256}?bytes=10000`,
            headers: [['Content-Type', 'video/mp4']],
            body: asset.bytes,
          }),
        ],
      ];
      for (const [what, pending] of cases) {
        const response = await pending;
        expect([response.status, errorCodeOf(response)], what).toEqual([400, 'invalid_request']);
      }
      expect(await media.listStores()).toEqual([]);
    });

    it('refuses a body larger than the largest asset from its declared length', async () => {
      const response = await assetRequest(port, {
        method: 'PUT',
        target: putTarget(STORE, asset.sha256, ASSET_PUT_MAX_BYTES),
        // Declared, not sent: the server answers from the length alone.
        headers: [
          ['Content-Type', 'video/mp4'],
          ['Content-Length', String(ASSET_PUT_MAX_BYTES + 1)],
        ],
      });
      expect([response.status, errorCodeOf(response)]).toEqual([413, 'body_too_large']);
      expect(await namesIn()).toEqual([]);
    });

    it('refuses what would leave less than the reserve free', async () => {
      free = GIB + asset.bytes.length - 1;
      const response = await putAsset({});
      expect([response.status, errorCodeOf(response)]).toEqual([507, 'quota_exceeded']);
      expect(await namesIn()).toEqual([]);
      const estimate = await assetRequest(port, { target: assetRoutePath('estimate') });
      expect(JSON.parse(estimate.bytes.toString('utf8'))).toEqual({
        estimate: { usage: 0, quota: asset.bytes.length - 1 },
      });
    });

    it('removes the temporary file of an upload that stops, and leaves no final name', async () => {
      const head = [
        `PUT ${putTarget(STORE, asset.sha256, asset.bytes.length)} HTTP/1.1`,
        ...sameOriginHeaders(port).map(([name, value]) => `${name}: ${value}`),
        'Content-Type: video/mp4',
        `Content-Length: ${asset.bytes.length}`,
      ].join('\r\n');
      const socket = connect({ host: '127.0.0.1', port });
      await new Promise<void>((resolve) => socket.once('connect', resolve));
      socket.write(`${head}\r\n\r\n`);
      socket.write(Buffer.from(asset.bytes.subarray(0, 6000)));
      // Wait until the write has begun, then drop the connection.
      await eventually(async () => (await namesIn()).some((n) => n.startsWith(PARTIAL_PREFIX)));
      socket.destroy();

      await eventually(async () => (await namesIn()).length === 0);
      await eventually(async () =>
        captured.events().some((e) => e.event === 'request' && e['route'] === 'asset_put'),
      );
      expect((await read()).status).toBe(404);
      // The next upload of the same bytes is whole.
      expect((await putAsset({})).status).toBe(200);
      expect((await read()).bytes).toEqual(Buffer.from(asset.bytes));
    });
  });

  describe('a store in parts', () => {
    const partsPath = () => assetRoutePath('appendPart', { store: STORE, sha256: asset.sha256 });
    const sendPart = (parts: {
      offset: number | string;
      body: Uint8Array;
      bytes?: number | string;
      sha256?: string;
      store?: string;
      type?: string;
    }) =>
      assetRequest(port, {
        method: 'PUT',
        target: `${assetRoutePath('appendPart', {
          store: parts.store ?? STORE,
          sha256: parts.sha256 ?? asset.sha256,
        })}?bytes=${parts.bytes ?? asset.bytes.length}&offset=${parts.offset}`,
        headers: [['Content-Type', parts.type ?? asset.mediaType]],
        body: parts.body,
      });
    const answerOf = (response: { readonly bytes: Buffer }): unknown =>
      JSON.parse(response.bytes.toString('utf8'));
    const abandon = (sha256 = asset.sha256, store = STORE) =>
      assetRequest(port, {
        method: 'DELETE',
        target: assetRoutePath('abandonParts', { store, sha256 }),
      });
    const partials = async (store = STORE) =>
      (await namesIn(store)).filter((name) => name.startsWith(PARTIAL_PREFIX));

    it('keeps an asset sent in parts once the count is reached and the SHA-256 matches', async () => {
      const first = await sendPart({ offset: 0, body: asset.bytes.subarray(0, 4000) });
      expect([first.status, answerOf(first)]).toEqual([200, { received: 4000, stored: false }]);
      // Not stored yet: one temporary file, no final name, nothing to read.
      expect(await partials()).toHaveLength(1);
      expect(await namesIn()).toHaveLength(1);
      expect((await read()).status).toBe(404);
      const second = await sendPart({ offset: 4000, body: asset.bytes.subarray(4000, 8000) });
      expect(answerOf(second)).toEqual({ received: 8000, stored: false });
      const last = await sendPart({ offset: 8000, body: asset.bytes.subarray(8000) });
      expect([last.status, answerOf(last)]).toEqual([200, { received: 10_000, stored: true }]);
      expect(await namesIn()).toEqual([`${asset.sha256}.mp4`]);
      expect((await read()).bytes).toEqual(Buffer.from(asset.bytes));
    });

    it('keeps an asset that is one part', async () => {
      const only = await sendPart({ offset: 0, body: asset.bytes });
      expect(answerOf(only)).toEqual({ received: 10_000, stored: true });
      expect((await read()).bytes).toEqual(Buffer.from(asset.bytes));
    });

    it('[B18] refuses bytes with another SHA-256 than the path at the last part, and leaves no file', async () => {
      const other = await contractAsset(2, asset.bytes.length);
      await sendPart({ offset: 0, body: other.bytes.subarray(0, 6000) });
      const last = await sendPart({ offset: 6000, body: other.bytes.subarray(6000) });
      expect([last.status, errorCodeOf(last)]).toEqual([422, 'hash_mismatch']);
      expect(await namesIn()).toEqual([]);
      expect((await read()).status).toBe(404);
      // Nothing of it is left to continue.
      const more = await sendPart({ offset: 6000, body: asset.bytes.subarray(6000) });
      expect([more.status, errorCodeOf(more)]).toEqual([409, 'offset_mismatch']);
    });

    it('refuses a part that does not start where the upload stands, and changes nothing', async () => {
      // No upload at all.
      const none = await sendPart({ offset: 4000, body: asset.bytes.subarray(4000, 8000) });
      expect([none.status, errorCodeOf(none)]).toEqual([409, 'offset_mismatch']);
      expect(await namesIn()).toEqual([]);

      await sendPart({ offset: 0, body: asset.bytes.subarray(0, 4000) });
      for (const wrong of [
        // A gap, a part sent twice, another count, another media type.
        { offset: 5000, body: asset.bytes.subarray(5000, 8000) },
        { offset: 3000, body: asset.bytes.subarray(3000, 8000) },
        { offset: 4000, body: asset.bytes.subarray(4000, 8000), bytes: 9000 },
        { offset: 4000, body: asset.bytes.subarray(4000, 8000), type: 'image/png' },
      ]) {
        const response = await sendPart(wrong);
        expect([response.status, errorCodeOf(response)]).toEqual([409, 'offset_mismatch']);
      }
      // Another hash, or the same hash in another store, has no upload to continue.
      const other = await contractAsset(2, asset.bytes.length);
      const otherHash = await sendPart({
        offset: 4000,
        body: other.bytes.subarray(4000),
        sha256: other.sha256,
      });
      expect(errorCodeOf(otherHash)).toBe('offset_mismatch');
      const otherStore = await sendPart({
        offset: 4000,
        body: asset.bytes.subarray(4000),
        store: OTHER_STORE,
      });
      expect(errorCodeOf(otherStore)).toBe('offset_mismatch');
      expect(await namesIn(OTHER_STORE)).toEqual([]);
      // The upload stands where it stood, and still completes.
      const rest = await sendPart({ offset: 4000, body: asset.bytes.subarray(4000) });
      expect(answerOf(rest)).toEqual({ received: 10_000, stored: true });
      expect((await read()).bytes).toEqual(Buffer.from(asset.bytes));
    });

    it('refuses a part that would pass the declared count, and changes nothing', async () => {
      await sendPart({ offset: 0, body: asset.bytes.subarray(0, 4000) });
      const over = await sendPart({
        offset: 4000,
        body: new Uint8Array(6001),
      });
      expect([over.status, errorCodeOf(over)]).toEqual([422, 'length_mismatch']);
      const rest = await sendPart({ offset: 4000, body: asset.bytes.subarray(4000) });
      expect(answerOf(rest)).toEqual({ received: 10_000, stored: true });
    });

    it('begins anew at offset 0, in place of any upload in progress: one temporary file at most', async () => {
      const other = await contractAsset(2, 5000, 'image/png');
      await sendPart({ offset: 0, body: other.bytes.subarray(0, 3000), sha256: other.sha256 });
      await sendPart({ offset: 0, body: asset.bytes.subarray(0, 4000), store: OTHER_STORE });
      expect(await partials()).toEqual([]);
      expect(await partials(OTHER_STORE)).toHaveLength(1);
      // The same upload, restarted: the bytes sent before are not part of it.
      await sendPart({ offset: 0, body: asset.bytes.subarray(0, 2000) });
      expect(await partials(OTHER_STORE)).toEqual([]);
      expect(await partials()).toHaveLength(1);
      const rest = await sendPart({ offset: 2000, body: asset.bytes.subarray(2000) });
      expect(answerOf(rest)).toEqual({ received: 10_000, stored: true });
      expect(await namesIn()).toEqual([`${asset.sha256}.mp4`]);
    });

    it('drops an abandoned upload, and only the one named', async () => {
      await sendPart({ offset: 0, body: asset.bytes.subarray(0, 4000) });
      const other = await contractAsset(2, asset.bytes.length);
      // Another hash, another store: not the upload in progress.
      expect((await abandon(other.sha256)).status).toBe(200);
      expect((await abandon(asset.sha256, OTHER_STORE)).status).toBe(200);
      expect(await partials()).toHaveLength(1);
      const gone = await abandon();
      expect([gone.status, answerOf(gone)]).toEqual([200, {}]);
      expect(await namesIn()).toEqual([]);
      const more = await sendPart({ offset: 4000, body: asset.bytes.subarray(4000) });
      expect(errorCodeOf(more)).toBe('offset_mismatch');
      // Nothing to drop is not an error.
      expect((await abandon()).status).toBe(200);
    });

    it('ends an upload with its store when the store is deleted', async () => {
      await sendPart({ offset: 0, body: asset.bytes.subarray(0, 4000) });
      const deleted = await assetRequest(port, {
        method: 'DELETE',
        target: assetRoutePath('deleteStore', { store: STORE }),
      });
      expect(deleted.status).toBe(200);
      const more = await sendPart({ offset: 4000, body: asset.bytes.subarray(4000) });
      expect([more.status, errorCodeOf(more)]).toEqual([409, 'offset_mismatch']);
      expect(await media.listStores()).toEqual([]);
    });

    it('refuses what would leave less than the reserve free, at the first part', async () => {
      free = GIB + asset.bytes.length - 1;
      const response = await sendPart({ offset: 0, body: asset.bytes.subarray(0, 4000) });
      expect([response.status, errorCodeOf(response)]).toEqual([507, 'quota_exceeded']);
      expect(await namesIn()).toEqual([]);
    });

    it('refuses a count, an offset, a media type or a part that is not well formed', async () => {
      const body = asset.bytes.subarray(0, 4000);
      for (const bad of [
        { offset: 0, body, bytes: '' },
        { offset: 0, body, bytes: '0' },
        { offset: 0, body, bytes: '-1' },
        { offset: 0, body, bytes: '1e4' },
        { offset: 0, body, bytes: String(ASSET_PUT_MAX_BYTES + 1) },
        { offset: '', body },
        { offset: '-1', body },
        { offset: '0x0', body },
        { offset: 0, body, type: 'text/html' },
        { offset: 0, body: new Uint8Array(0) },
      ]) {
        const response = await sendPart(bad);
        expect([response.status, errorCodeOf(response)], JSON.stringify(bad)).toEqual([
          400,
          'invalid_request',
        ]);
      }
      expect(await media.listStores()).toEqual([]);
    });

    it('refuses a part larger than a part may be, from its declared length', async () => {
      const response = await assetRequest(port, {
        method: 'PUT',
        target: `${partsPath()}?bytes=${ASSET_PUT_MAX_BYTES}&offset=0`,
        // Declared, not sent: the server answers from the length alone.
        headers: [
          ['Content-Type', 'video/mp4'],
          ['Content-Length', String(ASSET_PART_MAX_BYTES + 1)],
        ],
      });
      expect([response.status, errorCodeOf(response)]).toEqual([413, 'body_too_large']);
      expect(await namesIn()).toEqual([]);
    });

    it('removes the temporary file of an upload when the media directory is opened again', async () => {
      await sendPart({ offset: 0, body: asset.bytes.subarray(0, 4000) });
      expect(await partials()).toHaveLength(1);
      // A restart of the supervisor (the old process's open file goes with it): nothing of the
      // upload is left to continue.
      await running.close();
      const stopped = media;
      media = await MediaDirectory.open(mediaDir, {
        log: captured.log,
        reserveBytes: GIB,
        freeBytes: async () => free,
      });
      running = await serve(media, captured.log);
      port = running.port;
      expect(await namesIn()).toEqual([]);
      const more = await sendPart({ offset: 4000, body: asset.bytes.subarray(4000) });
      expect([more.status, errorCodeOf(more)]).toEqual([409, 'offset_mismatch']);
      await stopped.close();
    });

    it('logs no part that went well, one line for the asset kept, and a refusal by its route name', async () => {
      await sendPart({ offset: 0, body: asset.bytes.subarray(0, 4000) });
      await sendPart({ offset: 4000, body: asset.bytes.subarray(4000) });
      await sendPart({ offset: 4000, body: asset.bytes.subarray(4000) });
      await abandon();
      const events = captured
        .events()
        .filter((event) => event.event === 'request' || event.event === 'media_parts_stored');
      expect(
        events.map((event) => [event.event, event['route'] ?? null, event['status'] ?? null]),
      ).toEqual([
        ['media_parts_stored', null, null],
        ['request', 'asset_append_part', 409],
        ['request', 'asset_abandon_parts', 200],
      ]);
      expect(events[0]).toMatchObject({ bytes: 10_000, parts: 2 });
      const log = captured.lines.join('');
      expect(log).not.toContain(asset.sha256);
      expect(log).not.toContain(CONTRACT_ORG_A);
      expect(log).not.toContain('offset=');
    });
  });

  it.each([
    ['in upper case', 'A'.repeat(64)],
    ['one digit short', 'a'.repeat(63)],
    ['one digit long', 'a'.repeat(65)],
    ['not hex', 'g'.repeat(64)],
  ])('answers 400 for a hash %s in the path of every route that takes one', async (_what, hash) => {
    const target = (name: AssetRouteName) =>
      ASSET_ROUTES[name].path.replace(':store', STORE).replace(':sha256', hash);
    for (const name of NAMES.filter((n) => ASSET_ROUTES[n].path.includes(':sha256'))) {
      const response = await assetRequest(port, {
        method: ASSET_ROUTES[name].method,
        target: `${target(name)}${BODY_QUERY[name] ?? ''}`,
        ...(name in BODY_QUERY
          ? { headers: [['Content-Type', 'video/mp4']] as const, body: asset.bytes }
          : {}),
      });
      expect([response.status, errorCodeOf(response)], name).toEqual([400, 'invalid_request']);
    }
    expect(await media.listStores()).toEqual([]);
  });

  it('answers 404 for a path no route takes: a dot, a slash too many, a hash too long', async () => {
    for (const target of [
      `${ASSET_PATH_PREFIX}stores/${STORE}/..`,
      `${ASSET_PATH_PREFIX}stores/${STORE}/${asset.sha256}.mp4`,
      `${ASSET_PATH_PREFIX}stores/${STORE}/${asset.sha256}/`,
      `${ASSET_PATH_PREFIX}stores/${STORE}/${'a'.repeat(129)}`,
      `${ASSET_PATH_PREFIX}stores/..%2F${STORE}`,
      `${ASSET_PATH_PREFIX}`,
    ]) {
      const response = await assetRequest(port, { target });
      expect([response.status, errorCodeOf(response)], target).toEqual([404, 'not_found']);
    }
  });

  it('lists the stores of every registration and deletes one', async () => {
    const other = await contractAsset(2);
    expect((await putAsset({})).status).toBe(200);
    await media.store(OTHER_STORE).put(other.sha256, other.mediaType, blobOf(other));
    const list = async () =>
      JSON.parse(
        (await assetRequest(port, { target: assetRoutePath('listStores') })).bytes.toString('utf8'),
      ) as unknown;
    expect(await list()).toEqual({ stores: [STORE, OTHER_STORE].sort() });
    const deleted = await assetRequest(port, {
      method: 'DELETE',
      target: assetRoutePath('deleteStore', { store: OTHER_STORE }),
    });
    expect(deleted.status).toBe(200);
    expect(await list()).toEqual({ stores: [STORE] });
    expect((await read()).status).toBe(200);
    const invalid = await assetRequest(port, {
      method: 'DELETE',
      target: `${ASSET_PATH_PREFIX}stores/lost-found`,
    });
    expect([invalid.status, errorCodeOf(invalid)]).toEqual([400, 'invalid_request']);
  });

  describe('the refusals of the loopback interface', () => {
    const REFUSED: readonly {
      readonly what: string;
      readonly status: number;
      readonly code: string;
      headers(port: number): [string, string][];
    }[] = [
      {
        what: `no ${LOCAL_REQUEST_HEADER} header`,
        status: 403,
        code: 'local_header_refused',
        headers: (p) => sameOriginHeaders(p).filter(([name]) => name !== LOCAL_REQUEST_HEADER),
      },
      {
        what: 'the Origin of another site',
        status: 403,
        code: 'origin_refused',
        headers: (p) =>
          sameOriginHeaders(p).map(([name, value]): [string, string] =>
            name === 'Origin' ? [name, 'http://evil.example'] : [name, value],
          ),
      },
      {
        what: 'a cross-site Sec-Fetch-Site',
        status: 403,
        code: 'fetch_site_refused',
        headers: (p) =>
          sameOriginHeaders(p).map(([name, value]): [string, string] =>
            name === 'Sec-Fetch-Site' ? [name, 'cross-site'] : [name, value],
          ),
      },
      {
        what: 'the Host of another name (DNS rebinding)',
        status: 421,
        code: 'host_refused',
        headers: (p) =>
          sameOriginHeaders(p).map(([name, value]): [string, string] =>
            name === 'Host' ? [name, `evil.example:${p}`] : [name, value],
          ),
      },
    ];

    const untouchable = untouchableMedia();

    it.each(REFUSED)('refuses every asset route with $what', async (refused) => {
      const guarded = await serve(untouchable);
      try {
        for (const name of NAMES) {
          const route = ASSET_ROUTES[name];
          const path = assetRoutePath(name, { store: STORE, sha256: asset.sha256 });
          const response = await assetRequest(guarded.port, {
            bare: true,
            method: route.method,
            target: `${path}${BODY_QUERY[name] ?? ''}`,
            headers: [
              ...refused.headers(guarded.port),
              ...(name in BODY_QUERY ? [['Content-Type', 'video/mp4'] as const] : []),
            ],
            ...(name in BODY_QUERY ? { body: asset.bytes } : {}),
          });
          expect([response.status, errorCodeOf(response)], name).toEqual([
            refused.status,
            refused.code,
          ]);
          expect(
            [...response.headers.keys()].filter((header) => header.startsWith('access-control-')),
            name,
          ).toEqual([]);
        }
      } finally {
        await guarded.close();
      }
    });

    it('refuses a preflight for every asset route, and a body on a route that takes none', async () => {
      for (const name of NAMES) {
        const path = assetRoutePath(name, { store: STORE, sha256: asset.sha256 });
        const preflight = await assetRequest(port, {
          bare: true,
          method: 'OPTIONS',
          target: path,
          headers: [
            ['Host', `127.0.0.1:${port}`],
            ['Origin', 'http://evil.example'],
            ['Access-Control-Request-Method', ASSET_ROUTES[name].method],
          ],
        });
        expect([preflight.status, errorCodeOf(preflight)], name).toEqual([405, 'options_refused']);
        if (name in BODY_QUERY) continue;
        const withBody = await assetRequest(port, {
          method: ASSET_ROUTES[name].method,
          target: path,
          body: new Uint8Array([1, 2, 3]),
        });
        expect([withBody.status, errorCodeOf(withBody)], name).toEqual([413, 'body_too_large']);
      }
    });
  });

  it('answers 500 when the storage fails, and says nothing of why', async () => {
    const failing = new Proxy({} as MediaDirectory, {
      get: (_target, method) =>
        method === 'then'
          ? undefined
          : () => {
              throw new Error(`disk failed near ${asset.sha256}`);
            },
    });
    const log = captureLog();
    const broken = await serve(failing, log.log);
    try {
      for (const name of ['listStores', 'estimate', 'list', 'read'] as const) {
        const response = await assetRequest(broken.port, {
          target: assetRoutePath(name, { store: STORE, sha256: asset.sha256 }),
        });
        expect([response.status, errorCodeOf(response)], name).toEqual([500, 'internal']);
      }
      expect(log.lines.join('')).not.toContain(asset.sha256);
    } finally {
      await broken.close();
    }
  });

  it('makes a request wait for a media directory that is still opening', async () => {
    let opened: (media: MediaDirectory) => void = () => undefined;
    const opening = new Promise<MediaDirectory>((resolve) => {
      opened = resolve;
    });
    const early = await serve(opening);
    try {
      let answered = false;
      const pending = assetRequest(early.port, { target: assetRoutePath('listStores') }).then(
        (r) => {
          answered = true;
          return r;
        },
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(answered).toBe(false);
      opened(media);
      expect((await pending).status).toBe(200);
    } finally {
      await early.close();
    }
  });

  it('logs each store and each refusal by its route name, with no store, hash or query, and no read', async () => {
    await putAsset({});
    await read('bytes=0-9');
    await read('bytes=10000-');
    await putAsset({ sha256: (await contractAsset(3)).sha256 });
    const requests = captured.events().filter((event) => event.event === 'request');
    expect(requests.map((event) => [event['route'], event['status']])).toEqual([
      ['asset_put', 200],
      ['asset_read', 416],
      ['asset_put', 422],
    ]);
    const log = captured.lines.join('');
    expect(log).not.toContain(asset.sha256);
    expect(log).not.toContain(CONTRACT_ORG_A);
    expect(log).not.toContain(ASSET_PATH_PREFIX);
    expect(log).not.toContain('bytes=');
  });
});

/** A put whose body is sent chunked, so no Content-Length declares its length. */
function chunkedPut(port: number, target: string, body: Uint8Array) {
  const chunks: Buffer[] = [];
  for (let at = 0; at < body.length; at += 4096) {
    const chunk = Buffer.from(body.subarray(at, Math.min(at + 4096, body.length)));
    chunks.push(Buffer.from(`${chunk.length.toString(16)}\r\n`), chunk, Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from('0\r\n\r\n'));
  return assetRequest(port, {
    method: 'PUT',
    target,
    headers: [
      ['Content-Type', 'video/mp4'],
      ['Transfer-Encoding', 'chunked'],
    ],
    body: Buffer.concat(chunks),
    noLength: true,
  });
}
