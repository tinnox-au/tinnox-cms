// The rule of check:board (CMS-135): a branch or pull request leaves STATUS.md as main had it
// where the branch left main. The status CLI (the /status skill) changes the board with commits
// straight to main, so a branch's copy can only put an older board back when it merges. PR 251's
// squash, reset onto a newer origin/main, did that: it removed a card and lowered next_id, and
// every board write was refused until main was repaired by hand.
import { type SpawnSyncReturns, spawnSync } from 'node:child_process';

export const BOARD_PATH = 'STATUS.md';
const MAIN_REF = 'origin/main';

function git(root: string, args: readonly string[]): SpawnSyncReturns<string> {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

/** Findings for a branch or pull request: STATUS.md in the working tree differs from the merge-base of HEAD and origin/main. */
export function checkBoard(root: string): readonly string[] {
  const base = git(root, ['merge-base', 'HEAD', MAIN_REF]);
  if (base.status !== 0) {
    return [
      `check:board compares ${BOARD_PATH} with ${MAIN_REF} at the merge-base, and found none. Run \`git fetch origin main\` (and \`git fetch --unshallow origin\` in a shallow clone); in CI the quality job's checkout needs \`fetch-depth: 0\` (.github/workflows/ci.yml).`,
    ];
  }
  const at = base.stdout.trim().slice(0, 12);
  // Against the working tree, so a local run also sees an edit not yet committed.
  const diff = git(root, ['diff', '--quiet', at, '--', BOARD_PATH]);
  if (diff.status === 0) return [];
  if (diff.status !== 1) throw new Error(`git diff ${at} -- ${BOARD_PATH} failed:\n${diff.stderr}`);
  return [
    `${BOARD_PATH} differs from main's at ${at}, the merge-base of HEAD and ${MAIN_REF}. The board changes only through the status CLI (the /status skill), one commit straight to main, so a branch that carries it puts an older board back when it merges. Restore it with \`git checkout ${at} -- ${BOARD_PATH}\` and commit. To squash a branch, reset --soft to \`git merge-base HEAD ${MAIN_REF}\`, never to a newer ${MAIN_REF}.`,
  ];
}
