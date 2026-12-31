// The supervisor as the device starts it: a process with its configuration in the environment,
// stopped by SIGTERM.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALIVE_PATH, HEALTH_PATH } from '@tinnox/player-state/alive-route';
import { assetStoreName } from '@tinnox/player-state/asset-routes';
import { closuresPath, KeptClosuresResponseSchema } from '@tinnox/player-state/closures-route';
import {
  CONTRACT_ORG_A as ORG,
  CONTRACT_REGISTRATION_A as REGISTRATION,
  blobOf,
  contractAsset,
  contractRegistration,
} from '@tinnox/player-state/testing';
import { UPDATE_STATUS_PATH, UpdateStatusResponseSchema } from '@tinnox/player-state/update-route';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loopbackAssetStore, putTarget } from './asset-client.test-support.ts';
import { DEFAULT_LOG_DIR_NAME } from './config.ts';
import { EVENT_LOG_FILE } from './event-log.ts';
import { freePort } from './launcher/launcher.test-support.ts';
import { MEDIA_DIR_NAME, PARTIAL_PREFIX } from './file-asset-store.ts';
import { STATE_DIR_NAME } from './file-state-store.ts';
import { bodyText, callStateRoute, sameOriginHeaders } from './state-client.test-support.ts';
import { STATE_FILE, STATE_TEMP_FILE } from './state-file.ts';
import { releaseConfigBytes } from './update/release-config.ts';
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

interface Started {
  readonly lines: string[];
  readonly exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  /** Resolves when a line with this event has been written. */
  waitFor(event: string): Promise<void>;
  kill(signal: NodeJS.Signals): void;
}

async function start(
  env: Record<string, string>,
  {
    holdStartupUntilSigterm = false,
    preload = null,
  }: { holdStartupUntilSigterm?: boolean; preload?: string | null } = {},
): Promise<Started> {
  const args = ['--disable-warning=ExperimentalWarning'];
  if (holdStartupUntilSigterm) {
    args.push('--import', new URL('./startup-signal.test-support.ts', import.meta.url).href);
  }
  if (preload !== null) args.push('--import', new URL(preload, import.meta.url).href);
  const child = spawn(process.execPath, [...args, MAIN], {
    // Each file run starts many copies of the same program under the test's time limit.
    env: {
      PATH: process.env['PATH'] ?? '',
      NODE_COMPILE_CACHE: join(dir, 'compile-cache'),
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const lines: string[] = [];
  const waiting: { event: string; resolve: () => void }[] = [];
  let buffered = '';
  if (!child.stdout) throw new Error('supervisor stdout must be piped');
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
  const exited: Started['exited'] = new Promise((resolve) => {
    // The event assertions also need every line from the child's stdout.
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  const ready = new Promise<unknown>((resolve) => child.once('message', resolve));
  expect(await Promise.race([ready, exited])).toBe('signal_handlers_ready');
  return {
    lines,
    exited,
    waitFor: (event) =>
      Promise.race([
        new Promise<void>((resolve) => {
          if (lines.some((line) => line.includes(`"event":"${event}"`))) resolve();
          else waiting.push({ event, resolve });
        }),
        exited.then(({ code, signal }) => {
          throw new Error(`Supervisor closed before ${event} (code ${code}, signal ${signal})`);
        }),
      ]),
    kill: (signal) => {
      if (!child.kill(signal)) {
        throw new Error(
          `Could not send ${signal} (code ${child.exitCode}, signal ${child.signalCode})`,
        );
      }
    },
  };
}

const dirs = () => ({
  TINNOX_SUPERVISOR_DATA_DIR: join(dir, 'data'),
  TINNOX_SUPERVISOR_BUNDLE_DIR: join(dir, 'bundle'),
});

describe('the supervisor process', { timeout: 20_000 }, () => {
  it('serves on its port and stops cleanly on SIGTERM', async () => {
    const port = await freePort();
    const supervisor = await start({ ...dirs(), TINNOX_SUPERVISOR_PORT: String(port) });
    await supervisor.waitFor('watchdog_started');
    const health = await request(port, {
      target: '/local/health',
      headers: [['Host', `127.0.0.1:${port}`]],
    });
    expect(health.status).toBe(200);
    supervisor.kill('SIGTERM');
    expect(await supervisor.exited).toEqual({ code: 0, signal: null });
    const events = supervisor.lines.map((line) => (JSON.parse(line) as { event: string }).event);
    expect(events).toEqual([
      // Started without the launcher of step 15: the updater says once that it is off.
      'update_off',
      // Web pages (CMS-18): started without the launcher, the device has neither feature, so
      // no window is ever asked for and none is stopped.
      'web_features',
      'listening',
      'state_file_absent',
      'state_opened',
      'media_opened',
      'watchdog_started',
      // The health answer went well: a read like it writes no line.
      'stopping',
      'watchdog_stopped',
      'stopped',
    ]);
  });

  it('answers the update status, with the updater off, when no launcher started it', async () => {
    const port = await freePort();
    const supervisor = await start({ ...dirs(), TINNOX_SUPERVISOR_PORT: String(port) });
    await supervisor.waitFor('watchdog_started');
    const status = await request(port, {
      target: UPDATE_STATUS_PATH,
      headers: sameOriginHeaders(port),
    });
    expect(status.status).toBe(200);
    expect(UpdateStatusResponseSchema.parse(JSON.parse(status.body))).toEqual({
      updater: 'no_launcher',
      release: { sequence: null, version: null },
      last: null,
      download: null,
      waiting: null,
      schedule: null,
    });
    supervisor.kill('SIGTERM');
    expect(await supervisor.exited).toEqual({ code: 0, signal: null });
  });

  it('stops in order on a SIGTERM sent while it starts, at its first log line', async () => {
    const supervisor = await start(
      { ...dirs(), TINNOX_SUPERVISOR_PORT: String(await freePort()) },
      { holdStartupUntilSigterm: true },
    );
    // The port is held, and neither the state nor the media directory has opened.
    await supervisor.waitFor('listening');
    supervisor.kill('SIGTERM');
    expect(await supervisor.exited).toEqual({ code: 0, signal: null });
    const events = supervisor.lines.map((line) => (JSON.parse(line) as { event: string }).event);
    // Remembered until there is something to stop, then stopped as any other stop.
    expect(events.indexOf('stopping')).toBeGreaterThan(events.indexOf('media_opened'));
    expect(events.at(-1)).toBe('stopped');
    expect(events).not.toContain('start_failed');
  });

  it('writes the watchdog events to the persistent log, which only its user can read', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    const supervisor = await start({
      ...dirs(),
      TINNOX_SUPERVISOR_DATA_DIR: data,
      TINNOX_SUPERVISOR_PORT: String(await freePort()),
    });
    await supervisor.waitFor('watchdog_started');
    supervisor.kill('SIGTERM');
    expect(await supervisor.exited).toEqual({ code: 0, signal: null });
    // Not configured: the watchdog would only log what it would have done.
    expect(supervisor.lines.join('\n')).toMatch(
      /"event":"watchdog_started","armed":false,"notArmedReason":"absent","browserAction":"off","deviceAction":"off"/,
    );
    const logDir = join(data, DEFAULT_LOG_DIR_NAME);
    expect((await stat(logDir)).mode & 0o777).toBe(0o700);
    expect((await stat(join(logDir, EVENT_LOG_FILE))).mode & 0o777).toBe(0o600);
    const lines = (await readFile(join(logDir, EVENT_LOG_FILE), 'utf8')).trim().split('\n');
    expect(lines.map((line) => (JSON.parse(line) as { event: string }).event)).toEqual([
      'watchdog_started',
      'watchdog_stopped',
    ]);
    const first = JSON.parse(lines[0] ?? '{}') as { time?: unknown; elapsedMs?: unknown };
    expect(typeof first.time).toBe('string');
    expect(typeof first.elapsedMs).toBe('number');
  });

  it('refuses a log directory in the bundle directory, and a restart command that is not an argv', async () => {
    const inBundle = await start({
      ...dirs(),
      TINNOX_SUPERVISOR_LOG_DIR: join(dir, 'bundle', 'log'),
      TINNOX_SUPERVISOR_PORT: String(await freePort()),
    });
    expect(await inBundle.exited).toEqual({ code: 1, signal: null });
    expect(inBundle.lines.join('\n')).toMatch(
      /"event":"start_refused".*TINNOX_SUPERVISOR_LOG_DIR must not be the bundle directory/,
    );
    expect(inBundle.lines).toHaveLength(1);

    const shell = await start({
      ...dirs(),
      TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND: 'systemctl restart kiosk; reboot',
    });
    expect(await shell.exited).toEqual({ code: 1, signal: null });
    expect(shell.lines.join('\n')).toMatch(
      /"event":"start_refused".*TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND must be a JSON array of strings/,
    );
    expect(shell.lines.join('\n')).not.toContain('reboot');
  });

  it('keeps the player state in a file only its user can read, across a restart', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    const env = { ...dirs(), TINNOX_SUPERVISOR_DATA_DIR: data };
    const registration = contractRegistration();

    const port = await freePort();
    const first = await start({ ...env, TINNOX_SUPERVISOR_PORT: String(port) });
    await first.waitFor('listening');
    // Sent as soon as the port is open: the answer waits for the state to be read.
    const put = await callStateRoute(port, 'replaceRegistration', { registration });
    expect(put.status).toBe(200);
    first.kill('SIGTERM');
    expect(await first.exited).toEqual({ code: 0, signal: null });

    const stateDir = join(data, STATE_DIR_NAME);
    expect(await readdir(stateDir)).toEqual([STATE_FILE]);
    expect((await stat(stateDir)).mode & 0o777).toBe(0o700);
    expect((await stat(join(stateDir, STATE_FILE))).mode & 0o777).toBe(0o600);

    const nextPort = await freePort();
    const second = await start({ ...env, TINNOX_SUPERVISOR_PORT: String(nextPort) });
    await second.waitFor('media_opened');
    const got = await callStateRoute(nextPort, 'getRegistration', null);
    expect(JSON.parse(bodyText(got))).toEqual({ registration });
    second.kill('SIGTERM');
    expect(await second.exited).toEqual({ code: 0, signal: null });
    // Nothing of the state is in the log: not the token, not the directory.
    const log = [...first.lines, ...second.lines].join('\n');
    expect(registration.deviceToken).toHaveLength(43);
    expect(log).not.toContain(registration.deviceToken ?? '');
    expect(log).not.toContain(data);
  });

  it('keeps the last answer about closures in its memory: in no file, log or health answer, and not across a restart', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    const LIFT = 'lift-that-is-closed';
    const maps = [
      {
        assetId: '6f1d0c52-6a57-4f0e-9d3b-2f0a6c1b7e11',
        kept: true,
        paths: [],
        connectors: [LIFT],
      },
    ];
    const run = async () => {
      const port = await freePort();
      const supervisor = await start({
        ...dirs(),
        TINNOX_SUPERVISOR_DATA_DIR: data,
        TINNOX_SUPERVISOR_PORT: String(port),
      });
      await supervisor.waitFor('media_opened');
      const call = async (method: string, target: string, body?: unknown): Promise<unknown> => {
        const answer = await request(port, {
          method,
          target,
          headers: sameOriginHeaders(port),
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        return answer.status === 200 ? JSON.parse(bodyText(answer)) : answer.status;
      };
      const stop = async () => {
        supervisor.kill('SIGTERM');
        expect(await supervisor.exited).toEqual({ code: 0, signal: null });
      };
      return { port, supervisor, call, stop };
    };
    const kept = closuresPath(REGISTRATION);
    const first = await run();
    await callStateRoute(first.port, 'replaceRegistration', {
      registration: contractRegistration(),
    });
    const now = async (of: typeof first) =>
      KeptClosuresResponseSchema.parse(await of.call('GET', kept));
    const { version } = await now(first);
    expect(await first.call('PUT', kept, { version, ageMs: 40_000, maps })).toEqual({
      version: version + 1,
    });
    const back = (await now(first)).closures;
    expect(back?.maps).toEqual(maps);
    expect(back?.ageMs).toBeGreaterThan(40_000);
    expect(back?.ageMs).toBeLessThan(60_000);
    expect(JSON.stringify(await first.call('GET', HEALTH_PATH))).not.toContain(LIFT);
    // Another change of the state is written with the answer in memory.
    await callStateRoute(first.port, 'nextHeartbeatSeq', { nowMs: 1_800_000_000_000 });
    await first.stop();
    for (const entry of await readdir(data, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      expect(await readFile(path, 'latin1'), entry.name).not.toContain(LIFT);
    }

    const second = await run();
    const fresh = await now(second);
    expect(fresh.closures).toBeNull();
    const next = { version: fresh.version, ageMs: 0, maps };
    expect(await second.call('PUT', kept, next)).toEqual({ version: fresh.version + 1 });
    await callStateRoute(second.port, 'markRevoked', { at: '2026-11-14T03:02:00.000Z' });
    const revoked = await now(second);
    expect(revoked.closures).toBeNull();
    expect(await second.call('PUT', kept, { ...next, version: revoked.version })).toBe(409);
    await second.stop();
    expect([...first.supervisor.lines, ...second.supervisor.lines].join()).not.toContain(LIFT);
  });

  it('keeps the media files across a restart, and removes an unfinished write at start', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    const env = { ...dirs(), TINNOX_SUPERVISOR_DATA_DIR: data };
    const store = assetStoreName(ORG, REGISTRATION);
    const asset = await contractAsset(1, 50_000, 'video/mp4');

    const port = await freePort();
    const first = await start({ ...env, TINNOX_SUPERVISOR_PORT: String(port) });
    await first.waitFor('listening');
    // Sent as soon as the port is open: the answer waits for the media directory.
    await loopbackAssetStore(port, store).put(asset.sha256, asset.mediaType, blobOf(asset));
    first.kill('SIGTERM');
    expect(await first.exited).toEqual({ code: 0, signal: null });

    const storeDir = join(data, MEDIA_DIR_NAME, store);
    expect((await stat(join(data, MEDIA_DIR_NAME))).mode & 0o777).toBe(0o700);
    // What a supervisor stopped in the middle of a write leaves.
    const partial = `${PARTIAL_PREFIX}${asset.sha256}-0123456789ab`;
    await writeFile(join(storeDir, partial), asset.bytes.subarray(0, 100));

    const nextPort = await freePort();
    const second = await start({ ...env, TINNOX_SUPERVISOR_PORT: String(nextPort) });
    await second.waitFor('media_opened');
    expect(second.lines.join('\n')).toMatch(/"event":"media_partial_removed".*"files":1/);
    expect(await readdir(storeDir)).toEqual([`${asset.sha256}.mp4`]);
    const blob = await loopbackAssetStore(nextPort, store).getBlob(asset.sha256);
    expect(new Uint8Array(await (blob ?? new Blob([])).arrayBuffer())).toEqual(asset.bytes);
    second.kill('SIGTERM');
    expect(await second.exited).toEqual({ code: 0, signal: null });
    const log = [...first.lines, ...second.lines].join('\n');
    expect(log).not.toContain(asset.sha256);
    expect(log).not.toContain(ORG);
  });

  it('leaves no partial file under a final name when killed in the middle of a media write', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    const store = assetStoreName(ORG, REGISTRATION);
    const storeDir = join(data, MEDIA_DIR_NAME, store);
    const asset = await contractAsset(4, 2_000_000, 'video/mp4');
    const names = () => readdir(storeDir).catch(() => [] as string[]);
    // Killed with part of the body written, and once with all of it sent: then the write may or
    // may not have finished, and a final name, if there is one, must hold the whole bytes.
    for (const sent of [0.1, 0.5, 0.9, 1]) {
      const port = await freePort();
      const supervisor = await start({
        ...dirs(),
        TINNOX_SUPERVISOR_DATA_DIR: data,
        TINNOX_SUPERVISOR_PORT: String(port),
      });
      await supervisor.waitFor('media_opened');
      const socket = connect(port, '127.0.0.1');
      socket.on('error', () => undefined);
      const head = [
        `PUT ${putTarget(store, asset.sha256, asset.bytes.length)} HTTP/1.1`,
        ...sameOriginHeaders(port).map(([name, value]) => `${name}: ${value}`),
        'Content-Type: video/mp4',
        `Content-Length: ${asset.bytes.length}`,
      ].join('\r\n');
      socket.write(`${head}\r\n\r\n`);
      const part = asset.bytes.subarray(0, Math.floor(asset.bytes.length * sent));
      await new Promise<void>((resolve) => socket.write(part, () => resolve()));
      if (sent < 1) {
        // Wait until the supervisor is writing (the store is empty until then).
        while ((await names()).length === 0) {
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      }
      supervisor.kill('SIGKILL');
      expect(await supervisor.exited).toEqual({ code: null, signal: 'SIGKILL' });
      socket.destroy();

      for (const name of await names()) {
        if (name.startsWith(PARTIAL_PREFIX)) continue;
        expect(name, `killed after ${sent}`).toBe(`${asset.sha256}.mp4`);
        expect(new Uint8Array(await readFile(join(storeDir, name)))).toEqual(asset.bytes);
      }
      if (sent < 1) {
        expect(await names(), `killed after ${sent}`).not.toContain(`${asset.sha256}.mp4`);
      }
      // The next start removes what the killed write left.
      const nextPort = await freePort();
      const next = await start({
        ...dirs(),
        TINNOX_SUPERVISOR_DATA_DIR: data,
        TINNOX_SUPERVISOR_PORT: String(nextPort),
      });
      await next.waitFor('media_opened');
      expect((await names()).filter((name) => name.startsWith(PARTIAL_PREFIX))).toEqual([]);
      if (sent < 1) {
        expect(next.lines.join('\n')).toMatch(/"event":"media_partial_removed".*"files":1/);
        expect(
          await loopbackAssetStore(nextPort, store).has(asset.sha256, asset.bytes.length),
        ).toBe(false);
      }
      next.kill('SIGTERM');
      expect(await next.exited).toEqual({ code: 0, signal: null });
    }
  });

  it('stops a second supervisor on the same port before it touches the state or media directory', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    const port = await freePort();
    const env = {
      ...dirs(),
      TINNOX_SUPERVISOR_DATA_DIR: data,
      TINNOX_SUPERVISOR_PORT: String(port),
    };
    const first = await start(env);
    await first.waitFor('media_opened');
    // What a second process would take for the leftover of a write, and remove, if it opened
    // the state directory: for the first one it could be a write under way.
    const underWay = join(data, STATE_DIR_NAME, STATE_TEMP_FILE);
    await writeFile(underWay, 'a write under way');
    // The same for a media file being written.
    const store = join(data, MEDIA_DIR_NAME, assetStoreName(ORG, REGISTRATION));
    await mkdir(store);
    await writeFile(join(store, `${PARTIAL_PREFIX}${'a'.repeat(64)}-1`), 'a write under way');

    const second = await start(env);
    await expect(second.waitFor('listening')).rejects.toThrow('closed before listening');
    expect(await second.exited).toEqual({ code: 1, signal: null });
    expect(second.lines.join('\n')).toMatch(/"event":"start_failed".*"code":"EADDRINUSE"/);
    expect(second.lines.filter((line) => line.includes('"event":"state_'))).toEqual([]);
    expect(second.lines.filter((line) => line.includes('"event":"media_'))).toEqual([]);
    expect(await readdir(join(data, STATE_DIR_NAME))).toEqual([STATE_TEMP_FILE]);
    expect(await readdir(store)).toEqual([`${PARTIAL_PREFIX}${'a'.repeat(64)}-1`]);

    first.kill('SIGTERM');
    expect(await first.exited).toEqual({ code: 0, signal: null });
  });

  it('stops when the state directory cannot be used, and says so', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    // A file where the state directory should be.
    await writeFile(join(data, STATE_DIR_NAME), 'not a directory');
    const supervisor = await start({
      ...dirs(),
      TINNOX_SUPERVISOR_DATA_DIR: data,
      TINNOX_SUPERVISOR_PORT: String(await freePort()),
    });
    expect(await supervisor.exited).toEqual({ code: 1, signal: null });
    const events = supervisor.lines.map((line) => (JSON.parse(line) as { event: string }).event);
    expect(events).toEqual(['update_off', 'web_features', 'listening', 'start_failed']);
    expect(supervisor.lines.join('\n')).not.toContain(data);
  });

  it('still fails a start that fails after a SIGTERM came, and exits', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    await writeFile(join(data, STATE_DIR_NAME), 'not a directory');
    const supervisor = await start(
      {
        ...dirs(),
        TINNOX_SUPERVISOR_DATA_DIR: data,
        TINNOX_SUPERVISOR_PORT: String(await freePort()),
      },
      { holdStartupUntilSigterm: true },
    );
    await supervisor.waitFor('listening');
    supervisor.kill('SIGTERM');
    // The signal remembered during the start neither hides the failure nor keeps the process up.
    expect(await supervisor.exited, supervisor.lines.join('\n')).toEqual({ code: 1, signal: null });
    const events = supervisor.lines.map((line) => (JSON.parse(line) as { event: string }).event);
    expect(events).toEqual(['update_off', 'web_features', 'listening', 'start_failed']);
  });

  it('ends a judged start that fails after the port is held: no listening supervisor without a watchdog', async () => {
    const data = await mkdtemp(join(dir, 'data-'));
    const update = await mkdtemp(join(dir, 'update-'));
    const supervisor = await start(
      {
        ...dirs(),
        TINNOX_SUPERVISOR_DATA_DIR: data,
        TINNOX_SUPERVISOR_PORT: String(await freePort()),
        // A restored release, as the launcher starts one after a failed trial.
        TINNOX_RELEASE_ID: 'factory',
        TINNOX_UPDATE_DIR: update,
        TINNOX_UPDATE_RELEASES_DIR: update,
        TINNOX_UPDATE_TRUST_DIR: update,
        TINNOX_UPDATE_PRODUCT: 'player-device-linux',
        TINNOX_UPDATE_ENVIRONMENT: 'http://127.0.0.1:9',
        TINNOX_UPDATE_JUDGE: 'restored',
        TINNOX_UPDATE_REPAIR: '0',
        TINNOX_UPDATE_HEALTHY_WITHIN_MS: '100000',
        TINNOX_UPDATE_TEST_LIMITS: '0',
      },
      { preload: './judge-start-fault.test-support.ts' },
    );
    // The launcher sees the end, and starts something else.
    expect(await supervisor.exited, supervisor.lines.join('\n')).toEqual({ code: 1, signal: null });
    const events = supervisor.lines.map((line) => (JSON.parse(line) as { event: string }).event);
    expect(events).toContain('listening');
    expect(events.at(-1)).toBe('start_failed');
    expect(events).not.toContain('watchdog_started');
    expect(supervisor.lines.at(-1)).toContain('"code":"EIO"');
  });

  it('runs on when the updater cannot start: the fault is logged, and the supervisor does not end for it', async () => {
    // A release directory: the bundle, and the release's own file host beside its main.js, so
    // that the updater is started.
    const release = await mkdtemp(join(dir, 'release-'));
    await mkdir(join(release, 'bundle'));
    await writeFile(join(release, 'bundle', 'index.html'), '<!doctype html>');
    await mkdir(join(release, 'supervisor'));
    await writeFile(
      join(release, 'supervisor', 'release-config.json'),
      releaseConfigBytes('https://files.example.test') ?? '',
    );
    const data = await mkdtemp(join(dir, 'data-'));
    const update = await mkdtemp(join(dir, 'update-'));
    const port = await freePort();
    const supervisor = await start(
      {
        TINNOX_SUPERVISOR_DATA_DIR: data,
        TINNOX_SUPERVISOR_BUNDLE_DIR: join(release, 'bundle'),
        TINNOX_SUPERVISOR_PORT: String(port),
        TINNOX_RELEASE_ID: 'factory',
        TINNOX_UPDATE_DIR: update,
        TINNOX_UPDATE_RELEASES_DIR: update,
        TINNOX_UPDATE_TRUST_DIR: update,
        TINNOX_UPDATE_PRODUCT: 'player-device-linux',
        TINNOX_UPDATE_ENVIRONMENT: 'http://127.0.0.1:9',
        TINNOX_UPDATE_JUDGE: 'none',
        TINNOX_UPDATE_REPAIR: '0',
        TINNOX_UPDATE_HEALTHY_WITHIN_MS: '100000',
        TINNOX_UPDATE_TEST_LIMITS: '0',
      },
      { preload: './updater-start-fault.test-support.ts' },
    );
    await supervisor.waitFor('update_start_failed');
    expect(supervisor.lines.join('\n')).toContain('"error":"RangeError"');
    // Still serving: the launcher's health check is answered, and a stop is a clean one.
    await supervisor.waitFor('watchdog_started');
    const health = await request(port, {
      target: '/local/health',
      headers: [['Host', `127.0.0.1:${port}`]],
    });
    expect(health.status).toBe(200);
    supervisor.kill('SIGTERM');
    expect(await supervisor.exited, supervisor.lines.join('\n')).toEqual({ code: 0, signal: null });
  });

  describe("the image's features at the start (design 17.4 and 17.6)", () => {
    /** A supervisor under the launcher's settings, with an image directory of its own. */
    async function startUnderLauncher(
      extra: Record<string, string> = {},
      options: { preload?: string } = {},
    ) {
      const release = await mkdtemp(join(dir, 'release-'));
      await mkdir(join(release, 'bundle'));
      await writeFile(join(release, 'bundle', 'index.html'), '<!doctype html>');
      const data = await mkdtemp(join(dir, 'data-'));
      const update = await mkdtemp(join(dir, 'update-'));
      // The image's directory (`/opt/tinnox` on a device): `trust/`, and the file beside it.
      const image = await mkdtemp(join(dir, 'image-'));
      await mkdir(join(image, 'trust'));
      const port = await freePort();
      const run = () =>
        start(
          {
            TINNOX_SUPERVISOR_DATA_DIR: data,
            TINNOX_SUPERVISOR_BUNDLE_DIR: join(release, 'bundle'),
            TINNOX_SUPERVISOR_PORT: String(port),
            TINNOX_RELEASE_ID: 'factory',
            TINNOX_UPDATE_DIR: update,
            TINNOX_UPDATE_RELEASES_DIR: update,
            TINNOX_UPDATE_TRUST_DIR: join(image, 'trust'),
            TINNOX_UPDATE_PRODUCT: 'player-device-linux',
            TINNOX_UPDATE_ENVIRONMENT: 'http://127.0.0.1:9',
            TINNOX_UPDATE_JUDGE: 'none',
            TINNOX_UPDATE_REPAIR: '0',
            TINNOX_UPDATE_HEALTHY_WITHIN_MS: '100000',
            TINNOX_UPDATE_TEST_LIMITS: '0',
            ...extra,
          },
          options,
        );
      return { run, port, image, updateLog: join(data, DEFAULT_LOG_DIR_NAME, 'update.log') };
    }
    /** Runs to the watchdog's start and stops; the `update_image_features` lines of the journal. */
    async function featuresLine(run: () => Promise<Started>): Promise<unknown[]> {
      const supervisor = await run();
      await supervisor.waitFor('watchdog_started');
      supervisor.kill('SIGTERM');
      expect(await supervisor.exited, supervisor.lines.join('\n')).toEqual({
        code: 0,
        signal: null,
      });
      return supervisor.lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((line) => line['event'] === 'update_image_features')
        .map(({ source, count, fault }) => ({ source, count, fault }));
    }
    const inUpdateLog = async (path: string) =>
      (await readFile(path, 'utf8').catch(() => '')).includes('update_image_features');
    /** The file as an image has it but for its owner, this user: believed whatever the umask. */
    const OWN_0644 = { mode: 0o644 } as const;

    it('reads the file beside the trust directory, in the journal only', async () => {
      const { run, image, updateLog } = await startUnderLauncher();
      await writeFile(join(image, 'image-features'), 'display-mode-1\nfetcher-1\n', OWN_0644);
      expect(await featuresLine(run)).toEqual([{ source: 'file', count: 2, fault: null }]);
      expect(await inUpdateLog(updateLog)).toBe(false);
    });

    it('with no file, infers the fetcher from its socket, and nothing without one', async () => {
      const without = await startUnderLauncher();
      expect(await featuresLine(without.run)).toEqual([
        { source: 'inferred', count: 0, fault: null },
      ]);
      expect(await inUpdateLog(without.updateLog)).toBe(false);
      const socket = join(dir, 'fetcher.sock');
      const withSocket = await startUnderLauncher({ TINNOX_SUPERVISOR_FETCHER_SOCKET: socket });
      expect(await featuresLine(withSocket.run)).toEqual([
        { source: 'inferred', count: 1, fault: null },
      ]);
      expect(await inUpdateLog(withSocket.updateLog)).toBe(false);
    });

    it('a file it cannot use is treated as none, and said in update.log once a run', async () => {
      const { run, image, updateLog } = await startUnderLauncher();
      await writeFile(join(image, 'image-features'), 'fetcher-1\neverything\n', OWN_0644);
      expect(await featuresLine(run)).toEqual([
        { source: 'inferred', count: 0, fault: 'malformed' },
      ]);
      const logged = (await readFile(updateLog, 'utf8'))
        .trim()
        .split('\n')
        .filter((line) => line.includes('update_image_features'));
      expect(logged).toHaveLength(1);
      expect(logged[0]).toContain('"fault":"malformed"');
    });

    it.each([
      ['a touch image', 'touch-1\n', 1],
      ['an ordinary image', 'fetcher-1\n', 0],
    ])(
      'gives the watchdog what the page says of itself, and heeds it on a touch image only: %s',
      async (_name, features, restarts) => {
        const { run, port, image } = await startUnderLauncher(
          {},
          { preload: './covered-signal.test-support.ts' },
        );
        await writeFile(join(image, 'image-features'), features, OWN_0644);
        const supervisor = await run();
        await supervisor.waitFor('watchdog_started');
        for (const visible of [null, true, false, false]) {
          // 10 seconds of the process's clock (the preload).
          await new Promise((resolve) => setTimeout(resolve, 500));
          const answer = await request(port, {
            method: 'POST',
            target: ALIVE_PATH,
            headers: [...sameOriginHeaders(port), ['Content-Type', 'application/json']],
            body: JSON.stringify({
              state: 'playing',
              ...(visible !== null && { page: { visible, focused: false, touchPoints: 10 } }),
            }),
          });
          expect(answer.status).toBe(200);
        }
        supervisor.kill('SIGTERM');
        expect(await supervisor.exited).toEqual({ code: 0, signal: null });
        expect(
          supervisor.lines.filter((line) => line.includes('"event":"watchdog_covered"')),
        ).toHaveLength(restarts);
      },
    );
  });

  it('refuses to start on any address but the loopback one', async () => {
    const supervisor = await start({ ...dirs(), TINNOX_SUPERVISOR_HOST: '0.0.0.0' });
    expect(await supervisor.exited).toEqual({ code: 1, signal: null });
    expect(supervisor.lines.join('\n')).toMatch(
      /"event":"start_refused".*TINNOX_SUPERVISOR_HOST must be 127\.0\.0\.1 or unset/,
    );
  });

  it.each([
    ['inside the bundle directory', 'bundle/data', 'bundle'],
    ['the bundle directory itself', 'bundle', 'bundle'],
    ['around the bundle directory', 'nested', 'nested/bundle'],
    ['inside the bundle directory through a link', 'bundle-link/data', 'bundle'],
  ])('refuses to start with the data directory %s', async (_, data, bundle) => {
    await mkdir(join(dir, 'bundle', 'data'), { recursive: true });
    await mkdir(join(dir, 'nested', 'bundle'), { recursive: true });
    await symlink(join(dir, 'bundle'), join(dir, 'bundle-link')).catch(() => undefined);
    const supervisor = await start({
      TINNOX_SUPERVISOR_DATA_DIR: join(dir, data),
      TINNOX_SUPERVISOR_BUNDLE_DIR: join(dir, bundle),
      TINNOX_SUPERVISOR_PORT: String(await freePort()),
    });
    expect(await supervisor.exited).toEqual({ code: 1, signal: null });
    expect(supervisor.lines.join('\n')).toMatch(
      /"event":"start_refused".*must not be the same directory or one inside the other/,
    );
    // Refused before it listens, and the log names no path.
    expect(supervisor.lines).toHaveLength(1);
    expect(supervisor.lines.join('\n')).not.toContain(dir);
  });

  it('refuses to start when the bundle directory does not exist', async () => {
    const supervisor = await start({
      ...dirs(),
      TINNOX_SUPERVISOR_BUNDLE_DIR: join(dir, 'missing'),
    });
    expect(await supervisor.exited).toEqual({ code: 1, signal: null });
    expect(supervisor.lines.join('\n')).toMatch(
      /"event":"start_refused".*TINNOX_SUPERVISOR_BUNDLE_DIR does not name a directory/,
    );
    expect(supervisor.lines.join('\n')).not.toContain(join(dir, 'missing'));
  });
});
