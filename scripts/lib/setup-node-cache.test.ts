// Check direct setup-node steps only. This misses actions/cache and setup-node inside
// composite actions or reusable workflows. It also counts npm ci in a subfolder or
// with continue-on-error as an install, and one that an earlier line of its script may skip.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import { bareExpression, listOf, mapOf, parseWorkflowYaml } from './workflow-yaml.ts';

function checkWorkflow(text: string, releaseEvent?: 'push' | 'workflow_dispatch') {
  const workflow = mapOf(parseWorkflowYaml(text));
  let setupCount = 0;
  const unsafeJobs: string[] = [];
  for (const [name, job] of Object.entries(mapOf(workflow['jobs']))) {
    // Only an explicit exclusion of the release event (the image dry run) takes a job
    // off the release path. A new job is checked even if it has its own condition.
    if (
      releaseEvent &&
      bareExpression(mapOf(job)['if']) === `github.event_name != '${releaseEvent}'`
    )
      continue;
    const steps = listOf(mapOf(job)['steps']).map(mapOf);
    const setups = steps.filter(
      (step) =>
        typeof step['uses'] === 'string' &&
        step['uses'].toLowerCase().startsWith('actions/setup-node@'),
    );
    setupCount += setups.length;
    const installs = steps.some(
      (step) =>
        step['if'] === undefined &&
        typeof step['run'] === 'string' &&
        /^npm ci\b/m.test(step['run']),
    );
    if (installs && !releaseEvent) continue;

    // An explicit cache input takes precedence over package-manager-cache.
    const caches = setups.some((step) => {
      const inputs = mapOf(step['with']);
      return inputs['cache'] !== undefined || inputs['package-manager-cache'] !== 'false';
    });
    if (caches) unsafeJobs.push(name);
  }
  return { setupCount, unsafeJobs };
}

const SETUP = '      - uses: actions/setup-node@0000 # v7';
const job = (...steps: string[]) =>
  checkWorkflow(['jobs:', '  job:', '    steps:', SETUP, ...steps, ''].join('\n')).unsafeJobs;
const OFF = '          package-manager-cache: false';
const CACHE_NPM = '          cache: npm';
const WITH = '        with:';

it.each([
  ['neither an install nor the switch', []],
  ['the switch, but cache: npm, which wins over it', [WITH, CACHE_NPM, OFF]],
  ['cache: npm and no install', [WITH, CACHE_NPM]],
  ['the switch set to true', [WITH, OFF.replace('false', 'true')]],
  ['the switch on only one of two setup steps', [WITH, OFF, SETUP]],
  ['the action in capitals', [WITH, OFF, SETUP.replace('setup-node', 'Setup-Node')]],
  ['an install that may be skipped', ['      - if: github.ref_name', '        run: npm ci']],
  ['an install that is only printed', ['      - run: echo npm ci']],
])('names a job with %s', (_what, steps) => {
  expect(job(...steps)).toEqual(['job']);
});

it.each([
  ['the switch and no install', [WITH, OFF]],
  ['an install and the cache by itself', ['      - run: npm ci --ignore-scripts --no-audit']],
  ['an install and cache: npm', [WITH, CACHE_NPM, '      - run: npm ci']],
  ['an install and the switch, as the release jobs', [WITH, OFF, '      - run: npm ci']],
  [
    'an install on a later line',
    ['      - run: |', '          node --version', '          npm ci'],
  ],
])('accepts a job with %s', (_what, steps) => {
  expect(job(...steps)).toEqual([]);
});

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

it.each([
  ['deploy.yml', 'workflow_dispatch'],
  ['player-release.yml', 'workflow_dispatch'],
  ['player-image.yml', 'push'],
] as const)(
  '[S14.1] %s disables the automatic package cache and sets no explicit cache on every release job, even with npm ci',
  (file, event) => {
    const text = readFileSync(join(repoRoot, '.github', 'workflows', file), 'utf8');
    const { setupCount, unsafeJobs } = checkWorkflow(text, event);
    expect(setupCount).toBeGreaterThan(0);
    expect(
      unsafeJobs,
      'Remove cache and set package-manager-cache: false on every release setup-node step.',
    ).toEqual([]);
  },
);
