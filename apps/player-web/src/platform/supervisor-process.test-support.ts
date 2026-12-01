// A real supervisor for the device adapters' tests: the process of apps/player-supervisor, started
// as the device starts it (its configuration in the environment, stopped by SIGTERM), on a port
// that was free a moment before, with a data directory of its own. The player may not import the
// supervisor (it is an app), so it is started by its path, as a separate process.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../../../player-supervisor/src/main.ts', import.meta.url));

/** A port nothing listens on right now. */
export async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const address = probe.address();
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  if (typeof address !== 'object' || address === null) throw new Error('no port');
  return address.port;
}

export interface SupervisorProcess {
  readonly port: number;
  readonly origin: string;
  /** Stops it with SIGTERM and waits until it has exited. */
  stop(): Promise<void>;
}

/** One data directory, and the supervisor processes started on it, one at a time. */
export interface SupervisorHome {
  readonly dataDir: string;
  /** Starts a supervisor and waits until it has opened the state and the media directories. */
  start(port?: number): Promise<SupervisorProcess>;
  /** Removes the directory; every process started on it must have stopped. */
  remove(): Promise<void>;
}

export async function makeSupervisorHome(): Promise<SupervisorHome> {
  const dir = await mkdtemp(join(tmpdir(), 'player-device-'));
  const dataDir = join(dir, 'data');
  const bundleDir = join(dir, 'bundle');
  await mkdir(dataDir);
  await mkdir(bundleDir);
  await writeFile(join(bundleDir, 'index.html'), '<!doctype html>');
  return {
    dataDir,
    start: async (chosen) => {
      const port = chosen ?? (await freePort());
      const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', MAIN], {
        // Only what the supervisor reads.
        env: {
          PATH: process.env['PATH'] ?? '',
          TINNOX_SUPERVISOR_PORT: String(port),
          TINNOX_SUPERVISOR_DATA_DIR: dataDir,
          TINNOX_SUPERVISOR_BUNDLE_DIR: bundleDir,
        },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
      await new Promise<void>((resolve, reject) => {
        let buffered = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => {
          buffered += chunk;
          if (buffered.includes('"event":"media_opened"')) resolve();
        });
        void exited.then((code) => {
          reject(new Error(`the supervisor exited with ${String(code)}: ${buffered}`));
        });
      });
      return {
        port,
        origin: `http://127.0.0.1:${port}`,
        stop: async () => {
          child.kill('SIGTERM');
          await exited;
        },
      };
    },
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}
