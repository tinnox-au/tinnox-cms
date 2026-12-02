// The watchdog's restart commands (restart-command.ts). The tests run Node itself with a short
// script, never a command that restarts anything.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commandAction, RestartFailure } from './restart-command.ts';

const NODE = process.execPath;
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'supervisor-restart-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const failure = async (run: Promise<void>): Promise<RestartFailure> => {
  try {
    await run;
  } catch (error) {
    if (error instanceof RestartFailure) return error;
    throw error;
  }
  throw new Error('the command did not fail');
};

describe('a restart command', () => {
  it('runs its argv as given, with no shell and an empty environment', async () => {
    const out = join(dir, 'argv.json');
    const script =
      'require("node:fs").writeFileSync(process.argv[1], JSON.stringify({ args: process.argv.slice(2), env: Object.keys(process.env) }))';
    // Words a shell would act on are passed through as they are.
    const action = commandAction([NODE, '-e', script, out, '$(touch pwned)', '; reboot', '*']);
    await action();
    const seen = JSON.parse(await readFile(out, 'utf8')) as { args: string[]; env: string[] };
    expect(seen.args).toEqual(['$(touch pwned)', '; reboot', '*']);
    expect(seen.env.filter((name) => !name.startsWith('__CF'))).toEqual([]);
  });

  it('says how it failed: an exit code, a program that is not there, a signal', async () => {
    expect(await failure(commandAction([NODE, '-e', 'process.exit(3)'])())).toMatchObject({
      reason: 'exit',
      code: 3,
    });
    expect(await failure(commandAction([join(dir, 'missing')])())).toMatchObject({
      reason: 'spawn',
      code: 'ENOENT',
    });
    expect(
      await failure(commandAction([NODE, '-e', 'process.kill(process.pid, "SIGTERM")'])()),
    ).toMatchObject({ reason: 'signal', code: 'SIGTERM' });
  });

  it('kills a command that writes more than 64 KiB, and says so', async () => {
    const chatty = 'process.stdout.write("x".repeat(200000)); setInterval(() => {}, 1000)';
    expect(await failure(commandAction([NODE, '-e', chatty], 10_000)())).toMatchObject({
      reason: 'output',
      code: null,
    });
  });

  it('kills a command that hangs after its timeout, and refuses a second ask while one runs', async () => {
    const action = commandAction([NODE, '-e', 'setInterval(() => {}, 1000)'], 300);
    const first = action();
    expect(await failure(action())).toMatchObject({ reason: 'busy', code: null });
    expect(await failure(first)).toMatchObject({ reason: 'timeout' });
    // Free again once the first has ended.
    expect(await failure(action())).toMatchObject({ reason: 'timeout' });
  });
});
