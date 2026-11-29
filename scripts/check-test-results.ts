// The Playwright results gate (rules in scripts/lib/test-results-check.ts, U-15): after a
// Playwright run, fails when a test was skipped at run time, did not run, passed only on a retry
// or failed, when Playwright reported an error outside any test, or when the tests of a spec
// file are not the number tests/test-counts.json expects. tests/skip-allowlist.json may excuse a
// test that did not run or was flaky, never a skip. On the full suite it also fails an entry of
// tests/a11y-allowlist.json that names an accessibility scan the run did not make. Run it on the
// report of a full run. In GitHub Actions it also writes the counts and the suite's duration to
// the job summary (GITHUB_STEP_SUMMARY), for the e2e workflow's runs (D14).
//   npm run check:test-results                       the full suite: tests/.run/e2e-results.json
//   npm run check:test-results -- --counts layout    the stackless layout checks (CHK-2):
//                                                    tests/.run/layout-results.json
//   npm run check:test-results -- [--counts <suite>] <report.json>
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  ALLOWLIST_FILE as A11Y_ALLOWLIST_FILE,
  parseAllowlist as parseA11yAllowlist,
  scannedIn,
  unscannedEntries,
} from './lib/a11y-allowlist.ts';
import { repoRoot } from './lib/env.ts';
import {
  e2eVerdict,
  jobSummary,
  parseAllowlist,
  parseCounts,
  parseGateArguments,
} from './lib/test-results-check.ts';

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8')) as unknown;

let parsed: ReturnType<typeof parseGateArguments>;
try {
  parsed = parseGateArguments(process.argv.slice(2));
} catch (error) {
  console.error(`check:test-results: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
const { suite, report } = parsed;
const summaryFile = process.env['GITHUB_STEP_SUMMARY'];
const writeSummary = (text: string): void => {
  if (summaryFile !== undefined && summaryFile !== '') appendFileSync(summaryFile, text);
};
const reportPath = report === undefined ? join(repoRoot, suite.report) : resolve(report);
if (!existsSync(reportPath)) {
  writeSummary(jobSummary(suite, undefined, null, report));
  console.error(
    `check:test-results: no report at ${reportPath}. Run the suite first (${suite.command}); its json reporter writes the report even when tests fail. No report means the run never started.`,
  );
  process.exit(1);
}

const reportJson = readJson(reportPath);
const verdict = e2eVerdict(
  reportJson,
  parseCounts(readJson(join(repoRoot, 'tests', 'test-counts.json')), suite.section),
  parseAllowlist(readJson(join(repoRoot, 'tests', 'skip-allowlist.json'))),
  new Date().toISOString().slice(0, 10),
  suite,
);

// Only the full suite makes every accessibility scan (e2e/11-accessibility.spec.ts and the
// rest); a subset makes only some (the layout checks scan the player's screens alone), so the
// allow-list's entries are held against the full run only. Component scans (the screens of
// apps/portal/src/shellScreens.a11y.test.tsx and the dialogs in DIALOG_SCANS of
// apps/portal/src/dialogScans.test-support.tsx) are held by a test in the first of those files.
if (!suite.subset) {
  verdict.blocking.push(
    ...unscannedEntries(
      parseA11yAllowlist(readJson(join(repoRoot, A11Y_ALLOWLIST_FILE))),
      scannedIn(reportJson),
    ),
  );
}

writeSummary(jobSummary(suite, reportJson, verdict));
console.log(`${suite.section} results: ${verdict.summary}`);
for (const line of verdict.allowed) console.log(`allowed by tests/skip-allowlist.json: ${line}`);
for (const line of verdict.blocking) console.error(`BLOCKING: ${line}`);
if (verdict.blocking.length > 0) {
  console.error(`check:test-results: ${verdict.blocking.length} finding(s)`);
  process.exit(1);
}
console.log(
  'check:test-results passed: every expected test ran once and passed, and no error outside a test',
);
