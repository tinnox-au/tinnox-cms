import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createVitest } from 'vitest/node';
import { repoRoot } from './env.ts';
import { TEST_FILE } from './test-inventory.ts';
import { globPattern, projectOf } from './vitest-projects.ts';

// The last test builds a Vitest instance from vitest.config.ts, a cold start that a busy CI
// runner can stretch towards the unit project's 5 s default (GAP-1).
describe('the files each Vitest project runs (step 46)', { timeout: 30_000 }, () => {
  it('reads the glob forms the lists use', () => {
    expect(globPattern('scripts/**/*.test.ts').test('scripts/lib/a.test.ts')).toBe(true);
    expect(globPattern('scripts/**/*.test.ts').test('scripts/a.test.ts')).toBe(true);
    expect(globPattern('apps/*/src/**/*.test.ts').test('apps/api/src/a/b.test.ts')).toBe(true);
    expect(globPattern('apps/*/src/**/*.test.ts').test('apps/api/x/src/a.test.ts')).toBe(false);
    expect(globPattern('**/*.integration.test.ts').test('a.integration.test.ts')).toBe(true);
    expect(globPattern('**/node_modules/**').test('apps/x/node_modules/a/b.test.ts')).toBe(true);
    expect(globPattern('a.test.ts').test('aXtest.ts')).toBe(false);
  });

  it('knows the project of a test file, and that a browser spec has none', () => {
    expect(projectOf('tests/integration/cross-org.test.ts')).toBe('integration');
    expect(projectOf('packages/db/test/rls.integration.test.ts')).toBe('integration');
    expect(projectOf('apps/api/test/commit-outcome.integration.test.ts')).toBe('integration');
    expect(projectOf('apps/portal/src/ui/Banner.test.tsx')).toBe('component');
    expect(projectOf('apps/player-web/src/platform/cache-assets.contract.browser.test.ts')).toBe(
      'component',
    );
    expect(projectOf('apps/portal/src/api/client.test.ts')).toBe('unit');
    expect(projectOf('packages/db/test/tx.test.ts')).toBe('unit');
    expect(projectOf('scripts/lib/audit-row-scan.test.ts')).toBe('unit');
    expect(projectOf('apps/player-supervisor/src/state-file.kill.test.ts')).toBe('process');
    expect(projectOf('apps/player-supervisor/src/update/trial.process.test.ts')).toBe('process');
    expect(projectOf('apps/player-supervisor/src/state-file.fault.test.ts')).toBe('unit');
    expect(projectOf('tests/e2e/01-journey.spec.ts')).toBeUndefined();
    expect(projectOf('apps/api/src/app.ts')).toBeUndefined();
  });

  it('gives no project to a test file placed where none looks (review of step 46)', () => {
    expect(projectOf('scripts/lib/a.test.mjs')).toBeUndefined();
    expect(projectOf('packages/db/a.test.ts')).toBeUndefined();
    expect(projectOf('packages/db/src/a.integration.test.ts')).toBeUndefined();
    expect(projectOf('apps/api/test/a.test.ts')).toBeUndefined();
    expect(projectOf('apps/portal/src/node_modules/a.test.ts')).toBeUndefined();
  });

  it('agrees with Vitest itself on every test file of the repository', async () => {
    // Tracked files and new files that are not ignored, as check:controls lists them.
    const files = spawnSync(
      'git',
      ['-C', repoRoot, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      { encoding: 'utf8' },
    )
      .stdout.split('\0')
      .filter((path) => TEST_FILE.test(path) && existsSync(join(repoRoot, path)));
    const vitest = await createVitest('test', {
      watch: false,
      root: repoRoot,
      config: join(repoRoot, 'vitest.config.ts'),
    });
    try {
      const differ = files.flatMap((path) => {
        const runs = vitest.projects
          .filter((project) => project.matchesTestGlob(join(repoRoot, path)))
          // A browser project is named with its instance: "component (chromium)".
          .map((project) => project.name.replace(/ \(.*\)$/, ''));
        const ours = projectOf(path);
        return runs.length === (ours === undefined ? 0 : 1) &&
          (ours === undefined || runs[0] === ours)
          ? []
          : [
              `${path}: Vitest runs it in ${runs.join(', ') || 'no project'}, projectOf says ${ours ?? 'none'}`,
            ];
      });
      expect(files.length).toBeGreaterThan(100);
      expect(differ).toEqual([]);
    } finally {
      await vitest.close();
    }
  });
});
