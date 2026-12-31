// Fails a unit, component or integration run when a test was skipped or todo at run time, or
// never started, or passed only on a retry and tests/skip-allowlist.json does not quarantine it
// (U-15; rules in scripts/lib/test-results-check.ts). Vitest exits 0 for those,
// and the lint (NO_SKIPPED_TESTS in eslint.config.js) sees only the declared forms, not
// ctx.skip() or a skip decided inside a helper. vitest.config.ts lists it after the default
// reporters, so it runs for every project (apps/api/vitest.config.ts adds it too). A run that
// selects some tests of its files (-t, a file:line, an IDE's test ids, a tag filter, or the
// watch mode's `t`) skips the rest on purpose and is not checked. A project whose every file
// ran must also hold at least the tests its floor in tests/test-counts.json names; a run of
// some files only is not counted, but a run of merged reports (`vitest --merge-reports`, the
// summary of a job run in parts) fails for a project it holds only some files of. Why a flaky test
// failed before it passed is printed, which Vitest itself does not do. A quarantined
// test that passed only on a retry is printed and, in GitHub Actions, listed in the job summary,
// so the quarantine stays in sight.
import { appendFileSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type {
  Reporter,
  TestModule,
  TestProject,
  TestRunEndReason,
  TestSpecification,
  TestSuite,
  Vitest,
} from 'vitest/node';
import { repoRoot } from './lib/env.ts';
import {
  type AllowEntry,
  filteredRun,
  flakyErrors,
  type MergedProject,
  mergedRunFindings,
  parseAllowlist,
  parseCounts,
  type VitestCase,
  vitestCountFindings,
  vitestFindings,
  vitestFlakyVerdict,
} from './lib/test-results-check.ts';

export interface ResultsReporterOptions {
  /** Called with the findings of a run that has any; by default prints them and fails the run. */
  fail?: (findings: string[]) => void;
  /** The floor of tests per project; by default "vitest" of tests/test-counts.json. */
  floors?: ReadonlyMap<string, number>;
  /** The entries of tests/skip-allowlist.json; by default that file's. */
  allowlist?: readonly AllowEntry[];
  /** Today as YYYY-MM-DD in UTC; by default the clock's at the end of each run. */
  today?: string;
  /** Called with the quarantined tests that were flaky; by default prints them (job summary in CI). */
  quarantined?: (lines: string[]) => void;
  /** Called with why each flaky test failed before it passed; by default prints it. */
  flakyErrors?: (texts: string[]) => void;
}

const readRepositoryJson = (name: string): unknown =>
  JSON.parse(readFileSync(join(repoRoot, 'tests', name), 'utf8')) as unknown;

function printQuarantined(lines: string[]): void {
  for (const line of lines) console.log(`allowed by tests/skip-allowlist.json: ${line}`);
  const summary = process.env['GITHUB_STEP_SUMMARY'];
  if (summary === undefined || summary === '') return;
  appendFileSync(
    summary,
    [
      '### Quarantined tests that were flaky in this run',
      '',
      ...lines.map((line) => `- ${line}`),
      '',
      'Each passed only on a retry and is listed in `tests/skip-allowlist.json` until its review date.',
      '',
    ].join('\n'),
  );
}

// Vitest marks the tests under a failed beforeAll (or a module that failed) "skipped", like a
// ctx.skip(); the error sits on that suite or module. A failing test leaves none there.
function hookFailed(node: TestSuite | TestModule): boolean {
  if (node.errors().length > 0) return true;
  return node.type === 'suite' && hookFailed(node.parent);
}

function failRun(findings: string[]): void {
  for (const finding of findings) console.error(`BLOCKING: ${finding}`);
  console.error(
    `vitest results: ${findings.length} finding(s): tests skipped, todo, not run, flaky or missing (U-15)`,
  );
  // Vitest only ever raises the exit code, so this survives to the end of the run.
  process.exitCode = 1;
}

export default class ResultsReporter implements Reporter {
  readonly #fail: (findings: string[]) => void;
  readonly #floors: ReadonlyMap<string, number>;
  readonly #allowlist: readonly AllowEntry[];
  readonly #today: string | undefined;
  readonly #quarantined: (lines: string[]) => void;
  readonly #flakyErrors: (texts: string[]) => void;
  #vitest: Vitest | undefined;
  #filtered = false;

  constructor(options: ResultsReporterOptions = {}) {
    this.#fail = options.fail ?? failRun;
    this.#floors = options.floors ?? parseCounts(readRepositoryJson('test-counts.json'), 'vitest');
    this.#allowlist =
      options.allowlist ?? parseAllowlist(readRepositoryJson('skip-allowlist.json'));
    this.#today = options.today;
    this.#quarantined = options.quarantined ?? printQuarantined;
    this.#flakyErrors =
      options.flakyErrors ??
      ((texts) => {
        for (const text of texts) console.error(text);
      });
  }

  onInit(vitest: Vitest): void {
    this.#vitest = vitest;
  }

  // Decided again for every run: in watch mode the filter changes between runs.
  onTestRunStart(specifications: ReadonlyArray<TestSpecification>): void {
    this.#filtered = filteredRun(
      this.#vitest?.getGlobalTestNamePattern(),
      this.#vitest?.config.tagsFilter,
      specifications,
    );
  }

  async onTestRunEnd(
    testModules: ReadonlyArray<TestModule>,
    _errors: unknown,
    reason: TestRunEndReason,
  ): Promise<void> {
    // An interrupted run has failed already; a filtered run skips the rest by request.
    if (reason === 'interrupted' || this.#filtered) return;
    const cases: VitestCase[] = [];
    const filesRun = new Map<TestProject, Set<string>>();
    for (const module of testModules) {
      filesRun.set(
        module.project,
        (filesRun.get(module.project) ?? new Set()).add(module.moduleId),
      );
      const root = module.project.config.root;
      for (const test of module.children.allTests()) {
        cases.push({
          project: module.project.name,
          file: relative(root, module.moduleId),
          name: test.fullName,
          state: test.result().state,
          mode: test.options.mode,
          hookFailed: hookFailed(test.parent),
          flaky: test.diagnostic()?.flaky ?? false,
          errors: test.result().errors ?? [],
        });
      }
    }
    // Only a project whose every test file ran is counted: a run of some files (a path,
    // --changed, --shard) holds fewer tests by request. Merged reports are another matter: they
    // are the parts of one whole run, so a project they hold only some files of is a finding.
    const ran = new Map<string, number>();
    const merged: MergedProject[] = [];
    for (const [project, ids] of filesRun) {
      const { testFiles } = await project.globTestFiles();
      const present = testFiles.filter((file) => ids.has(file)).length;
      merged.push({ project: project.name, ran: present, files: testFiles.length });
      if (present < testFiles.length) continue;
      ran.set(project.name, cases.filter((test) => test.project === project.name).length);
    }
    const errors = flakyErrors(cases);
    if (errors.length > 0) this.#flakyErrors(errors);
    const flaky = vitestFlakyVerdict(
      cases,
      this.#allowlist,
      this.#today ?? new Date().toISOString().slice(0, 10),
      new Set(ran.keys()),
    );
    if (flaky.allowed.length > 0) this.#quarantined(flaky.allowed);
    const findings = [
      ...vitestFindings(cases),
      ...flaky.blocking,
      ...vitestCountFindings(ran, this.#floors),
      // Set only for `vitest --merge-reports`: Vitest merges instead of running when it is.
      ...(this.#vitest?.config.mergeReports ? mergedRunFindings(merged) : []),
    ];
    if (findings.length > 0) this.#fail(findings);
  }
}
