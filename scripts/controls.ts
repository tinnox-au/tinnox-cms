// Keeps the controls register true (rules in scripts/lib/controls-check.ts; adoption plan
// section 5.2, steps 45 and 46, D26): docs/security/controls.json lists every row of the control
// matrix with the threats it covers and how it is proven, and, apart from them, the accepted
// review residuals with their source, owner and guard test or review date. The tests that prove
// a control carry its id at the start of their titles, and docs/security/mutations.json names
// the change to the product code that fails each of them (section 4.8; rules in
// scripts/lib/mutations-check.ts, runs by npm run mutations). A "ci-step" control is held to a
// step of .github/workflows/ci.yml that runs on every pull request. It also holds new review
// rounds to an outcome table whose kept findings are registered. Needs no database.
// The review dates due within 30 days are printed as a warning that fails nothing, and in CI as
// an annotation and a line of the job summary, so a day on which many fall due is seen early.
//   npm run check:controls
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  CI_WORKFLOW,
  CONTROLS_PATH,
  DECISIONS_PATH,
  MATRIX_PATH,
  REVIEWS_DIR,
  THREAT_MODEL_PATH,
  checkAboutDate,
  checkBackfilledResiduals,
  checkCiSteps,
  checkManualControls,
  checkMatrixRows,
  checkResidualCitations,
  checkResiduals,
  checkReviewFolders,
  checkReviewOutcomes,
  checkTags,
  checkThreats,
  dueSoon,
  dueWarnings,
  firstReviewDate,
  readRegister,
  roundOf,
  taggedTitles,
} from './lib/controls-check.ts';
import { repoRoot } from './lib/env.ts';
import {
  LOCK_NAME,
  MUTATIONS_PATH,
  checkMutations,
  leftoverFindings,
  readMutations,
} from './lib/mutations-check.ts';

function read(path: string): string | undefined {
  const full = join(repoRoot, path);
  return existsSync(full) && lstatSync(full).isFile() ? readFileSync(full, 'utf8') : undefined;
}

// Tracked files and new files that are not ignored, as check:docs lists them: the main
// checkout holds whole copies of the repository under .claude/worktrees/.
const listed = spawnSync(
  'git',
  ['-C', repoRoot, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
);
if (listed.error) throw listed.error;
if (listed.status !== 0) throw new Error(`git ls-files failed:\n${listed.stderr}`);
const files = new Set(
  listed.stdout
    .split('\0')
    .filter(
      (f) => f !== '' && existsSync(join(repoRoot, f)) && lstatSync(join(repoRoot, f)).isFile(),
    ),
);

function readJson(path: string, what: string): unknown {
  const text = read(path);
  if (text === undefined) {
    console.error(`${path} is missing: it is ${what} check:controls reads`);
    process.exit(1);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    console.error(`${path} is not valid JSON: ${String(error)}`);
    process.exit(1);
  }
}
const json = readJson(CONTROLS_PATH, 'the register (D26)');
const mutationsJson = readJson(MUTATIONS_PATH, 'the record of mutations (section 4.8)');

const today = new Date().toISOString().slice(0, 10);
const { register, findings: shape } = readRegister(json);
const { tagged, findings: misplaced } = taggedTitles({ files, read });
const { mutations, findings: mutationShape } = readMutations(mutationsJson);
const reviews = [...files]
  .filter((path) => path.startsWith(REVIEWS_DIR) && roundOf(path) !== undefined)
  .sort()
  .flatMap((path) => {
    const text = read(path);
    return text === undefined ? [] : [{ path, text }];
  });

// The workflows the ci-step controls name: ci.yml, and any other a control's "workflow" names.
const workflows = new Map<string, string>();
for (const path of new Set([CI_WORKFLOW, ...register.controls.flatMap((c) => c.workflow ?? [])])) {
  const text = files.has(path) ? read(path) : undefined;
  if (text !== undefined) workflows.set(path, text);
}

// A run of npm run mutations killed outright leaves its lock in the git directory (local only).
const lockPath = spawnSync('git', ['-C', repoRoot, 'rev-parse', '--git-path', LOCK_NAME], {
  encoding: 'utf8',
}).stdout.trim();
const lockFile = resolve(repoRoot, lockPath);
const lock = lockPath !== '' && existsSync(lockFile) ? readFileSync(lockFile, 'utf8') : undefined;

const findings = [
  ...shape,
  ...checkAboutDate(json, register),
  ...checkMatrixRows(register, read(MATRIX_PATH) ?? ''),
  ...checkThreats(register, read(THREAT_MODEL_PATH) ?? ''),
  ...checkCiSteps(register, workflows),
  ...checkManualControls(register, today),
  ...checkResiduals(register, { files, read }, today),
  ...checkResidualCitations(register, { files, read }),
  ...checkBackfilledResiduals(register),
  ...checkReviewFolders(files),
  ...checkReviewOutcomes(reviews, register, read(DECISIONS_PATH) ?? ''),
  ...misplaced,
  ...checkTags(register, tagged, today),
  ...mutationShape,
  ...checkMutations(mutations, tagged, { files, read }, today),
  ...leftoverFindings({ files, read }, lock),
];

// Warned on a pass and on a failure alike: the dates are the owner's to renew, not a fault.
const warnings = dueWarnings(dueSoon(register, today), today);
for (const warning of warnings) {
  console.warn(`warning: ${warning}`);
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    console.log(`::warning title=Review dates due soon::${warning}`);
  }
}
const summary = process.env['GITHUB_STEP_SUMMARY'];
if (warnings.length > 0 && summary !== undefined && summary !== '') {
  appendFileSync(
    summary,
    `### check:controls: review dates due soon\n\n${warnings.map((w) => `- ${w}`).join('\n')}\n`,
  );
}

for (const finding of findings) console.error(finding);
if (findings.length > 0) {
  console.error(`check:controls: ${findings.length} finding(s)`);
  process.exit(1);
}
console.log(
  `check:controls passed: ${register.controls.length} controls for the rows of ${MATRIX_PATH} and every threat of ${THREAT_MODEL_PATH}, ${tagged.length} test titles that carry their ids, ${mutations.length} mutations that fail them, ${register.residuals.length} residuals with their source and guard or review date, and ${reviews.length} review records; the first review date is ${firstReviewDate(register) ?? 'none'}`,
);
