// The plan of /review-change (rules in scripts/lib/review-change.ts, CMS-151): the files this
// change touches, against the merge-base of HEAD and the base (origin/main unless named), with
// uncommitted and new files included, mapped to the local checks to run, the AGENTS.md sections
// to review it against and the judgements no check makes. It runs nothing and changes nothing.
//   npm run review:change               against origin/main
//   npm run review:change -- <base>     against another base, such as a stacked branch's parent
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './lib/env.ts';
import { formatPlan, planReview } from './lib/review-change.ts';

function git(args: readonly string[]): string {
  const result = spawnSync('git', ['-C', repoRoot, '-c', 'core.quotePath=false', ...args], {
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(`git ${args.join(' ')} failed:\n${result.stderr}`);
    process.exit(2);
  }
  return result.stdout;
}

const base = process.argv[2] ?? 'origin/main';
const mergeBase = git(['merge-base', 'HEAD', base]).trim();
const lines = (text: string) => text.split('\n').filter((line) => line !== '');
const files = [
  ...lines(git(['diff', '--name-only', mergeBase])),
  ...lines(git(['ls-files', '--others', '--exclude-standard'])),
];
const plan = planReview(files, { exists: (path) => existsSync(join(repoRoot, path)) });
console.log(formatPlan(plan, base));
