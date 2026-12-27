/**
 * The data fetcher's entry point (fetcher.ts is the data fetcher).
 *
 *   node main.ts              the data fetcher
 *   node main.ts --self-test  only the self-test: prints its result and exits 0 when the network
 *                             box is proved, 1 when not. infra/deploy/release.sh runs it inside
 *                             the container after a start.
 *
 * Settings: config.ts. This process has no database access, no secret of the API's, and takes
 * nothing from the API.
 */
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { ConfigError, readSettings, type Config } from './config.ts';
import { runFetcher, runSelfTest, type Clock } from './fetcher.ts';
import { createLog } from './log.ts';
import { gatewayOf } from './self-test.ts';
import { createTransport } from './transport.ts';

const log = createLog((line) => process.stdout.write(line), Date.now);

const clock: Clock = {
  now: Date.now,
  elapsed: () => performance.now(),
  wait: (ms, signal) => sleep(ms, undefined, { signal }).catch(() => undefined),
};

async function main(): Promise<void> {
  let config: Config;
  try {
    config = readSettings(process.env, (path) => readFileSync(path, 'utf8'));
  } catch (error) {
    // A ConfigError is this program's own sentence: it names a setting and shows no value.
    process.stderr.write(
      `${error instanceof ConfigError ? error.message : 'the settings could not be read'}\n`,
    );
    process.exit(2);
  }
  const transport = createTransport(config.fixture === null ? {} : { fixture: config.fixture });
  const gateway = gatewayOf(networkInterfaces());

  if (process.argv.includes('--self-test')) {
    const result = await runSelfTest({ config, transport, gateway });
    log('self_test', result.ok ? { code: 'ok' } : { code: 'failed', failed: result.failed });
    process.exit(result.ok ? 0 : 1);
  }

  const stopping = new AbortController();
  process.on('SIGTERM', () => stopping.abort());
  process.on('SIGINT', () => stopping.abort());
  const end = await runFetcher({ config, transport, log, clock, gateway, signal: stopping.signal });
  if (end !== 'stopped') process.exit(1);
}

// No message, here or below: an error's own text may carry a host name or an address.
const crashed = (): never => {
  log('crashed');
  process.exit(1);
};
process.on('uncaughtException', crashed);
process.on('unhandledRejection', crashed);
void main().catch(crashed);
