// infra/aws/provision.sh with stand-ins for AWS and Docker. No real session or container starts.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

// Only the /dev/tcp probes need replacing in the script itself. The fake port is
// available once the script has launched its stand-in for the forward.
const script = join(bin, 'provision.sh');
writeFileSync(
  script,
  readFileSync(join(repoRoot, 'infra/aws/provision.sh'), 'utf8').replaceAll(
    '(exec 3<>"/dev/tcp/127.0.0.1/$database_port")',
    '[ -n "$forward" ]',
  ),
);
const stubs = join(bin, 'stubs');
writeFileSync(
  stubs,
  String.raw`
setsid() { :; }
kill() { :; }
aws() {
  case "$1 $2" in
    'cloudformation describe-stacks') echo fixture ;;
    'ssm get-parameter')
      echo READ >&2
      case "$FAULT" in
        failed) return 42 ;;
        partial) echo fixture; return 42 ;;
        empty) : ;;
        missing) echo None ;;
        *) echo fixture ;;
      esac ;;
    'configure export-credentials') echo CREDENTIALS >&2; echo ':' ;;
    *) exit 45 ;;
  esac
}
docker() {
  case "$1" in
    build) echo fixture ;;
    run) echo CONTAINER >&2; [ "$DATABASE_MIGRATOR_URL" = fixture ] || return 47; return 43 ;;
    *) exit 46 ;;
  esac
}
`,
);

function runTool(fault: string) {
  return spawnSync('bash', [script, 'invented', 'org-feature', '--help'], {
    encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH ?? ''}`, TMPDIR: bin, BASH_ENV: stubs, FAULT: fault },
  });
}

it.each([
  ['fails', 'failed'],
  ['fails after printing a value', 'partial'],
  ['returns an empty value', 'empty'],
  ['returns None', 'missing'],
] as const)(
  'stops before exporting credentials or running the tool when the migrator lookup %s',
  (_, fault) => {
    const { status, stderr } = runTool(fault);
    expect(stderr).toContain('READ');
    expect(stderr).toContain('FAILED:');
    expect(stderr).not.toMatch(/CREDENTIALS|CONTAINER/);
    expect(status).toBe(1);
  },
);

it('returns the tool’s exit status after a successful migrator lookup', () => {
  const { status, stderr } = runTool('none');
  expect(stderr).toContain('CONTAINER');
  expect(status).toBe(43);
});
