// The shape of .github/workflows/ci.yml that the ruleset on main depends on (scripts/check-docs.ts
// runs these rules in the quality job). Two of the checks it requires are jobs run in parts, each
// part on a runner of its own, under a summary job that keeps the required name: "Lint, types,
// unit tests, build, audit" is job quality, which sums up the jobs whose id starts with "quality-"
// (since 19 December 2026), and "Integration and security-boundary tests (PostgreSQL, API, media
// worker)" is job integration, which sums up the jobs whose id starts with "integration-" and
// merges their blob reports (since 20 December 2026). Held here:
//   - the workflow runs on every pull request, with no filter on the trigger: a required check
//     that a filter keeps from starting leaves the pull request waiting for ever;
//   - each summary keeps its name, has no matrix (GitHub adds the matrix values to a check name)
//     and no `continue-on-error`, needs exactly its parts and runs `if: always()`, because a job
//     skipped behind a failed need reports as passed; and it has a step that runs always and
//     reads every part's result (needs.*.result);
//   - each part has no `if:`, `needs` or `continue-on-error`, so it runs on every pull request
//     and its failure reaches the summary;
//   - job integration merges the parts' reports (`npx vitest --merge-reports`) in a step that
//     nothing but a cancellation skips and that cannot fail quietly: the merged run is where the
//     floor of tests/test-counts.json is counted over both parts, and where a missing part's
//     report fails (scripts/vitest-results-reporter.ts).
// Not read: the shell of the summaries' steps, which an edit could make pass whatever the parts
// did; which steps a part holds (check:controls and scripts/lib/playwright-configs.ts read the
// steps that matter to them, and an integration part without its blob report fails its upload);
// the other jobs, which the ruleset names one by one. GitHub's own behaviour (a skipped required
// check passing, an `always()` job running after a cancellation) is unverified pending runtime,
// as for the e2e workflow (D14).
import {
  NEEDS_RESULTS,
  bareExpression,
  isMap,
  listOf,
  mapOf,
  mayFailQuietly,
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
/** The integration tests' summary job and the check name the ruleset on main requires. */
export const INTEGRATION_JOB = 'integration';
export const INTEGRATION_CHECK_NAME =
  'Integration and security-boundary tests (PostgreSQL, API, media worker)';
/** The step of job integration that checks its parts' reports together. */
export const MERGE_REPORTS = 'npx vitest --merge-reports';

/** A required check that is a job run in parts under a summary job. */
interface PartedJob {
  /** The summary's job id. */
  readonly job: string;
  /** The summary's name: the check the ruleset on main requires. */
  readonly name: string;
  /** The parts: every job whose id starts with this. */
  readonly prefix: string;
  /** The parts, as a finding names them. */
  readonly what: string;
  /** A step the summary must run, with no `continue-on-error`, that only a cancellation skips. */
  readonly mustRun?: string;
}

const PARTED_JOBS: readonly PartedJob[] = [
  { job: QUALITY_JOB, name: QUALITY_CHECK_NAME, prefix: PART_PREFIX, what: 'the quality job' },
  {
    job: INTEGRATION_JOB,
    name: INTEGRATION_CHECK_NAME,
    prefix: 'integration-',
    what: 'the integration tests',
    mustRun: MERGE_REPORTS,
  },
];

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
  for (const parted of PARTED_JOBS) findings.push(...partedJobFindings(jobs, parted, at));
  return findings;
}

/** Findings for one job run in parts: its parts and its summary. */
function partedJobFindings(
  jobs: YamlMap,
  { job: id, name, prefix, what, mustRun }: PartedJob,
  at: (message: string) => string,
): string[] {
  const findings: string[] = [];
  const parts = Object.keys(jobs)
    .filter((part) => part.startsWith(prefix))
    .sort();
  for (const part of parts) {
    const partJob = mapOf(jobs[part]);
    if (
      partJob['if'] !== undefined ||
      partJob['needs'] !== undefined ||
      partJob['continue-on-error'] !== undefined
    ) {
      findings.push(
        at(
          `job ${part}: a part of ${what} has no \`if:\`, \`needs\` or \`continue-on-error\`: the first two can skip it, and job ${id} would then sum up a part that never ran, the third lets it fail without failing the check. Remove them.`,
        ),
      );
    }
  }

  const summary = jobs[id];
  if (!isMap(summary)) {
    findings.push(
      at(
        `has no job "${id}": it is named "${name}", the check the ruleset on main requires, and it sums up the parts of ${what}. Restore it.`,
      ),
    );
    return findings;
  }
  const job = (message: string): string => at(`job ${id}: ${message}`);
  if (summary['name'] !== name) {
    findings.push(
      job(
        `its name must be exactly "${name}", with no expression: the ruleset on main requires a check of that name, and a check under another name never reports, so every pull request waits. Rename it in the ruleset and here together, and in REQUIRED_JOBS of scripts/lib/deploy-guard.ts.`,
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
        `must need every part of ${what} (the jobs whose id starts with "${prefix}": ${parts.join(', ') || 'none'}) and nothing else, with \`if: \${{ always() }}\`: without \`always()\` a failed, cancelled or skipped part skips it, and a required check whose job is skipped reports as passed.`,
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
  const steps = listOf(summary['steps']).map(mapOf);
  if (!steps.some(readsEveryPart)) {
    findings.push(
      job(
        `needs a step with \`if: \${{ always() }}\`, \`env: { PARTS: ${NEEDS_RESULTS} }\` and no \`continue-on-error\` that fails unless every part passed: the summary's own conclusion is what the ruleset reads.`,
      ),
    );
  }
  if (
    mustRun !== undefined &&
    !steps.some(
      (step) =>
        step['run'] === mustRun &&
        !mayFailQuietly(step['continue-on-error']) &&
        [undefined, '!cancelled()', 'always()'].includes(bareExpression(step['if'])),
    )
  ) {
    findings.push(
      job(
        `needs a step that runs \`${mustRun}\`, with no \`continue-on-error\` and no \`if:\` but \`\${{ !cancelled() }}\` or \`\${{ always() }}\`: the merged reports are where the floor of tests/test-counts.json is counted over every part, and where a part's missing report fails. Restore it.`,
      ),
    );
  }
  return findings;
}
