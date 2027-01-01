// The command of the migration runner (scripts/migrate.ts), where no database is needed. That
// --check leads to the check, and what the check sees, is in
// packages/db/test/migrate.integration.test.ts.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './env.ts';

const COMMAND = ['--import', 'tsx', join(repoRoot, 'scripts', 'migrate.ts')];

it('refuses an argument it does not know before it connects, so a mistyped --check never runs the migrations', () => {
  const run = spawnSync(process.execPath, [...COMMAND, '--chek'], {
    cwd: repoRoot,
    encoding: 'utf8',
    // A port nothing listens on: reaching it would end with 1 and another sentence.
    env: {
      PATH: process.env['PATH'],
      DATABASE_MIGRATOR_URL: 'postgres://tinnox_migrator@127.0.0.1:1/never_connected',
    },
  });
  expect(run.status).toBe(64);
  expect(run.stderr).toBe('unknown argument --chek: this command takes --check and --test only\n');
});

it('ends the check after 120 seconds on a database that takes the connection and never answers', async () => {
  const silent = createServer(() => undefined).listen(0, '127.0.0.1');
  await once(silent, 'listening');
  // A hundred times faster: the command's own timer, not one of this test.
  const faster =
    'data:text/javascript,const t=setTimeout;globalThis.setTimeout=(f,ms,...a)=>t(f,ms/100,...a)';
  const child = spawn(process.execPath, ['--import', faster, ...COMMAND, '--check'], {
    cwd: repoRoot,
    env: {
      PATH: process.env['PATH'],
      DATABASE_MIGRATOR_URL: `postgres://tinnox_migrator@127.0.0.1:${String((silent.address() as AddressInfo).port)}/silent`,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
    // Ends a command that has no limit; its status is then null.
    timeout: 15_000,
    killSignal: 'SIGKILL',
  });
  let said = '';
  child.stderr.setEncoding('utf8').on('data', (text: string) => (said += text));
  const [status] = (await once(child, 'close')) as [number | null];
  silent.close();
  expect({ status, said }).toEqual({
    status: 1,
    said: 'the check had no answer from the database within 120 seconds\n',
  });
}, 20_000);

// CI's shipped-image job is the one place where the real release image gets --check.
it.each([
  ['names two files and applies none', 'check', 0],
  ['applies them and says so', 'run', 1],
  ['names two files and has applied them', 'both', 1],
] as const)('the shipped-image check, when --check %s, ends with %s: %i', (_, does, status) => {
  const script = readFileSync(join(repoRoot, 'scripts', 'image-check.sh'), 'utf8');
  const steps = /^run_migrator\(\) \{[\s\S]*?(?=^step 'seed)/m.exec(script)?.[0];
  const work = mkdtempSync(join(tmpdir(), 'image-check-'));
  try {
    const run = spawnSync(
      'bash',
      [
        '-c',
        `set -Eeuo pipefail
fail() { echo "FAILED: $1"; exit 1; }
docker() {
  local apply=yes say=run
  if [[ $* == *' --check' ]]; then
    [ "$DOES" != check ] || apply=no
    [ "$DOES" = run ] || say=check
  fi
  local left='0001_a.sql, 0002_b.sql'
  [ ! -e "$work/done" ] || left=''
  [ $apply = no ] || : >"$work/done"
  if [ $say = check ]; then echo "Check only, nothing was changed: 0 migrations already applied, 2 pending: $left."
  elif [ -n "$left" ]; then echo "Applied 2 migration(s): $left"
  else echo 'Database is up to date (2 migrations already applied).'; fi
}
${steps ?? 'exit 99'}`,
      ],
      {
        encoding: 'utf8',
        env: { PATH: process.env['PATH'], work, RELEASE_IMAGE: 'release', DOES: does },
      },
    );
    expect(run.status, run.stdout + run.stderr).toBe(status);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
