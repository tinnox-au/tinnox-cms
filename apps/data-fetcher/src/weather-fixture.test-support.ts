// An answer shaped as the provider documents `forecast.json` (location, current, forecast with
// one day and its 24 hours): https://www.weatherapi.com/docs/ read 27 December 2026. The whole
// answer was never seen: the documentation shows no sample, and no request has been made.
export interface FixtureAnswer {
  readonly lat: number;
  readonly lon: number;
  readonly tempC: number;
  readonly code: number;
  readonly isDay: 0 | 1;
  readonly minC: number;
  readonly maxC: number;
  readonly date: string;
  readonly observedAtMs: number;
}

export function providerAnswer(over: Partial<FixtureAnswer> & { observedAtMs: number }): unknown {
  const a: FixtureAnswer = {
    lat: -33.87,
    lon: 151.21,
    tempC: 23.4,
    code: 1003,
    isDay: 1,
    minC: 17.2,
    maxC: 27.9,
    date: '2026-12-27',
    ...over,
  };
  const condition = { text: 'Partly cloudy <script>', icon: '//cdn.example/116.png', code: a.code };
  return {
    location: {
      name: 'Sydney',
      region: 'New South Wales',
      country: 'Australia',
      lat: a.lat,
      lon: a.lon,
      tz_id: 'Australia/Sydney',
      localtime_epoch: Math.floor(a.observedAtMs / 1000),
      localtime: '2026-12-27 14:20',
    },
    current: {
      last_updated_epoch: Math.floor(a.observedAtMs / 1000),
      last_updated: '2026-12-27 14:15',
      temp_c: a.tempC,
      temp_f: 74.1,
      is_day: a.isDay,
      condition,
      wind_kph: 12.3,
      humidity: 61,
      cloud: 40,
      uv: 9.1,
    },
    forecast: {
      forecastday: [
        {
          date: a.date,
          date_epoch: 1798329600,
          day: { maxtemp_c: a.maxC, mintemp_c: a.minC, avgtemp_c: 22.1, condition },
          astro: { sunrise: '05:44 AM', sunset: '08:07 PM' },
          hour: Array.from({ length: 24 }, (_, hour) => ({
            time_epoch: 1798329600 + hour * 3600,
            time: `${a.date} ${String(hour).padStart(2, '0')}:00`,
            temp_c: 20 + hour / 4,
            condition,
            wind_kph: 10,
            humidity: 60,
          })),
        },
      ],
    },
  };
}
