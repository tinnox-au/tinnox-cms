// D14's conditions on .github/workflows/e2e.yml, which step 37 needs before the End-to-end job
// becomes a required check on main, held so that a later edit cannot quietly break them
// (scripts/check-docs.ts runs these rules in the quality job):
//   - the workflow runs on every pull request, with no filter on the trigger: a required check
//     that a filter keeps from starting leaves the pull request waiting for ever;
//   - the pull-request job has one fixed name, the check name the ruleset will require, no `if:`
//     (a skipped job reports as passed), no matrix (GitHub adds the matrix values to the name),
//     no `needs` and no `continue-on-error`;
//   - it runs step 3's results gate unless the run was cancelled, and keeps the report always,
//     neither under `continue-on-error`;
//   - a nightly job on `schedule` runs three copies of that same job, so one night gives three
//     samples of flakiness towards the 20 green nightly runs step 37 counts, and one failing copy
//     does not cancel the others (`fail-fast: false`);
//   - `workflow_dispatch` stays, and the workflow uses no secret: every credential is generated
//     per run by `npm run setup`, and a pull request from a fork gets none.
// GitHub's own behaviour (how a skipped or filtered required check reports, how a matrix job is
// named) is unverified pending runtime (D14); these rules keep the workflow away from both.
import {
  type Yaml,
  type YamlMap,
  isMap,
  listOf,
  mapOf,
  mayFailQuietly,
  parseWorkflowYaml,
} from './workflow-yaml.ts';

export const E2E_WORKFLOW = '.github/workflows/e2e.yml';
/** The job id and the check name of the pull-request job, which step 37's ruleset requires. */
export const PR_JOB = 'e2e';
export const PR_CHECK_NAME = 'End-to-end';
export const NIGHTLY_JOB = 'e2e-nightly';
const NIGHTLY_COPIES = ['1', '2', '3'];
const NIGHTLY_IF = "github.event_name == 'schedule'";
// The keys in which the nightly job may differ from the pull-request job.
const NIGHTLY_OWN = new Set(['name', 'if', 'strategy']);

function bareExpression(value: Yaml | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const inner = /^\$\{\{([\s\S]*)\}\}$/.exec(value.trim())?.[1] ?? value;
  return inner.trim().replace(/\s+/g, ' ');
}

function sameTree(a: Yaml | undefined, b: Yaml | undefined): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Findings for .github/workflows/e2e.yml, each "path: message" with what to do instead.
 * @param text the workflow, or undefined when the file is missing
 */
export function checkE2eWorkflow(text: string | undefined): string[] {
  const at = (message: string): string => `${E2E_WORKFLOW}: ${message}`;
  if (text === undefined) {
    return [
      at(
        'is missing: the browser suite runs from it on every pull request and nightly on main, and step 37 makes its End-to-end job a required check (D14, adoption plan step 36). Restore it.',
      ),
    ];
  }
  let workflow: YamlMap;
  try {
    workflow = mapOf(parseWorkflowYaml(text));
  } catch (error) {
    return [at(error instanceof Error ? error.message : String(error))];
  }
  const findings: string[] = [];

  const on = workflow['on'];
  const triggers: YamlMap = isMap(on)
    ? on
    : Object.fromEntries(
        (typeof on === 'string' ? [on] : listOf(on))
          .filter((name) => typeof name === 'string')
          .map((name) => [name, null]),
      );
  if (!('pull_request' in triggers)) {
    findings.push(
      at(
        'does not run on pull_request: the End-to-end job must report on every pull request, or the required check of step 37 leaves each one waiting (D14). Add `pull_request:` with no filter.',
      ),
    );
  } else if (Object.keys(mapOf(triggers['pull_request'])).length > 0) {
    findings.push(
      at(
        `its pull_request trigger has a filter (${Object.keys(mapOf(triggers['pull_request'])).join(', ')}): a pull request the filter leaves out never gets the End-to-end check, and a required check that never reports leaves it waiting for ever (D14). Remove the filter; a change that needs no browser run still gets one.`,
      ),
    );
  }
  const crons = listOf(triggers['schedule']).filter(
    (entry) => typeof mapOf(entry)['cron'] === 'string',
  );
  if (crons.length === 0) {
    findings.push(
      at(
        "has no `schedule` trigger with a cron: the nightly three-copy run on main is what step 37's readiness count reads (`gh run list --workflow e2e.yml --event schedule`, D14). Add `schedule: - cron: ...`.",
      ),
    );
  }
  if (!('workflow_dispatch' in triggers)) {
    findings.push(
      at(
        'has no `workflow_dispatch` trigger: keep it, so the suite can be run by hand on any branch (D14).',
      ),
    );
  }
  if (/\$\{\{[^}]*\bsecrets\b/.test(text) || 'pull_request_target' in triggers) {
    findings.push(
      at(
        'uses a secret or the pull_request_target trigger: the browser suite needs none, because `npm run setup` generates every credential per run, and a pull request from a fork must not reach one (D14). Remove it.',
      ),
    );
  }

  const jobs = mapOf(workflow['jobs']);
  const prJob = jobs[PR_JOB];
  if (!isMap(prJob)) {
    findings.push(
      at(
        `has no job "${PR_JOB}": it is the pull-request job, named "${PR_CHECK_NAME}", that step 37 makes a required check (D14). Restore it, or change PR_JOB in scripts/lib/e2e-workflow-check.ts with the ruleset.`,
      ),
    );
    return findings;
  }
  const pr = (message: string): string => at(`job ${PR_JOB}: ${message}`);
  if (prJob['name'] !== PR_CHECK_NAME) {
    findings.push(
      pr(
        `its name must be exactly "${PR_CHECK_NAME}", with no expression: it is the check name the ruleset on main will require (step 37), and a check under another name never reports, so every pull request waits (D14). To rename it on purpose, change PR_CHECK_NAME in scripts/lib/e2e-workflow-check.ts and the ruleset together.`,
      ),
    );
  }
  if (prJob['if'] !== undefined) {
    findings.push(
      pr(
        'has `if:`: a required check whose job is skipped reports as passed without running the suite (D14). Remove it; the nightly job carries the schedule condition.',
      ),
    );
  }
  if (prJob['strategy'] !== undefined) {
    findings.push(
      pr(
        `has a strategy (matrix): GitHub adds the matrix values to a matrix job's check name, so "${PR_CHECK_NAME}" would never report (D14). Keep it one plain job; copies belong in job ${NIGHTLY_JOB}.`,
      ),
    );
  }
  if (prJob['needs'] !== undefined || prJob['continue-on-error'] !== undefined) {
    findings.push(
      pr(
        'has `needs` or `continue-on-error`: the first skips the check when another job fails or is skipped, the second lets a red suite pass (D14). Remove it.',
      ),
    );
  }
  const steps = listOf(prJob['steps']).map(mapOf);
  const gate = steps.find((step) => step['run'] === 'npm run check:test-results');
  // A gate or upload with `continue-on-error` runs but fails nothing, so a skipped test or a lost
  // report would leave the check green.
  if (
    gate === undefined ||
    bareExpression(gate['if']) !== '!cancelled()' ||
    mayFailQuietly(gate['continue-on-error'])
  ) {
    findings.push(
      pr(
        'needs a step `run: npm run check:test-results` with `if: ${{ !cancelled() }}` and no `continue-on-error`: Playwright exits 0 with a test skipped at run time or a spec file missing, and the gate must read the report after a failed suite too and fail the job (U-15, adoption plan step 3).',
      ),
    );
  }
  const upload = steps.find(
    (step) =>
      typeof step['uses'] === 'string' && step['uses'].startsWith('actions/upload-artifact@'),
  );
  if (
    upload === undefined ||
    bareExpression(upload['if']) !== 'always()' ||
    mayFailQuietly(upload['continue-on-error'])
  ) {
    findings.push(
      pr(
        'needs a step that uploads the result file with actions/upload-artifact, `if: ${{ always() }}` and no `continue-on-error`, so a failed or cut-off run keeps its report and a lost one fails the job (adoption plan step 3).',
      ),
    );
  }

  const nightlyJob = jobs[NIGHTLY_JOB];
  if (!isMap(nightlyJob)) {
    findings.push(
      at(
        `has no job "${NIGHTLY_JOB}": the three-copy nightly run is what step 37's readiness count reads (D14). Restore it.`,
      ),
    );
    return findings;
  }
  const nightly = (message: string): string => at(`job ${NIGHTLY_JOB}: ${message}`);
  if (bareExpression(nightlyJob['if']) !== NIGHTLY_IF) {
    findings.push(
      nightly(
        `must have \`if: \${{ ${NIGHTLY_IF} }}\`: its copies are the nightly samples on main, and on a pull request the "${PR_CHECK_NAME}" job runs alone (D14).`,
      ),
    );
  }
  const strategy = mapOf(nightlyJob['strategy']);
  const matrix = mapOf(strategy['matrix']);
  if (
    !sameTree(Object.keys(matrix), ['copy']) ||
    !sameTree(matrix['copy'], NIGHTLY_COPIES) ||
    strategy['fail-fast'] !== 'false'
  ) {
    findings.push(
      nightly(
        'must run three copies with `strategy: { fail-fast: false, matrix: { copy: [1, 2, 3] } }`: one night gives three samples of the same commit, and a failing copy must not cancel the other two (D14).',
      ),
    );
  }
  const differs = [...new Set([...Object.keys(prJob), ...Object.keys(nightlyJob)])]
    .filter((key) => !NIGHTLY_OWN.has(key) && !sameTree(prJob[key], nightlyJob[key]))
    .sort();
  if (differs.length > 0) {
    findings.push(
      nightly(
        `differs from job ${PR_JOB} in ${differs.join(', ')}: the nightly copies must sample the job the ruleset will require, so the two may differ only in name, if and strategy (D14). Make the change in both jobs.`,
      ),
    );
  }
  return findings;
}
