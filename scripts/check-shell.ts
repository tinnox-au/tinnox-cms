// npm run check:shell. The same ShellCheck as check:workflows, with all default findings.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoRoot } from './lib/env.ts';
import { checkedScripts, stageShellScripts } from './lib/shell-lint.ts';
import { ACTIONLINT_IMAGE } from './lib/workflow-lint.ts';

const directory = mkdtempSync(join(tmpdir(), 'tinnox-shell-'));
try {
  const scripts = stageShellScripts(repoRoot, directory);
  if (scripts.length === 0) throw new Error('check:shell found no scripts to check.');
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--network',
      'none',
      '--read-only',
      // mkdtemp creates a private directory. The image's guest user cannot enter it on Linux.
      ...(process.getuid && process.getgid
        ? ['--user', `${process.getuid()}:${process.getgid()}`]
        : []),
      '--mount',
      `type=bind,source=${directory},target=/repo,readonly`,
      '--workdir',
      '/repo',
      '--entrypoint',
      'shellcheck',
      ACTIONLINT_IMAGE,
      '--format=checkstyle',
      ...scripts,
    ],
    { encoding: 'utf8' },
  );
  if (result.error) throw result.error;
  if (!checkedScripts(scripts, result.status, result.stdout)) {
    process.stderr.write(result.stderr);
    process.stderr.write(result.stdout);
    console.error(
      result.status === 0
        ? 'check:shell failed. ShellCheck did not report on every script.'
        : `check:shell failed. Docker or ShellCheck exited with ${result.status ?? result.signal}.`,
    );
    process.exitCode = 1;
  } else {
    console.log(`check:shell passed: ShellCheck checked ${scripts.length} scripts.`);
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
