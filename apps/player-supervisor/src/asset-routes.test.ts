// The asset interface over HTTP (docs/linux-player-build-plan.md, section 2.3; step 8): the shared
// AssetStore contract through real requests, then what the routes add: the checks of a store
// name, a hash and an upload, the ranges of a read, and the proof that every route sits behind
// the refusals of guard.ts.
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOCAL_REQUEST_HEADER, PLAYER_SECURITY_HEADERS } from '@tinnox/player-state';
import {
  ASSET_PATH_PREFIX,
  ASSET_ROUTES,
  assetRoutePath,
  assetStoreName,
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
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assetRequest,
  errorCodeOf,
  loopbackAssetStore,
  putTarget,
} from './asset-client.test-support.ts';
import { ASSET_PUT_MAX_BYTES, assetRoutes } from './asset-routes.ts';
import { MEDIA_DIR_NAME, MediaDirectory, PARTIAL_PREFIX } from './file-asset-store.ts';
import { createRouter } from './routes.ts';
import { startSupervisorServer, type RunningSupervisor } from './server.ts';
import { sameOriginHeaders } from './state-client.test-support.ts';
import { captureLog, type CapturedLog } from './state.test-support.ts';

const NAMES = Object.keys(ASSET_ROUTES) as AssetRouteName[];
const STORE = assetStoreName(CONTRACT_ORG_A, CONTRACT_REGISTRATION_A);
const OTHER_STORE = assetStoreName(CONTRACT_ORG_B, CONTRACT_REGISTRATION_B);
const GIB = 1024 * 1024 * 1024;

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

  it('has one route for each entry of the shared table, under /local/assets/', () => {
    const routes = assetRoutes(media);
    expect(routes).toHaveLength(NAMES.length);
    const router = createRouter(routes);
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

    it('refuses bytes with another SHA-256 than the path, and leaves no file', async () => {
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
        target: name === 'put' ? `${target(name)}?bytes=10000` : target(name),
        ...(name === 'put'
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

    /** A media directory that fails the test if any route reaches it. */
    const untouchable = new Proxy({} as MediaDirectory, {
      get: (_target, method) =>
        method === 'then'
          ? undefined
          : () => {
              throw new Error(`the media directory was reached: ${String(method)}`);
            },
    });

    it.each(REFUSED)('refuses every asset route with $what', async (refused) => {
      const guarded = await serve(untouchable);
      try {
        for (const name of NAMES) {
          const route = ASSET_ROUTES[name];
          const path = assetRoutePath(name, { store: STORE, sha256: asset.sha256 });
          const response = await assetRequest(guarded.port, {
            bare: true,
            method: route.method,
            target: name === 'put' ? `${path}?bytes=10000` : path,
            headers: [
              ...refused.headers(guarded.port),
              ...(name === 'put' ? [['Content-Type', 'video/mp4'] as const] : []),
            ],
            ...(name === 'put' ? { body: asset.bytes } : {}),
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
        if (name === 'put') continue;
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

  it('logs each request by its route name, with no store, hash or query', async () => {
    await putAsset({});
    await read('bytes=0-9');
    await putAsset({ sha256: (await contractAsset(3)).sha256 });
    const requests = captured.events().filter((event) => event.event === 'request');
    expect(requests.map((event) => [event['route'], event['status']])).toEqual([
      ['asset_put', 200],
      ['asset_read', 206],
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
