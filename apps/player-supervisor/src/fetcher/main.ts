/**
 * The fetcher (docs/linux-player-update-design.md, section 15): the small fixed program in the
 * device image that makes the updater's requests to the network. The supervisor's unit drops every
 * packet that is not loopback again, so a supervisor asks this process over a Unix socket, and
 * this process asks only the two addresses its own unit names: the API origin and the release
 * file host (relay.ts). It reads and writes no file but its socket, verifies nothing and decides
 * nothing: the supervisor and the launcher check every byte it hands back, as before.
 *
 * Like the launcher it can never be fixed without a visit, so it stays small: it imports only
 * `node:` modules and its own files (eslint.config.js holds that), and
 * src/launcher/frozen.test.ts pins every file.
 *
 * The configuration is the image's environment (config.ts). This file reads it, makes the socket
 * (mode 0660: its own user and its group, which the supervisor's unit joins) and turns SIGTERM
 * and SIGINT into a stop.
 *
 * A reader of process.env (ENV_READERS in eslint.config.js).
 */
import { chmod, lstat, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import process from 'node:process';
import { FetcherConfigError, loadFetcherConfig, type FetcherConfig } from './config.ts';
import { createRelay, FETCHER_PROTOCOL, type RelayLog } from './relay.ts';

/** One JSON object per line on stdout, which the journal keeps: codes and numbers only. */
const log: RelayLog = (event, fields = {}) => {
  // A field of the same name cannot replace the time or the event.
  const { time: _time, event: _event, ...rest } = fields;
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), event, ...rest })}\n`);
};

/** Exits once what was written to stdout has gone: a pipe may still hold the last lines. */
const exit = (code: number): void => {
  process.exitCode = code;
  process.stdout.write('', () => process.exit(code));
};

const codeOf = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : 'unknown';

async function main(): Promise<void> {
  let config: FetcherConfig;
  try {
    config = loadFetcherConfig(process.env);
  } catch (error) {
    // The message names the variable and what it must be, never its value.
    log('start_refused', {
      reason: error instanceof FetcherConfigError ? error.message : 'unknown',
    });
    exit(1);
    return;
  }
  // A socket a killed run left behind is removed; anything else at the path is not touched.
  const left = await lstat(config.socketPath).catch(() => null);
  if (left !== null) {
    if (!left.isSocket()) {
      log('start_refused', {
        reason: 'TINNOX_FETCHER_SOCKET names something that is not a socket',
      });
      exit(1);
      return;
    }
    await unlink(config.socketPath);
  }
  // The socket is made for this user and its group, and nobody else, from its first moment.
  process.umask(0o117);
  const server = createServer(createRelay(config, log));
  server.maxConnections = 32;
  // One request on one connection: a second one sent before the first is answered is refused by
  // Node itself and never reaches the relay, whose answers each close their connection anyway.
  server.maxRequestsPerSocket = 1;
  server.on('error', (error) => {
    log('start_failed', { code: codeOf(error) });
    exit(1);
  });
  let stopping = false;
  const stop = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    log('stopping', { signal });
    server.close(() => exit(0));
    // Requests under way end here: the supervisor tries again, as after any broken connection.
    server.closeAllConnections();
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
  server.listen(config.socketPath, () => {
    chmod(config.socketPath, 0o660).then(
      () => log('fetcher_started', { protocol: FETCHER_PROTOCOL }),
      (error: unknown) => {
        log('start_failed', { code: codeOf(error) });
        exit(1);
      },
    );
  });
}

main().catch((error: unknown) => {
  log('start_failed', { code: codeOf(error) });
  exit(1);
});
