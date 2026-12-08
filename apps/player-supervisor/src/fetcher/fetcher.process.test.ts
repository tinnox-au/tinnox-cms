// The fetcher as the device runs it (docs/linux-player-update-design.md, section 15): a real
// process, `node src/fetcher/main.ts`, with its three settings. What this does not show: systemd
// (its user, its sandbox, its runtime directory), the firewall, DNS and TLS to a real host.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { askFetcher, startHost } from './fetcher.test-support.ts';
import { ABOUT_PATH, FAILURE_HEADER, STATUS_HEADER } from './relay.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

interface Started {
  readonly child: ChildProcess;
  readonly lines: Record<string, unknown>[];
  readonly exited: Promise<number | null>;
}

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

function start(env: Record<string, string>): Started {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', MAIN], {
    env: { PATH: process.env['PATH'] ?? '', ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines: Record<string, unknown>[] = [];
  let rest = '';
  child.stdout?.setEncoding('utf8').on('data', (text: string) => {
    const parts = `${rest}${text}`.split('\n');
    rest = parts.pop() ?? '';
    for (const part of parts) lines.push(JSON.parse(part) as Record<string, unknown>);
  });
  const exited = new Promise<number | null>((resolve) =>
    child.once('exit', (code) => resolve(code)),
  );
  closers.push(async () => {
    child.kill('SIGKILL');
    await exited;
  });
  return { child, lines, exited };
}

async function socketDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tf-'));
  closers.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const events = (started: Started) => started.lines.map((line) => line['event']);

describe('the fetcher process', () => {
  it('[B19.9] listens on its socket for its user and group only, asks the two hosts it was given and stops on SIGTERM', async () => {
    const api = await startHost((_req, res) => res.end('pointer'));
    closers.push(() => api.close());
    const socketPath = join(await socketDir(), 'fetcher.sock');
    const fetcher = start({
      TINNOX_FETCHER_SOCKET: socketPath,
      TINNOX_FETCHER_API_ORIGIN: api.origin,
      TINNOX_FETCHER_FILE_BASE: `${api.origin}/releases`,
    });
    await expect.poll(() => events(fetcher), { timeout: 20_000 }).toContain('fetcher_started');
    const info = await stat(socketPath);
    expect(info.isSocket()).toBe(true);
    expect(info.mode & 0o777).toBe(0o660);

    const about = await askFetcher(socketPath, { path: ABOUT_PATH });
    expect(JSON.parse(about.body.toString())).toMatchObject({
      format: 'tinnox-fetcher',
      version: 1,
    });
    const answer = await askFetcher(socketPath, { url: `${api.origin}/player/update` });
    expect(answer.headers[STATUS_HEADER]).toBe('200');
    expect(answer.body.toString()).toBe('pointer');
    const refused = await askFetcher(socketPath, { url: 'https://example.com/player/update' });
    expect(refused.headers[FAILURE_HEADER]).toBe('destination');

    // A second request on one connection is never taken: the first is answered and the connection
    // closed, and the host is asked once.
    const before = api.requests.length;
    const get = `GET /v1/get HTTP/1.1\r\nhost: x\r\ntinnox-fetch-url: ${api.origin}/player/update\r\n\r\n`;
    const socket = connect(socketPath);
    const said = await new Promise<string>((resolve, reject) => {
      let text = '';
      socket.once('error', reject);
      socket.on('data', (chunk: Buffer) => (text += chunk.toString('latin1')));
      socket.once('close', () => resolve(text));
      socket.write(get.repeat(8));
    });
    expect(said.match(/^HTTP\/1\.1 \d{3}/gm)).toEqual(['HTTP/1.1 200']);
    expect(api.requests.length - before).toBe(1);
    expect((await askFetcher(socketPath, { url: `${api.origin}/player/update` })).status).toBe(200);

    fetcher.child.kill('SIGTERM');
    expect(await fetcher.exited).toBe(0);
    expect(events(fetcher)).toEqual(['fetcher_started', 'request_refused', 'stopping']);
  }, 30_000);

  it('takes the place of a socket a killed run left, and of nothing else', async () => {
    const dir = await socketDir();
    const socketPath = join(dir, 'fetcher.sock');
    const env = {
      TINNOX_FETCHER_SOCKET: socketPath,
      TINNOX_FETCHER_API_ORIGIN: 'https://api.example.test',
      TINNOX_FETCHER_FILE_BASE: 'https://files.example.test',
    };
    const first = start(env);
    await expect.poll(() => events(first), { timeout: 20_000 }).toContain('fetcher_started');
    first.child.kill('SIGKILL');
    await first.exited;
    expect((await stat(socketPath)).isSocket()).toBe(true);
    const second = start(env);
    await expect.poll(() => events(second), { timeout: 20_000 }).toContain('fetcher_started');
    expect((await askFetcher(socketPath, { path: ABOUT_PATH })).status).toBe(200);
    second.child.kill('SIGKILL');
    await second.exited;

    const file = join(dir, 'a-file');
    await writeFile(file, 'kept');
    const third = start({ ...env, TINNOX_FETCHER_SOCKET: file });
    expect(await third.exited).toBe(1);
    expect(events(third)).toEqual(['start_refused']);
    expect((await stat(file)).isFile()).toBe(true);
  }, 60_000);

  it('refuses to start without its settings, naming the first one missing and no value', async () => {
    const fetcher = start({ TINNOX_FETCHER_API_ORIGIN: 'http://api.example.test' });
    expect(await fetcher.exited).toBe(1);
    expect(fetcher.lines).toHaveLength(1);
    expect(fetcher.lines[0]).toMatchObject({ event: 'start_refused' });
    expect(String(fetcher.lines[0]?.['reason'])).toContain('TINNOX_FETCHER_SOCKET');
  }, 30_000);
});
