// Keeps the controls register true (rules in scripts/lib/controls-check.ts; adoption plan
// section 5.2, step 45, D26): docs/security/controls.json lists every row of the control
// matrix with the threats it covers and how it is proven, and, apart from them, the accepted
// review residuals with their source, owner and guard test or review date. It also holds new
// review rounds to an outcome table whose kept findings are registered. Needs no database.
//   npm run check:controls
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CONTROLS_PATH,
  DECISIONS_PATH,
  MATRIX_PATH,
  REVIEWS_DIR,
  THREAT_MODEL_PATH,
  checkManualControls,
  checkMatrixRows,
  checkResiduals,
  checkReviewFolders,
  checkReviewOutcomes,
  checkThreats,
  readRegister,
  roundOf,
} from './lib/controls-check.ts';
import { repoRoot } from './lib/env.ts';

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

const registerText = read(CONTROLS_PATH);
if (registerText === undefined) {
  console.error(`${CONTROLS_PATH} is missing: it is the register check:controls reads (D26)`);
  process.exit(1);
}
let json: unknown;
try {
  json = JSON.parse(registerText);
} catch (error) {
  console.error(`${CONTROLS_PATH} is not valid JSON: ${String(error)}`);
  process.exit(1);
}

const today = new Date().toISOString().slice(0, 10);
const { register, findings: shape } = readRegister(json);
const reviews = [...files]
  .filter((path) => path.startsWith(REVIEWS_DIR) && roundOf(path) !== undefined)
  .sort()
  .flatMap((path) => {
    const text = read(path);
    return text === undefined ? [] : [{ path, text }];
  });

const findings = [
  ...shape,
  ...checkMatrixRows(register, read(MATRIX_PATH) ?? ''),
  ...checkThreats(register, read(THREAT_MODEL_PATH) ?? ''),
  ...checkManualControls(register, today),
  ...checkResiduals(register, { files, read }, today),
  ...checkReviewFolders(files),
  ...checkReviewOutcomes(reviews, register, read(DECISIONS_PATH) ?? ''),
];

for (const finding of findings) console.error(finding);
if (findings.length > 0) {
  console.error(`check:controls: ${findings.length} finding(s)`);
  process.exit(1);
}
console.log(
  `check:controls passed: ${register.controls.length} controls for the rows of ${MATRIX_PATH} and every threat of ${THREAT_MODEL_PATH}, ${register.residuals.length} residuals with their source and guard or review date, and ${reviews.length} review records`,
);
