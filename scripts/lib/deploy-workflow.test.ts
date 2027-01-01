// The shape of Deploy (.github/workflows/deploy.yml), which releases to an environment and never
// runs for a pull request, so no run shows a mistake in it before a release does (CMS-325).
// What the guard decides is in deploy-guard.test.ts; what the sweep asks, in release-sweep.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bareExpression, listOf, mapOf, needsOf, parseWorkflowYaml } from './workflow-yaml.ts';

const workflow = mapOf(parseWorkflowYaml(readFileSync('.github/workflows/deploy.yml', 'utf8')));
const jobs = mapOf(workflow['jobs']);
const release = mapOf(jobs['release']);
/** The jobs the release waits for, each with the command that decides it. */
const GATES = {
  'ci-guard': 'node scripts/deploy-guard.ts',
  'release-sweep': 'npm run test:release-sweep',
} as const;
const stepsOf = (job: string) => listOf(mapOf(jobs[job])['steps']).map(mapOf);

describe('the workflow that releases to an environment', () => {
  it('releases only after the CI guard and the sweep of the release script, and has no other job', () => {
    expect(Object.keys(jobs).sort()).toEqual([...Object.keys(GATES), 'release'].sort());
    expect([...needsOf(release)].sort()).toEqual(Object.keys(GATES).sort());
  });

  it('runs each of the two first, and lets it fail the run', () => {
    for (const [name, command] of Object.entries(GATES)) {
      const job = mapOf(jobs[name]);
      expect(needsOf(job), name).toEqual([]);
      for (const step of stepsOf(name)) expect(step, name).not.toHaveProperty('if');
      expect(stepsOf(name).at(-1)?.['run'], name).toBe(command);
    }
  });

  it('sweeps every command of the script, not the part the unit tests take', () => {
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as {
      readonly scripts: Readonly<Record<string, string>>;
    };
    expect(scripts['test:release-sweep']).toBe(
      'TINNOX_RELEASE_SWEEP=full vitest run --project unit scripts/lib/release-sweep.test.ts',
    );
  });

  it('lets no job or step fail quietly', () => {
    for (const name of Object.keys(jobs)) {
      expect(mapOf(jobs[name]), name).not.toHaveProperty('continue-on-error');
      for (const step of stepsOf(name)) expect(step, name).not.toHaveProperty('continue-on-error');
    }
  });

  it('is started by hand only, and every job runs on main only', () => {
    expect(workflow['on']).toEqual({ workflow_dispatch: null });
    // With no always(), failure() or cancelled() in it, GitHub skips a job whose needed job failed
    // or was skipped.
    for (const name of Object.keys(jobs)) {
      expect(bareExpression(mapOf(jobs[name])['if']), name).toBe("github.ref == 'refs/heads/main'");
    }
  });

  it('checks out the commit it was started on, in every job', () => {
    for (const name of Object.keys(jobs)) {
      const checkouts = stepsOf(name).filter(
        ({ uses }) => typeof uses === 'string' && uses.startsWith('actions/checkout@'),
      );
      expect(checkouts, name).toHaveLength(1);
      expect(mapOf(checkouts[0]?.['with']), name).not.toHaveProperty('ref');
      expect(mapOf(checkouts[0]?.['with']), name).not.toHaveProperty('repository');
    }
  });

  it('gives the environment test, and the right to sign in to AWS, to the release job alone', () => {
    expect(workflow['permissions']).toEqual({});
    expect(release['environment']).toBe('test');
    expect(mapOf(release['env'])['ENVIRONMENT']).toBe('test');
    expect(release['permissions']).toEqual({ contents: 'read', 'id-token': 'write' });
    expect(mapOf(jobs['ci-guard'])['permissions']).toEqual({ contents: 'read', actions: 'read' });
    expect(mapOf(jobs['release-sweep'])['permissions']).toEqual({ contents: 'read' });
    for (const name of Object.keys(GATES)) {
      expect(mapOf(jobs[name]), name).not.toHaveProperty('environment');
    }
  });

  it('runs one release at a time and never cancels one that is under way', () => {
    expect(workflow['concurrency']).toEqual({
      group: 'deploy-test',
      'cancel-in-progress': 'false',
    });
  });
});
