/**
 * The data fetcher's loop for Part 1, weather only (docs/portal-v2/stage-c-outside-data-apps.md
 * sections 2.4, 3.3 and 5.4 rule 13). It takes nothing from the API: it proves its network box,
 * works through the rota, and keeps the weather table file up to date.
 *
 * The self-test has three outcomes, and the loop treats them differently:
 *   - A place that must be silent ANSWERED: the server's firewall does not hold. Nothing is
 *     fetched, every reading is forgotten, and the table says the self-test failed. An honest
 *     process must not stand in the open with a hostile answer on its way, and what it hands
 *     out must come from a proved box.
 *   - Something could not be proved: the provider could not be reached, or a name gave no
 *     address (a resolver that is down for a moment). Nothing is fetched until a test passes,
 *     but the readings already held were fetched inside a proved box and stay until they are
 *     too old. A slow provider or resolver does not blank weather everywhere.
 *   - It passed: the box is proved, and fetching goes on.
 * Until the first test has passed nothing is proved, and the table says so. A passed test is
 * repeated every five minutes, any other every minute.
 *
 * At most one request in a rota slot, never a second try (rota.ts). The table is written after
 * every change and at least once a minute, so a reader can tell a data fetcher that has stopped
 * from one with nothing new.
 *
 * Two clocks. The rota and the readings' times use the wall clock, because slots and ages are
 * times of day. The intervals (self-test, table) use a clock that only runs forward, so a wall
 * clock that is set back cannot stop them. If the wall clock goes back by more than a minute
 * the loop ends, and the process starts again with nothing held: readings dated "after now"
 * are not handed out, and the rota starts from the corrected time.
 */
import { WEATHER_PLACES } from '@tinnox/contracts';
import type { Config } from './config.ts';
import type { Log, LogFields } from './log.ts';
import { createRota } from './rota.ts';
import { selfTest, type SelfTestResult } from './self-test.ts';
import { createTableFile } from './table.ts';
import type { Transport } from './transport.ts';
import {
  readWeatherAnswer,
  WEATHER_ANSWER_MAX_BYTES,
  WEATHER_HOST,
  weatherPath,
} from './weather-api.ts';

export interface Clock {
  /** The wall clock, in milliseconds since 1970. */
  now(): number;
  /** Milliseconds on a clock that only runs forward, from any starting point. */
  elapsed(): number;
  /** Resolves after `ms`, or at once when the signal fires. */
  wait(ms: number, signal: AbortSignal): Promise<void>;
}

const MINUTE = 60 * 1000;
const SELF_TEST_EVERY_MS = 5 * MINUTE;
const SELF_TEST_RETRY_MS = MINUTE;
const TABLE_EVERY_MS = MINUTE;
const TICK_MS = 1000;
const CLOCK_BACK_MS = MINUTE;

export interface FetcherDeps {
  readonly config: Config;
  readonly transport: Transport;
  readonly log: Log;
  readonly clock: Clock;
  readonly gateway: string | null;
  readonly signal: AbortSignal;
}

/** The self-test as this deployment or test stack runs it. `main.ts --self-test` runs it alone. */
export function runSelfTest(
  deps: Pick<FetcherDeps, 'config' | 'transport' | 'gateway'>,
): Promise<SelfTestResult> {
  return selfTest({
    transport: deps.transport,
    providerHost: deps.config.fixture?.host ?? WEATHER_HOST,
    gateway: deps.gateway,
    mustNotReach: deps.config.mustNotReach,
    fixtureMode: deps.config.fixture !== null,
  });
}

/** What a self-test's log line says: labels only. `main.ts --self-test` prints the same. */
export function selfTestFields(result: SelfTestResult): LogFields {
  if (result.ok) return { code: 'ok' };
  return {
    code: 'failed',
    failed: result.failed,
    ...(result.answered.length === 0 ? {} : { answered: result.answered }),
  };
}

/** Why the loop ended. After 'clock_went_back' the process must exit, to be started again. */
export type FetcherEnd = 'stopped' | 'clock_went_back';

export async function runFetcher(deps: FetcherDeps): Promise<FetcherEnd> {
  const { config, transport, log, clock, signal } = deps;
  const host = config.fixture?.host ?? WEATHER_HOST;
  const table = createTableFile(config.exchangeDir);
  const rota = createRota(WEATHER_PLACES, clock.now());
  // Nothing is proved until the first self-test has passed.
  let wallProved = false;
  let lastTestPassed = false;
  let nextSelfTest = clock.elapsed();
  let nextTable = clock.elapsed();
  let latest = clock.now();

  log('started', { places: WEATHER_PLACES.length });
  if (config.fixture !== null) log('fixture_mode');

  while (!signal.aborted) {
    if (clock.now() < latest - CLOCK_BACK_MS) {
      log('clock_went_back');
      return 'clock_went_back';
    }
    latest = Math.max(latest, clock.now());

    let changed = false;
    if (clock.elapsed() >= nextSelfTest) {
      const result = await runSelfTest(deps);
      // Proved by a pass, lost by an answer; a test that proved nothing leaves it as it was.
      const wall: boolean = result.ok || (wallProved && result.answered.length === 0);
      changed = wall !== wallProved;
      wallProved = wall;
      lastTestPassed = result.ok;
      nextSelfTest = clock.elapsed() + (result.ok ? SELF_TEST_EVERY_MS : SELF_TEST_RETRY_MS);
      log('self_test', selfTestFields(result));
    }

    const place = wallProved && lastTestPassed ? rota.due(clock.now()) : null;
    if (place !== null) {
      const started = clock.elapsed();
      const fetched = await transport.get(
        host,
        weatherPath(place, config.key),
        WEATHER_ANSWER_MAX_BYTES,
      );
      const ms = Math.round(clock.elapsed() - started);
      if (!fetched.ok) {
        log('weather', { place: place.id, code: fetched.code, ms });
      } else {
        const answer = readWeatherAnswer(fetched.status, fetched.body, place, clock.now());
        const kept = answer.ok && table.set(answer.reading);
        changed = changed || kept;
        log('weather', {
          place: place.id,
          code: kept ? 'ok' : answer.ok ? 'provider_answer' : answer.code,
          ms,
          bytes: fetched.body.length,
        });
      }
    }

    if (changed || clock.elapsed() >= nextTable) {
      nextTable = clock.elapsed() + TABLE_EVERY_MS;
      try {
        await table.write(clock.now(), wallProved ? 'ok' : 'failed');
      } catch {
        log('table_not_written');
      }
    }
    await clock.wait(TICK_MS, signal);
  }
  log('stopped', { places: table.size() });
  return 'stopped';
}
