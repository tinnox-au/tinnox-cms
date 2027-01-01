// Check direct setup-node steps only. This misses actions/cache and setup-node inside
// composite actions or reusable workflows. It also counts npm ci in a subfolder or
// with continue-on-error as an install.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import { listOf, mapOf, parseWorkflowYaml } from './workflow-yaml.ts';

function checkWorkflow(text: string) {
  const workflow = mapOf(parseWorkflowYaml(text));
  let setupCount = 0;
  const unsafeJobs: string[] = [];
  for (const [name, job] of Object.entries(mapOf(workflow['jobs']))) {
    const steps = listOf(mapOf(job)['steps']).map(mapOf);
    const setups = steps.filter(
      (step) => typeof step['uses'] === 'string' && step['uses'].startsWith('actions/setup-node@'),
    );
    setupCount += setups.length;
    const installs = steps.some(
      (step) =>
        step['if'] === undefined &&
        typeof step['run'] === 'string' &&
        /^npm ci\b/m.test(step['run']),
    );
    if (installs) continue;

    // An explicit cache input takes precedence over package-manager-cache.
    const caches = setups.some((step) => {
      const inputs = mapOf(step['with']);
      return inputs['cache'] !== undefined || inputs['package-manager-cache'] !== 'false';
    });
    if (caches) unsafeJobs.push(name);
  }
  return { setupCount, unsafeJobs };
}

it('disables setup-node caching in every job without an unconditional npm ci', () => {
  const dir = join(repoRoot, '.github', 'workflows');
  let setupCount = 0;
  const failures: string[] = [];
  for (const file of readdirSync(dir)) {
    if (!/\.ya?ml$/.test(file)) continue;
    const result = checkWorkflow(readFileSync(join(dir, file), 'utf8'));
    setupCount += result.setupCount;
    for (const job of result.unsafeJobs) failures.push(`${file} ${job}`);
  }
  expect(setupCount).toBeGreaterThan(0);
  expect(
    failures,
    'Add an unconditional npm ci step or remove cache and set package-manager-cache: false on setup-node.',
  ).toEqual([]);
});
