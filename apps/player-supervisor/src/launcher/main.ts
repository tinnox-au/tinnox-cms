/**
 * The launcher (docs/linux-player-update-design.md, sections 2, 6, 7.2 and 11): the small fixed
 * program in the device image that the supervisor's systemd unit starts. It chooses the release
 * to run, starts that release's supervisor as its child, watches it, and is the only writer of
 * the selection and the marks. It can never be fixed without a visit, so it stays small: it
 * imports only `node:` modules, the frozen files of src/update/ (the release format and the
 * selection) and its own files (eslint.config.js holds that).
 *
 * The configuration is the image's environment (config.ts). This file reads it, wires the real
 * clock, child and health check into launcher.ts, and turns SIGTERM and SIGINT into a stop.
 *
 * A reader of process.env (ENV_READERS in eslint.config.js).
 */
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import {
  readRoots,
  rootsIncludeDevelopment,
  ROOTS_FILE,
  ROOTS_MAX_BYTES,
} from '../update/keyset.ts';
import { readBoundedFile } from '../update/release.ts';
import { probeHealth, spawnSupervisor } from './child.ts';
import {
  limitsOf,
  loadLauncherConfig,
  LauncherConfigError,
  type LauncherConfig,
} from './config.ts';
import { Launcher } from './launcher.ts';
import { createLog, type Log } from './log.ts';

const log = createLog((line) => process.stdout.write(line));

/** Exits once what was written to stdout has gone: a pipe may still hold the last lines. */
const exit = (code: number): void => {
  process.exitCode = code;
  process.stdout.write('', () => process.exit(code));
};

/**
 * The test limits apply only when the image's roots include a development root. The pilot's
 * images do, so there the unit alone decides; an image with hardware roots keeps the design's
 * limits whatever its unit says (config.ts).
 */
async function chooseLimits(config: LauncherConfig, write: Log) {
  if (config.testLimits === null) return limitsOf(null);
  const file = await readBoundedFile(join(config.trustDir, ROOTS_FILE), ROOTS_MAX_BYTES);
  const roots = file.ok ? readRoots(file.bytes) : null;
  if (roots !== null && roots.ok && rootsIncludeDevelopment(roots.roots)) {
    write('test_limits_in_force');
    return limitsOf(config.testLimits);
  }
  write('test_limits_ignored', { reason: 'no_development_root' });
  return limitsOf(null);
}

let launcher: Launcher | null = null;
let asked: string | null = null;

async function main(): Promise<void> {
  // The handlers come first: a signal before the launcher exists is remembered and acted on.
  const onSignal = (signal: string) => {
    if (launcher !== null) launcher.stop(signal);
    else asked ??= signal;
  };
  process.on('SIGTERM', () => onSignal('SIGTERM'));
  process.on('SIGINT', () => onSignal('SIGINT'));

  let config: LauncherConfig;
  try {
    config = loadLauncherConfig(process.env, process.execPath);
  } catch (error) {
    // The message names the variable and what it must be, never its value.
    log('start_refused', {
      reason: error instanceof LauncherConfigError ? error.message : 'unknown',
    });
    exit(1);
    return;
  }
  for (const name of config.notPassed) log('setting_not_passed', { name });
  const { limits, timing, testLimits } = await chooseLimits(config, log);
  log('launcher_started');

  const started = new Launcher({
    config,
    limits,
    timing,
    testLimits,
    log,
    clock: {
      now: () => performance.now(),
      after: (ms, run) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
    },
    spawn: (plan, env) => spawnSupervisor(config, plan, env),
    probe: () => probeHealth(config.port, timing.healthTimeoutMs),
    exit,
  });
  launcher = started;
  started.start();
  if (asked !== null) started.stop(asked);
}

main().catch((error: unknown) => {
  log('start_failed', { error: error instanceof Error ? error.name : 'unknown' });
  exit(1);
});
