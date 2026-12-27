/**
 * The weather provider's client: WeatherAPI.com (docs/portal-v2/stage-c-outside-data-apps.md
 * section 4.7). It knows the provider's address and answer and nothing about the network: it
 * builds the path of one request and reads one answer. transport.ts sends it.
 *
 * The provider takes its key only as a parameter of the address (its documentation shows no
 * header form), so a path built here is a secret: it goes to the transport and nowhere else,
 * never into a log line or an error.
 *
 * One request, `forecast.json` with `days=1`, is expected to carry the current conditions and
 * today's minimum and maximum together. The provider's pages show no whole answer, so that is
 * unverified until the first real request on the test server; an answer without current
 * conditions is refused here, and one without a forecast gives a reading with no minimum or
 * maximum.
 *
 * What is kept from an answer: three temperatures, a day-or-night flag, a condition code turned
 * into one of our own words, the forecast's date and the time of the reading. No text of the
 * provider's is kept, so nothing it sends can reach a screen as words.
 */
import {
  WEATHER_PLACES,
  type WeatherCondition,
  type WeatherPlace,
  type WeatherReading,
} from '@tinnox/contracts';

/** A constant of the code, never a setting: a request can go nowhere else (threat O7). */
export const WEATHER_HOST = 'api.weatherapi.com';

/**
 * The most that is read of one answer. A day's forecast carries 24 hourly entries of about 40
 * fields, some 30 KiB by the documentation's field list (its real size is unverified).
 */
export const WEATHER_ANSWER_MAX_BYTES = 256 * 1024;

export function weatherPath(place: Pick<WeatherPlace, 'lat' | 'lon'>, key: string): string {
  const query = new URLSearchParams({
    key,
    q: `${place.lat.toFixed(2)},${place.lon.toFixed(2)}`,
    days: '1',
    aqi: 'no',
    alerts: 'no',
  });
  return `/v1/forecast.json?${query.toString()}`;
}

/**
 * The provider's condition codes (https://www.weatherapi.com/docs/weather_conditions.json, read
 * 27 December 2026: 60 codes) as our words. A code that is not here gives no word.
 */
const WORDS: readonly (readonly [WeatherCondition, readonly number[]])[] = [
  ['clear', [1000]],
  ['partly_cloudy', [1003]],
  ['cloudy', [1006, 1009]],
  ['fog', [1030, 1135, 1147]],
  // Haze, dust, sand, smoke and smog.
  ['haze', [1012, 1015, 1018, 1021, 1024, 1027, 1033, 1036, 1039, 1042, 1045, 1048]],
  ['drizzle', [1150, 1153]],
  ['rain', [1180, 1183, 1186, 1189]],
  ['heavy_rain', [1192, 1195, 1246]],
  ['showers', [1063, 1240, 1243]],
  ['storm', [1087, 1273, 1276, 1279, 1282]],
  ['snow', [1066, 1114, 1117, 1210, 1213, 1216, 1219, 1222, 1225, 1255, 1258]],
  // Sleet, freezing rain and drizzle, ice pellets.
  ['sleet', [1069, 1072, 1168, 1171, 1198, 1201, 1204, 1207, 1237, 1249, 1252, 1261, 1264]],
];
export const CONDITION_OF_CODE: ReadonlyMap<number, WeatherCondition> = new Map(
  WORDS.flatMap(([word, codes]) => codes.map((code) => [code, word] as const)),
);

/** Why an answer gave no reading. A closed list: these words are logged, the answer never is. */
export type AnswerProblem =
  /** 401 or 403: no key, a wrong key, or the month's calls are used up. */
  | 'provider_refused'
  /** 429: too many requests a second. */
  | 'provider_busy'
  /** Any other status but 200, a redirect included: none is followed. */
  | 'provider_error'
  /** 200 with a body that is not the answer this client knows. */
  | 'provider_answer';

export type AnswerResult =
  | { readonly ok: true; readonly reading: WeatherReading }
  | { readonly ok: false; readonly code: AnswerProblem };

const DAY_MS = 24 * 3600 * 1000;

/** The date in a place's own time zone, as YYYY-MM-DD. One formatter a zone, made once. */
const formatters = new Map<string, Intl.DateTimeFormat>();
function localDate(ms: number, tz: string): string {
  let formatter = formatters.get(tz);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone: tz, dateStyle: 'short' });
    formatters.set(tz, formatter);
  }
  return formatter.format(new Date(ms));
}

/** Squared distance in degrees: enough to say which listed place an answer is nearest to. */
const apart = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number =>
  (a.lat - b.lat) ** 2 + (a.lon - b.lon) ** 2;

const field = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[name]
    : undefined;

/** A temperature to one decimal, or null when it is not a number the air could have. */
function temperature(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < -60 || value > 60)
    return null;
  return Math.round(value * 10) / 10;
}

export function readWeatherAnswer(
  status: number,
  body: Buffer,
  place: Pick<WeatherPlace, 'id' | 'lat' | 'lon' | 'tz'>,
  fetchedAtMs: number,
): AnswerResult {
  if (status === 401 || status === 403) return { ok: false, code: 'provider_refused' };
  if (status === 429) return { ok: false, code: 'provider_busy' };
  if (status !== 200) return { ok: false, code: 'provider_error' };
  const wrong: AnswerResult = { ok: false, code: 'provider_answer' };

  let answer: unknown;
  try {
    answer = JSON.parse(body.toString('utf8'));
  } catch {
    return wrong;
  }

  // The answer must be for the place that was asked: another town's numbers under this town's
  // name would be worse than none. Its own coordinates must be within half a degree of the
  // place, and nearer to it than to any other place of the list.
  const lat = field(field(answer, 'location'), 'lat');
  const lon = field(field(answer, 'location'), 'lon');
  if (typeof lat !== 'number' || typeof lon !== 'number') return wrong;
  const there = { lat, lon };
  if (!(Math.abs(lat - place.lat) <= 0.5 && Math.abs(lon - place.lon) <= 0.5)) return wrong;
  if (
    WEATHER_PLACES.some(
      (other) => other.id !== place.id && apart(there, other) < apart(there, place),
    )
  ) {
    return wrong;
  }

  const current = field(answer, 'current');
  const tempC = temperature(field(current, 'temp_c'));
  const isDay = field(current, 'is_day');
  const observed = field(current, 'last_updated_epoch');
  if (tempC === null || (isDay !== 0 && isDay !== 1)) return wrong;
  if (typeof observed !== 'number' || !Number.isSafeInteger(observed)) return wrong;
  const observedAtMs = observed * 1000;
  // A reading from tomorrow or from before yesterday is not "now".
  if (observedAtMs > fetchedAtMs + 10 * 60 * 1000 || observedAtMs < fetchedAtMs - DAY_MS) {
    return wrong;
  }
  const code = field(field(current, 'condition'), 'code');

  const days = field(field(answer, 'forecast'), 'forecastday');
  const today: unknown = Array.isArray(days) ? days[0] : undefined;
  const date = field(today, 'date');
  const minC = temperature(field(field(today, 'day'), 'mintemp_c'));
  const maxC = temperature(field(field(today, 'day'), 'maxtemp_c'));
  // "Today" at the place, or the day either side of it: the provider's day may turn a little
  // before or after ours. Any other date, an impossible one included, is no forecast.
  const days3 = [-DAY_MS, 0, DAY_MS].map((shift) => localDate(fetchedAtMs + shift, place.tz));
  const forecast =
    typeof date === 'string' &&
    days3.includes(date) &&
    minC !== null &&
    maxC !== null &&
    minC <= maxC;

  return {
    ok: true,
    reading: {
      place: place.id as WeatherReading['place'],
      tempC,
      condition: typeof code === 'number' ? (CONDITION_OF_CODE.get(code) ?? null) : null,
      isDay: isDay === 1,
      minC: forecast ? minC : null,
      maxC: forecast ? maxC : null,
      forecastDate: forecast ? date : null,
      observedAt: new Date(observedAtMs).toISOString(),
      fetchedAt: new Date(fetchedAtMs).toISOString(),
    },
  };
}
