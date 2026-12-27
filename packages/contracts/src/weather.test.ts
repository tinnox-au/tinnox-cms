// The weather table and the built-in place list (CMS-3;
// docs/portal-v2/stage-c-outside-data-apps.md sections 2.4, 3.3 and 4.7).
import { describe, expect, it } from 'vitest';
import {
  WEATHER_PLACES,
  WEATHER_ROTA_SLOT_SECONDS,
  WEATHER_ROTA_SLOTS,
  WEATHER_TABLE_MAX_BYTES,
  WeatherTableSchema,
  type WeatherReading,
  type WeatherTable,
} from './index.ts';

const reading = (place: string, over: Partial<WeatherReading> = {}): unknown => ({
  place,
  tempC: 23.4,
  condition: 'partly_cloudy',
  isDay: true,
  minC: 14.1,
  maxC: 27.9,
  forecastDate: '2026-12-27',
  observedAt: '2026-12-27T03:15:00.000Z',
  fetchedAt: '2026-12-27T03:20:30.000Z',
  ...over,
});
const table = (readings: unknown[], over: Partial<WeatherTable> = {}): unknown => ({
  v: 1,
  writtenAt: '2026-12-27T03:21:00.000Z',
  selfTest: 'ok',
  readings,
  ...over,
});
const accepts = (value: unknown): boolean => WeatherTableSchema.safeParse(value).success;

describe('the built-in place list', () => {
  it('fits the rota: one slot a place, and a month of calls under the free 100,000', () => {
    expect(WEATHER_PLACES.length).toBeLessThanOrEqual(WEATHER_ROTA_SLOTS);
    const callsADay = (24 * 3600) / WEATHER_ROTA_SLOT_SECONDS;
    expect(WEATHER_ROTA_SLOTS * WEATHER_ROTA_SLOT_SECONDS).toBe(30 * 60);
    expect(callsADay * 31).toBeLessThanOrEqual(89_280);
    expect(callsADay * 31).toBeLessThan(100_000);
  });

  it('has unique ids of one form, and names without markup', () => {
    const ids = WEATHER_PLACES.map((place) => place.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const place of WEATHER_PLACES) {
      expect(place.id).toMatch(/^(nsw|vic|qld|sa|wa|tas|nt|act)-[a-z]+(-[a-z]+)*$/);
      expect(place.id.startsWith(`${place.state.toLowerCase()}-`)).toBe(true);
      expect(place.name).toMatch(/^[A-Z][A-Za-z]*( [A-Z][A-Za-z]*)*$/);
    }
  });

  it('puts every place on the Australian mainland or Tasmania, in a real time zone', () => {
    for (const place of WEATHER_PLACES) {
      expect(place.lat).toBeGreaterThan(-44);
      expect(place.lat).toBeLessThan(-10);
      expect(place.lon).toBeGreaterThan(113);
      expect(place.lon).toBeLessThan(154);
      expect(place.tz).toMatch(/^Australia\/[A-Za-z_]+$/);
      expect(() => new Intl.DateTimeFormat('en-AU', { timeZone: place.tz })).not.toThrow();
    }
  });
});

describe('the weather table', () => {
  it('accepts a table of readings, and a reading with no forecast or no known condition', () => {
    expect(accepts(table([reading('nsw-sydney'), reading('wa-perth')]))).toBe(true);
    expect(
      accepts(table([reading('nsw-sydney', { minC: null, maxC: null, forecastDate: null })])),
    ).toBe(true);
    expect(accepts(table([reading('nsw-sydney', { condition: null })]))).toBe(true);
    expect(accepts(table([]))).toBe(true);
  });

  it('refuses what a faulty or taken-over data fetcher might write', () => {
    const refused: unknown[] = [
      table([reading('nsw-sydney', { tempC: 61 })]),
      table([reading('nsw-sydney', { tempC: -60.1 })]),
      table([reading('nsw-sydney', { tempC: 21.37 })]),
      table([reading('nsw-sydney', { tempC: Number.NaN })]),
      table([reading('nsw-sydney', { maxC: 99 })]),
      table([{ ...(reading('nsw-sydney') as object), tempC: '23' }]),
      table([{ ...(reading('nsw-sydney') as object), condition: 'Sunny <b>' }]),
      table([reading('atlantis')]),
      table([{ ...(reading('nsw-sydney') as object), note: 'text from outside' }]),
      table([reading('nsw-sydney', { forecastDate: '27/12/2026' })]),
      table([reading('nsw-sydney', { observedAt: 'yesterday' })]),
      table([reading('nsw-sydney'), reading('nsw-sydney')]),
      table([reading('nsw-sydney')], { selfTest: 'failed' }),
      { ...(table([]) as object), v: 2 },
      { ...(table([]) as object), org: '00000000-0000-4000-8000-000000000001' },
      table(Array.from({ length: 61 }, () => reading('nsw-sydney'))),
      null,
      'table',
    ];
    for (const value of refused) expect(accepts(value), JSON.stringify(value)).toBe(false);
  });

  it('accepts a failed self-test only with no reading', () => {
    expect(accepts(table([], { selfTest: 'failed' }))).toBe(true);
  });

  it('stays far under the size a reader takes when every place has a reading', () => {
    const full = table(WEATHER_PLACES.map((place) => reading(place.id, { tempC: -12.3 })));
    expect(accepts(full)).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(full))).toBeLessThan(WEATHER_TABLE_MAX_BYTES / 2);
  });
});
