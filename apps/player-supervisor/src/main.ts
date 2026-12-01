/**
 * The device's player supervisor (docs/linux-player-build-plan.md, sections 2.2 and 2.3).
 *
 * A Node service on the device that listens on 127.0.0.1 only and serves, on one origin, the
 * player bundle and its own interface under /local/. This is the skeleton of step 6: the bundle,
 * the health answer and the refusals. The state file (step 7) and the media files (step 8) add
 * their routes to the list given to startSupervisorServer.
 *
 * The only reader of process.env in this workspace (ENV_READERS in eslint.config.js).
 */
import { stat } from 'node:fs/promises';
import process from 'node:process';
import { loadConfig, type SupervisorConfig } from './config.ts';
import { createLog } from './log.ts';
import { startSupervisorServer } from './server.ts';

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

  const running = await startSupervisorServer({
    host: config.host,
    port: config.port,
    bundleDir: config.bundleDir,
    log,
  });

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log('stopping', { signal });
    running.close().then(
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
