// The data fetcher's loop against a local provider, on a clock the test turns (sections 2.4, 3.3
// and 5.4; threats O6, O7, O21, O26). The transport is the real one, in fixture mode.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  WEATHER_PLACES,
  WEATHER_TABLE_FILE,
  WeatherTableSchema,
  type WeatherTable,
} from '@tinnox/contracts';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Config } from './config.ts';
import { runFetcher, type Clock } from './fetcher.ts';
import {
  makeCertificate,
  startProvider,
  type Certificate,
  type Provider,
} from './fixtures.test-support.ts';
import { createLog } from './log.ts';
import { createTransport, type Transport } from './transport.ts';
import { providerAnswer } from './weather-fixture.test-support.ts';

const HOST = 'weather.test';
// Made up, and of few different letters, so the secret scan does not take it for a key.
const KEY = 'MADEUPMADEUPMADEUP00';
const START = Date.UTC(2026, 11, 27, 3, 0, 7);
const MINUTE = 60 * 1000;

let certificate: Certificate;
beforeAll(() => {
  certificate = makeCertificate(HOST);
});
let dir: string;
let server: Provider | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tinnox-fetcher-loop-'));
});
afterEach(async () => {
  await server?.close();
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

/** A clock that jumps: each wait moves time on at once, and the run stops at `until`. */
function turnedClock(until: number): { clock: Clock; stop: AbortController } {
  let now = START;
  const stop = new AbortController();
  return {
    stop,
    clock: {
      now: () => now,
      elapsed: () => now - START,
      wait: (ms) => {
        now += ms;
        if (now >= until) stop.abort();
        return Promise.resolve();
      },
    },
  };
}

/** The provider as it should be: an answer for the place that was asked. */
function honest(now: () => number) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const q = new URL(req.url ?? '', 'https://x').searchParams.get('q') ?? '';
    const [lat, lon] = q.split(',').map(Number);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(providerAnswer({ lat, lon, observedAtMs: now() - 5 * MINUTE })));
  };
}

async function run(options: {
  minutes: number;
  handler?: (now: () => number) => (req: IncomingMessage, res: ServerResponse) => void;
  wrap?: (transport: Transport, now: () => number) => Transport;
}): Promise<{ lines: string[]; table: () => WeatherTable; server: Provider }> {
  const { clock, stop } = turnedClock(START + options.minutes * MINUTE);
  const started = await startProvider(certificate, (options.handler ?? honest)(clock.now));
  server = started;
  const config: Config = {
    key: KEY,
    exchangeDir: dir,
    mustNotReach: [],
    fixture: {
      host: HOST,
      reach: { address: '127.0.0.1', port: started.port },
      ca: certificate.cert,
    },
  };
  const lines: string[] = [];
  const real = createTransport(config.fixture === null ? {} : { fixture: config.fixture });
  await runFetcher({
    config,
    transport: options.wrap?.(real, clock.now) ?? real,
    log: createLog((line) => lines.push(line), clock.now),
    clock,
    gateway: null,
    signal: stop.signal,
  });
  return {
    lines,
    server: started,
    table: () =>
      WeatherTableSchema.parse(JSON.parse(readFileSync(join(dir, WEATHER_TABLE_FILE), 'utf8'))),
  };
}

describe('the data fetcher', () => {
  it('fills the table with every place in half an hour, one request a slot', async () => {
    const { table, server: provider, lines } = await run({ minutes: 31 });
    expect(table().selfTest).toBe('ok');
    expect(new Set(table().readings.map((r) => r.place))).toEqual(
      new Set(WEATHER_PLACES.map((p) => p.id)),
    );
    // 31 minutes are 62 slots; the first is skipped.
    expect(provider.requests.length).toBeLessThanOrEqual(62);
    expect(provider.requests.length).toBeGreaterThanOrEqual(60);
    for (const request of provider.requests) {
      expect(request.url).toMatch(
        /^\/v1\/forecast\.json\?key=MADEUPMADEUPMADEUP00&q=-\d+\.\d\d%2C\d+\.\d\d&days=1&aqi=no&alerts=no$/,
      );
      expect(request.headers.host).toBe(HOST);
    }
    expect(lines.some((line) => line.includes('"event":"fixture_mode"'))).toBe(true);
  });

  it('asks for the places of the list in order, whatever happened before', async () => {
    const { server: provider } = await run({ minutes: 4 });
    const asked = provider.requests.map((r) => new URL(r.url, 'https://x').searchParams.get('q'));
    const slot = Math.floor(START / 30_000) + 1;
    const expected = Array.from({ length: asked.length }, (_, i) => {
      const place = WEATHER_PLACES[(slot + i) % 60];
      return `${place?.lat.toFixed(2)},${place?.lon.toFixed(2)}`;
    });
    expect(asked).toEqual(expected);
  });

  it('never writes the key, a host or an address into its log, whatever goes wrong', async () => {
    const hostile = (now: () => number) => {
      const good = honest(now);
      let count = 0;
      return (req: IncomingMessage, res: ServerResponse): void => {
        count += 1;
        switch (count % 6) {
          case 0:
            good(req, res);
            break;
          case 1:
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(`{"error":{"code":2007,"message":"key ${KEY} exceeded quota"}}`);
            break;
          case 2:
            res.writeHead(302, { Location: `https://127.0.0.1/?key=${KEY}` });
            res.end();
            break;
          case 3:
            res.end(`<html>${KEY}</html>`);
            break;
          case 4:
            res.destroy();
            break;
          default:
            res.writeHead(200, { 'Content-Encoding': 'gzip' });
            res.end('not gzip');
        }
      };
    };
    const { lines, table } = await run({ minutes: 8, handler: hostile });
    const log = lines.join('');
    expect(log).not.toMatch(/MADEUP|weather\.test|127\.0\.0\.1|forecast\.json|exceeded|html/);
    for (const code of [
      'provider_refused',
      'provider_error',
      'provider_answer',
      'not_reachable',
      'compressed',
      'ok',
    ]) {
      expect(log, code).toContain(`"code":"${code}"`);
    }
    // Every line is an object of known fields only.
    for (const line of lines) {
      const known = ['time', 'event', 'code', 'place', 'ms', 'bytes', 'places', 'failed'];
      expect(
        Object.keys(JSON.parse(line) as object).every((key) => known.includes(key)),
        line,
      ).toBe(true);
    }
    expect(JSON.stringify(table())).not.toMatch(/MADEUP|html|exceeded/);
  });

  it('fetches nothing while the self-test fails, hands out an empty table, and recovers', async () => {
    // The provider cannot be reached for the first ten minutes.
    const {
      lines,
      table,
      server: provider,
    } = await run({
      minutes: 14,
      wrap: (real, now) => ({
        ...real,
        handshake: (host) =>
          now() < START + 10 * MINUTE ? Promise.resolve('not_reachable') : real.handshake(host),
      }),
    });
    const events = lines.map(
      (line) => JSON.parse(line) as { time: string; event: string; code?: string },
    );
    const firstFetch = events.find((e) => e.event === 'weather');
    expect(Date.parse(firstFetch?.time ?? '')).toBeGreaterThanOrEqual(START + 10 * MINUTE);
    // A failed self-test is tried again every minute, not every five.
    expect(
      events.filter((e) => e.event === 'self_test' && e.code === 'failed').length,
    ).toBeGreaterThanOrEqual(9);
    expect(lines.join('')).toContain('"failed":["provider"]');
    // Four minutes are left after it passes: eight slots, or nine.
    expect(provider.requests.length).toBeLessThanOrEqual(9);
    expect(table().selfTest).toBe('ok');
    expect(table().readings.length).toBeGreaterThan(0);
  });

  it('asks for nothing while the provider cannot be reached', async () => {
    const { table, server: provider } = await run({
      minutes: 3,
      wrap: (real) => ({ ...real, handshake: () => Promise.resolve('not_reachable') }),
    });
    // No test has passed yet, so nothing is proved and the table says so.
    expect(table()).toMatchObject({ selfTest: 'failed', readings: [] });
    expect(provider.requests).toHaveLength(0);
  });

  it('keeps writing the table every minute when the provider gives nothing, so a reader sees it is alive', async () => {
    const { table } = await run({
      minutes: 3.5,
      handler: () => (_req, res) => {
        res.writeHead(500);
        res.end();
      },
    });
    expect(table().readings).toEqual([]);
    expect(Date.parse(table().writtenAt)).toBeGreaterThanOrEqual(START + 3 * MINUTE);
  });
});
