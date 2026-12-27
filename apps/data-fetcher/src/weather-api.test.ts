// The provider client (section 4.7): one request gives the temperature now and today's minimum
// and maximum; nothing but numbers, times and our own words is kept (threats O7, O21, O23).
import {
  WEATHER_CONDITIONS,
  WEATHER_PLACES,
  WeatherReadingSchema,
  type WeatherPlace,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  CONDITION_OF_CODE,
  readWeatherAnswer,
  WEATHER_ANSWER_MAX_BYTES,
  WEATHER_HOST,
  weatherPath,
} from './weather-api.ts';
import { providerAnswer } from './weather-fixture.test-support.ts';

const sydney = WEATHER_PLACES.find((place) => place.id === 'nsw-sydney') as WeatherPlace;
const NOW = Date.UTC(2026, 11, 27, 3, 20, 30);
const OBSERVED = NOW - 5 * 60 * 1000;
const body = (value: unknown): Buffer => Buffer.from(JSON.stringify(value));
const read = (value: unknown, status = 200) => readWeatherAnswer(status, body(value), sydney, NOW);

describe('the request', () => {
  it('goes to the one fixed host, for one place, for today only', () => {
    expect(WEATHER_HOST).toBe('api.weatherapi.com');
    const path = weatherPath(sydney, 'k3y');
    expect(path).toBe('/v1/forecast.json?key=k3y&q=-33.87%2C151.21&days=1&aqi=no&alerts=no');
  });

  it('cannot be bent by a key with odd characters', () => {
    const path = weatherPath(sydney, 'a&q=evil#x y');
    expect(new URL(`https://${WEATHER_HOST}${path}`).searchParams.get('q')).toBe('-33.87,151.21');
    expect(path).not.toContain(' ');
  });
});

describe('the answer', () => {
  it("gives the temperature now and today's minimum and maximum from one answer", () => {
    const result = read(providerAnswer({ observedAtMs: OBSERVED }));
    expect(result).toEqual({
      ok: true,
      reading: {
        place: 'nsw-sydney',
        tempC: 23.4,
        condition: 'partly_cloudy',
        isDay: true,
        minC: 17.2,
        maxC: 27.9,
        forecastDate: '2026-12-27',
        observedAt: new Date(OBSERVED - (OBSERVED % 1000)).toISOString(),
        fetchedAt: new Date(NOW).toISOString(),
      },
    });
    if (result.ok) expect(WeatherReadingSchema.safeParse(result.reading).success).toBe(true);
  });

  it('is well under the size limit with a whole day of hours in it', () => {
    const size = body(providerAnswer({ observedAtMs: OBSERVED })).length;
    expect(size).toBeLessThan(WEATHER_ANSWER_MAX_BYTES);
  });

  it("keeps no text of the provider's", () => {
    const result = read(providerAnswer({ observedAtMs: OBSERVED }));
    expect(JSON.stringify(result)).not.toMatch(/script|cdn\.example|Sydney|Partly/);
  });

  it('rounds to one decimal and maps night and unknown codes', () => {
    const result = read(
      providerAnswer({ observedAtMs: OBSERVED, tempC: 18.449, isDay: 0, code: 4242 }),
    );
    expect(result.ok && result.reading.tempC).toBe(18.4);
    expect(result.ok && result.reading.isDay).toBe(false);
    expect(result.ok && result.reading.condition).toBeNull();
  });

  it('gives a reading without a forecast when the forecast is missing or absurd', () => {
    const none = { minC: null, maxC: null, forecastDate: null };
    const answer = providerAnswer({ observedAtMs: OBSERVED }) as { forecast?: unknown };
    delete answer.forecast;
    for (const value of [
      answer,
      providerAnswer({ observedAtMs: OBSERVED, minC: 30, maxC: 20 }),
      providerAnswer({ observedAtMs: OBSERVED, maxC: 99 }),
      providerAnswer({ observedAtMs: OBSERVED, date: '2026-13-01' }),
      providerAnswer({ observedAtMs: OBSERVED, date: '<b>today</b>' }),
    ]) {
      const result = read(value);
      expect(result.ok && result.reading).toMatchObject({ tempC: 23.4, ...none });
    }
  });

  it('refuses an answer without usable current conditions', () => {
    const noCurrent = providerAnswer({ observedAtMs: OBSERVED }) as { current?: unknown };
    delete noCurrent.current;
    const refused: unknown[] = [
      noCurrent,
      providerAnswer({ observedAtMs: OBSERVED, tempC: 61 }),
      providerAnswer({ observedAtMs: OBSERVED, tempC: -75 }),
      providerAnswer({ observedAtMs: OBSERVED, tempC: Number.NaN }),
      providerAnswer({ observedAtMs: OBSERVED, isDay: 2 as 0 }),
      providerAnswer({ observedAtMs: NOW + 3600 * 1000 }),
      providerAnswer({ observedAtMs: NOW - 25 * 3600 * 1000 }),
      // Another town's answer.
      providerAnswer({ observedAtMs: OBSERVED, lat: -31.95, lon: 115.86 }),
      { location: null, current: null },
      [],
      'ok',
      null,
    ];
    for (const value of refused) {
      expect(read(value), JSON.stringify(value)).toEqual({ ok: false, code: 'provider_answer' });
    }
    expect(readWeatherAnswer(200, Buffer.from('{"current":'), sydney, NOW)).toEqual({
      ok: false,
      code: 'provider_answer',
    });
    expect(readWeatherAnswer(200, Buffer.from([0xff, 0xfe, 0x00]), sydney, NOW).ok).toBe(false);
  });

  it("names the provider's refusals without reading their bodies", () => {
    const error = { error: { code: 2007, message: 'API key has exceeded calls per month quota.' } };
    expect(read(error, 403)).toEqual({ ok: false, code: 'provider_refused' });
    expect(read(error, 401)).toEqual({ ok: false, code: 'provider_refused' });
    expect(read(error, 429)).toEqual({ ok: false, code: 'provider_busy' });
    expect(read(error, 400)).toEqual({ ok: false, code: 'provider_error' });
    expect(read(error, 500)).toEqual({ ok: false, code: 'provider_error' });
    // A redirect is never followed (threat O7): it is an error like any other status.
    expect(read('', 301)).toEqual({ ok: false, code: 'provider_error' });
    expect(read(providerAnswer({ observedAtMs: OBSERVED }), 206).ok).toBe(false);
  });
});

describe('the condition words', () => {
  it("cover the provider's 60 codes with our closed list, each code once", () => {
    expect(CONDITION_OF_CODE.size).toBe(60);
    expect(new Set(CONDITION_OF_CODE.values())).toEqual(new Set(WEATHER_CONDITIONS));
    expect(CONDITION_OF_CODE.get(1000)).toBe('clear');
    expect(CONDITION_OF_CODE.get(1276)).toBe('storm');
    expect(CONDITION_OF_CODE.get(1033)).toBe('haze');
  });
});
