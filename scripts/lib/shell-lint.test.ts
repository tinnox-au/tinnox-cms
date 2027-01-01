import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { CI_WORKFLOW } from './ci-workflow-check.ts';
import { repoRoot } from './env.ts';
import { workflowRunSteps } from './playwright-configs.ts';
import { checkedScripts, stageShellScripts } from './shell-lint.ts';
import { parseWorkflowYaml } from './workflow-yaml.ts';

it('checks every tracked .sh file outside the image tree and only the device app builder inside it', () => {
  const destination = mkdtempSync(join(tmpdir(), 'shell-list-'));
  try {
    const staged = stageShellScripts(repoRoot, destination);
    const tracked = execFileSync('git', ['ls-files', '-z', '--', 'infra/*.sh', 'scripts/*.sh'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).split('\0');
    expect(staged).toEqual(
      expect.arrayContaining([
        'infra/deploy/release.sh',
        'infra/aws/bootstrap.sh',
        'infra/aws/provision.sh',
        'scripts/image-check.sh',
      ]),
    );
    expect(staged).toEqual(
      expect.arrayContaining(
        tracked.filter((path) => path && !path.startsWith('infra/player-image/')),
      ),
    );
    expect(staged.filter((path) => path.startsWith('infra/player-image/'))).toEqual([
      'infra/player-image/build-device-app.sh',
    ]);
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
});

it('refuses a file-wide ShellCheck disable before staging the script', () => {
  const root = mkdtempSync(join(tmpdir(), 'shell-disable-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    mkdirSync(join(root, 'scripts'));
    const path = 'scripts/image-check.sh';
    const script = readFileSync(join(repoRoot, path), 'utf8');
    writeFileSync(join(root, path), script.replace('\n', '\n# shellcheck disable=all\n'));
    expect(() => stageShellScripts(root, join(root, 'staged'))).toThrow(
      /scripts\/image-check\.sh.*file-wide/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function runWithFinding() {
  const bin = mkdtempSync(join(tmpdir(), 'shell-command-'));
  try {
    writeFileSync(
      join(bin, 'docker'),
      `#!/bin/sh
printf '%s\\n' "$@" > "$TMPDIR/args"
echo '<checkstyle><file name="scripts/image-check.sh"><error source="ShellCheck.SC2086"/></file></checkstyle>'
exit 1
`,
      { mode: 0o755 },
    );
    const result = spawnSync('npm', ['run', 'check:shell'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: { PATH: `${bin}:${process.env.PATH ?? ''}`, TMPDIR: bin },
    });
    if (result.error) throw result.error;
    const args = readFileSync(join(bin, 'args'), 'utf8').trimEnd().split('\n');
    return { args, status: result.status, stderr: result.stderr };
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
}

it('runs ShellCheck as the caller so it can read the private staging directory on Linux', () => {
  const { args } = runWithFinding();
  expect(args).toContain('--user');
  expect(args[args.indexOf('--user') + 1]).toBe(`${process.getuid?.()}:${process.getgid?.()}`);
});

it('reports the ShellCheck finding and exits unsuccessfully', () => {
  const { status, stderr } = runWithFinding();
  expect(stderr).toContain('SC2086');
  expect(status).toBe(1);
});

it('stages tracked and new shell files, including extensionless hooks and the device app builder', () => {
  const root = mkdtempSync(join(tmpdir(), 'shell-lint-'));
  const destination = join(root, 'staged');
  function write(path: string, text: string) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  try {
    execFileSync('git', ['init', '-q', root]);
    write('scripts/with spaces.sh', 'echo "$@"\n');
    execFileSync('git', ['-C', root, 'add', 'scripts/with spaces.sh']);
    write('infra/a/hook', '#!/bin/sh -e\n');
    write('scripts/task', '#!/usr/bin/env bash\n');
    write('infra/player-image/build-device-app.sh', '#!/bin/bash\n');
    write('infra/player-image/recipe/hook', '#!/bin/sh\n');
    write('scripts/provider.mjs', '#!/usr/bin/env node\n// sh: example\n');
    write('scripts/other', '#!/usr/bin/fish\n');
    write('outside.sh', '#!/bin/bash\n');
    write('.gitignore', 'ignored.sh\n');
    write('scripts/ignored.sh', '#!/bin/bash\n');
    write('infra/.generated/local.sh', '#!/bin/sh\n');
    symlinkSync('../outside.sh', join(root, 'infra/link.sh'));
    // A checkout can replace a tracked directory with a link into local settings.
    write('infra/linked/tool.sh', '#!/bin/sh\n');
    execFileSync('git', ['-C', root, 'add', 'infra/linked/tool.sh']);
    rmSync(join(root, 'infra/linked'), { recursive: true });
    write('local/tool.sh', '#!/bin/sh\n');
    symlinkSync('../local', join(root, 'infra/linked'));

    expect(stageShellScripts(root, destination).sort()).toEqual([
      'infra/a/hook',
      'infra/player-image/build-device-app.sh',
      'scripts/task',
      'scripts/with spaces.sh',
    ]);
    expect(readFileSync(join(destination, 'scripts/with spaces.sh'), 'utf8')).toBe('echo "$@"\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const paths = ['scripts/a-b.sh', 'infra/hook'];
const script = "<file name='scripts/a&#45;b.sh' >\n</file>";
const hook = "<file name='infra/hook' >\n</file>";
const report = (...files: string[]) =>
  `<checkstyle version='4.3'>\n${files.join('\n')}\n</checkstyle>\n`;

it('requires a complete ShellCheck report naming every selected script', () => {
  expect(checkedScripts(paths, 0, report(script, hook))).toBe(true);
  expect(checkedScripts([], 0, report())).toBe(false);
  expect(checkedScripts(paths, 0, report(script, script))).toBe(false);
  expect(checkedScripts(paths, 0, report(script, hook, script))).toBe(false);
  expect(checkedScripts(paths, 0, report(script, hook.replace('hook', 'other')))).toBe(false);
  expect(checkedScripts(paths, 0, report(script, hook).replace('</checkstyle>', ''))).toBe(false);
});

it('fails on a finding, Docker error or interrupted scan even with a complete report', () => {
  for (const status of [1, 125, null])
    expect(checkedScripts(paths, status, report(script, hook))).toBe(false);
});

it('runs both shell checks in the required quality job on every pull request', () => {
  const workflow = parseWorkflowYaml(readFileSync(join(repoRoot, CI_WORKFLOW), 'utf8'));
  const commands = workflowRunSteps(CI_WORKFLOW, workflow)
    .filter(
      (step) =>
        step.where.includes(' job quality-checks,') && step.gate === null && step.cwd === '',
    )
    .map((step) => step.command);
  expect(commands).toEqual(
    expect.arrayContaining(['npm run check:workflows', 'npm run check:shell']),
  );
});
