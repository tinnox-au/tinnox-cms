// The image release's shape (.github/workflows/player-image.yml; infra/player-image/README.md
// section 12.1): a tag's image is built only after the CI guard passed and the tests on the image's
// Node passed on the tagged commit (CMS-294). What the guard decides is in deploy-guard.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bareExpression, listOf, mapOf, needsOf, parseWorkflowYaml } from './workflow-yaml.ts';

const workflow = mapOf(
  parseWorkflowYaml(readFileSync('.github/workflows/player-image.yml', 'utf8')),
);
const jobs = mapOf(workflow['jobs']);
const guard = mapOf(jobs['ci-guard']);
const supervisor = mapOf(jobs['supervisor-on-image-node']);
const build = mapOf(jobs['build-release']);
const release = mapOf(jobs['release']);

const ON_IMAGE_TAG =
  "github.event_name == 'push' && startsWith(github.ref, 'refs/tags/player-image-v')";

describe('the workflow that releases device images', () => {
  it('[S14.1] builds in the image release environment only after the guard and the image Node tests pass', () => {
    expect([...needsOf(build)].sort()).toEqual(['ci-guard', 'supervisor-on-image-node']);
    // With no always(), failure() or cancelled() in it, GitHub skips a job whose needed job failed
    // or was skipped.
    expect(bareExpression(build['if'])).toBe(ON_IMAGE_TAG);
    expect(build['environment']).toBe('player-image-release');
    expect(build).not.toHaveProperty('continue-on-error');
  });

  it('[S14.1] publishes a draft only after the guarded build for that image tag', () => {
    expect(needsOf(release)).toEqual(['build-release']);
    expect(bareExpression(release['if'])).toBe(ON_IMAGE_TAG);
  });

  it('[S14.1] runs the image tag guard first on every release tag and lets it fail the run', () => {
    expect(needsOf(guard)).toEqual([]);
    expect(bareExpression(guard['if'])).toBe(ON_IMAGE_TAG);
    expect(guard).not.toHaveProperty('continue-on-error');
    const steps = listOf(guard['steps']).map(mapOf);
    for (const step of steps) {
      expect(step).not.toHaveProperty('if');
      expect(step).not.toHaveProperty('continue-on-error');
    }
    expect(steps.at(-1)?.['run']).toBe('node scripts/deploy-guard.ts --image-tag');
  });

  it('[S14.1] gives the image guard only read access and no release environment', () => {
    const deploy = mapOf(parseWorkflowYaml(readFileSync('.github/workflows/deploy.yml', 'utf8')));
    const deployGuard = mapOf(mapOf(deploy['jobs'])['ci-guard']);
    expect(guard['permissions']).toEqual({ contents: 'read', actions: 'read' });
    expect(guard['permissions']).toEqual(deployGuard['permissions']);
    expect(guard).not.toHaveProperty('environment');
  });

  it('[S14.1] runs the supervisor tests on the image’s Node for every image tag and lets them fail the run', () => {
    expect(listOf(mapOf(mapOf(workflow['on'])['push'])['tags'])).toEqual(['player-image-v*']);
    expect(supervisor).not.toHaveProperty('if');
    expect(needsOf(supervisor)).toEqual([]);
    expect(supervisor).not.toHaveProperty('continue-on-error');
    const steps = listOf(supervisor['steps']).map(mapOf);
    for (const step of steps) {
      expect(step).not.toHaveProperty('if');
      expect(step).not.toHaveProperty('continue-on-error');
    }
    expect(steps.map((step) => step['run'])).toContain(
      'npx vitest run --project unit --project process apps/player-supervisor scripts/player-release packages/player-state',
    );
  });

  it('[S14.1] runs the deeper search of the updater’s decisions in that job, within its own time limit', () => {
    // The launcher goes into the image and cannot be changed on a device (CMS-301).
    const searches = listOf(supervisor['steps'])
      .map(mapOf)
      .filter((step) => step['run'] === 'npm run test:updater-search');
    expect(searches).toHaveLength(1);
    const limit = Number(searches[0]?.['timeout-minutes']);
    expect(limit).toBeGreaterThan(0);
    expect(limit).toBeLessThan(Number(supervisor['timeout-minutes']));
    // The script is the whole set, not the unit tests' part of it.
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as {
      readonly scripts: Readonly<Record<string, string>>;
    };
    expect(scripts['test:updater-search']).toBe(
      'TINNOX_UPDATER_SEARCH=deep vitest run --project unit apps/player-supervisor/src/update/decision-search.test.ts',
    );
  });
});
