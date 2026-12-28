// The web window's interface over HTTP (web-routes.ts): real requests to a listening supervisor.
// Every route sits behind every refusal of guard.ts, so a page in a frame cannot call one; the
// bodies are checked; a renewal writes no log line; and no answer and no log line holds the
// address.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOCAL_REQUEST_HEADER } from '@tinnox/player-state';
import {
  WEB_REQUEST_MAX_BYTES,
  WEB_ROUTES,
  WebStatusResponseSchema,
  type WebRouteName,
} from '@tinnox/player-state/web-routes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startSupervisorServer, type RunningSupervisor } from '../server.ts';
import { sameOriginHeaders } from '../state-client.test-support.ts';
import { captureLog, type CapturedLog } from '../state.test-support.ts';
import { request, type RawResponse } from '../test-http.test-support.ts';
import type { WebRootRequest, WebStateReading } from './root-files.ts';
import { webRoutes } from './web-routes.ts';
import { WebWindow } from './web-window.ts';

const ADDRESS = 'https://pages.example.com/board?site=1&key=s3cret';
const NAMES = Object.keys(WEB_ROUTES) as WebRouteName[];
const VALID_BODY: Readonly<Record<WebRouteName, unknown>> = {
  status: null,
  prepare: { url: ADDRESS, pageWidthPx: 1920 },
  show: { ticket: 100 },
  hide: null,
};

let server: RunningSupervisor;
let bundleDir: string;
let captured: CapturedLog;
let window: WebWindow;
let written: WebRootRequest[];
let root: WebStateReading;

beforeEach(async () => {
  bundleDir = await mkdtemp(join(tmpdir(), 'supervisor-web-bundle-'));
  captured = captureLog();
  written = [];
  root = { ok: false, fault: 'missing' };
  window = new WebWindow({
    features: { window: true, frame: true, touch: false, sound: false },
    rules: { ownDomains: [], extraAllowedSuffix: null },
    requests: {
      submit: (asked) => {
        written.push(asked);
        return Promise.resolve();
      },
      lease: () => Promise.resolve(),
    },
    readState: () => Promise.resolve(root),
    elapsed: () => 0,
    aliveAgeMs: () => 0,
    log: captured.log,
    timers: { setInterval: () => null, clearInterval: () => undefined },
    firstTicket: 100,
  });
  server = await startSupervisorServer({
    host: '127.0.0.1',
    port: 0,
    bundleDir,
    log: captured.log,
    routes: webRoutes(window),
    closeGraceMs: 100,
  });
});

afterEach(async () => {
  await server.close();
  await rm(bundleDir, { recursive: true, force: true });
});

type Headers = readonly (readonly [string, string])[];

function call(name: WebRouteName, headers: Headers, body?: unknown): Promise<RawResponse> {
  const route = WEB_ROUTES[name];
  const sent = body === undefined ? VALID_BODY[name] : body;
  return request(server.port, {
    method: route.method,
    target: route.path,
    headers: sent === null ? headers : [...headers, ['Content-Type', 'application/json']],
    ...(sent === null ? {} : { body: typeof sent === 'string' ? sent : JSON.stringify(sent) }),
  });
}

const own = (): Headers => sameOriginHeaders(server.port);
const json = (response: RawResponse): unknown => JSON.parse(response.body);

describe('the web routes', () => {
  it('answer the page: status, prepare, show and hide', async () => {
    const status = await call('status', own());
    expect(status.status).toBe(200);
    expect(WebStatusResponseSchema.parse(json(status))).toEqual({
      state: 'none',
      ticket: null,
      features: { 'web-window-1': true, 'web-frame-1': true, 'touch-1': false, 'sound-1': false },
    });
    expect(json(await call('prepare', own()))).toEqual({ ticket: 100 });
    const early = await call('show', own());
    expect([early.status, json(early)]).toEqual([409, { error: 'not_ready' }]);
    root = { ok: true, state: { state: 'ready', ticket: 100 } };
    expect(json(await call('show', own()))).toEqual({ state: 'showing' });
    expect(json(await call('hide', own()))).toEqual({});
    const late = await call('show', own());
    expect([late.status, json(late)]).toEqual([409, { error: 'stale_ticket' }]);
    expect(written.map((asked) => asked.action)).toEqual(['prepare', 'show', 'stop']);
  });

  it('[B23.3] every one sits behind every refusal of the loopback interface, so a page in a frame cannot call it', async () => {
    const host: Headers = [['Host', `127.0.0.1:${server.port}`]];
    const refusals: readonly (readonly [string, Headers, number, string])[] = [
      // What a script of another origin can send without a preflight: no custom header.
      [
        'no local header',
        own().filter(([name]) => name !== LOCAL_REQUEST_HEADER),
        403,
        'local_header_refused',
      ],
      ['only a Host', host, 403, 'local_header_refused'],
      // What the browser adds to a request of a framed page, whatever the page sets.
      [
        'another Origin',
        [...host, ['Origin', 'https://pages.example.com'], [LOCAL_REQUEST_HEADER, '1']],
        403,
        'origin_refused',
      ],
      [
        'a sandboxed frame with no origin',
        [...host, ['Origin', 'null'], [LOCAL_REQUEST_HEADER, '1']],
        403,
        'origin_refused',
      ],
      [
        'a cross-site fetch',
        [...host, ['Sec-Fetch-Site', 'cross-site'], [LOCAL_REQUEST_HEADER, '1']],
        403,
        'fetch_site_refused',
      ],
      [
        'a same-site fetch of another port',
        [...host, ['Sec-Fetch-Site', 'same-site'], [LOCAL_REQUEST_HEADER, '1']],
        403,
        'fetch_site_refused',
      ],
      // A name the page points at 127.0.0.1 (DNS rebinding).
      [
        'another Host',
        [
          ['Host', `pages.example.com:${server.port}`],
          [LOCAL_REQUEST_HEADER, '1'],
        ],
        421,
        'host_refused',
      ],
    ];
    for (const name of NAMES) {
      for (const [what, headers, status, code] of refusals) {
        const response = await call(name, headers);
        expect([response.status, json(response)], `${name}: ${what}`).toEqual([
          status,
          { error: code },
        ]);
      }
      // The preflight a custom header needs is refused, so no other origin can ever send it.
      const preflight = await request(server.port, {
        method: 'OPTIONS',
        target: WEB_ROUTES[name].path,
        headers: [
          ...host,
          ['Origin', 'https://pages.example.com'],
          ['Access-Control-Request-Method', WEB_ROUTES[name].method],
          ['Access-Control-Request-Headers', 'x-tinnox-local'],
        ],
      });
      expect(preflight.status, name).toBe(405);
      for (const header of preflight.headers.keys()) {
        expect(header.startsWith('access-control-'), `${name}: ${header}`).toBe(false);
      }
    }
    // Nothing was asked of the window, and nothing changed.
    expect(written).toEqual([]);
    expect(window.current()).toBeNull();
    expect(captured.names().filter((name) => name !== 'request' && name !== 'listening')).toEqual(
      [],
    );
  });

  it('refuse a body that is not the route’s, or too large, and take none where the route has none', async () => {
    for (const body of [
      '',
      '{',
      '[]',
      { url: ADDRESS },
      { url: ADDRESS, pageWidthPx: 100 },
      { url: ADDRESS, pageWidthPx: 1920, more: 1 },
      { url: 'http://pages.example.com/', pageWidthPx: 1920 },
      { url: 'https://127.0.0.1/', pageWidthPx: 1920 },
      { url: `${ADDRESS} `, pageWidthPx: 1920 },
    ]) {
      const response = await call('prepare', own(), body);
      expect([response.status, json(response)], JSON.stringify(body)).toEqual([
        400,
        { error: 'invalid_request' },
      ]);
    }
    for (const body of [
      {},
      { ticket: 0 },
      { ticket: 1.5 },
      { ticket: '100' },
      { ticket: 1, x: 1 },
    ]) {
      expect((await call('show', own(), body)).status, JSON.stringify(body)).toBe(400);
    }
    const large = { url: ADDRESS, pageWidthPx: 1920, pad: 'x'.repeat(WEB_REQUEST_MAX_BYTES) };
    expect((await call('prepare', own(), large)).status).toBe(413);
    expect((await call('hide', own(), {})).status).toBe(413);
    expect(written).toEqual([]);
  });

  it('answer 400 address_refused for an address every reader takes and the supervisor’s rules refuse', async () => {
    const response = await call('prepare', own(), {
      url: 'https://pages.test/',
      pageWidthPx: 1920,
    });
    expect([response.status, json(response)]).toEqual([400, { error: 'address_refused' }]);
    expect(written).toEqual([]);
  });

  it('[B23.5] write a line for what changed and none for a renewal, and no line or answer holds the address', async () => {
    const answers: string[] = [];
    const take = async (response: Promise<RawResponse>): Promise<void> => {
      answers.push((await response).body);
    };
    await take(call('prepare', own()));
    root = { ok: true, state: { state: 'ready', ticket: 100 } };
    await take(call('show', own()));
    const before = captured.lines.length;
    for (let renewal = 0; renewal < 5; renewal += 1) {
      await take(call('show', own()));
      await take(call('status', own()));
    }
    expect(captured.lines.length).toBe(before);
    await take(call('hide', own()));
    await take(
      call('prepare', own(), { url: 'https://pages.test/board?key=s3cret', pageWidthPx: 320 }),
    );
    await take(call('prepare', own(), `{"url":"${ADDRESS}"`));
    await take(call('prepare', [['Host', `127.0.0.1:${server.port}`]]));

    expect(
      captured
        .events()
        .filter((event) => event.event === 'request')
        .map((event) => `${String(event['route'])} ${String(event['status'])}`),
    ).toEqual([
      'web_prepare 200',
      'web_hide 200',
      'web_prepare 400',
      'web_prepare 400',
      'refused 403',
    ]);
    for (const text of [captured.lines.join(''), answers.join('')]) {
      for (const part of ['pages.example.com', 'pages.test', 'board', 's3cret', 'site=1']) {
        expect(text).not.toContain(part);
      }
    }
  });
});
