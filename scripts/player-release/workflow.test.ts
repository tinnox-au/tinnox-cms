// The signing workflow's shape (.github/workflows/player-release.yml; docs/linux-player-update-design.md
// section 16.4). The key's role trusts any job that names the deployment environment
// player-release-signing (infra/aws/release-signing.yml), and AWS cannot tell which workflow file
// asked, so what may name it is held here: one job of one workflow, started by hand only, after a
// build that has no way to take the role.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './build.ts';
import {
  isMap,
  listOf,
  mapOf,
  needsOf,
  parseWorkflowYaml,
  type Yaml,
} from '../lib/workflow-yaml.ts';

const WORKFLOWS = join(REPO_ROOT, '.github', 'workflows');
const ENVIRONMENT = 'player-release-signing';
const SIGNING = 'player-release.yml';

const read = (file: string) =>
  mapOf(parseWorkflowYaml(readFileSync(join(WORKFLOWS, file), 'utf8')));

const environmentOf = (job: Yaml | undefined): string | null => {
  const value = mapOf(job)['environment'];
  if (typeof value === 'string') return value;
  if (isMap(value) && typeof value['name'] === 'string') return value['name'];
  return null;
};

const workflowFiles = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/.test(name));

describe('the workflow that signs production releases', () => {
  it('[B19.10] only the sign job names the signing environment and no other workflow names its role', () => {
    const naming: string[] = [];
    for (const file of workflowFiles) {
      const text = readFileSync(join(WORKFLOWS, file), 'utf8');
      // By text as well: an expression could name the environment where the tree has no field.
      if (file !== SIGNING) {
        expect(text, file).not.toContain(ENVIRONMENT);
        expect(text, file).not.toContain('PLAYER_RELEASE_SIGNING_ROLE');
      }
      for (const [name, job] of Object.entries(mapOf(read(file)['jobs']))) {
        if (environmentOf(job) === ENVIRONMENT) naming.push(`${file} ${name}`);
      }
    }
    expect(naming).toEqual([`${SIGNING} sign`]);
  });

  it('[S14.1] starts by hand only, and only its sign job may ask for a token', () => {
    const workflow = read(SIGNING);
    expect(Object.keys(mapOf(workflow['on']))).toEqual(['workflow_dispatch']);
    expect(workflow['permissions']).toEqual({});
    const jobs = mapOf(workflow['jobs']);
    expect(Object.keys(jobs)).toEqual(['ci-guard', 'build', 'sign']);
    for (const [name, job] of Object.entries(jobs)) {
      const permissions = mapOf(mapOf(job)['permissions']);
      expect(permissions['id-token'] ?? null, name).toBe(name === 'sign' ? 'write' : null);
      // Nothing else is written: no contents, packages or releases.
      const writes = Object.entries(permissions).filter(([, level]) => level === 'write');
      expect(
        writes.map(([scope]) => scope),
        name,
      ).toEqual(name === 'sign' ? ['id-token'] : []);
    }
  });

  it('[S14.1] runs the main branch guard first and lets it fail the signing run', () => {
    const guard = mapOf(mapOf(read(SIGNING)['jobs'])['ci-guard']);
    expect(needsOf(guard)).toEqual([]);
    expect(guard['if']).toBe("${{ github.ref == 'refs/heads/main' }}");
    expect(guard).not.toHaveProperty('continue-on-error');
    const steps = listOf(guard['steps']).map(mapOf);
    for (const step of steps) {
      expect(step).not.toHaveProperty('if');
      expect(step).not.toHaveProperty('continue-on-error');
    }
    expect(steps.at(-1)?.['run']).toBe('node scripts/deploy-guard.ts');
  });

  it('[S14.1] signs only after the main branch guard and a successful build', () => {
    const jobs = mapOf(read(SIGNING)['jobs']);
    expect(mapOf(jobs['build'])['needs']).toBe('ci-guard');
    expect(mapOf(jobs['sign'])['needs']).toBe('build');
    for (const name of ['build', 'sign']) {
      // An always() or failure() here could bypass a failed or skipped prerequisite.
      expect(mapOf(jobs[name]), name).not.toHaveProperty('if');
      expect(mapOf(jobs[name]), name).not.toHaveProperty('continue-on-error');
    }
  });
});
