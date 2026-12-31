/** scripts/org-delete.ts itself, as staff start it: its exit codes, its login and its terminal. */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { administrator, fullOrg, snapshot, type FullOrg } from './org-delete.test-support.ts';
import { migratorUrl, repoRoot } from './support.ts';

let admin: pg.Client;
let org: FullOrg;
beforeAll(async () => {
  admin = await administrator();
  org = await fullOrg(admin, 'Command line');
});
afterAll(() => admin.end());

/** Runs the script; `typed` is the answer to its first question, null closes the terminal instead. */
function run(
  url: string,
  typed: string | null,
  ...argv: string[]
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      join(repoRoot, 'node_modules', '.bin', 'tsx'),
      ['scripts/org-delete.ts', ...argv],
      {
        cwd: repoRoot,
        env: { ...process.env, DATABASE_MIGRATOR_URL: url, ORG_DELETE_ENVIRONMENT: 'invented' },
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => (stdout += String(data)));
    child.stderr.on('data', (data) => {
      stderr += String(data);
      if (stderr.includes('Exact name') && !child.stdin.writableEnded) {
        child.stdin.end(typed ?? '');
      }
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

describe('npm run org-delete', () => {
  it('refuses every login but the migrator’s, before it asks for the name', async () => {
    const ended = await run(
      process.env['TEST_DATABASE_URL'] ?? '',
      null,
      'plan',
      '--org',
      org.orgId,
    );
    expect(ended).toMatchObject({ code: 1, stdout: '' });
    expect(ended.stderr).toMatch(/tinnox_migrator/);
    expect(ended.stderr).not.toMatch(/Exact name/);
  });

  it('says how it is used for a wrong command line, and exits 2', async () => {
    const ended = await run(migratorUrl(), null, 'plan', '--org', org.orgId, '--force');
    expect(ended.code).toBe(2);
    expect(ended.stderr).toMatch(/org-delete/);
  });

  it('asks for the name on the terminal and prints a plan that changes nothing', async () => {
    const before = await snapshot(admin, org.orgId);
    const ended = await run(migratorUrl(), `${org.name}\n`, 'plan', '--org', org.orgId);
    expect(ended.stderr).toMatch(/Exact name/);
    expect(ended.stdout).toContain('invented');
    expect(ended.stdout).toContain(new URL(migratorUrl()).hostname);
    expect(ended.code).toBe(0);
    expect(await snapshot(admin, org.orgId)).toEqual(before);
  });

  it('refuses a wrong name with the answer an unknown id gets, and stops when nobody answers', async () => {
    const wrong = await run(migratorUrl(), 'Another name\n', 'plan', '--org', org.orgId);
    const unknown = await run(
      migratorUrl(),
      'Another name\n',
      'plan',
      '--org',
      '00000000-0000-4000-8000-000000000000',
    );
    expect(wrong).toMatchObject({ code: 1, stdout: '' });
    expect(unknown).toEqual(wrong);
    const silent = await run(migratorUrl(), null, 'plan', '--org', org.orgId);
    expect(silent.code).toBe(1);
    expect(silent.stderr).toMatch(/terminal was closed/);
  });
});
