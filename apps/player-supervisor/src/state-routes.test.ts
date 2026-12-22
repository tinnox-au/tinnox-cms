// The state interface over HTTP (docs/linux-player-build-plan.md, section 2.3; step 7): the
// shared StateStore contract through real requests, then what the routes add: the body checks,
// and the proof that every one of them sits behind the refusals of guard.ts.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ActiveVersionSchema,
  LOCAL_REQUEST_HEADER,
  PLAYER_SECURITY_HEADERS,
  type StateStore,
} from '@tinnox/player-state';
import {
  HEARTBEAT_NOW_MAX_MS,
  STATE_PATH_PREFIX,
  STATE_REQUEST_MAX_BYTES,
  STATE_RESET_ROUTE,
  STATE_ROUTES,
  StateRouteErrorSchema,
  type StateRouteName,
} from '@tinnox/player-state/state-routes';
import {
  contractClock,
  contractManifest,
  contractPairing,
  contractRegistration,
  contractScheduledManifest,
  contractStaging,
  describeStateStoreContract,
} from '@tinnox/player-state/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FileStateStore } from './file-state-store.ts';
import { createRouter } from './routes.ts';
import { startSupervisorServer, type RunningSupervisor } from './server.ts';
import {
  asciiJson,
  bodyText,
  callStateRoute,
  loopbackStateStore,
  sameOriginHeaders,
} from './state-client.test-support.ts';
import { stateResetRoute, stateRoutes } from './state-routes.ts';
import {
  captureLog,
  makeStateDirectory,
  snapshot,
  type CapturedLog,
  type StateDirectory,
} from './state.test-support.ts';
import { request, sendRaw, type RawResponse } from './test-http.test-support.ts';

const NAMES = Object.keys(STATE_ROUTES) as StateRouteName[];
const REGISTRATION = contractRegistration();
const TOKEN = REGISTRATION.deviceToken ?? '';
const AT = '2026-11-14T03:02:00.000Z';

/** A body each route accepts; null for a route that takes none. */
const VALID_BODY: Readonly<Record<StateRouteName, unknown>> = {
  getRegistration: null,
  replaceRegistration: { registration: REGISTRATION },
  markRevoked: { at: AT },
  getActive: null,
  getStaging: null,
  putStaging: { staging: contractStaging(contractManifest(2)) },
  clearStaging: null,
  activate: {
    registrationId: REGISTRATION.registrationId,
    manifest: contractManifest(3),
    at: AT,
  },
  nextHeartbeatSeq: { nowMs: 1_800_000_000_000 },
  getErrors: null,
  putErrors: { errors: [] },
  getPairing: null,
  putPairing: { pairing: contractPairing() },
  clearPairing: null,
  getClock: null,
  putClock: { clock: contractClock() },
};

interface Running {
  readonly server: RunningSupervisor;
  readonly bundleDir: string;
  close(): Promise<void>;
}

async function serve(
  store: StateStore | PromiseLike<StateStore>,
  log = captureLog().log,
): Promise<Running> {
  const bundleDir = await mkdtemp(join(tmpdir(), 'supervisor-state-bundle-'));
  const server = await startSupervisorServer({
    host: '127.0.0.1',
    port: 0,
    bundleDir,
    log,
    routes: stateRoutes(store),
    closeGraceMs: 100,
  });
  return {
    server,
    bundleDir,
    close: async () => {
      await server.close();
      await rm(bundleDir, { recursive: true, force: true });
    },
  };
}

describeStateStoreContract('FileStateStore through the loopback routes', async () => {
  const directory = await makeStateDirectory();
  const open = new Map<StateStore, { file: FileStateStore; running: Running }>();
  return {
    // A restart of the supervisor: a new store on the same directory behind a new server.
    open: async () => {
      const file = await directory.open();
      const running = await serve(file);
      const client = loopbackStateStore(running.server.port);
      open.set(client, { file, running });
      return client;
    },
    close: async (client) => {
      const entry = open.get(client);
      await entry?.running.close();
      await entry?.file.close();
    },
    dispose: () => directory.remove(),
  };
});

describe('the state routes', () => {
  let captured: CapturedLog;
  let directory: StateDirectory;
  let file: FileStateStore;
  let running: Running;
  let port: number;

  beforeEach(async () => {
    captured = captureLog();
    directory = await makeStateDirectory();
    file = await directory.open();
    running = await serve(file, captured.log);
    port = running.server.port;
  });

  afterEach(async () => {
    await running.close();
    await file.close();
    await directory.remove();
  });

  const errorOf = (response: RawResponse): string =>
    StateRouteErrorSchema.parse(JSON.parse(bodyText(response))).error;

  /** A registered store that is playing, so every route has something to change. */
  async function registeredAndPlaying(): Promise<Record<string, unknown>> {
    await file.replaceRegistration(REGISTRATION);
    await file.activate(REGISTRATION.registrationId, contractManifest(1), AT);
    await file.putStaging(contractStaging(contractManifest(2)));
    await file.putPairing(contractPairing());
    return snapshot(file);
  }

  it('has one route for every method of StateStore, under /local/state/', () => {
    const routes = stateRoutes(file);
    expect(routes).toHaveLength(NAMES.length);
    const router = createRouter(routes);
    for (const name of NAMES) {
      const { method, path } = STATE_ROUTES[name];
      expect(path.startsWith(STATE_PATH_PREFIX), name).toBe(true);
      expect(router.match(method, path).kind, name).toBe('found');
    }
    // No two of them answer the same request.
    const shapes = NAMES.map((name) => `${STATE_ROUTES[name].method} ${STATE_ROUTES[name].path}`);
    expect(new Set(shapes).size).toBe(NAMES.length);
  });

  it('answers each route with its own schema and the answers of the store', async () => {
    await registeredAndPlaying();
    for (const name of NAMES) {
      const response = await callStateRoute(port, name, VALID_BODY[name]);
      expect(response.status, name).toBe(200);
      const answer: unknown = JSON.parse(bodyText(response));
      expect(() => STATE_ROUTES[name].response.parse(answer), name).not.toThrow();
      expect(response.headers.get('content-type'), name).toEqual([
        'application/json; charset=utf-8',
      ]);
      // An answer may hold the device token: nothing may keep a copy.
      expect(response.headers.get('cache-control'), name).toEqual(['no-store']);
      for (const [header, value] of Object.entries(PLAYER_SECURITY_HEADERS)) {
        expect(response.headers.get(header.toLowerCase()), name).toEqual([value]);
      }
    }
  });

  describe('the refusals of the loopback interface', () => {
    /** A store that fails the test if any route reaches it. */
    const untouchable = new Proxy({} as StateStore, {
      // Not a promise (no `then`); any method of the store fails the request.
      get: (_target, method) =>
        method === 'then'
          ? undefined
          : () => {
              throw new Error(`the store was reached: ${String(method)}`);
            },
    });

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

    it.each(REFUSED)('refuses every state route with $what', async (refused) => {
      const guarded = await serve(untouchable);
      try {
        for (const name of NAMES) {
          const route = STATE_ROUTES[name];
          const response = await request(guarded.server.port, {
            method: route.method,
            target: route.path,
            headers: refused.headers(guarded.server.port),
            ...(route.request === null ? {} : { body: asciiJson(VALID_BODY[name]) }),
          });
          expect(response.status, name).toBe(refused.status);
          expect(errorOf(response), name).toBe(refused.code);
          expect(
            [...response.headers.keys()].filter((header) => header.startsWith('access-control-')),
            name,
          ).toEqual([]);
        }
      } finally {
        await guarded.close();
      }
    });

    it('refuses a preflight for every state route, so no other origin can send the header', async () => {
      const guarded = await serve(untouchable);
      try {
        for (const name of NAMES) {
          const response = await request(guarded.server.port, {
            method: 'OPTIONS',
            target: STATE_ROUTES[name].path,
            headers: [
              ['Host', `127.0.0.1:${guarded.server.port}`],
              ['Origin', 'http://evil.example'],
              ['Access-Control-Request-Method', STATE_ROUTES[name].method],
              ['Access-Control-Request-Headers', LOCAL_REQUEST_HEADER.toLowerCase()],
            ],
          });
          expect(response.status, name).toBe(405);
          expect(errorOf(response), name).toBe('options_refused');
        }
      } finally {
        await guarded.close();
      }
    });

    it('answers a method a state path does not take, and a path that is not one, without the store', async () => {
      const guarded = await serve(untouchable);
      try {
        const headers = sameOriginHeaders(guarded.server.port);
        const wrong = await request(guarded.server.port, {
          method: 'DELETE',
          target: STATE_ROUTES.getRegistration.path,
          headers,
        });
        expect([wrong.status, errorOf(wrong)]).toEqual([405, 'method_refused']);
        const missing = await request(guarded.server.port, {
          target: `${STATE_PATH_PREFIX}token`,
          headers,
        });
        expect([missing.status, errorOf(missing)]).toEqual([404, 'not_found']);
        const whole = await request(guarded.server.port, {
          target: STATE_PATH_PREFIX,
          headers,
        });
        expect(whole.status).toBe(404);
      } finally {
        await guarded.close();
      }
    });
  });

  describe('request bodies', () => {
    const withBody = NAMES.filter((name) => STATE_ROUTES[name].request !== null);
    const withoutBody = NAMES.filter((name) => STATE_ROUTES[name].request === null);

    const send = (name: StateRouteName, body: string | undefined): Promise<RawResponse> =>
      request(port, {
        method: STATE_ROUTES[name].method,
        target: STATE_ROUTES[name].path,
        headers: sameOriginHeaders(port),
        ...(body === undefined ? {} : { body }),
      });

    it('answers 400 for a body that is not JSON or does not match, and changes nothing', async () => {
      const before = await registeredAndPlaying();
      const onDisk = await directory.recordsOnDisk();
      for (const name of withBody) {
        const valid = VALID_BODY[name] as Record<string, unknown>;
        const bodies = [
          undefined,
          '',
          '{',
          'null',
          '[]',
          '"text"',
          '{}',
          // One field too many: the schemas are strict.
          asciiJson({ ...valid, extra: true }),
          // The right fields with the wrong kind of value.
          asciiJson(Object.fromEntries(Object.keys(valid).map((key) => [key, false]))),
        ];
        for (const body of bodies) {
          const response = await send(name, body);
          const where = `${name} ${body ?? '(no body)'}`;
          expect(response.status, where).toBe(400);
          // The code and nothing else: no echo of what was sent, no reason.
          expect(JSON.parse(bodyText(response)), where).toEqual({ error: 'invalid_request' });
        }
      }
      expect(await snapshot(file)).toEqual(before);
      expect(await directory.recordsOnDisk()).toEqual(onDisk);
    });

    it('refuses a record that does not match its shared schema', async () => {
      await registeredAndPlaying();
      const cases: readonly (readonly [StateRouteName, unknown])[] = [
        ['replaceRegistration', { registration: { ...REGISTRATION, deviceToken: 'short' } }],
        ['putStaging', { staging: { ...contractStaging(contractManifest(2)), phase: 'new' } }],
        ['putPairing', { pairing: { ...contractPairing(), pollIntervalMs: 1 } }],
        ['putClock', { clock: { ...contractClock(), floorMs: Date.UTC(2001, 0, 1) } }],
        ['putClock', { clock: { ...contractClock(), offsetMs: 0.5 } }],
        ['putErrors', { errors: [{ code: 'network_error' }] }],
        ['markRevoked', { at: 'yesterday' }],
        ['nextHeartbeatSeq', { nowMs: '1800000000000' }],
        [
          'activate',
          {
            registrationId: REGISTRATION.registrationId,
            manifest: { ...contractManifest(3), schemaVersion: 99 },
            at: AT,
          },
        ],
      ];
      for (const [name, body] of cases) {
        const response = await send(name, asciiJson(body));
        expect([response.status, errorOf(response)], name).toEqual([400, 'invalid_request']);
      }
      expect((await file.getRegistration())?.deviceToken).toBe(TOKEN);
      expect((await file.getActive())?.manifest).toEqual(contractManifest(1));
    });

    it('refuses a clock value no clock gives, so one request cannot hold the heartbeat sequence', async () => {
      await registeredAndPlaying();
      const bodies = [
        asciiJson({ nowMs: -1 }),
        asciiJson({ nowMs: HEARTBEAT_NOW_MAX_MS + 1 }),
        asciiJson({ nowMs: Number.MAX_SAFE_INTEGER }),
        // Numbers JSON can write and a clock cannot give; the second parses as infinity.
        '{"nowMs":1e300}',
        '{"nowMs":1e999}',
      ];
      for (const body of bodies) {
        const response = await send('nextHeartbeatSeq', body);
        expect([response.status, errorOf(response)], body).toEqual([400, 'invalid_request']);
      }
      // The next number is where the clock is, and the one after it is above it.
      const now = 1_800_000_000_000;
      const first = await send('nextHeartbeatSeq', asciiJson({ nowMs: now }));
      expect(JSON.parse(bodyText(first))).toEqual({ seq: now });
      const second = await send('nextHeartbeatSeq', asciiJson({ nowMs: now }));
      expect(JSON.parse(bodyText(second))).toEqual({ seq: now + 1 });
      // The largest value the route takes is still a number the answer can carry.
      const last = await send('nextHeartbeatSeq', asciiJson({ nowMs: HEARTBEAT_NOW_MAX_MS }));
      expect(JSON.parse(bodyText(last))).toEqual({ seq: HEARTBEAT_NOW_MAX_MS });
    });

    it('refuses a body on a route that takes none, and one larger than a state body may be', async () => {
      const before = await registeredAndPlaying();
      for (const name of withoutBody) {
        const response = await send(name, '{}');
        expect([response.status, errorOf(response)], name).toEqual([413, 'body_too_large']);
      }
      const large = await request(port, {
        method: 'PUT',
        target: STATE_ROUTES.putErrors.path,
        // Declared, not sent: the server answers from the length alone.
        headers: [
          ...sameOriginHeaders(port),
          ['Content-Length', String(STATE_REQUEST_MAX_BYTES + 1)],
        ],
      });
      expect([large.status, errorOf(large)]).toEqual([413, 'body_too_large']);
      expect(await snapshot(file)).toEqual(before);
    });

    it('takes text outside ASCII as UTF-8 and gives it back the same', async () => {
      const registration = contractRegistration();
      expect(registration.display.name).toMatch(/[^\x20-\x7e]/);
      // The bytes of the name itself, not escapes. sendRaw writes one byte per character, so the
      // UTF-8 bytes are given to it as Latin-1 text.
      const utf8 = Buffer.from(JSON.stringify({ registration }), 'utf8');
      const head = [
        `PUT ${STATE_ROUTES.replaceRegistration.path} HTTP/1.1`,
        ...sameOriginHeaders(port).map(([name, value]) => `${name}: ${value}`),
        'Connection: close',
        `Content-Length: ${utf8.length}`,
      ].join('\r\n');
      const put = await sendRaw(port, `${head}\r\n\r\n${utf8.toString('latin1')}`);
      expect(put.status).toBe(200);
      expect(await file.getRegistration()).toEqual(registration);
      const got = await callStateRoute(port, 'getRegistration', null);
      expect(JSON.parse(bodyText(got))).toEqual({ registration });
    });
  });

  it('answers 500 when the store fails, and says nothing of why', async () => {
    const failing = new Proxy({} as StateStore, {
      get: (_target, method) =>
        method === 'then'
          ? undefined
          : () => Promise.reject(new Error(`disk failed near ${TOKEN}`)),
    });
    const log = captureLog();
    const broken = await serve(failing, log.log);
    try {
      for (const name of NAMES) {
        const response = await callStateRoute(broken.server.port, name, VALID_BODY[name]);
        expect(response.status, name).toBe(500);
        expect(JSON.parse(bodyText(response)), name).toEqual({ error: 'internal' });
      }
      expect(log.lines.join('')).not.toContain(TOKEN);
      expect(log.names().filter((name) => name === 'route_failed')).toHaveLength(NAMES.length);
    } finally {
      await broken.close();
    }
  });

  it('makes a request wait for a store that is still opening', async () => {
    let opened: (store: StateStore) => void = () => undefined;
    const opening = new Promise<StateStore>((resolve) => {
      opened = resolve;
    });
    const early = await serve(opening);
    try {
      await file.replaceRegistration(REGISTRATION);
      let answered = false;
      const pending = callStateRoute(early.server.port, 'getRegistration', null).then((r) => {
        answered = true;
        return r;
      });
      // Long enough for the request to have reached its route.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(answered).toBe(false);
      opened(file);
      const response = await pending;
      expect(JSON.parse(bodyText(response))).toEqual({ registration: REGISTRATION });
    } finally {
      await early.close();
    }
  });

  it('logs each change and each refusal by its route name, with no body, token or path, and no read or heartbeat sequence', async () => {
    await registeredAndPlaying();
    captured.lines.length = 0;
    for (const name of NAMES) await callStateRoute(port, name, VALID_BODY[name]);
    await request(port, {
      method: 'PUT',
      target: STATE_ROUTES.replaceRegistration.path,
      headers: sameOriginHeaders(port),
      body: asciiJson({ registration: { ...REGISTRATION, orgId: 'not-an-org' } }),
    });

    const requests = captured.events().filter((event) => event.event === 'request');
    // Every route was called once. The reads and the heartbeat's sequence number, which a
    // playing page asks for every few seconds, went well and wrote nothing (server.ts).
    expect(requests.map((event) => event['route'])).toEqual([
      'state_replace_registration',
      'state_mark_revoked',
      'state_put_staging',
      'state_clear_staging',
      'state_activate',
      'state_put_errors',
      'state_put_pairing',
      'state_clear_pairing',
      'state_put_clock',
      'state_replace_registration',
    ]);
    expect(requests.at(-1)).toMatchObject({ status: 400 });
    const log = captured.lines.join('');
    expect(log).not.toContain(TOKEN);
    expect(log).not.toContain(contractPairing().pollingToken);
    expect(log).not.toContain(STATE_PATH_PREFIX);
  });
});

describe('the state routes and stored-state level 2 (manifest version 6, CMS-18)', () => {
  let directory: StateDirectory;
  let file: FileStateStore;
  let server: RunningSupervisor;
  let bundleDir: string;
  const changes: (readonly [string | null, string | null])[] = [];

  beforeEach(async () => {
    changes.length = 0;
    directory = await makeStateDirectory();
    file = await directory.open();
    bundleDir = await mkdtemp(join(tmpdir(), 'supervisor-state-bundle-'));
    const heard = (
      before: { registrationId: string } | null,
      after: { registrationId: string } | null,
    ) => changes.push([before?.registrationId ?? null, after?.registrationId ?? null]);
    server = await startSupervisorServer({
      host: '127.0.0.1',
      port: 0,
      bundleDir,
      log: captureLog().log,
      routes: [...stateRoutes(file, heard), stateResetRoute(file, heard)],
      closeGraceMs: 100,
    });
  });

  afterEach(async () => {
    await server.close();
    await file.close();
    await directory.remove();
    await rm(bundleDir, { recursive: true, force: true });
  });

  /** A version 6 manifest: the contract's version 4 one, with a web item in its second playlist. */
  const versionSix = () => {
    const base = contractScheduledManifest(1) as unknown as {
      assets: Record<string, unknown>[];
    };
    return {
      ...base,
      schemaVersion: 6,
      assets: [
        base.assets[0],
        {
          kind: 'web',
          appId: 'e5f6a7b8-0000-4000-8000-000000000001',
          url: 'https://pages.example.com/board',
          pageWidthPx: 1920,
          durationMs: 60_000,
          fallback: null,
          availableFrom: null,
          availableUntil: null,
        },
      ],
    };
  };

  it('stores a manifest of version 6 in the active and the staging record, and gives both back (level 2)', async () => {
    await file.replaceRegistration(REGISTRATION);
    const manifest = versionSix();
    const activate = await callStateRoute(server.port, 'activate', {
      registrationId: REGISTRATION.registrationId,
      manifest,
      at: AT,
    });
    expect([activate.status, JSON.parse(bodyText(activate))]).toEqual([200, { activated: true }]);
    const staging = { ...contractStaging(contractManifest(2)), manifest };
    expect((await callStateRoute(server.port, 'putStaging', { staging })).status).toBe(200);
    // On the disk, as the store reads it back, and through the routes, as the page does.
    expect(await file.getActive()).toEqual({ manifest, activatedAt: AT });
    expect(await file.getStaging()).toEqual(staging);
    const active = await callStateRoute(server.port, 'getActive', null);
    expect(JSON.parse(bodyText(active))).toEqual({ active: { manifest, activatedAt: AT } });
    const staged = await callStateRoute(server.port, 'getStaging', null);
    expect(JSON.parse(bodyText(staged))).toEqual({ staging });
  });

  it('[B19.5] refuses to write a manifest above the version the level it writes holds, and reads one that is there', async () => {
    // The routes as the first of a format's two releases has them (0.8.0, which wrote level 1):
    // version 6 is read and not written. The device's own number refuses nothing today, because
    // no version above it exists.
    const below = await startSupervisorServer({
      host: '127.0.0.1',
      port: 0,
      bundleDir,
      log: captureLog().log,
      routes: stateRoutes(file, undefined, 5),
      closeGraceMs: 100,
    });
    try {
      await file.replaceRegistration(REGISTRATION);
      const manifest = versionSix();
      // The schema takes it: this is the level's refusal, not a malformed body.
      expect(ActiveVersionSchema.safeParse({ manifest, activatedAt: AT }).success).toBe(true);
      const activate = await callStateRoute(below.port, 'activate', {
        registrationId: REGISTRATION.registrationId,
        manifest,
        at: AT,
      });
      expect([activate.status, JSON.parse(bodyText(activate))]).toEqual([
        400,
        { error: 'invalid_request' },
      ]);
      const staging = await callStateRoute(below.port, 'putStaging', {
        staging: { ...contractStaging(contractManifest(2)), manifest },
      });
      expect(staging.status).toBe(400);
      expect(await file.getActive()).toBeNull();
      expect(await file.getStaging()).toBeNull();
      // A version the level holds is written as before.
      const five = await callStateRoute(below.port, 'activate', {
        registrationId: REGISTRATION.registrationId,
        manifest: contractManifest(3),
        at: AT,
      });
      expect(JSON.parse(bodyText(five))).toEqual({ activated: true });

      // Read: a record of the newer level, as the second release's supervisor writes it, is given
      // to the page (a device that went back from 0.9.0 to 0.8.0).
      await file.activate(REGISTRATION.registrationId, manifest as never, AT);
      const read = await callStateRoute(below.port, 'getActive', null);
      expect(read.status).toBe(200);
      expect(
        (JSON.parse(bodyText(read)) as { active: { manifest: unknown } }).active.manifest,
      ).toEqual(manifest);
    } finally {
      await below.close();
    }
  });

  it('[B19.5] refuses to write a manifest of version 7 at the level this release writes, and gives one a later release wrote to the page (level 3)', async () => {
    // This release reads stored-state level 3 and writes level 2: its own routes, with the
    // device's number, are the first of level 3's two releases.
    await file.replaceRegistration(REGISTRATION);
    const six = versionSix();
    const manifest = {
      ...six,
      schemaVersion: 7,
      assets: [
        six.assets[0],
        {
          kind: 'wayfinding',
          appId: 'e5f6a7b8-0000-4000-8000-000000000002',
          durationMs: 30_000,
          map: {
            assetId: 'e5f6a7b8-0000-4000-8000-000000000081',
            bytes: 2048,
            sha256: 'cd'.repeat(32),
          },
          hereRef: 'main-gate',
          facingDegrees: 90,
          categories: [],
          code: null,
        },
      ],
    };
    expect(ActiveVersionSchema.safeParse({ manifest, activatedAt: AT }).success).toBe(true);
    const activate = await callStateRoute(server.port, 'activate', {
      registrationId: REGISTRATION.registrationId,
      manifest,
      at: AT,
    });
    expect([activate.status, JSON.parse(bodyText(activate))]).toEqual([
      400,
      { error: 'invalid_request' },
    ]);
    const staging = await callStateRoute(server.port, 'putStaging', {
      staging: { ...contractStaging(contractManifest(2)), manifest },
    });
    expect(staging.status).toBe(400);
    expect(await file.getActive()).toBeNull();
    expect(await file.getStaging()).toBeNull();

    // A record of level 3, as the second release's supervisor writes it: a device that went
    // back from that release to this one reads it, and its page plays it.
    await file.activate(REGISTRATION.registrationId, manifest as never, AT);
    const read = await callStateRoute(server.port, 'getActive', null);
    expect(read.status).toBe(200);
    expect(
      (JSON.parse(bodyText(read)) as { active: { manifest: unknown } }).active.manifest,
    ).toEqual(manifest);
  });

  it('tells of a registration that is written or removed, with the one before it', async () => {
    const other = contractRegistration({
      registrationId: '7e0f8d55-0d0b-4d0e-8b53-0f7f2b1c2aff',
    });
    await callStateRoute(server.port, 'replaceRegistration', { registration: REGISTRATION });
    await callStateRoute(server.port, 'replaceRegistration', { registration: REGISTRATION });
    await callStateRoute(server.port, 'replaceRegistration', { registration: other });
    await request(server.port, {
      method: STATE_RESET_ROUTE.method,
      target: STATE_RESET_ROUTE.path,
      headers: sameOriginHeaders(server.port),
    });
    expect(changes).toEqual([
      [null, REGISTRATION.registrationId],
      [REGISTRATION.registrationId, REGISTRATION.registrationId],
      [REGISTRATION.registrationId, other.registrationId],
      [other.registrationId, null],
    ]);
    // A write that was refused is not a change.
    await callStateRoute(server.port, 'replaceRegistration', { registration: { nonsense: true } });
    expect(changes).toHaveLength(4);
  });
});

describe('the reset route of the device player', () => {
  let directory: StateDirectory;
  let file: FileStateStore;
  let server: RunningSupervisor;
  let bundleDir: string;

  beforeEach(async () => {
    directory = await makeStateDirectory();
    file = await directory.open();
    bundleDir = await mkdtemp(join(tmpdir(), 'supervisor-state-bundle-'));
    server = await startSupervisorServer({
      host: '127.0.0.1',
      port: 0,
      bundleDir,
      log: captureLog().log,
      routes: [...stateRoutes(file), stateResetRoute(file)],
      closeGraceMs: 100,
    });
    await file.replaceRegistration(REGISTRATION);
    await file.putPairing(contractPairing());
  });

  afterEach(async () => {
    await server.close();
    await file.close();
    await directory.remove();
    await rm(bundleDir, { recursive: true, force: true });
  });

  const reset = (headers: readonly (readonly [string, string])[], body?: string) =>
    request(server.port, {
      method: STATE_RESET_ROUTE.method,
      target: STATE_RESET_ROUTE.path,
      headers,
      ...(body === undefined ? {} : { body }),
    });

  it('removes every record, so the next start pairs again', async () => {
    const response = await reset(sameOriginHeaders(server.port));
    expect(response.status).toBe(200);
    expect(JSON.parse(bodyText(response))).toEqual({});
    expect(await snapshot(file)).toEqual({
      registration: null,
      active: null,
      staging: null,
      pairing: null,
      errors: [],
    });
  });

  it('sits behind the refusals of the loopback interface, and takes no body', async () => {
    const before = await snapshot(file);
    const withoutHeader = sameOriginHeaders(server.port).filter(
      ([name]) => name !== LOCAL_REQUEST_HEADER,
    );
    expect((await reset(withoutHeader)).status).toBe(403);
    const crossOrigin = await reset([
      ['Host', `127.0.0.1:${server.port}`],
      ['Origin', 'http://evil.example'],
      [LOCAL_REQUEST_HEADER, '1'],
    ]);
    expect(crossOrigin.status).toBe(403);
    expect((await reset(sameOriginHeaders(server.port), '{}')).status).toBe(413);
    expect(await snapshot(file)).toEqual(before);
  });
});
