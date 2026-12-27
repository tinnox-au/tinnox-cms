// The loop with a deployment's settings: no fixture, the real provider's name, the must-not-reach
// probes made (section 5.4 rule 13; threats O6, O7, O26). The transport is a stand-in that
// records what it is asked, so nothing here touches a network.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  WEATHER_PLACES,
  WEATHER_TABLE_FILE,
  WeatherTableSchema,
  type WeatherTable,
} from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Config } from './config.ts';
import { runFetcher, type Clock, type FetcherEnd } from './fetcher.ts';
import { createLog } from './log.ts';
import type { ProbeOutcome, ProbeTarget, Transport, TransportFailure } from './transport.ts';
import { providerAnswer } from './weather-fixture.test-support.ts';

const START = Date.UTC(2026, 11, 27, 3, 0, 7);
const MINUTE = 60 * 1000;
const DATABASE: ProbeTarget = { host: 'db.internal.example', port: 5432 };
const OWN: ProbeTarget = { host: '10.20.1.7', port: 443 };
const config: Config = {
  key: 'DEPLOYEDkey0123456789',
  exchangeDir: '',
  mustNotReach: [OWN, DATABASE],
  fixture: null,
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tinnox-fetcher-deployed-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

interface Script {
  /** What a probe of this target gives at this time. Default: silent. */
  probe?: (target: ProbeTarget, now: number) => ProbeOutcome;
  /** What the handshake gives at this time. Default: reached. */
  handshake?: (now: number) => TransportFailure | null;
  /** Wall-clock jumps: at this many minutes of running time, the wall clock moves by this much. */
  jumps?: readonly { atMinute: number; byMs: number }[];
}

async function run(minutes: number, script: Script = {}) {
  let ticks = 0; // running time, in seconds: it only goes forward
  let offset = 0; // what the wall clock is ahead of running time
  const stop = new AbortController();
  const clock: Clock = {
    now: () => START + ticks * 1000 + offset,
    elapsed: () => ticks * 1000,
    wait: (ms) => {
      ticks += ms / 1000;
      for (const jump of script.jumps ?? []) {
        if (ticks === jump.atMinute * 60) offset += jump.byMs;
      }
      if (ticks >= minutes * 60) stop.abort();
      return Promise.resolve();
    },
  };
  const gets: { host: string; at: number }[] = [];
  const probes: ProbeTarget[] = [];
  const handshakes: { host: string; at: number }[] = [];
  const transport: Transport = {
    get: (host, path) => {
      gets.push({ host, at: clock.now() });
      const q = new URL(path, 'https://x').searchParams.get('q') ?? '';
      const [lat, lon] = q.split(',').map(Number);
      const answer = providerAnswer({ lat, lon, observedAtMs: clock.now() - 5 * MINUTE });
      // The forecast's date as the place has it, so it counts as today's.
      const body = JSON.stringify(answer).replaceAll(
        '"date":"2026-12-27"',
        `"date":"${new Date(clock.now() + 10 * 3600 * 1000).toISOString().slice(0, 10)}"`,
      );
      return Promise.resolve({ ok: true, status: 200, body: Buffer.from(body) });
    },
    probe: (target) => {
      probes.push(target);
      return Promise.resolve(script.probe?.(target, clock.now()) ?? 'silent');
    },
    handshake: (host) => {
      handshakes.push({ host, at: clock.now() });
      return Promise.resolve(script.handshake?.(clock.now()) ?? null);
    },
  };
  const lines: string[] = [];
  const end: FetcherEnd = await runFetcher({
    config: { ...config, exchangeDir: dir },
    transport,
    log: createLog((line) => lines.push(line), clock.now),
    clock,
    gateway: '172.30.8.1',
    signal: stop.signal,
  });
  const table = (): WeatherTable =>
    WeatherTableSchema.parse(JSON.parse(readFileSync(join(dir, WEATHER_TABLE_FILE), 'utf8')));
  return { end, gets, probes, handshakes, lines, table };
}

describe("the data fetcher with a deployment's settings", () => {
  it('asks the one fixed host, and probes its gateway, the metadata address and every named place', async () => {
    const { gets, probes, handshakes, table } = await run(3);
    expect(new Set(gets.map((get) => get.host))).toEqual(new Set(['api.weatherapi.com']));
    expect(new Set(handshakes.map((h) => h.host))).toEqual(new Set(['api.weatherapi.com']));
    expect(probes).toEqual([
      { host: '172.30.8.1', port: 443 },
      { host: '169.254.169.254', port: 80 },
      OWN,
      DATABASE,
    ]);
    expect(table().selfTest).toBe('ok');
    expect(table().readings.length).toBeGreaterThan(0);
  });

  it('repeats the self-test every five minutes for as long as it runs', async () => {
    const { handshakes } = await run(21);
    expect(handshakes.map((h) => Math.round((h.at - START) / MINUTE))).toEqual([0, 5, 10, 15, 20]);
  });

  it('never asks more than once in a slot, and never while a self-test has it waiting', async () => {
    const { gets } = await run(31);
    const slots = gets.map((get) => Math.floor(get.at / 30_000));
    expect(new Set(slots).size).toBe(slots.length);
    expect(gets.length).toBeLessThanOrEqual(62);
    expect(gets.length).toBeGreaterThanOrEqual(60);
  });

  it('stops fetching and forgets every reading when a place that must be silent answers', async () => {
    const opened = START + 10 * MINUTE; // the firewall is gone from minute ten
    const { gets, table, lines } = await run(14, {
      probe: (target, now) => (target.port === 5432 && now >= opened ? 'answered' : 'silent'),
    });
    expect(gets.length).toBeGreaterThan(0);
    expect(Math.max(...gets.map((get) => get.at))).toBeLessThan(opened + 1000);
    expect(table()).toMatchObject({ selfTest: 'failed', readings: [] });
    expect(lines.join('')).toContain('"failed":["named_1"]');
  });

  it('fetches nothing before the first self-test has passed', async () => {
    const { gets, table } = await run(4, { probe: () => 'answered' });
    expect(gets).toEqual([]);
    expect(table()).toMatchObject({ selfTest: 'failed', readings: [] });
  });

  it('keeps what it holds while only the provider cannot be reached, and asks for nothing', async () => {
    const from = START + 10 * MINUTE;
    const to = START + 20 * MINUTE;
    const { gets, table } = await run(19, {
      handshake: (now) => (now >= from && now < to ? 'not_reachable' : null),
    });
    expect(gets.filter((get) => get.at >= from + 1000)).toEqual([]);
    // The readings of the first ten minutes are still handed out, and the table is in order.
    expect(table().selfTest).toBe('ok');
    expect(table().readings.length).toBeGreaterThanOrEqual(18);
  });

  it('lets those readings go when they are an hour old', async () => {
    const from = START + 10 * MINUTE;
    const { table } = await run(72, { handshake: (now) => (now >= from ? 'not_reachable' : null) });
    expect(table()).toMatchObject({ selfTest: 'ok', readings: [] });
  });

  it('ends when the wall clock is set back, having handed out nothing dated after now', async () => {
    const { end, lines, gets } = await run(30, { jumps: [{ atMinute: 12, byMs: -180 * MINUTE }] });
    expect(end).toBe('clock_went_back');
    expect(lines.at(-1)).toContain('"event":"clock_went_back"');
    expect(Math.max(...gets.map((get) => get.at))).toBeLessThanOrEqual(START + 12 * MINUTE);
  });

  it('goes on through a wall clock set forward: self-tests and the table keep their pace', async () => {
    const { end, handshakes, table } = await run(16, {
      jumps: [{ atMinute: 6, byMs: 90 * MINUTE }],
    });
    expect(end).toBe('stopped');
    expect(handshakes).toHaveLength(4); // at 0, 5, 10 and 15 minutes of running time
    // What was fetched before the jump is now over an hour old and gone; the rest is there.
    expect(table().readings.every((r) => Date.parse(r.fetchedAt) >= START + 90 * MINUTE)).toBe(
      true,
    );
    expect(table().readings.length).toBeGreaterThan(0);
  });

  it('covers every place of the list in half an hour', async () => {
    const { table } = await run(31);
    expect(table().readings).toHaveLength(WEATHER_PLACES.length);
  });
});
