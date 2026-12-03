/**
 * The Linux device player of 18-device-player.spec.ts (docs/linux-player-build-plan.md, step 9):
 * the device build of apps/player-web, and a real supervisor process (apps/player-supervisor)
 * that serves it on DEVICE_URL and keeps its state and media in a data directory of the test's.
 * Both are started here, not by Playwright's webServer, because the spec stops and starts the
 * supervisor in the middle of its run.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { API_URL, DEVICE_URL, repoRoot, runDir, waitFor } from './stack.ts';

/** Where the device build is written (outDirFor of apps/player-web/build/shell-plugin.mjs). */
export const deviceBundleDir = join(repoRoot, 'apps', 'player-web', 'dist-device');
const supervisorLog = join(runDir, 'supervisor.log');
const DEVICE_PORT = new URL(DEVICE_URL).port;

/**
 * Builds the device player for the e2e API. A production build with only the names it needs: the
 * shell may hold the root .env (NODE_ENV=development, which would make a development build).
 */
export function buildDevicePlayer(): void {
  execFileSync('npm', ['run', 'build:device', '-w', '@tinnox/player-web'], {
    cwd: repoRoot,
    stdio: 'ignore',
    env: {
      PATH: process.env['PATH'] ?? '',
      HOME: process.env['HOME'] ?? '',
      NODE_ENV: 'production',
      // Loopback: global set-up checked API_URL (EAX-09).
      VITE_API_BASE_URL: API_URL,
    },
  });
}

export interface DeviceHealth {
  readonly status: string;
  readonly alive: { readonly state: string; readonly at: string; readonly ageMs: number } | null;
}

/** The supervisor's health answer, or null when nothing answers on DEVICE_URL. */
export async function deviceHealth(): Promise<DeviceHealth | null> {
  try {
    const response = await fetch(`${DEVICE_URL}/local/health`, {
      signal: AbortSignal.timeout(2_000),
    });
    return response.ok ? ((await response.json()) as DeviceHealth) : null;
  } catch {
    return null;
  }
}

export interface RunningSupervisor {
  /** Stops it with SIGTERM, as the device's service manager does, and waits for it to exit. */
  stop(): Promise<void>;
}

/**
 * Starts the supervisor on DEVICE_URL over `dataDir` and the device build, with its configuration
 * and PATH and nothing else of this process's environment (global set-up loaded the root .env).
 */
export async function startSupervisor(dataDir: string): Promise<RunningSupervisor> {
  if ((await deviceHealth()) !== null) {
    throw new Error(`something already answers on ${DEVICE_URL}; stop it before the E2E run`);
  }
  mkdirSync(runDir, { recursive: true });
  const out = openSync(supervisorLog, 'a');
  const child = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', 'apps/player-supervisor/src/main.ts'],
    {
      cwd: repoRoot,
      stdio: ['ignore', out, out],
      env: {
        PATH: process.env['PATH'] ?? '',
        TINNOX_SUPERVISOR_PORT: DEVICE_PORT,
        TINNOX_SUPERVISOR_DATA_DIR: dataDir,
        TINNOX_SUPERVISOR_BUNDLE_DIR: deviceBundleDir,
      },
    },
  );
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  let gone = false;
  void exited.then(() => {
    gone = true;
  });
  await waitFor(
    'the supervisor to answer',
    async () => {
      if (gone) throw new Error(`the supervisor exited at start; see ${supervisorLog}`);
      return (await deviceHealth()) !== null;
    },
    20_000,
  );
  return {
    stop: async () => {
      if (!gone) child.kill('SIGTERM');
      await exited;
    },
  };
}
