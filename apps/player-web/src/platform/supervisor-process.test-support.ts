// A real supervisor for the device adapters' tests: the process of apps/player-supervisor, started
// as the device starts it (its configuration in the environment, stopped by SIGTERM), on a port
// that was free a moment before, with a data directory of its own. The player may not import the
// supervisor (it is an app), so it is started by its path, as a separate process.
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../../../player-supervisor/src/main.ts', import.meta.url));

const handedOut = new Set<number>();

/**
 * A port nothing listens on right now, chosen as freePort of apps/player-supervisor's
 * launcher.test-support.ts does (CMS-42): below the ephemeral ranges (Linux from 32768, macOS
 * from 49152), so no `listen(0)` or outgoing connection takes it before the supervisor binds it,
 * and never twice in a process.
 */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = randomInt(20_000, 32_000);
    if (handedOut.has(port)) continue;
    handedOut.add(port);
    const probe = createServer();
    const free = await new Promise<boolean>((resolve) => {
      probe.once('error', () => resolve(false));
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
    });
    if (free) return port;
  }
}

export interface SupervisorProcess {
  readonly port: number;
  readonly origin: string;
  /** What the supervisor has written to its journal (stdout) so far, one JSON object a line. */
  journal(): string;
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

/** `bundle`: the files the supervisor serves as the player's page, by name; one empty page without it. */
export async function makeSupervisorHome(
  bundle: Readonly<Record<string, string | Buffer>> = { 'index.html': '<!doctype html>' },
): Promise<SupervisorHome> {
  const dir = await mkdtemp(join(tmpdir(), 'player-device-'));
  const dataDir = join(dir, 'data');
  const bundleDir = join(dir, 'bundle');
  await mkdir(dataDir);
  await mkdir(bundleDir);
  for (const [name, content] of Object.entries(bundle)) {
    const path = join(bundleDir, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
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
      let buffered = '';
      await new Promise<void>((resolve, reject) => {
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
        journal: () => buffered,
        stop: async () => {
          child.kill('SIGTERM');
          await exited;
        },
      };
    },
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}
