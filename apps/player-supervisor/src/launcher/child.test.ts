// The start of a child as the device does it (child.ts): real processes, and what the launcher
// is told when one ends on its own, is killed, or cannot be started at all. The launcher counts
// the three differently (selection.ts, Ending), so each must arrive as what it was.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StartPlan } from '../update/selection.ts';
import { spawnSupervisor, type SpawnedChild } from './child.ts';
import { loadLauncherConfig, type LauncherConfig } from './config.ts';

const RELEASE = '12-0123456789ab';
const PLAN: StartPlan = { release: RELEASE, repair: false, judge: { kind: 'none' } };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'launcher-child-'));
  for (const name of ['releases', 'update', 'player']) await mkdir(join(dir, name));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const configWith = (nodePath: string): LauncherConfig =>
  loadLauncherConfig(
    {
      TINNOX_LAUNCHER_DATA_ROOT: dir,
      TINNOX_LAUNCHER_TRUST_DIR: join(dir, 'trust'),
      TINNOX_LAUNCHER_FACTORY_DIR: join(dir, 'factory'),
      TINNOX_LAUNCHER_PRODUCT: 'player-device-linux',
      TINNOX_LAUNCHER_ENVIRONMENT: 'https://api.example.test',
    },
    nodePath,
  );

/** A release whose supervisor is this one line of JavaScript. */
async function supervisor(source: string): Promise<void> {
  const supervisorDir = join(dir, 'releases', RELEASE, 'supervisor');
  await mkdir(supervisorDir, { recursive: true });
  await writeFile(join(supervisorDir, 'main.js'), source);
  await writeFile(join(supervisorDir, 'package.json'), '{"type":"module"}\n');
}

const endOf = (child: SpawnedChild): Promise<{ code: number | null; signal: string | null }> =>
  new Promise((resolve) => child.onExit((code, signal) => resolve({ code, signal })));

describe('the start of a supervisor', () => {
  it('a supervisor that exits is told with its code', async () => {
    await supervisor('process.exit(3);');
    const child = spawnSupervisor(configWith(process.execPath), PLAN, {});
    expect(await endOf(child)).toEqual({ code: 3, signal: null });
  });

  it('a supervisor killed by a signal is told with the signal and no code', async () => {
    await supervisor("process.kill(process.pid, 'SIGKILL'); setInterval(() => undefined, 1000);");
    const child = spawnSupervisor(configWith(process.execPath), PLAN, {});
    expect(await endOf(child)).toEqual({ code: null, signal: 'SIGKILL' });
  });

  it('a process that cannot be started never throws: it ends at once with no code and no signal', async () => {
    await supervisor('process.exit(0);');
    const child = spawnSupervisor(configWith(join(dir, 'no-node-here')), PLAN, {});
    expect(await endOf(child)).toEqual({ code: null, signal: null });
    // A signal to it is nothing, and a listener that comes late is still told.
    expect(() => child.kill('SIGTERM')).not.toThrow();
    expect(await endOf(child)).toEqual({ code: null, signal: null });
  });

  it('a release with no supervisor entry is a process that exits with a code, not a failed start', async () => {
    // Node starts and finds no file: that is the release's own doing.
    const child = spawnSupervisor(configWith(process.execPath), PLAN, {});
    const end = await endOf(child);
    expect(end.signal).toBeNull();
    expect(end.code).not.toBe(0);
    expect(end.code).not.toBeNull();
  });
});
