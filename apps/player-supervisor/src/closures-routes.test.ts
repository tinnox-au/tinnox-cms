// The address that keeps the last answer about closures (closures-routes.ts), over HTTP: the
// refusals and limits every address of the supervisor has, and that nothing of an answer is
// logged. What is kept, for whom and until when is file-state-store.test.ts.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLAYER_CLOSURES_MAX_BYTES, type PlayerClosuresResponse } from '@tinnox/contracts';
import { LOCAL_REQUEST_HEADER } from '@tinnox/player-state';
import {
  closuresPath,
  KEPT_CLOSURES_MAX_BYTES,
  type KeptClosures,
} from '@tinnox/player-state/closures-route';
import { contractRegistration } from '@tinnox/player-state/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closuresRoutes } from './closures-routes.ts';
import type { FileStateStore } from './file-state-store.ts';
import { startSupervisorServer, type RunningSupervisor } from './server.ts';
import { sameOriginHeaders } from './state-client.test-support.ts';
import {
  captureLog,
  makeStateDirectory,
  type CapturedLog,
  type StateDirectory,
} from './state.test-support.ts';
import { request, sendRaw, type RawResponse } from './test-http.test-support.ts';

const REGISTRATION = contractRegistration();
const PATH = closuresPath(REGISTRATION.registrationId);
const LIFT = 'lift-that-is-closed';
const ASSET = '6f1d0c52-6a57-4f0e-9d3b-2f0a6c1b7e11';
const KEPT: KeptClosures = {
  ageMs: 250,
  maps: [{ assetId: ASSET, kept: true, paths: [], connectors: [LIFT] }],
};

describe('the address of the last answer about closures', () => {
  let captured: CapturedLog;
  let directory: StateDirectory;
  let store: FileStateStore;
  let bundleDir: string;
  let server: RunningSupervisor;
  let nowMs = 0;

  beforeEach(async () => {
    captured = captureLog();
    nowMs = 1_000;
    directory = await makeStateDirectory(captured.log);
    store = await directory.open({ elapsed: () => nowMs });
    await store.replaceRegistration(REGISTRATION);
    bundleDir = await mkdtemp(join(tmpdir(), 'supervisor-closures-'));
    server = await startSupervisorServer({
      host: '127.0.0.1',
      port: 0,
      bundleDir,
      log: captured.log,
      routes: closuresRoutes(Promise.resolve(store)),
      closeGraceMs: 100,
    });
  });

  afterEach(async () => {
    await server.close();
    await store.close();
    await directory.remove();
    await rm(bundleDir, { recursive: true, force: true });
  });

  const put = (
    body: unknown,
    headers = sameOriginHeaders(server.port),
    target = PATH,
  ): Promise<RawResponse> =>
    request(server.port, {
      method: 'PUT',
      target,
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  const get = (headers = sameOriginHeaders(server.port), target = PATH): Promise<RawResponse> =>
    request(server.port, { target, headers });
  const said = (response: RawResponse): unknown => [response.status, JSON.parse(response.body)];
  const held = () => store.keptClosures(REGISTRATION.registrationId);
  const kept = async () => (await held()).closures;
  /** The answer, as a page sends it that has just seen what is there. */
  const now = async (closures: object = KEPT) => ({
    version: (await held()).version,
    ...closures,
  });

  it('gives back what it was given, with its age, and to no cache', async () => {
    const { version } = await held();
    expect(said(await get())).toEqual([200, { version, closures: null }]);
    expect(said(await put({ version, ...KEPT }))).toEqual([200, { version: version + 1 }]);
    nowMs += 90_000;
    const answer = await get();
    const closures = { ...KEPT, ageMs: 90_250 };
    expect(said(answer)).toEqual([200, { version: version + 1, closures }]);
    expect(answer.headers.get('cache-control')).toEqual(['no-store']);
  });

  it('takes nothing from, and gives nothing to, a pairing that is not the device’s', async () => {
    const other = closuresPath('c1d2e3f4-0a1b-4c2d-8e3f-405162738495');
    const none = async () => [200, { version: (await held()).version, closures: null }];
    expect(said(await put(await now(), undefined, other))).toEqual([409, { error: 'not_current' }]);
    await put(await now());
    expect(said(await get(undefined, other))).toEqual(await none());
    await store.markRevoked('2026-11-14T03:02:00.000Z');
    expect((await put(await now())).status).toBe(409);
    expect(said(await get())).toEqual(await none());
  });

  it('[B28.8] keeps the later answer when a write that was held up ends after it', async () => {
    const older = JSON.stringify(await now({ ...KEPT, ageMs: 0 }));
    const newer = await now({ ageMs: 40, maps: [] });
    const head = [...sameOriginHeaders(server.port), ['Content-Length', `${older.length}`]]
      .map(([name, value]) => `${name}: ${value}`)
      .join('\r\n');
    let goOn = (_rest: string): void => undefined;
    const slow = sendRaw(
      server.port,
      `PUT ${PATH} HTTP/1.1\r\n${head}\r\nConnection: close\r\n\r\n${older.slice(0, 40)}`,
      new Promise((resolve) => (goOn = resolve)),
    );
    expect((await put(newer)).status).toBe(200);
    nowMs += 6_000;
    goOn(older.slice(40));
    expect(said(await slow)).toEqual([409, { error: 'not_current' }]);
    expect(await kept()).toEqual({ ageMs: 6_040, maps: [] });
  });

  it.each([
    ['not JSON', '{"ageMs":'],
    ['no age', { version: 2, maps: KEPT.maps }],
    ['an age before its question', { version: 2, ...KEPT, ageMs: -1 }],
    ['no word of what it replaces', KEPT],
    ['no maps', { version: 2, ageMs: 0 }],
    [
      'a reference that is none',
      { version: 2, ageMs: 0, maps: [{ ...KEPT.maps[0], paths: ['a b'] }] },
    ],
    [
      'a map that says more than it may',
      { version: 2, ageMs: 0, maps: [{ ...KEPT.maps[0], name: 'x' }] },
    ],
    ['more beside it', { version: 2, ...KEPT, reason: 'works' }],
  ])('[B28.8] refuses a body with %s, and keeps what it had', async (_name, body) => {
    await put(await now());
    expect(said(await put(body))).toEqual([400, { error: 'invalid_request' }]);
    expect((await kept())?.maps).toEqual(KEPT.maps);
  });

  it('[B28.8] takes the largest answer the server gives, and not a byte more than its limit', async () => {
    const maps: PlayerClosuresResponse['maps'] = [];
    let left = PLAYER_CLOSURES_MAX_BYTES - JSON.stringify({ maps }).length;
    for (let n = 0; left > 200; n += 1) {
      const map = { assetId: ASSET, kept: true, paths: [] as string[], connectors: [] };
      left -= JSON.stringify(map).length + 1;
      while (left > 67 && map.paths.length < 10_000) {
        map.paths.push(String(map.paths.length).padStart(64, `p${n}`));
        left -= 67;
      }
      maps.push(map);
    }
    // The last few bytes, with the quotes and the comma of one more reference.
    left = PLAYER_CLOSURES_MAX_BYTES - JSON.stringify({ maps }).length;
    maps.at(-1)!.paths.push('x'.repeat(left - 3));
    expect(JSON.stringify({ maps })).toHaveLength(PLAYER_CLOSURES_MAX_BYTES);
    // An age of days, as exact as the page's timer gives it.
    expect((await put(await now({ ageMs: 123_456_789.12345678, maps }))).status).toBe(200);
    const back = await get();
    expect(JSON.parse(back.body)).toMatchObject({ closures: { maps } });
    expect(back.body.length).toBeLessThanOrEqual(KEPT_CLOSURES_MAX_BYTES);

    const full = JSON.stringify(await now()).padEnd(KEPT_CLOSURES_MAX_BYTES, ' ');
    expect((await put(full)).status).toBe(200);
    // Refused by the length it declares: nothing of it is read.
    const tooLong = [...sameOriginHeaders(server.port), ['Content-Length', `${full.length + 1}`]];
    const head = tooLong.map(([name, value]) => `${name}: ${value}`).join('\r\n');
    const refused = await sendRaw(server.port, `PUT ${PATH} HTTP/1.1\r\n${head}\r\n\r\n`);
    expect(said(refused)).toEqual([413, { error: 'body_too_large' }]);
  });

  const changed = (name: string, value: string | null): [string, string][] =>
    sameOriginHeaders(server.port).flatMap(([header, was]): [string, string][] =>
      header !== name ? [[header, was]] : value === null ? [] : [[header, value]],
    );

  it.each([
    ['without the page’s own header', LOCAL_REQUEST_HEADER, null, 403, 'local_header_refused'],
    ['from another origin', 'Origin', 'http://evil.example', 403, 'origin_refused'],
    ['from another site', 'Sec-Fetch-Site', 'cross-site', 403, 'fetch_site_refused'],
    ['for another host', 'Host', 'evil.example', 421, 'host_refused'],
  ])('[B28.8] refuses a request %s', async (_name, header, value, status, error) => {
    await put(await now());
    expect(said(await get(changed(header, value)))).toEqual([status, { error }]);
    const nothing = await now({ ageMs: 0, maps: [] });
    expect(said(await put(nothing, changed(header, value)))).toEqual([status, { error }]);
    expect((await kept())?.maps).toEqual(KEPT.maps);
  });

  it.each(['POST', 'DELETE', 'OPTIONS'])('has no %s', async (method) => {
    const answer = await request(server.port, {
      method,
      target: PATH,
      headers: sameOriginHeaders(server.port),
    });
    expect(answer.status).toBe(405);
  });

  it('[B28.8] writes no line for what goes well, and nothing of an answer for what does not', async () => {
    captured.lines.length = 0;
    const heldUp = await now();
    expect((await put(heldUp)).status).toBe(200);
    await get();
    expect(captured.lines).toEqual([]);
    const next = await now();
    expect((await put(heldUp)).status).toBe(409);
    await put(`${JSON.stringify(next)}}`);
    await put(next, undefined, closuresPath('c1d2e3f4-0a1b-4c2d-8e3f-405162738495'));
    await store.close();
    expect((await put(next)).status).toBe(500);
    expect((await get()).status).toBe(500);
    const lines = captured.lines.join('\n');
    expect(captured.names()).toContain('route_failed');
    for (const secret of [LIFT, ASSET, REGISTRATION.registrationId, 'c1d2e3f4']) {
      expect(lines).not.toContain(secret);
    }
  });
});
