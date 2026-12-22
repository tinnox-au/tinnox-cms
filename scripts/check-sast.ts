// The expiring baseline of Semantic SAST (rules in scripts/lib/sast-baseline.ts, SAST plan Phase 0
// step 2): holds the SARIF file of a targeted CodeQL run against docs/security/sast-baseline.json
// and exits 1 on a result with no entry, an entry past its date or matching nothing, a CodeQL
// error or warning, a rule of .github/codeql/targeted.yml that did not run, or no SARIF file.
// The Semantic SAST job of .github/workflows/ci.yml runs it after the targeted analysis.
//   npm run check:sast -- <file.sarif>
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { repoRoot } from './lib/env.ts';
import {
  BASELINE_FILE,
  TARGETED_CONFIG,
  baselineVerdict,
  parseBaseline,
  readSarifFile,
  targetedRules,
} from './lib/sast-baseline.ts';

const args = process.argv.slice(2);
if (args.length !== 1 || args[0]?.startsWith('-')) {
  console.error(
    'check:sast: give the SARIF file of the targeted run: npm run check:sast -- <file>',
  );
  process.exit(1);
}
const read = readSarifFile(resolve(args[0] ?? ''));
const verdict = baselineVerdict(
  read,
  targetedRules(readFileSync(join(repoRoot, TARGETED_CONFIG), 'utf8')),
  parseBaseline(JSON.parse(readFileSync(join(repoRoot, BASELINE_FILE), 'utf8')) as unknown),
  new Date().toISOString().slice(0, 10),
);

console.log(
  `Semantic SAST: ${read.rules.length} rules ran (${read.rules.join(', ')}), ${read.findings.length} results`,
);
for (const line of verdict.baselined) console.log(`baselined by ${BASELINE_FILE}: ${line}`);
for (const line of verdict.blocking) console.error(`BLOCKING: ${line}`);
if (verdict.blocking.length > 0) {
  console.error(`check:sast: ${verdict.blocking.length} finding(s)`);
  process.exit(1);
}
console.log(
  'check:sast passed: CodeQL ran clean, every result has a current entry and every entry a result',
);
