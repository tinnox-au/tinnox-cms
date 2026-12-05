// The child: the supervisor of the chosen release (docs/linux-player-update-design.md, section
// 2). Its environment, its start, and the health check that tells a hang.
//
// The child's environment holds only named settings, never the launcher's own environment: the
// supervisor's settings of the unit (SUPERVISOR_SETTINGS in config.ts) and PATH, as they are;
// and what the launcher sets for this start:
//   TINNOX_SUPERVISOR_DATA_DIR       <dataRoot>/player
//   TINNOX_SUPERVISOR_BUNDLE_DIR     <release>/bundle
//   TINNOX_RELEASE_ID                the release's directory name, or `factory`
//   TINNOX_RELEASE_SEQUENCE          its sequence, from its checked manifest (unset when unknown)
//   TINNOX_RELEASE_MANIFEST_HASH     its manifest hash (unset when unknown)
//   TINNOX_UPDATE_DIR                <dataRoot>/update: the notes, the key set, the downloads
//   TINNOX_UPDATE_RELEASES_DIR       <dataRoot>/releases: where a release is staged
//   TINNOX_UPDATE_TRUST_DIR          the image's roots and first key set
//   TINNOX_UPDATE_PRODUCT            the image's product
//   TINNOX_UPDATE_ENVIRONMENT        the device's environment
//   TINNOX_UPDATE_JUDGE              `none`, `trial` (judge yourself and write a verdict) or
//                                    `restored` (a failed trial waits on your own verdict)
//   TINNOX_UPDATE_TRIAL_RULES        `all` or `state_and_reports` (a trial only)
//   TINNOX_UPDATE_REPAIR             `1` in repair mode: do not open the state store; else `0`
//   TINNOX_UPDATE_HEALTHY_WITHIN_MS  the time rules 1 and 2 of a trial must hold within (7.1)
//   TINNOX_UPDATE_TEST_LIMITS        `1` when the launcher runs under its test limits
//                                    (config.ts), so the child may shorten its own times too;
//                                    else `0`. A device in the field always gets `0`.
// The launcher is frozen, so it hands over every fact of the image a supervisor could need,
// whether or not today's supervisor reads it.
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { join } from 'node:path';
import { SUPERVISOR_ENTRY } from '../update/release.ts';
import { FACTORY, type ManifestFacts, type StartPlan } from '../update/selection.ts';
import type { LauncherConfig } from './config.ts';

/** The loopback address the supervisor listens on; the launcher asks nothing else. */
const LOOPBACK = '127.0.0.1';
const HEALTH_PATH = '/local/health';

/** The directory a release runs from. */
export const releaseDirectory = (config: LauncherConfig, release: string): string =>
  release === FACTORY ? config.factoryDir : join(config.releasesDir, release);

/**
 * The child's whole environment for `plan`. `healthyWithinMs` is the healthy window this child
 * runs under; `testLimits` says whether the launcher's test limits are in force; `manifest` is
 * the release's checked manifest.
 */
export function childEnvironment(
  config: LauncherConfig,
  healthyWithinMs: number,
  testLimits: boolean,
  plan: StartPlan,
  manifest: ManifestFacts | null,
): Record<string, string> {
  const dir = releaseDirectory(config, plan.release);
  const env: Record<string, string> = Object.fromEntries(config.passOn);
  Object.assign(env, {
    TINNOX_SUPERVISOR_DATA_DIR: config.playerDir,
    TINNOX_SUPERVISOR_BUNDLE_DIR: join(dir, 'bundle'),
    TINNOX_RELEASE_ID: plan.release,
    TINNOX_UPDATE_DIR: config.updateDir,
    TINNOX_UPDATE_RELEASES_DIR: config.releasesDir,
    TINNOX_UPDATE_TRUST_DIR: config.trustDir,
    TINNOX_UPDATE_PRODUCT: config.product,
    TINNOX_UPDATE_ENVIRONMENT: config.environment,
    TINNOX_UPDATE_JUDGE: plan.judge.kind,
    TINNOX_UPDATE_REPAIR: plan.repair ? '1' : '0',
    TINNOX_UPDATE_HEALTHY_WITHIN_MS: String(healthyWithinMs),
    TINNOX_UPDATE_TEST_LIMITS: testLimits ? '1' : '0',
  });
  if (manifest !== null) {
    env['TINNOX_RELEASE_SEQUENCE'] = String(manifest.sequence);
    env['TINNOX_RELEASE_MANIFEST_HASH'] = manifest.manifestHash;
  }
  if (plan.judge.kind === 'trial') env['TINNOX_UPDATE_TRIAL_RULES'] = plan.judge.rules;
  return env;
}

/** A started child, as the launcher sees it. */
export interface SpawnedChild {
  kill(signal: 'SIGTERM' | 'SIGKILL'): void;
  /**
   * Called once, when the process has ended: with its exit code, or with the signal that ended
   * it, or with neither when no process could be started at all.
   */
  onExit(listener: (code: number | null, signal: string | null) => void): void;
}

/**
 * Starts `node <release>/supervisor/main.js`, its output to the launcher's own (the journal). Its
 * working directory is the player's data directory, not the release: a file it writes where it
 * runs (a core dump, a Node report) must not land in the release's tree, which would then fail
 * its check as `unlisted`. Never throws: a process that cannot be started at all (no memory, no
 * process slot, no Node at the path) ends at once with no code and no signal, which the launcher
 * counts as an end that was not the release's doing (selection.ts, Ending).
 */
export function spawnSupervisor(
  config: LauncherConfig,
  plan: StartPlan,
  env: Record<string, string>,
): SpawnedChild {
  const dir = releaseDirectory(config, plan.release);
  const listeners: ((code: number | null, signal: string | null) => void)[] = [];
  let ended: { code: number | null; signal: string | null } | null = null;
  const end = (code: number | null, signal: string | null) => {
    if (ended !== null) return;
    ended = { code, signal };
    for (const listener of listeners) listener(code, signal);
  };
  let child: ReturnType<typeof spawn> | null = null;
  try {
    child = spawn(config.nodePath, [join(dir, SUPERVISOR_ENTRY)], {
      cwd: config.playerDir,
      env,
      stdio: 'inherit',
    });
  } catch {
    queueMicrotask(() => end(null, null));
  }
  child?.once('exit', (code, signal) => end(code, signal));
  // 'error' also says that a signal could not be sent; only a process that never started (no
  // pid) has ended by it.
  child?.on('error', () => {
    if (child?.pid === undefined) end(null, null);
  });
  return {
    kill: (signal) => {
      if (ended === null) child?.kill(signal);
    },
    onExit: (listener) => {
      if (ended === null) listeners.push(listener);
      else {
        const { code, signal } = ended;
        queueMicrotask(() => listener(code, signal));
      }
    },
  };
}

/**
 * Asks the supervisor's health route once, on loopback. True when any answer came within the
 * time: an answer shows the process is alive and serving, whatever its status.
 */
export function probeHealth(port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (answered: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      req.destroy();
      resolve(answered);
    };
    const req = request(
      { host: LOOPBACK, port, path: HEALTH_PATH, method: 'GET', agent: false },
      (res) => {
        res.resume();
        finish(true);
      },
    );
    const timer = setTimeout(() => finish(false), timeoutMs);
    req.on('error', () => finish(false));
    req.end();
  });
}
