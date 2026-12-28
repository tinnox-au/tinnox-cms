/**
 * The weather table: the one file the data fetcher hands to the API in Part 1 of CMS-3
 * (docs/portal-v2/stage-c-outside-data-apps.md section 2.4). The data fetcher writes it; the API
 * reads it and treats it as untrusted, so this schema is the second line behind the data
 * fetcher's own checks: strict objects, closed lists, numbers in a range.
 *
 * It is an exchange between two processes that are released together, not a player format, so
 * it may change with a release. `v` lets a reader refuse a table it does not know.
 */
import { z } from 'zod';
import { UtcTimestampSchema } from './ids.ts';
import { WEATHER_PLACES } from './weather-places.ts';

export * from './weather-places.ts';

/** The file's name in the exchange folder. Its writer replaces it by rename, never in place. */
export const WEATHER_TABLE_FILE = 'weather.json';
/** The most a reader takes from the file. A full table is about a quarter of it. */
export const WEATHER_TABLE_MAX_BYTES = 64 * 1024;

/**
 * The rota (section 3.3): each half hour is WEATHER_ROTA_SLOTS slots of WEATHER_ROTA_SLOT_SECONDS,
 * one place a slot and at most one request a slot. 60 x 48 x 31 = 89,280 requests in the longest
 * month, under the provider's free 100,000.
 */
export const WEATHER_ROTA_SLOT_SECONDS = 30;
export const WEATHER_ROTA_SLOTS = 60;

/**
 * How long a reading may be kept after it was fetched: the provider's terms allow current
 * conditions 60 minutes and forecasts 24 hours (section 4.7).
 */
export const WEATHER_CURRENT_MAX_AGE_MINUTES = 60;
export const WEATHER_FORECAST_MAX_AGE_HOURS = 24;

/** The condition words, a closed list. The player draws a picture for each; no text comes from outside. */
export const WEATHER_CONDITIONS = [
  'clear',
  'partly_cloudy',
  'cloudy',
  'fog',
  'haze',
  'drizzle',
  'rain',
  'heavy_rain',
  'showers',
  'storm',
  'snow',
  'sleet',
] as const;
export const WeatherConditionSchema = z.enum(WEATHER_CONDITIONS);
export type WeatherCondition = z.infer<typeof WeatherConditionSchema>;

const PLACE_IDS = WEATHER_PLACES.map((place) => place.id);
export const WeatherPlaceIdSchema = z.enum(PLACE_IDS);

/** Degrees Celsius to one decimal, inside what the air on Earth does (section 5.5, O23). */
const TemperatureSchema = z.number().min(-60).max(60).multipleOf(0.1);

export const WeatherReadingSchema = z
  .object({
    place: WeatherPlaceIdSchema,
    tempC: TemperatureSchema,
    /** Null when the provider's code is not one this product knows. */
    condition: WeatherConditionSchema.nullable(),
    isDay: z.boolean(),
    /** Today's forecast for the place, or all three null when the answer carried none. */
    minC: TemperatureSchema.nullable(),
    maxC: TemperatureSchema.nullable(),
    /** The day the minimum and maximum are a forecast for, as the provider names it. */
    forecastDate: z.iso.date().nullable(),
    /** When the provider says the reading was made. */
    observedAt: UtcTimestampSchema,
    /** When the data fetcher fetched it: the ages of section 3.3 count from here. */
    fetchedAt: UtcTimestampSchema,
  })
  .strict()
  .refine(
    (r) =>
      (r.minC === null) === (r.maxC === null) && (r.minC === null) === (r.forecastDate === null),
    { message: 'a forecast is a minimum, a maximum and their date, or none of them' },
  )
  .refine((r) => r.minC === null || r.maxC === null || r.minC <= r.maxC, {
    message: 'the minimum is not above the maximum',
  });
export type WeatherReading = z.infer<typeof WeatherReadingSchema>;

/**
 * How long a reading may still be shown, in milliseconds: the one age rule, for the data
 * fetcher that writes the table and for whoever reads it (the API, step W4). Zero when the
 * reading was fetched an hour ago or more, and zero when it says it was fetched more than a
 * minute after now: a time in the future is no reason to show a reading longer, whoever wrote
 * it. Never more than the hour.
 */
export function weatherReadingLifeMs(
  reading: Pick<WeatherReading, 'fetchedAt'>,
  nowMs: number,
): number {
  const limit = WEATHER_CURRENT_MAX_AGE_MINUTES * 60 * 1000;
  const age = nowMs - Date.parse(reading.fetchedAt);
  if (!(age >= -60_000) || age >= limit) return 0;
  return Math.min(limit, limit - age);
}

export const WeatherTableSchema = z
  .object({
    v: z.literal(1),
    writtenAt: UtcTimestampSchema,
    /** 'failed': the data fetcher could not prove its network box, and hands out no reading. */
    selfTest: z.enum(['ok', 'failed']),
    readings: z.array(WeatherReadingSchema).max(WEATHER_ROTA_SLOTS),
  })
  .strict()
  .refine((table) => new Set(table.readings.map((r) => r.place)).size === table.readings.length, {
    message: 'one reading a place',
  })
  .refine((table) => table.selfTest === 'ok' || table.readings.length === 0, {
    message: 'no reading when the self-test failed',
  });
export type WeatherTable = z.infer<typeof WeatherTableSchema>;
