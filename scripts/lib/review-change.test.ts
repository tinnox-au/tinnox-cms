// The routing of /review-change (scripts/lib/review-change.ts, SAST plan step 11): which local
// checks, AGENTS.md sections and judgements a set of changed paths calls for.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import { LINT_FILE_LIMIT, RULES, formatPlan, planReview } from './review-change.ts';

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
});
