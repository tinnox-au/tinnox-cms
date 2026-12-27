// The data fetcher as a real process (section 5.4, "In tests only"; threats O21 and O27): what
// it does with the test-only setting in each mode, and what it prints.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WEATHER_TABLE_FILE, WeatherTableSchema } from '@tinnox/contracts';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  makeCertificate,
  startProvider,
  type Certificate,
  type Provider,
} from './fixtures.test-support.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));
const HOST = 'weather.test';
// Made up, and of few different letters, so the secret scan does not take it for a key.
const KEY = 'MADEUPMADEUPMADEUP00';

let certificate: Certificate;
beforeAll(() => {
  certificate = makeCertificate(HOST);
});
let dir: string;
let server: Provider;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tinnox-fetcher-main-'));
  writeFileSync(join(dir, 'ca.pem'), certificate.cert);
  server = await startProvider(certificate, (_req, res) => res.end('{}'));
});
afterEach(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

interface Ended {
  readonly code: number | null;
  readonly output: string;
}
function start(env: Record<string, string>, args: string[] = []) {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', MAIN, ...args], {
    // Nothing of the test runner's environment but the path.
    env: { PATH: process.env['PATH'] ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const ended = new Promise<Ended>((resolve) =>
    child.on('exit', (code) => resolve({ code, output })),
  );
  return { child, ended, output: () => output };
}
const fixtureEnv = (): Record<string, string> => ({
  WEATHER_API_KEY: KEY,
  DATA_FETCHER_EXCHANGE_DIR: dir,
  DATA_FETCHER_TEST_FIXTURE: `${HOST},127.0.0.1,${server.port},${join(dir, 'ca.pem')}`,
});
const tablePath = (): string => join(dir, WEATHER_TABLE_FILE);

describe('the data fetcher process', () => {
  it('refuses to start with the test-only setting in production, and connects to nothing', async () => {
    for (const mode of [{ NODE_ENV: 'production' }, {}] as Record<string, string>[]) {
      const { code, output } = await start({ ...fixtureEnv(), ...mode }).ended;
      expect(code).toBe(2);
      expect(output).toContain('DATA_FETCHER_TEST_FIXTURE');
      expect(output).not.toContain(KEY);
    }
    expect(server.connections()).toBe(0);
    expect(existsSync(tablePath())).toBe(false);
  });

  it('refuses to start in production with nothing it must not reach, without showing the key', async () => {
    const { code, output } = await start({
      NODE_ENV: 'production',
      WEATHER_API_KEY: KEY,
      DATA_FETCHER_EXCHANGE_DIR: dir,
    }).ended;
    expect(code).toBe(2);
    expect(output).toContain('DATA_FETCHER_MUST_NOT_REACH');
    expect(output).not.toContain(KEY);
  });

  it('in fixture mode proves the provider, says which mode it is in, writes the table and stops cleanly', async () => {
    const running = start({ ...fixtureEnv(), NODE_ENV: 'test' });
    await expect.poll(() => existsSync(tablePath()), { timeout: 10_000 }).toBe(true);
    const table = WeatherTableSchema.parse(JSON.parse(readFileSync(tablePath(), 'utf8')));
    expect(table).toMatchObject({ v: 1, selfTest: 'ok', readings: [] });
    running.child.kill('SIGTERM');
    const { code, output } = await running.ended;
    expect(code).toBe(0);
    for (const event of ['started', 'fixture_mode', 'self_test', 'stopped']) {
      expect(output, event).toContain(`"event":"${event}"`);
    }
    expect(output).not.toMatch(/MADEUP|weather\.test|127\.0\.0\.1/);
    // The self-test is a handshake: the provider saw a connection and no request.
    expect(server.requests).toHaveLength(0);
    expect(server.connections()).toBeGreaterThanOrEqual(1);
  });

  it('--self-test exits 1 and names the provider when the fixture cannot be reached', async () => {
    await server.close();
    const { code, output } = await start({ ...fixtureEnv(), NODE_ENV: 'test' }, ['--self-test'])
      .ended;
    expect(code).toBe(1);
    expect(output).toContain('"failed":["provider"]');
    expect(existsSync(tablePath())).toBe(false);
  });

  it('--self-test exits 0 when the box is proved', async () => {
    const { code, output } = await start({ ...fixtureEnv(), NODE_ENV: 'test' }, ['--self-test'])
      .ended;
    expect(code).toBe(0);
    expect(output).toContain('"code":"ok"');
  });
});
