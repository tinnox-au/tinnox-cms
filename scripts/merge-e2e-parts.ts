// Merges the result files of the browser suite's parts into the one result file of the whole
// suite, which the results gate then reads (npm run check:test-results). The End-to-end job of
// .github/workflows/e2e.yml runs it after fetching each part's artifact into its own directory
// under tests/.run/parts (rules in scripts/lib/e2e-parts.ts).
//   npm run e2e:merge-parts
// It writes tests/.run/e2e-results.json from the parts it finds, and exits 1 when a part is
// missing, reported twice or a file is not a part's report, so the job's log says which part to
// read; the gate still runs after it and names every test that did not run. With no part's report
// at all it writes nothing and removes an earlier result file, so the gate finds no report.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { PARTS_DIR, PARTS_FILE, mergePartReports, readParts } from './lib/e2e-parts.ts';
import { repoRoot } from './lib/env.ts';
import { PLAYWRIGHT_SUITES } from './lib/test-results-check.ts';

const RESULT_NAME = 'e2e-results.json';
const out = join(repoRoot, PLAYWRIGHT_SUITES['e2e']?.report ?? `tests/.run/${RESULT_NAME}`);
const parts = readParts(JSON.parse(readFileSync(join(repoRoot, PARTS_FILE), 'utf8')) as unknown);
if (typeof parts === 'string') {
  console.error(`e2e:merge-parts: ${PARTS_FILE} ${parts}`);
  process.exit(1);
}

const dir = join(repoRoot, PARTS_DIR);
const found = existsSync(dir)
  ? readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(dir, entry.name, RESULT_NAME))
      .filter((path) => existsSync(path))
      .sort()
  : [];
const { merged, problems } = mergePartReports(
  found.map((path) => {
    const source = relative(repoRoot, path);
    try {
      return { source, report: JSON.parse(readFileSync(path, 'utf8')) as unknown };
    } catch {
      return { source, report: undefined };
    }
  }),
  parts.length,
);

rmSync(out, { force: true });
if (merged !== undefined) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(merged)}\n`);
  console.log(
    `e2e:merge-parts: wrote ${relative(repoRoot, out)} from ${found.length} result file(s) under ${PARTS_DIR}`,
  );
} else {
  console.error(`e2e:merge-parts: no part's result file under ${PARTS_DIR}, so no result file`);
}
for (const problem of problems) console.error(`BLOCKING: ${problem}`);
if (problems.length > 0) {
  console.error(`e2e:merge-parts: ${problems.length} finding(s)`);
  process.exit(1);
}
