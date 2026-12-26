import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './env.ts';

// `npm run lint` runs ESLint twice, since one run over the whole repository needs more than a 6 GB
// heap. The first run takes some directories and the second the whole repository without them, so
// no file is in neither run as long as the two name the same directories.
it('npm run lint leaves no file out: the second run skips only what the first one lints', () => {
  const { scripts } = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  expect(scripts['lint']).toBe('npm run lint:portal-packages && npm run lint:rest');
  const argumentsOf = (name: string) => {
    const [, after] = (scripts[name] ?? '').split('node_modules/eslint/bin/eslint.js ');
    return after?.replace(' --max-warnings=0', '').split(' ');
  };
  const first = argumentsOf('lint:portal-packages');
  expect(first).toEqual(['apps/portal', 'packages']);
  expect(argumentsOf('lint:rest')).toEqual([
    '.',
    ...(first ?? []).flatMap((path) => ['--ignore-pattern', `"${path}/**"`]),
  ]);
  for (const name of ['lint:portal-packages', 'lint:rest']) {
    expect(scripts[name]).toMatch(/ --max-warnings=0$/);
  }
});
