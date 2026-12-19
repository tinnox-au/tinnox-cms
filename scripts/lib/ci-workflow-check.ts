// The shape of .github/workflows/ci.yml that the ruleset on main depends on (scripts/check-docs.ts
// runs these rules in the quality job). Its required check "Lint, types, unit tests, build,
// audit" is job quality, which since 19 December 2026 sums up the parts of the quality job, the
// jobs whose id starts with "quality-", each on a runner of its own. Held here:
//   - the workflow runs on every pull request, with no filter on the trigger: a required check
//     that a filter keeps from starting leaves the pull request waiting for ever;
//   - job quality keeps its name, has no matrix (GitHub adds the matrix values to a check name)
//     and no `continue-on-error`, needs exactly the parts and runs `if: always()`, because a job
//     skipped behind a failed need reports as passed; and it has a step that runs always and
//     reads every part's result (needs.*.result);
//   - each part has no `if:`, `needs` or `continue-on-error`, so it runs on every pull request
//     and its failure reaches the summary.
// Not read: the shell of the summary's step, which an edit could make pass whatever the parts
// did; which steps a part holds (check:controls and scripts/lib/playwright-configs.ts read the
// steps that matter to them); the other jobs, which the ruleset names one by one. GitHub's own
// behaviour (a skipped required check passing, an `always()` job running after a cancellation)
// is unverified pending runtime, as for the e2e workflow (D14).
import {
  NEEDS_RESULTS,
  bareExpression,
  isMap,
  listOf,
  mapOf,
  needsOf,
  parseWorkflowYaml,
  readsEveryPart,
  type YamlMap,
} from './workflow-yaml.ts';

export const CI_WORKFLOW = '.github/workflows/ci.yml';
/** The job id and the check name the ruleset on main requires. */
export const QUALITY_JOB = 'quality';
export const QUALITY_CHECK_NAME = 'Lint, types, unit tests, build, audit';
/** The parts of the quality job: every job whose id starts with this. */
export const PART_PREFIX = 'quality-';

/**
 * Findings for .github/workflows/ci.yml, each "path: message" with what to do instead.
 * @param text the workflow, or undefined when the file is missing
 */
export function checkCiWorkflow(text: string | undefined): string[] {
  const at = (message: string): string => `${CI_WORKFLOW}: ${message}`;
  if (text === undefined) {
    return [
      at(
        'is missing: it runs the checks the ruleset on main requires on every pull request. Restore it.',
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
        'does not run on pull_request: the checks the ruleset on main requires must report on every pull request, or each one waits for them. Add `pull_request:` with no filter.',
      ),
    );
  } else if (Object.keys(mapOf(triggers['pull_request'])).length > 0) {
    findings.push(
      at(
        `its pull_request trigger has a filter (${Object.keys(mapOf(triggers['pull_request'])).join(', ')}): a pull request the filter leaves out never gets the required checks, and waits for them for ever. Remove the filter.`,
      ),
    );
  }

  const jobs = mapOf(workflow['jobs']);
  const parts = Object.keys(jobs)
    .filter((id) => id.startsWith(PART_PREFIX))
    .sort();
  for (const id of parts) {
    const job = mapOf(jobs[id]);
    if (
      job['if'] !== undefined ||
      job['needs'] !== undefined ||
      job['continue-on-error'] !== undefined
    ) {
      findings.push(
        at(
          `job ${id}: a part of the quality job has no \`if:\`, \`needs\` or \`continue-on-error\`: the first two can skip it, and job ${QUALITY_JOB} would then sum up a part that never ran, the third lets it fail without failing the check. Remove them.`,
        ),
      );
    }
  }

  const summary = jobs[QUALITY_JOB];
  if (!isMap(summary)) {
    findings.push(
      at(
        `has no job "${QUALITY_JOB}": it is named "${QUALITY_CHECK_NAME}", the check the ruleset on main requires, and it sums up the parts of the quality job. Restore it.`,
      ),
    );
    return findings;
  }
  const job = (message: string): string => at(`job ${QUALITY_JOB}: ${message}`);
  if (summary['name'] !== QUALITY_CHECK_NAME) {
    findings.push(
      job(
        `its name must be exactly "${QUALITY_CHECK_NAME}", with no expression: the ruleset on main requires a check of that name, and a check under another name never reports, so every pull request waits. Rename it in the ruleset and here together, and in REQUIRED_JOBS of scripts/lib/deploy-guard.ts.`,
      ),
    );
  }
  const needs = needsOf(summary).map(String).sort();
  if (
    parts.length === 0 ||
    JSON.stringify(needs) !== JSON.stringify(parts) ||
    bareExpression(summary['if']) !== 'always()'
  ) {
    findings.push(
      job(
        `must need every part of the quality job (the jobs whose id starts with "${PART_PREFIX}": ${parts.join(', ') || 'none'}) and nothing else, with \`if: \${{ always() }}\`: without \`always()\` a failed, cancelled or skipped part skips it, and a required check whose job is skipped reports as passed.`,
      ),
    );
  }
  if (summary['strategy'] !== undefined || summary['continue-on-error'] !== undefined) {
    findings.push(
      job(
        'has a strategy or `continue-on-error`: a matrix changes its check name, and `continue-on-error` lets a red part pass. Remove it.',
      ),
    );
  }
  if (!listOf(summary['steps']).map(mapOf).some(readsEveryPart)) {
    findings.push(
      job(
        `needs a step with \`if: \${{ always() }}\`, \`env: { PARTS: ${NEEDS_RESULTS} }\` and no \`continue-on-error\` that fails unless every part passed: the summary's own conclusion is what the ruleset reads.`,
      ),
    );
  }
  return findings;
}
