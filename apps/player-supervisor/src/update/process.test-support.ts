// What the process tests of the update share (trial.process.test.ts, device-update.process.test.ts):
// the real supervisor built as a release holds it, and the supervisors a launcher leaves behind
// when it is killed.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * The release builder's esbuild options (SUPERVISOR_ESBUILD_FLAGS of scripts/player-release/
 * build.ts, which an app may not import). buildSupervisor holds them equal to
 * build-device-app.sh, as the builder's own test holds its copy.
 */
export const SUPERVISOR_ESBUILD_FLAGS = [
  '--bundle',
  '--platform=node',
  '--format=esm',
  '--target=node24.23',
  '--charset=utf8',
  '--legal-comments=inline',
  '--log-level=warning',
];

/**
 * The supervisor as a release holds it: one ES module from esbuild, written to `<dir>/main.js`
 * and returned as text. Throws when the options are no longer build-device-app.sh's, or the
 * build fails.
 */
export async function buildSupervisor(dir: string): Promise<string> {
  const script = await readFile(join(REPO_ROOT, 'infra/player-image/build-device-app.sh'), 'utf8');
  if (!script.replace(/\s*\\\n\s*/g, ' ').includes(SUPERVISOR_ESBUILD_FLAGS.join(' '))) {
    throw new Error(
      'the esbuild options of process.test-support.ts are not those of build-device-app.sh',
    );
  }
  const outfile = join(dir, 'main.js');
  const run = spawnSync(
    join(REPO_ROOT, 'node_modules/.bin/esbuild'),
    ['apps/player-supervisor/src/main.ts', ...SUPERVISOR_ESBUILD_FLAGS, `--outfile=${outfile}`],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  if (run.status !== 0) throw new Error(`esbuild failed: ${run.stderr}`);
  return readFile(outfile, 'utf8');
}

/** The process ids of the supervisors running from releases under `dir`. */
export function supervisorPids(dir: string): number[] {
  const out = execFileSync('ps', ['-A', '-o', 'pid=,args='], { encoding: 'utf8' });
  return out
    .split('\n')
    .filter((line) => line.includes(`${dir}/`) && line.includes('/supervisor/main.js'))
    .map((line) => Number(line.trim().split(/\s+/)[0]));
}

/** Kills the supervisors under `dir`: SIGKILL of a launcher leaves its child running. */
export function killSupervisors(dir: string): void {
  for (const pid of supervisorPids(dir)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
}
