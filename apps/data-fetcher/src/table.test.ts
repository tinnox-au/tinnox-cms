// The weather table file (section 2.4): whole or not at all, readable by another user, never old.
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WEATHER_TABLE_FILE, WeatherTableSchema, type WeatherReading } from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTableFile } from './table.ts';

const NOW = Date.UTC(2026, 11, 27, 4, 0, 0);
const MINUTE = 60 * 1000;
const reading = (place: WeatherReading['place'], fetchedAtMs: number): WeatherReading => ({
  place,
  tempC: 21.5,
  condition: 'clear',
  isDay: true,
  minC: 15,
  maxC: 26.1,
  forecastDate: '2026-12-27',
  observedAt: new Date(fetchedAtMs - 5 * MINUTE).toISOString(),
  fetchedAt: new Date(fetchedAtMs).toISOString(),
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tinnox-fetcher-table-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const onDisk = () =>
  WeatherTableSchema.parse(JSON.parse(readFileSync(join(dir, WEATHER_TABLE_FILE), 'utf8')));

describe('the weather table file', () => {
  it('is a table the contract accepts, readable by everybody, with nothing left beside it', async () => {
    const table = createTableFile(dir);
    table.set(reading('nsw-sydney', NOW - MINUTE));
    table.set(reading('wa-perth', NOW - 2 * MINUTE));
    await table.write(NOW, 'ok');
    expect(onDisk()).toMatchObject({
      v: 1,
      selfTest: 'ok',
      writtenAt: new Date(NOW).toISOString(),
    });
    expect(onDisk().readings.map((r) => r.place)).toEqual(['nsw-sydney', 'wa-perth']);
    expect(statSync(join(dir, WEATHER_TABLE_FILE)).mode & 0o777).toBe(0o644);
    expect(readdirSync(dir)).toEqual([WEATHER_TABLE_FILE]);
  });

  it('is readable by everybody whatever the umask says', async () => {
    const before = process.umask(0o077);
    try {
      await createTableFile(dir).write(NOW, 'ok');
    } finally {
      process.umask(before);
    }
    expect(statSync(join(dir, WEATHER_TABLE_FILE)).mode & 0o777).toBe(0o644);
  });

  it('replaces the file whole, whatever was there', async () => {
    writeFileSync(join(dir, WEATHER_TABLE_FILE), 'x'.repeat(100_000));
    const table = createTableFile(dir);
    await table.write(NOW, 'ok');
    expect(onDisk().readings).toEqual([]);
  });

  it('keeps one reading a place: the newest', async () => {
    const table = createTableFile(dir);
    table.set(reading('nsw-sydney', NOW - 31 * MINUTE));
    table.set({ ...reading('nsw-sydney', NOW - MINUTE), tempC: 30 });
    await table.write(NOW, 'ok');
    expect(onDisk().readings).toHaveLength(1);
    expect(onDisk().readings[0]?.tempC).toBe(30);
  });

  it('drops a reading two minutes short of the hour after it was fetched', async () => {
    const table = createTableFile(dir);
    table.set(reading('nsw-sydney', NOW - 57 * MINUTE - 59_000));
    table.set(reading('wa-perth', NOW - 58 * MINUTE));
    await table.write(NOW, 'ok');
    expect(onDisk().readings.map((r) => r.place)).toEqual(['nsw-sydney']);
    expect(table.size()).toBe(1);
  });

  it('hands out no reading when the self-test failed, and forgets what it had', async () => {
    const table = createTableFile(dir);
    table.set(reading('nsw-sydney', NOW - MINUTE));
    await table.write(NOW, 'failed');
    expect(onDisk()).toMatchObject({ selfTest: 'failed', readings: [] });
    await table.write(NOW + MINUTE, 'ok');
    expect(onDisk().readings).toEqual([]);
  });

  it('does not keep a reading the contract refuses, so one odd answer costs one place', async () => {
    const table = createTableFile(dir);
    expect(table.set(reading('wa-perth', NOW - MINUTE))).toBe(true);
    expect(table.set({ ...reading('nsw-sydney', NOW), tempC: 99 })).toBe(false);
    expect(table.set({ ...reading('nsw-sydney', NOW), forecastDate: '2026-02-31' })).toBe(false);
    await table.write(NOW, 'ok');
    expect(onDisk().readings.map((r) => r.place)).toEqual(['wa-perth']);
  });

  it('drops a reading dated after now', async () => {
    const table = createTableFile(dir);
    table.set(reading('wa-perth', NOW + 3 * 60 * MINUTE)); // the clock was set back since
    table.set(reading('nsw-sydney', NOW - MINUTE));
    await table.write(NOW, 'ok');
    expect(onDisk().readings.map((r) => r.place)).toEqual(['nsw-sydney']);
  });
});
