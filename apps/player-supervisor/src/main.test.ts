// The supervisor as the device starts it: a process with its configuration in the environment,
// stopped by SIGTERM.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetStoreName } from '@tinnox/player-state/asset-routes';
import {
  CONTRACT_ORG_A as ORG,
  CONTRACT_REGISTRATION_A as REGISTRATION,
  blobOf,
  contractAsset,
  contractRegistration,
} from '@tinnox/player-state/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loopbackAssetStore } from './asset-client.test-support.ts';
import { MEDIA_DIR_NAME, PARTIAL_PREFIX } from './file-asset-store.ts';
import { STATE_DIR_NAME } from './file-state-store.ts';
import { bodyText, callStateRoute } from './state-client.test-support.ts';
import { STATE_FILE, STATE_TEMP_FILE } from './state-file.ts';
import { request } from './test-http.test-support.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'supervisor-main-'));
  await mkdir(join(dir, 'data'));
  await mkdir(join(dir, 'bundle'));
  await writeFile(join(dir, 'bundle', 'index.html'), '<!doctype html>');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A port nothing listens on right now. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const address = probe.address();
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  if (typeof address !== 'object' || address === null) throw new Error('no port');
  return address.port;
}

interface Started {
  readonly lines: string[];
  readonly exited: Promise<number | null>;
  /** Resolves when a line with this event has been written. */
  waitFor(event: string): Promise<void>;
  kill(signal: NodeJS.Signals): void;
}

function start(env: Record<string, string>): Started {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', MAIN], {
    // Only what the test names: the supervisor reads nothing else.
    env: { PATH: process.env['PATH'] ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines: string[] = [];
  const waiting: { event: string; resolve: () => void }[] = [];
  let buffered = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffered += chunk;
    let end = buffered.indexOf('\n');
    while (end !== -1) {
      const line = buffered.slice(0, end);
      buffered = buffered.slice(end + 1);
      lines.push(line);
      for (const wait of waiting) if (line.includes(`"event":"${wait.event}"`)) wait.resolve();
      end = buffered.indexOf('\n');
    }
  });
  const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
  return {
    lines,
    exited,
    waitFor: (event) =>
      new Promise((resolve) => {
        if (lines.some((line) => line.includes(`"event":"${event}"`))) resolve();
        else waiting.push({ event, resolve });
      }),
    kill: (signal) => child.kill(signal),
  };
}

const dirs = () => ({
  TINNOX_SUPERVISOR_DATA_DIR: join(dir, 'data'),
  TINNOX_SUPERVISOR_BUNDLE_DIR: join(dir, 'bundle'),
});

describe('the supervisor process', { timeout: 20_000 }, () => {
  it('serves on its port and stops cleanly on SIGTERM', async () => {
    const port = await freePort();
    const supervisor = start({ ...dirs(), TINNOX_SUPERVISOR_PORT: String(port) });
    await supervisor.waitFor('media_opened');
    const health = await request(port, {
      target: '/local/health',
      headers: [['Host', `127.0.0.1:${port}`]],
    });
    expect(health.status).toBe(200);
    supervisor.kill('SIGTERM');
    expect(await supervisor.exited).toBe(0);
    const events = supervisor.lines.map((line) => (JSON.parse(line) as { event: string }).event);
    expect(events).toEqual([
      'listening',
      'state_file_absent',
      'state_opened',
      'media_opened',
      'request',
      'stopping',
      'stopped',
    ]);
  });

  it('keeps the player state in a file only its user can read, across a restart', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    const env = { ...dirs(), TINNOX_SUPERVISOR_DATA_DIR: data };
    const registration = contractRegistration();

    const port = await freePort();
    const first = start({ ...env, TINNOX_SUPERVISOR_PORT: String(port) });
    await first.waitFor('listening');
    // Sent as soon as the port is open: the answer waits for the state to be read.
    const put = await callStateRoute(port, 'replaceRegistration', { registration });
    expect(put.status).toBe(200);
    first.kill('SIGTERM');
    expect(await first.exited).toBe(0);

    const stateDir = join(data, STATE_DIR_NAME);
    expect(await readdir(stateDir)).toEqual([STATE_FILE]);
    expect((await stat(stateDir)).mode & 0o777).toBe(0o700);
    expect((await stat(join(stateDir, STATE_FILE))).mode & 0o777).toBe(0o600);

    const nextPort = await freePort();
    const second = start({ ...env, TINNOX_SUPERVISOR_PORT: String(nextPort) });
    await second.waitFor('media_opened');
    const got = await callStateRoute(nextPort, 'getRegistration', null);
    expect(JSON.parse(bodyText(got))).toEqual({ registration });
    second.kill('SIGTERM');
    expect(await second.exited).toBe(0);
    // Nothing of the state is in the log: not the token, not the directory.
    const log = [...first.lines, ...second.lines].join('\n');
    expect(registration.deviceToken).toHaveLength(43);
    expect(log).not.toContain(registration.deviceToken ?? '');
    expect(log).not.toContain(data);
  });

  it('keeps the media files across a restart, and removes an unfinished write at start', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    const env = { ...dirs(), TINNOX_SUPERVISOR_DATA_DIR: data };
    const store = assetStoreName(ORG, REGISTRATION);
    const asset = await contractAsset(1, 50_000, 'video/mp4');

    const port = await freePort();
    const first = start({ ...env, TINNOX_SUPERVISOR_PORT: String(port) });
    await first.waitFor('listening');
    // Sent as soon as the port is open: the answer waits for the media directory.
    await loopbackAssetStore(port, store).put(asset.sha256, asset.mediaType, blobOf(asset));
    first.kill('SIGTERM');
    expect(await first.exited).toBe(0);

    const storeDir = join(data, MEDIA_DIR_NAME, store);
    expect((await stat(join(data, MEDIA_DIR_NAME))).mode & 0o777).toBe(0o700);
    // What a supervisor stopped in the middle of a write leaves.
    const partial = `${PARTIAL_PREFIX}${asset.sha256}-0123456789ab`;
    await writeFile(join(storeDir, partial), asset.bytes.subarray(0, 100));

    const nextPort = await freePort();
    const second = start({ ...env, TINNOX_SUPERVISOR_PORT: String(nextPort) });
    await second.waitFor('media_opened');
    expect(second.lines.join('\n')).toMatch(/"event":"media_partial_removed".*"files":1/);
    expect(await readdir(storeDir)).toEqual([`${asset.sha256}.mp4`]);
    const blob = await loopbackAssetStore(nextPort, store).getBlob(asset.sha256);
    expect(new Uint8Array(await (blob ?? new Blob([])).arrayBuffer())).toEqual(asset.bytes);
    second.kill('SIGTERM');
    expect(await second.exited).toBe(0);
    const log = [...first.lines, ...second.lines].join('\n');
    expect(log).not.toContain(asset.sha256);
    expect(log).not.toContain(ORG);
  });

  it('stops a second supervisor on the same port before it touches the state or media directory', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    const port = await freePort();
    const env = {
      ...dirs(),
      TINNOX_SUPERVISOR_DATA_DIR: data,
      TINNOX_SUPERVISOR_PORT: String(port),
    };
    const first = start(env);
    await first.waitFor('media_opened');
    // What a second process would take for the leftover of a write, and remove, if it opened
    // the state directory: for the first one it could be a write under way.
    const underWay = join(data, STATE_DIR_NAME, STATE_TEMP_FILE);
    await writeFile(underWay, 'a write under way');
    // The same for a media file being written.
    const store = join(data, MEDIA_DIR_NAME, assetStoreName(ORG, REGISTRATION));
    await mkdir(store);
    await writeFile(join(store, `${PARTIAL_PREFIX}${'a'.repeat(64)}-1`), 'a write under way');

    const second = start(env);
    expect(await second.exited).toBe(1);
    expect(second.lines.join('\n')).toMatch(/"event":"start_failed".*"code":"EADDRINUSE"/);
    expect(second.lines.filter((line) => line.includes('"event":"state_'))).toEqual([]);
    expect(second.lines.filter((line) => line.includes('"event":"media_'))).toEqual([]);
    expect(await readdir(join(data, STATE_DIR_NAME))).toEqual([STATE_TEMP_FILE]);
    expect(await readdir(store)).toEqual([`${PARTIAL_PREFIX}${'a'.repeat(64)}-1`]);

    first.kill('SIGTERM');
    expect(await first.exited).toBe(0);
  });

  it('stops when the state directory cannot be used, and says so', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    // A file where the state directory should be.
    await writeFile(join(data, STATE_DIR_NAME), 'not a directory');
    const supervisor = start({
      ...dirs(),
      TINNOX_SUPERVISOR_DATA_DIR: data,
      TINNOX_SUPERVISOR_PORT: String(await freePort()),
    });
    expect(await supervisor.exited).toBe(1);
    const events = supervisor.lines.map((line) => (JSON.parse(line) as { event: string }).event);
    expect(events).toEqual(['listening', 'start_failed']);
    expect(supervisor.lines.join('\n')).not.toContain(data);
  });

  it('refuses to start on any address but the loopback one', async () => {
    const supervisor = start({ ...dirs(), TINNOX_SUPERVISOR_HOST: '0.0.0.0' });
    expect(await supervisor.exited).toBe(1);
    expect(supervisor.lines.join('\n')).toMatch(
      /"event":"start_refused".*TINNOX_SUPERVISOR_HOST must be 127\.0\.0\.1 or unset/,
    );
  });

  it('refuses to start when the bundle directory does not exist', async () => {
    const supervisor = start({
      ...dirs(),
      TINNOX_SUPERVISOR_BUNDLE_DIR: join(dir, 'missing'),
    });
    expect(await supervisor.exited).toBe(1);
    expect(supervisor.lines.join('\n')).toMatch(
      /"event":"start_refused".*TINNOX_SUPERVISOR_BUNDLE_DIR does not name a directory/,
    );
    expect(supervisor.lines.join('\n')).not.toContain(join(dir, 'missing'));
  });
});
