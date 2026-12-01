/**
 * The device's player supervisor (docs/linux-player-build-plan.md, sections 2.2 and 2.3).
 *
 * A Node service on the device that listens on 127.0.0.1 only and serves, on one origin, the
 * player bundle and its own interface under /local/: the health answer and the state interface
 * over the state file (step 7). The media files (step 8) add their routes to the list given to
 * startSupervisorServer.
 *
 * The order at start matters: the supervisor listens first and opens the state directory second.
 * Only one process can hold the loopback port, so a second supervisor started by mistake stops
 * before it touches the directory, and the state file keeps its one writer.
 *
 * The only reader of process.env in this workspace (ENV_READERS in eslint.config.js).
 */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import type { StateStore } from '@tinnox/player-state';
import { loadConfig, type SupervisorConfig } from './config.ts';
import { FileStateStore, STATE_DIR_NAME } from './file-state-store.ts';
import { createLog } from './log.ts';
import { startSupervisorServer } from './server.ts';
import { stateRoutes } from './state-routes.ts';

const log = createLog((line) => process.stdout.write(line));

async function assertDirectory(path: string, variable: string): Promise<void> {
  let isDirectory: boolean;
  try {
    isDirectory = (await stat(path)).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) throw new Error(`${variable} does not name a directory`);
}

async function main(): Promise<void> {
  let config: SupervisorConfig;
  try {
    config = loadConfig(process.env);
    await assertDirectory(config.dataDir, 'TINNOX_SUPERVISOR_DATA_DIR');
    await assertDirectory(config.bundleDir, 'TINNOX_SUPERVISOR_BUNDLE_DIR');
  } catch (error) {
    // The messages name the variables and what they must be, never their values.
    log('start_refused', { reason: error instanceof Error ? error.message : 'unknown' });
    process.exitCode = 1;
    return;
  }

  // The routes get the store as a promise: it is opened only once the port is held (see the top
  // of this file), and a request that arrives before then waits for it.
  let opened: (store: FileStateStore) => void = () => undefined;
  let openFailed: (error: unknown) => void = () => undefined;
  const store = new Promise<FileStateStore>((resolve, reject) => {
    opened = resolve;
    openFailed = reject;
  });
  // A failure is handled below; this keeps a request that never came from leaving it unhandled.
  store.catch(() => undefined);
  const stateStore: Promise<StateStore> = store;

  const running = await startSupervisorServer({
    host: config.host,
    port: config.port,
    bundleDir: config.bundleDir,
    log,
    routes: stateRoutes(stateStore),
  });

  const state = await FileStateStore.open(join(config.dataDir, STATE_DIR_NAME), { log }).catch(
    async (error: unknown) => {
      openFailed(error);
      await running.close().catch(() => undefined);
      throw error;
    },
  );
  opened(state);
  log('state_opened');

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log('stopping', { signal });
    // Open requests finish first, and with them the writes they asked for.
    Promise.resolve()
      .then(() => running.close())
      .then(() => state.close())
      .then(
        () => {
          log('stopped');
        },
        (error: unknown) => {
          log('stop_failed', { error: error instanceof Error ? error.name : 'unknown' });
          process.exitCode = 1;
        },
      );
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

main().catch((error: unknown) => {
  // The system error code (EADDRINUSE, EACCES) says what to fix; a message could hold a path.
  const code =
    error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;
  log('start_failed', { error: error instanceof Error ? error.name : 'unknown', code });
  process.exitCode = 1;
});
