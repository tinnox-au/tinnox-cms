/**
 * The data fetcher's loop for Part 1, weather only (docs/portal-v2/stage-c-outside-data-apps.md
 * sections 2.4 and 3.3). It takes nothing from the API: it proves its network box, works
 * through the rota, and keeps the weather table file up to date.
 *
 *   - Nothing is fetched until the self-test has passed, and nothing while it fails: the table
 *     then says so and carries no reading. A passed test is repeated every five minutes, a
 *     failed one every minute.
 *   - At most one request in a rota slot, never a second try (rota.ts).
 *   - The table is written after every fetch and at least once a minute, so a reader can tell
 *     a data fetcher that has stopped from one with nothing new.
 */
import { WEATHER_PLACES } from '@tinnox/contracts';
import type { Config } from './config.ts';
import type { Log } from './log.ts';
import { createRota } from './rota.ts';
import { selfTest } from './self-test.ts';
import { createTableFile } from './table.ts';
import type { Transport } from './transport.ts';
import {
  readWeatherAnswer,
  WEATHER_ANSWER_MAX_BYTES,
  WEATHER_HOST,
  weatherPath,
} from './weather-api.ts';

export interface Clock {
  now(): number;
  /** Resolves after `ms`, or at once when the signal fires. */
  wait(ms: number, signal: AbortSignal): Promise<void>;
}

const MINUTE = 60 * 1000;
const SELF_TEST_EVERY_MS = 5 * MINUTE;
const SELF_TEST_RETRY_MS = MINUTE;
const TABLE_EVERY_MS = MINUTE;
const TICK_MS = 1000;

export interface FetcherDeps {
  readonly config: Config;
  readonly transport: Transport;
  readonly log: Log;
  readonly clock: Clock;
  readonly gateway: string | null;
  readonly signal: AbortSignal;
}

/** The self-test as this deployment or test stack runs it. `main.ts --self-test` runs it alone. */
export function runSelfTest(deps: Pick<FetcherDeps, 'config' | 'transport' | 'gateway'>) {
  return selfTest({
    transport: deps.transport,
    providerHost: deps.config.fixture?.host ?? WEATHER_HOST,
    gateway: deps.gateway,
    mustNotReach: deps.config.mustNotReach,
    fixtureMode: deps.config.fixture !== null,
  });
}

export async function runFetcher(deps: FetcherDeps): Promise<void> {
  const { config, transport, log, clock, signal } = deps;
  const host = config.fixture?.host ?? WEATHER_HOST;
  const table = createTableFile(config.exchangeDir);
  const rota = createRota(WEATHER_PLACES, clock.now());
  let boxProved = false;
  let nextSelfTest = clock.now();
  let nextTable = clock.now();

  log('started', { places: WEATHER_PLACES.length });
  if (config.fixture !== null) log('fixture_mode');

  while (!signal.aborted) {
    let changed = false;
    if (clock.now() >= nextSelfTest) {
      const result = await runSelfTest(deps);
      changed = result.ok !== boxProved;
      boxProved = result.ok;
      nextSelfTest = clock.now() + (result.ok ? SELF_TEST_EVERY_MS : SELF_TEST_RETRY_MS);
      log('self_test', result.ok ? { code: 'ok' } : { code: 'failed', failed: result.failed });
    }

    const place = boxProved ? rota.due(clock.now()) : null;
    if (place !== null) {
      const started = clock.now();
      const fetched = await transport.get(
        host,
        weatherPath(place, config.key),
        WEATHER_ANSWER_MAX_BYTES,
      );
      const ms = clock.now() - started;
      if (!fetched.ok) {
        log('weather', { place: place.id, code: fetched.code, ms });
      } else {
        const answer = readWeatherAnswer(fetched.status, fetched.body, place, clock.now());
        if (answer.ok) table.set(answer.reading);
        changed = changed || answer.ok;
        log('weather', {
          place: place.id,
          code: answer.ok ? 'ok' : answer.code,
          ms,
          bytes: fetched.body.length,
        });
      }
    }

    if (changed || clock.now() >= nextTable) {
      nextTable = clock.now() + TABLE_EVERY_MS;
      try {
        await table.write(clock.now(), boxProved ? 'ok' : 'failed');
      } catch {
        log('table_not_written');
      }
    }
    await clock.wait(TICK_MS, signal);
  }
  log('stopped', { places: table.size() });
}
