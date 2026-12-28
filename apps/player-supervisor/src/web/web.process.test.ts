// The web window through the real supervisor process (`node src/main.ts`), started as the
// launcher starts it on an image that lists both web features, with a stand-in for root's service
// that reads the request file and writes the state file as build step 5's will
// (root-files.ts). One web item plays and one fails; then the registration changes.
//
// What it holds: the supervisor's journal and its persistent logs never hold the address, in
// whole or in part; the address is in the request file only, and only while its window is asked
// for; a change of the registration stops the window and orders a browser restart; and the
// supervisor's start and stop each write a stop.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WEB_ROUTES, WebStatusResponseSchema } from '@tinnox/player-state/web-routes';
import { contractRegistration } from '@tinnox/player-state/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freePort } from '../launcher/launcher.test-support.ts';
import { callStateRoute, sameOriginHeaders } from '../state-client.test-support.ts';
import { request, type RawResponse } from '../test-http.test-support.ts';
import { IMAGE_FEATURES_FILE } from '../update/image-features.ts';
import { WEB_LEASE_FILE, WEB_REQUEST_FILE } from './root-files.ts';

const MAIN = fileURLToPath(new URL('../main.ts', import.meta.url));
const PLAYS = 'https://pages.example.com/board?site=1&key=s3cret';
const FAILS = 'https://broken.example.org/wall/Zm9v?token=hunter2';
/** Pieces of the two addresses: none may be in a log. */
const ADDRESS_PARTS = [
  'pages.example.com',
  'broken.example.org',
  'board',
  'wall',
  'Zm9v',
  's3cret',
  'hunter2',
  'site=1',
  'example',
];

let dir: string;
let port: number;
let child: ChildProcess;
let exited: Promise<number | null>;
let journal = '';
let rootService: ReturnType<typeof setInterval>;
const paths = () => ({
  requestDir: join(dir, 'run', 'web'),
  request: join(dir, 'run', 'web', WEB_REQUEST_FILE),
  lease: join(dir, 'run', 'web', WEB_LEASE_FILE),
  stateDir: join(dir, 'root'),
  state: join(dir, 'root', 'state'),
  trigger: join(dir, 'run', 'trigger'),
  browserRestart: join(dir, 'run', 'browser-restart'),
  logDir: join(dir, 'data', 'log'),
});

const fields = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split('\n')
      .slice(1)
      .filter((line) => line !== '')
      .map((line) => {
        const space = line.indexOf(' ');
        return [line.slice(0, space), line.slice(space + 1)];
      }),
  );

/**
 * Root's service, as far as the supervisor can tell: it reads the newest request and writes one
 * line of state. A page whose address names `broken` fails; any other is ready, then showing.
 */
function startRootService(): ReturnType<typeof setInterval> {
  let seen = '';
  let busy = false;
  const write = async (line: string): Promise<void> => {
    const { stateDir, state } = paths();
    await writeFile(join(stateDir, 'state.tmp'), line, { mode: 0o644 });
    await rename(join(stateDir, 'state.tmp'), state);
  };
  return setInterval(() => {
    if (busy) return;
    busy = true;
    void readFile(paths().request, 'utf8')
      .then(async (text) => {
        const asked = fields(text);
        if (asked['seq'] === seen) return;
        seen = asked['seq'] ?? '';
        if (asked['action'] === 'stop') await write('none 0\n');
        else if (asked['action'] === 'show') await write(`showing ${asked['ticket']}\n`);
        else if (asked['url']?.includes('broken') === true)
          await write(`failed ${asked['ticket']}\n`);
        else await write(`ready ${asked['ticket']}\n`);
      })
      .catch(() => undefined)
      .finally(() => {
        busy = false;
      });
  }, 10);
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out; last: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function call(name: keyof typeof WEB_ROUTES, body: unknown = null): Promise<RawResponse> {
  const route = WEB_ROUTES[name];
  return request(port, {
    method: route.method,
    target: route.path,
    headers:
      body === null
        ? sameOriginHeaders(port)
        : [...sameOriginHeaders(port), ['Content-Type', 'application/json']],
    ...(body === null ? {} : { body: JSON.stringify(body) }),
  });
}
const json = (response: RawResponse): Record<string, unknown> =>
  JSON.parse(response.body) as Record<string, unknown>;
const status = async () => WebStatusResponseSchema.parse(json(await call('status')));
const events = (): Record<string, unknown>[] =>
  journal
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'supervisor-web-'));
  const p = paths();
  for (const made of ['data', 'release/bundle', 'run', 'root', 'opt/trust', 'update', 'releases']) {
    await mkdir(join(dir, made), { recursive: true });
  }
  await writeFile(join(dir, 'release', 'bundle', 'index.html'), '<!doctype html>');
  // The image's list, beside the trust directory: both web features (sorted, one a line).
  await writeFile(join(dir, 'opt', IMAGE_FEATURES_FILE), 'web-frame-1\nweb-window-1\n', {
    mode: 0o644,
  });
  port = await freePort();
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', MAIN], {
    env: {
      PATH: process.env['PATH'] ?? '',
      TINNOX_SUPERVISOR_PORT: String(port),
      TINNOX_SUPERVISOR_DATA_DIR: join(dir, 'data'),
      TINNOX_SUPERVISOR_BUNDLE_DIR: join(dir, 'release', 'bundle'),
      TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND: JSON.stringify([
        '/usr/bin/touch',
        p.browserRestart,
      ]),
      TINNOX_SUPERVISOR_WEB_REQUEST_DIR: p.requestDir,
      TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND: JSON.stringify(['/usr/bin/touch', p.trigger]),
      TINNOX_SUPERVISOR_WEB_STATE_FILE: p.state,
      // As the launcher starts the factory release.
      TINNOX_RELEASE_ID: 'factory',
      TINNOX_UPDATE_DIR: join(dir, 'update'),
      TINNOX_UPDATE_RELEASES_DIR: join(dir, 'releases'),
      TINNOX_UPDATE_TRUST_DIR: join(dir, 'opt', 'trust'),
      TINNOX_UPDATE_PRODUCT: 'player-device-linux',
      TINNOX_UPDATE_ENVIRONMENT: 'http://127.0.0.1:9',
      TINNOX_UPDATE_JUDGE: 'none',
      TINNOX_UPDATE_REPAIR: '0',
      TINNOX_UPDATE_HEALTHY_WITHIN_MS: '100000',
      TINNOX_UPDATE_TEST_LIMITS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  exited = new Promise((resolve) => child.on('exit', resolve));
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    journal += chunk;
  });
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    journal += chunk;
  });
  await until(
    () => Promise.resolve(journal),
    (text) => text.includes('"event":"media_opened"'),
  );
  rootService = startRootService();
}, 30_000);

afterAll(async () => {
  clearInterval(rootService);
  if (child.exitCode === null) child.kill('SIGKILL');
  await exited;
  await rm(dir, { recursive: true, force: true });
});

describe('the web window through the supervisor process', () => {
  it('says which features the image has, and stops whatever window an earlier run left', async () => {
    expect(events().find((event) => event['event'] === 'web_features')).toMatchObject({
      window: true,
      frame: true,
      touch: false,
      windowNotConfigured: false,
      testSuffix: false,
    });
    expect(await status()).toEqual({
      state: 'none',
      ticket: null,
      features: { 'web-window-1': true, 'web-frame-1': true, 'touch-1': false, 'sound-1': false },
    });
    const asked = fields(
      await until(
        () => readFile(paths().request, 'utf8').catch(() => ''),
        (t) => t !== '',
      ),
    );
    expect(asked).toMatchObject({ action: 'stop', ticket: '0', url: '-' });
    expect((await stat(paths().requestDir)).mode & 0o777).toBe(0o700);
    await until(
      () =>
        stat(paths().trigger).then(
          () => true,
          () => false,
        ),
      (there) => there,
    );
  });

  it('plays one web item: prepared, ready, shown, renewed, hidden; the address is in the request file only', async () => {
    const prepared = await call('prepare', { url: PLAYS, pageWidthPx: 1920 });
    expect(prepared.status).toBe(200);
    const { ticket } = json(prepared) as { ticket: number };
    expect(fields(await readFile(paths().request, 'utf8'))).toMatchObject({
      action: 'prepare',
      ticket: String(ticket),
      width: '1920',
      url: PLAYS,
    });
    expect(fields(await readFile(paths().lease, 'utf8'))).toMatchObject({ phase: 'prepared' });
    await until(status, (now) => now.state === 'ready');
    expect(json(await call('show', { ticket }))).toEqual({ state: 'showing' });
    await until(status, (now) => now.state === 'showing');
    for (let renewal = 0; renewal < 3; renewal += 1) {
      expect(json(await call('show', { ticket }))).toEqual({ state: 'showing' });
    }
    expect(fields(await readFile(paths().lease, 'utf8'))).toMatchObject({
      ticket: String(ticket),
      phase: 'shown',
      beat: '5',
    });
    expect((await call('hide')).status).toBe(200);
    expect(fields(await readFile(paths().request, 'utf8'))).toMatchObject({
      action: 'stop',
      url: '-',
    });
    await expect(stat(paths().lease)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await status()).state).toBe('none');
  });

  it('a web item that fails: the page is told, the window is stopped', async () => {
    const prepared = await call('prepare', { url: FAILS, pageWidthPx: 1280 });
    const { ticket } = json(prepared) as { ticket: number };
    await until(status, (now) => now.state === 'failed');
    expect(json(await call('show', { ticket }))).toEqual({ state: 'failed' });
    expect((await status()).state).toBe('none');
    expect(fields(await readFile(paths().request, 'utf8'))).toMatchObject({ action: 'stop' });
    // And an address the supervisor's own rules refuse never reaches the request file.
    const refused = await call('prepare', {
      url: 'https://wall.pages.test/hunter2',
      pageWidthPx: 320,
    });
    expect([refused.status, json(refused)]).toEqual([400, { error: 'address_refused' }]);
    expect(await readFile(paths().request, 'utf8')).not.toContain('hunter2');
  });

  it('a change of the registration stops the window and restarts the browser; a first pairing restarts nothing', async () => {
    const first = contractRegistration();
    await callStateRoute(port, 'replaceRegistration', { registration: first });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect(stat(paths().browserRestart)).rejects.toMatchObject({ code: 'ENOENT' });

    const prepared = await call('prepare', { url: PLAYS, pageWidthPx: 1920 });
    expect(prepared.status).toBe(200);
    await callStateRoute(port, 'replaceRegistration', {
      registration: contractRegistration({
        registrationId: '7e0f8d55-0d0b-4d0e-8b53-0f7f2b1c2aff',
      }),
    });
    await until(
      () =>
        stat(paths().browserRestart).then(
          () => true,
          () => false,
        ),
      (there) => there,
    );
    expect((await status()).state).toBe('none');
    await until(
      () => Promise.resolve(events().map((event) => event['event'])),
      (names) => names.includes('web_registration_restart'),
    );
    expect(
      events()
        .filter((event) => event['event'] === 'web_stopped')
        .at(-1),
    ).toMatchObject({
      reason: 'registration',
    });
  });

  it('[B23.5] after a web item has played and one has failed, no log of the supervisor holds an address', async () => {
    // Stopped as the device stops it: the stop is written before the process ends.
    await call('prepare', { url: PLAYS, pageWidthPx: 1920 });
    child.kill('SIGTERM');
    expect(await exited).toBe(0);
    expect(fields(await readFile(paths().request, 'utf8'))).toMatchObject({
      action: 'stop',
      url: '-',
    });
    await expect(stat(paths().lease)).rejects.toMatchObject({ code: 'ENOENT' });

    const names = events().map((event) => event['event']);
    for (const expected of ['web_prepared', 'web_shown', 'web_stopped', 'stopped']) {
      expect(names).toContain(expected);
    }
    // The journal (stdout and stderr), then every file the supervisor keeps: its persistent
    // logs and its state. The request directory is not kept: it is in RAM on the device, and
    // by now holds a stop.
    const kept: string[] = [journal];
    const walk = async (at: string): Promise<void> => {
      for (const entry of await readdir(at, { withFileTypes: true })) {
        const path = join(at, entry.name);
        if (entry.isDirectory()) await walk(path);
        else kept.push(await readFile(path, 'latin1'));
      }
    };
    await walk(join(dir, 'data'));
    await walk(join(dir, 'update'));
    await walk(paths().requestDir);
    expect(kept.length).toBeGreaterThan(2);
    for (const text of kept) {
      for (const part of ADDRESS_PARTS) expect(text).not.toContain(part);
    }
  });
});
