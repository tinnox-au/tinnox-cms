// The routing of /review-change (scripts/lib/review-change.ts, SAST plan step 11): which local
// checks, AGENTS.md sections and judgements a set of changed paths calls for.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import { workflowRunSteps } from './playwright-configs.ts';
import { LINT_FILE_LIMIT, RULES, formatPlan, planReview, shellRules } from './review-change.ts';
import { projectOf } from './vitest-projects.ts';
import { parseWorkflowYaml } from './workflow-yaml.ts';

describe('the review plan of a change (CMS-151)', () => {
  it('sends a migration to check:migrations, the migration and database sections, and its lock question', () => {
    const plan = planReview(['db/migrations/0031_add_thing.sql', 'db/upgrade-tests.json']);
    expect(plan.checks).toContain('npm run check:migrations');
    expect(plan.sections).toEqual(
      expect.arrayContaining(['4. Migration history', '6. Skills for each kind of round']),
    );
    expect(plan.judgements.some((j) => j.includes('ACCESS EXCLUSIVE'))).toBe(true);
    expect(plan.unmatched).toEqual([]);
  });

  it('sends portal code to the component tests, the frontend section and its form question', () => {
    const plan = planReview(['apps/portal/src/pages/Screens.tsx']);
    expect(plan.checks).toContain('npm run test:component');
    expect(plan.sections).toContain('5. Frontend');
    expect(plan.judgements.some((j) => j.includes('role-dependent sentence'))).toBe(true);
  });

  it('sends API code to the tenant and audit sections and names what only CI runs', () => {
    const plan = planReview(['apps/api/src/routes/media.ts']);
    expect(plan.sections).toEqual(
      expect.arrayContaining([
        '2. Tenant isolation',
        '3. Audit record in the same transaction as the change',
      ]),
    );
    expect(plan.ciOnly.some((c) => c.includes('tests/integration/cross-org.test.ts'))).toBe(true);
    expect(plan.judgements.some((j) => j.includes('A new 403'))).toBe(true);
  });

  it('asks whether a changed check, baseline or register now holds less', () => {
    const plan = planReview(['docs/security/sast-baseline.json', 'eslint.config.js']);
    expect(plan.judgements.some((j) => j.includes('fix the code, not the check'))).toBe(true);
    expect(plan.checks).toContain('npm run check:controls');
  });

  it('warns that STATUS.md changes only through the status CLI', () => {
    const plan = planReview(['STATUS.md']);
    expect(plan.checks).toContain('npm run check:board');
    expect(plan.warnings.some((w) => w.includes('status CLI'))).toBe(true);
  });

  it('runs format:check and applies the preamble whatever changed, and lists files no rule names', () => {
    const plan = planReview(['some/unknown/file.bin']);
    expect(plan.checks).toEqual(['npm run format:check']);
    expect(plan.sections).toEqual(['Code Review Rules']);
    expect(plan.unmatched).toEqual(['some/unknown/file.bin']);
  });

  it('names each check once, however many rules call for it', () => {
    const plan = planReview(['docs/security/controls.json', 'docs/security/threat-model.md']);
    expect(plan.checks.filter((c) => c === 'npm run check:controls')).toHaveLength(1);
    expect(plan.checks.filter((c) => c === 'npm run check:docs')).toHaveLength(1);
  });

  it('lints the changed code files themselves, and the whole repository past the limit', () => {
    const few = planReview(['scripts/lib/a.ts', 'scripts/lib/b.ts']);
    expect(few.checks).toContain('npx eslint --max-warnings=0 scripts/lib/a.ts scripts/lib/b.ts');
    const many = planReview(
      Array.from({ length: LINT_FILE_LIMIT + 1 }, (_, i) => `scripts/lib/f${i}.ts`),
    );
    expect(many.checks).toContain('npm run lint');
    expect(many.checks.some((c) => c.startsWith('npx eslint'))).toBe(false);
  });

  it('keeps a deleted file in the sections but out of the commands that take files', () => {
    const plan = planReview(['packages/db/src/old.ts'], { exists: () => false });
    expect(plan.sections).toContain('2. Tenant isolation');
    expect(plan.checks.some((c) => c.includes('packages/db/src/old.ts'))).toBe(false);
  });

  it('prints every part of the plan', () => {
    const text = formatPlan(planReview(['STATUS.md', 'x.bin']), 'origin/main');
    for (const heading of [
      'Checks to run here',
      'AGENTS.md sections to apply',
      'Warnings',
      'Files no rule names',
    ]) {
      expect(text).toContain(heading);
    }
  });
});

describe('device, shell and safeguard changes (CMS-326)', () => {
  it.each([
    'apps/player-supervisor/src/fetcher/relay.ts',
    'scripts/player-release/main.ts',
    'packages/player-state/src/records.ts',
    'infra/player-image/recipe/config/tinnox-field.yaml',
    '.github/workflows/player-image.yml',
  ])('runs the device suites for %s and asks what reaches an old device', (path) => {
    const plan = planReview([path]);
    expect(plan.checks).toContain(
      'npx vitest run --project unit --project process apps/player-supervisor scripts/player-release packages/player-state',
    );
    expect(plan.checks).toContain(
      'npx vitest run --project unit scripts/lib/player-image-workflow.test.ts',
    );
    expect(plan.checks).not.toContain('npm run test:updater-search');
    expect(plan.ciOnly.join(' ')).toContain('player-image.yml');
    const questions = plan.judgements.join(' ');
    expect(questions).toContain('frozen file');
    expect(questions).toContain('new device image');
    expect(questions).toContain('old version');
  });

  it.each(['update/selection.ts', 'launcher/launcher.ts'])(
    'asks for the deeper updater search when %s changes',
    (file) => {
      const plan = planReview([`apps/player-supervisor/src/${file}`]);
      expect(plan.checks).toContain('npm run test:updater-search');
    },
  );

  it('asks which protocol decision a frozen pin records and whether every old device is reflashed', () => {
    const plan = planReview(['apps/player-supervisor/src/launcher/frozen.test.ts']);
    const questions = plan.judgements.join(' ');
    expect(questions).toMatch(/decision.*LAUNCHER_PROTOCOL.*FETCHER_PROTOCOL/);
    expect(questions).toContain('every device with the old image');
    expect(questions).toContain('reflashed');
  });

  it.each(['wire-pins/example-v1.json', 'wire-pins.test.ts'])(
    'asks which wire version %s records and how released players will read it',
    (file) => {
      const plan = planReview([`packages/contracts/src/${file}`]);
      const questions = plan.judgements.join(' ');
      expect(questions).toMatch(/decision.*wire version/);
      expect(questions).toContain('released player');
      expect(questions).toContain('reflashed');
    },
  );

  it.each([
    'check.sh',
    'scripts/image-check.sh',
    'infra/deploy/entrypoint',
    'infra/player-image/recipe/hooks/postbuild60-check-pi5',
    'infra/player-image/recipe/layer/tinnox-base.d/hooks/late/preimage90-check-cmdline',
    'infra/player-image/recipe/layer/tinnox-setup.d/customize.overlay/usr/libexec/tinnox/device-setup',
    'infra/player-image/recipe/layer/tinnox-hardening.d/customize.overlay/usr/share/initramfs-tools/scripts/init-bottom/tinnox-machine-id',
  ])(
    'asks if a failed command can pass a guard in %s and falls back to ShellCheck by hand without the script',
    (path) => {
      const plan = planReview([path]);
      expect(plan.judgements.join(' ')).toContain(
        'guard pass when the command that feeds it fails',
      );
      const fallback = planReview([path], {}, shellRules({}));
      expect(fallback.checks).not.toContain('npm run check:shell');
      expect(fallback.warnings.join(' ')).toMatch(/ShellCheck by hand.*CI has no check:shell step/);
    },
  );

  const withShell = shellRules({ 'check:shell': 'tsx scripts/check-shell.ts' });

  it.each([
    'infra/deploy/release.sh',
    'scripts/image-check.sh',
    'infra/player-image/build-device-app.sh',
  ])('uses check:shell without a manual warning for %s when the script exists', (path) => {
    const plan = planReview([path], {}, withShell);
    expect(plan.checks).toContain('npm run check:shell');
    expect(plan.warnings).toEqual([]);
  });

  it.each(['infra/player-image/ci.sh', 'infra/player-image/recipe/hooks/postbuild60-check-pi5'])(
    'keeps ShellCheck by hand for %s even when check:shell exists',
    (path) => {
      const plan = planReview([path], {}, withShell);
      expect(plan.checks).toContain('npm run check:shell');
      expect(plan.warnings.join(' ')).toMatch(
        /ShellCheck by hand.*CMS-164.*infra\/player-image except build-device-app\.sh/,
      );
      expect(plan.warnings.join(' ')).not.toContain('CI has no check:shell step');
    },
  );

  it('includes check:shell in the repository rules exactly when package.json provides it', () => {
    const { scripts } = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    const plan = planReview(['infra/deploy/release.sh']);
    expect(plan.checks.includes('npm run check:shell')).toBe(Object.hasOwn(scripts, 'check:shell'));
  });

  it('names ShellCheck for the shell helpers installed in libexec and leaves the Python helpers out', () => {
    const recipe = 'infra/player-image/recipe';
    const helpers = readdirSync(join(repoRoot, recipe), {
      recursive: true,
      encoding: 'utf8',
    }).filter((path) => /\/libexec\/tinnox\/[^/.]+$/.test(path));
    expect(helpers.length).toBeGreaterThan(0);
    for (const helper of helpers) {
      const path = `${recipe}/${helper}`;
      const shell = /^#!.*\b(ba)?sh\b/.test(readFileSync(join(repoRoot, path), 'utf8'));
      expect(
        planReview([path]).warnings.some((w) => w.includes('ShellCheck')),
        path,
      ).toBe(shell);
    }
  });

  it.each([
    ['infra/deploy/release.sh', 'scripts/lib/release-cleanup.test.ts'],
    ['infra/deploy/release.sh', 'scripts/lib/release-switches.test.ts'],
    ['infra/deploy/release.sh', 'scripts/lib/release-data-fetcher.test.ts'],
    ['scripts/image-check.sh', 'scripts/lib/release-cleanup.test.ts'],
    ['infra/aws/provision.sh', 'scripts/lib/provision-shell.test.ts'],
    ['infra/aws/bootstrap.sh', 'apps/wayfinding-web/src/build-checks.test.ts'],
    ['infra/deploy/data-fetcher/install.sh', 'apps/data-fetcher/src/deploy-files.test.ts'],
  ])('routes %s to its own unit test in %s', (script, test) => {
    const plan = planReview([script]);
    expect(plan.checks).toContain(`npx vitest run --project unit ${test}`);
    expect(plan.warnings.join(' ')).toMatch(/by hand.*npm test/);
  });

  it.each([
    ['scripts/backup-restore-check.sh', 'tests/integration/backup-restore-check.test.ts'],
    ['infra/postgres/init/01-roles.sh', 'packages/db/test/catalogue.integration.test.ts'],
    ['infra/player-image/recipe/hooks/postbuild50-check-contents', 'test-guards.sh'],
    ['infra/player-image/build-device-app.sh', 'scripts/player-release/build.test.ts'],
  ])('names the service or image test CI runs for %s', (script, test) => {
    expect(planReview([script]).ciOnly.join(' ')).toContain(test);
  });

  it.each([
    'apps/api/src/example.test.ts',
    'apps/portal/src/example.test.tsx',
    'tests/e2e/example.spec.ts',
    'eslint.config.js',
    'scripts/eslint-rules/no-query-off-transaction.ts',
    'scripts/lib/deploy-guard.ts',
    'scripts/lib/player-image-workflow.test.ts',
    'scripts/lib/ci-workflow-check.ts',
    'apps/player-supervisor/src/launcher/frozen.test.ts',
    'apps/player-supervisor/src/update/state-level-pins/writes-1-reads-1/notes.txt',
    'infra/player-image/recipe/layer/tinnox-supervisor.d/node.pin',
    'infra/player-image/recipe/policy/content-exceptions.list',
    'packages/contracts/src/wire-pins/example-v1.json',
    'docs/security/mutations.json',
    'tests/a11y-allowlist.json',
    'tests/skip-allowlist.json',
    'tests/test-counts.json',
    '.claude/settings.json',
  ])('asks what %s held before and what it holds now', (path) => {
    const questions = planReview([path]).judgements.join(' ');
    expect(questions).toMatch(/hold before.*hold now/);
    expect(questions).toContain('now hold less');
  });

  it('asks what can pass when a test edit only removes or loosens an expectation', () => {
    const plan = planReview(['scripts/lib/review-change.test.ts']);
    expect(plan.judgements.join(' ')).toContain('only removes or loosens an expectation');
  });
});

describe('the rules stay true to the repository', () => {
  it('names only sections that are headings of AGENTS.md', () => {
    const headings = readFileSync(join(repoRoot, 'AGENTS.md'), 'utf8')
      .split('\n')
      .filter((line) => /^#{2,3} /.test(line))
      .map((line) => line.replace(/^#{2,3} /, ''));
    const named = new Set(RULES.flatMap((rule) => rule.sections ?? []));
    named.add('Code Review Rules');
    for (const section of named)
      expect(headings, `AGENTS.md has no "${section}"`).toContain(section);
  });

  it('names only npm scripts that package.json has', () => {
    const scripts = Object.keys(
      (JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { scripts: object })
        .scripts,
    );
    const commands = RULES.flatMap((rule) => rule.checks ?? []);
    for (const command of commands) {
      const script = /^npm run ([\w:-]+)/.exec(command)?.[1];
      if (script !== undefined)
        expect(scripts, `package.json has no "${script}"`).toContain(script);
    }
  });

  it('every command a rule names is a run step in a workflow', () => {
    const dir = join(repoRoot, '.github', 'workflows');
    const steps = readdirSync(dir)
      .filter((name) => /\.ya?ml$/.test(name))
      .flatMap((name) =>
        workflowRunSteps(name, parseWorkflowYaml(readFileSync(join(dir, name), 'utf8'))),
      );
    // The image tests run on a path filter. We check for a step, not that every PR runs it.
    const commands = new Set(
      steps.filter((step) => step.cwd === '').map((step) => step.command.trim()),
    );
    for (const command of [
      ...planReview([]).checks,
      ...RULES.flatMap((rule) => rule.checks ?? []),
    ]) {
      expect(commands.has(command), `No workflow step runs "${command}"`).toBe(true);
    }

    expect(commands.has('npm test')).toBe(true);
  });

  it('the files named for by-hand runs belong to the unit suite that npm test runs', () => {
    const { scripts } = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(scripts['test']).toMatch(/^vitest run --project unit( --project \w+)*$/);
    for (const file of RULES.flatMap((rule) => rule.unitTests ?? [])) {
      expect(existsSync(join(repoRoot, file)), file).toBe(true);
      expect(projectOf(file), file).toBe('unit');
    }
  });
});
