// Keeps the shortcut ledger true (rules in scripts/lib/shortcuts-check.ts; adoption plan section
// 5.3, step 48): docs/shortcuts.json lists every `// shortcut:` marker in code, with what the
// limit is, why it is acceptable, who accepted it and what would remove it, and the named
// exclusions that a residual of docs/security/controls.json accepts (or the reviewed transport
// allow-list of eslint.config.js, whose reasons are written there). A marker without an entry
// fails, and so does an entry without its marker. Needs no database.
//   npm run check:shortcuts
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './lib/env.ts';
import {
  CONTROLS_PATH,
  LEDGER_PATH,
  checkLedger,
  readLedger,
  residualIds,
  scanMarkers,
} from './lib/shortcuts-check.ts';

function read(path: string): string | undefined {
  const full = join(repoRoot, path);
  return existsSync(full) && lstatSync(full).isFile() ? readFileSync(full, 'utf8') : undefined;
}

// Tracked files and new files that are not ignored, as check:docs lists them: the main checkout
// holds whole copies of the repository under .claude/worktrees/.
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
    console.error(`${path} is missing: it is ${what} check:shortcuts reads`);
    process.exit(1);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    console.error(`${path} is not valid JSON: ${String(error)}`);
    process.exit(1);
  }
}

const { ledger, findings: shape } = readLedger(readJson(LEDGER_PATH, 'the shortcut ledger'));
const residuals = residualIds(readJson(CONTROLS_PATH, 'the register (D26)'));
const markers = scanMarkers(files, read);

const findings = [...shape, ...checkLedger(ledger, markers, { files, read }, residuals)];

for (const finding of findings) console.error(finding);
if (findings.length > 0) {
  console.error(`check:shortcuts: ${findings.length} finding(s)`);
  process.exit(1);
}
const unowned = ledger.shortcuts.filter((e) => e.acceptedBy?.startsWith('unowned') === true);
console.log(
  `check:shortcuts passed: ${markers.length} // shortcut: markers, each with an entry in ${LEDGER_PATH} (${unowned.length} unowned: nobody is recorded as accepting them), and ${ledger.exclusions.length} exclusions (each held by a residual or a reviewed allow-list)`,
);
