// The rule of check:board (CMS-135) over fixture histories that each test builds in a temporary
// git repository under the system temp directory, never over this repository's own history, and
// with no network.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkBoard } from './board-check.ts';

const roots: string[] = [];

beforeAll(() => {
  // No global or system git configuration, and a fixed identity for the fixture commits.
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_CONFIG_GLOBAL', process.platform === 'win32' ? 'NUL' : '/dev/null');
  vi.stubEnv('GIT_AUTHOR_NAME', 'Fixture');
  vi.stubEnv('GIT_AUTHOR_EMAIL', 'fixture@example.invalid');
  vi.stubEnv('GIT_COMMITTER_NAME', 'Fixture');
  vi.stubEnv('GIT_COMMITTER_EMAIL', 'fixture@example.invalid');
});

afterAll(() => {
  vi.unstubAllEnvs();
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(root: string, args: readonly string[]): string {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed:\n${result.stderr}`);
  return result.stdout;
}

function commit(root: string, files: Readonly<Record<string, string>>, message: string): void {
  for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '--no-gpg-sign', '-m', message]);
}

/** The status CLI's commit: the board changes on main, and origin/main follows. */
function boardCommitOnMain(root: string, board: string): void {
  const branch = git(root, ['symbolic-ref', '--short', 'HEAD']).trim();
  git(root, ['switch', '-q', 'main']);
  commit(root, { 'STATUS.md': board }, 'status: board change');
  git(root, ['update-ref', 'refs/remotes/origin/main', 'main']);
  git(root, ['switch', '-q', branch]);
}

/** main holds board 1; the checkout is on branch `work`, forked from it, with one change of its own. */
function fixture(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tinnox-check-board-')));
  roots.push(root);
  git(root, ['init', '-q', '-b', 'main']);
  // Never this repository: the fixture must be its own top level.
  expect(realpathSync(git(root, ['rev-parse', '--show-toplevel']).trim())).toBe(root);
  commit(root, { 'STATUS.md': 'board 1\n', 'code.ts': 'one\n' }, 'main');
  git(root, ['update-ref', 'refs/remotes/origin/main', 'main']);
  git(root, ['switch', '-q', '-c', 'work']);
  commit(root, { 'code.ts': 'two\n' }, 'work');
  return root;
}

describe('check:board (CMS-135)', () => {
  it('passes a branch that leaves STATUS.md alone while the board moves on on main', () => {
    const root = fixture();
    boardCommitOnMain(root, 'board 2\n');
    expect(checkBoard(root)).toEqual([]);
  });

  it('passes a branch that merged main, board change included', () => {
    const root = fixture();
    boardCommitOnMain(root, 'board 2\n');
    git(root, ['merge', '-q', '--no-edit', '--no-gpg-sign', 'origin/main']);
    expect(checkBoard(root)).toEqual([]);
  });

  it('fails a branch squashed onto a newer origin/main, which carries the older board back', () => {
    const root = fixture();
    boardCommitOnMain(root, 'board 2\n');
    // PR 251's squash: reset --soft to origin/main, not to the merge-base, then commit.
    git(root, ['reset', '-q', '--soft', 'origin/main']);
    git(root, ['commit', '-q', '--no-gpg-sign', '-m', 'squashed']);
    const findings = checkBoard(root);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('STATUS.md differs from main');
    expect(findings[0]).toContain(
      `git checkout ${git(root, ['rev-parse', '--short=12', 'origin/main']).trim()} -- STATUS.md`,
    );
  });

  it('fails an uncommitted edit of STATUS.md', () => {
    const root = fixture();
    writeFileSync(join(root, 'STATUS.md'), 'board 1, edited by hand\n');
    expect(checkBoard(root)).toHaveLength(1);
  });

  it('says what to fetch when the checkout has no origin/main', () => {
    const root = fixture();
    git(root, ['update-ref', '-d', 'refs/remotes/origin/main']);
    expect(checkBoard(root)).toEqual([expect.stringContaining('git fetch origin main')]);
  });
});
