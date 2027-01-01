// The command of the migration runner (scripts/migrate.ts). What its check-only run sees is in
// packages/db/test/migrate.integration.test.ts.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './env.ts';

it('refuses an argument it does not know before it connects, so a mistyped --check never runs the migrations', () => {
  const run = spawnSync(
    process.execPath,
    ['--import', 'tsx', join(repoRoot, 'scripts', 'migrate.ts'), '--chek'],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      // A port nothing listens on: reaching it would end with 1 and another sentence.
      env: {
        PATH: process.env['PATH'],
        DATABASE_MIGRATOR_URL: 'postgres://tinnox_migrator@127.0.0.1:1/never_connected',
      },
    },
  );
  expect(run.status).toBe(64);
  expect(run.stderr).toBe('unknown argument --chek: this command takes --check and --test only\n');
});
