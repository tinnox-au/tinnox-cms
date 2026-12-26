// A pull request leaves STATUS.md alone (rule in scripts/lib/board-check.ts, CMS-135). On a branch
// or pull request it compares STATUS.md with the merge-base of HEAD and origin/main; on main it
// passes, since the status CLI commits the board there directly. It needs origin/main and the
// history back to the merge-base (fetch-depth: 0 in CI).
//   npm run check:board              mode from GITHUB_REF in CI, else from the branch name
//   npm run check:board -- --main    main mode on any checkout
//   npm run check:board -- --branch  branch mode on any checkout
import { spawnSync } from 'node:child_process';
import { BOARD_PATH, checkBoard } from './lib/board-check.ts';
import { repoRoot } from './lib/env.ts';
import { chooseMode } from './lib/migrations-check.ts';

const branch = spawnSync('git', ['-C', repoRoot, 'symbolic-ref', '--quiet', '--short', 'HEAD'], {
  encoding: 'utf8',
}).stdout.trim();
if (chooseMode(process.argv.slice(2), process.env, branch === '' ? undefined : branch) === 'main') {
  console.log(`check:board passed: main mode, where the status CLI commits ${BOARD_PATH} directly`);
  process.exit(0);
}
const findings = checkBoard(repoRoot);
for (const finding of findings) console.error(finding);
if (findings.length > 0) process.exit(1);
console.log(
  `check:board passed: ${BOARD_PATH} is as main had it at the merge-base of HEAD and origin/main`,
);
