// infra/aws/provision.sh with stand-ins for aws and docker: which database host it goes to. The
// container run itself needs AWS, and is not tested here.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';

const bin = mkdtempSync(join(tmpdir(), 'provision-shell-'));
afterAll(() => {
  rmSync(bin, { recursive: true });
});
const command = (name: string, text: string): void => {
  writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${text}\n`);
  chmodSync(join(bin, name), 0o755);
};
command(
  'aws',
  `case "$*" in
  *get-parameter*) echo 'postgresql://invented:p%40ss@restored.example:5432/cms?sslmode=verify-full' ;;
  *) echo stack.example ;;
esac`,
);
command('session-manager-plugin', 'exit 0');
// The image is built after every check of the hosts: a run that gets here was let through.
command('docker', 'echo BUILD-REACHED >&2; exit 7');

const provision = (...argv: string[]): { status: number | null; stderr: string } =>
  spawnSync('bash', [join(repoRoot, 'infra/aws/provision.sh'), 'invented', ...argv], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env['PATH'] ?? ''}` },
  });

describe('provision.sh --restored-host (docs/customer-deletion-design.md section 9)', () => {
  it('refuses a host that the migrator’s connection string does not name', () => {
    for (const [tool, host] of [
      ['org-delete', 'other.example'],
      ['org-delete', 'restored.example.evil'],
      ['org-delete', 'invented'],
      ['licence-end', 'other.example'],
    ] as const) {
      const { status, stderr } = provision(tool, '--restored-host', host, 'plan');
      expect(status).toBe(1);
      expect(stderr).toContain('names another host than --restored-host');
      // The connection string stays out of the message.
      expect(stderr).not.toMatch(/p%40ss|postgresql/);
      expect(stderr).not.toContain('BUILD-REACHED');
    }
  });

  it('goes on with the host it names, and without the option as every other tool does', () => {
    for (const argv of [
      ['org-delete', '--restored-host', 'restored.example', 'plan'],
      // An old licence or offer on the copy is ended there first, with the ordinary commands.
      ['licence-end', '--restored-host', 'restored.example', '--org', 'invented'],
      ['licence-offer-withdraw', '--restored-host', 'restored.example', '--org', 'invented'],
      ['org-delete', 'plan'],
      ['org-feature', '--help'],
    ]) {
      expect(provision(...argv).stderr).toContain('BUILD-REACHED');
    }
  });

  it('shows its usage for no host, or one that is no host name', () => {
    for (const argv of [[], ['a b'], ['-x'], ['$(id)']]) {
      expect(provision('org-delete', '--restored-host', ...argv).status).toBe(64);
    }
  });
});
