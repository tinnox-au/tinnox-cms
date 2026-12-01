// The supervisor as the device starts it: a process with its configuration in the environment,
// stopped by SIGTERM.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
    await supervisor.waitFor('listening');
    const health = await request(port, {
      target: '/local/health',
      headers: [['Host', `127.0.0.1:${port}`]],
    });
    expect(health.status).toBe(200);
    supervisor.kill('SIGTERM');
    expect(await supervisor.exited).toBe(0);
    const events = supervisor.lines.map((line) => (JSON.parse(line) as { event: string }).event);
    expect(events).toEqual(['listening', 'request', 'stopping', 'stopped']);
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
