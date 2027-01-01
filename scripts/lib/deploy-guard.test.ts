import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CI_WORKFLOW_PATH,
  type ChainCommit,
  type CiRun,
  type GuardInput,
  REQUIRED_JOBS,
  decide,
} from './deploy-guard.ts';
import { bareExpression, listOf, mapOf, parseWorkflowYaml } from './workflow-yaml.ts';

const REPO = 'tinnox-au/tinnox-cms';
const CODE = 'c'.repeat(40);
const BOARD1 = 'b'.repeat(40);
const BOARD2 = 'd'.repeat(40);

const green = (sha: string, over: Partial<CiRun> = {}): CiRun => ({
  id: 1,
  path: CI_WORKFLOW_PATH,
  event: 'push',
  headBranch: 'main',
  headSha: sha,
  headRepository: REPO,
  status: 'completed',
  conclusion: 'success',
  jobs: REQUIRED_JOBS.map((name) => ({ name, status: 'completed', conclusion: 'success' })),
  ...over,
});

const codeOnly: ChainCommit[] = [{ sha: CODE, files: ['apps/api/src/server.ts'] }];
const boardOnTop: ChainCommit[] = [
  { sha: BOARD2, files: ['STATUS.md'] },
  { sha: BOARD1, files: ['STATUS.md'] },
  { sha: CODE, files: ['apps/api/src/server.ts'] },
];

const input = (over: Partial<GuardInput> = {}): GuardInput => ({
  repository: REPO,
  ref: 'refs/heads/main',
  deployedSha: CODE,
  compareWithMain: 'identical',
  chain: codeOnly,
  treeDiff: [],
  runs: { [CODE]: [green(CODE)] },
  ...over,
});

const refusal = (result: ReturnType<typeof decide>): string => {
  expect(result.ok).toBe(false);
  return result.lines.join('\n');
};

describe('deploy guard (CMS-66)', () => {
  it('releases a commit whose CI is green', () => {
    const result = decide(input());
    expect(result.ok).toBe(true);
    expect(result.ok && result.codeSha).toBe(CODE);
  });

  it('refuses a commit whose CI failed, naming the job', () => {
    const run = green(CODE, {
      conclusion: 'failure',
      jobs: green(CODE).jobs.map((j, i) => (i === 1 ? { ...j, conclusion: 'failure' } : j)),
    });
    const text = refusal(decide(input({ runs: { [CODE]: [run] } })));
    expect(text).toContain(`job "${REQUIRED_JOBS[1]}" of run 1 ended as failure`);
    expect(text).toContain(CODE.slice(0, 12));
  });

  it('refuses a commit with no CI run', () => {
    expect(refusal(decide(input({ runs: {} })))).toMatch(/no run of \.github\/workflows\/ci\.yml/);
  });

  it('refuses while a run is in progress', () => {
    const run = green(CODE, {
      status: 'in_progress',
      conclusion: null,
      jobs: green(CODE).jobs.map((j) => ({ ...j, status: 'in_progress', conclusion: null })),
    });
    expect(refusal(decide(input({ runs: { [CODE]: [run] } })))).toContain('is in_progress');
  });

  it.each(['skipped', 'cancelled', 'neutral', null])('refuses a required job that %s', (c) => {
    const run = green(CODE, {
      jobs: green(CODE).jobs.map((j, i) => (i === 0 ? { ...j, conclusion: c } : j)),
    });
    expect(decide(input({ runs: { [CODE]: [run] } })).ok).toBe(false);
  });

  it('refuses a run with a required job missing or doubled', () => {
    const jobs = green(CODE).jobs;
    expect(decide(input({ runs: { [CODE]: [green(CODE, { jobs: jobs.slice(1) })] } })).ok).toBe(
      false,
    );
    const doubled = [...jobs, { ...jobs[0]!, conclusion: 'failure' }];
    expect(decide(input({ runs: { [CODE]: [green(CODE, { jobs: doubled })] } })).ok).toBe(false);
  });

  it('releases board-only commits on top of a green code commit', () => {
    const result = decide(
      input({ deployedSha: BOARD2, chain: boardOnTop, treeDiff: ['STATUS.md'] }),
    );
    expect(result.ok).toBe(true);
    expect(result.ok && result.codeSha).toBe(CODE);
  });

  it('counts a green run on a board-only commit on top, which has the same code', () => {
    const result = decide(
      input({
        deployedSha: BOARD2,
        chain: boardOnTop,
        treeDiff: ['STATUS.md'],
        runs: { [BOARD2]: [green(BOARD2)] },
      }),
    );
    expect(result.ok).toBe(true);
  });

  it('refuses when any counted run of the same code is red, even beside a green one', () => {
    const red = green(BOARD1, { id: 2, conclusion: 'failure' });
    expect(
      decide(
        input({
          deployedSha: BOARD2,
          chain: boardOnTop,
          treeDiff: ['STATUS.md'],
          runs: { [CODE]: [green(CODE)], [BOARD1]: [red] },
        }),
      ).ok,
    ).toBe(false);
    const redCode = green(CODE, { id: 3, conclusion: 'failure' });
    expect(decide(input({ runs: { [CODE]: [green(CODE), redCode] } })).ok).toBe(false);
  });

  it('treats a commit that changes STATUS.md and another file as a code commit', () => {
    const chain: ChainCommit[] = [
      { sha: BOARD1, files: ['STATUS.md', 'infra/deploy/release.sh'] },
      { sha: CODE, files: ['apps/api/src/server.ts'] },
    ];
    // Only the older commit is green: the newer one changed code too, and has no run.
    const text = refusal(
      decide(input({ deployedSha: BOARD1, chain, runs: { [CODE]: [green(CODE)] } })),
    );
    expect(text).toContain(`no run`);
    const ok = decide(
      input({ deployedSha: BOARD1, chain, runs: { [BOARD1]: [green(BOARD1)] }, treeDiff: [] }),
    );
    expect(ok.ok && ok.codeSha).toBe(BOARD1);
  });

  it('does not treat a STATUS.md outside the root, or a rename onto it, as board-only', () => {
    const chain: ChainCommit[] = [
      { sha: BOARD1, files: ['docs/STATUS.md'] },
      { sha: CODE, files: ['a'] },
    ];
    const result = decide(input({ deployedSha: BOARD1, chain, runs: { [CODE]: [green(CODE)] } }));
    expect(result.ok).toBe(false);
  });

  it('refuses a deployed tree that differs from the code commit in more than STATUS.md', () => {
    const text = refusal(
      decide(
        input({ deployedSha: BOARD2, chain: boardOnTop, treeDiff: ['STATUS.md', 'apps/x.ts'] }),
      ),
    );
    expect(text).toContain('apps/x.ts');
  });

  it.each(['refs/heads/feature', 'refs/tags/v1', 'refs/pull/7/merge'])(
    'refuses the ref %s',
    (ref) => {
      expect(refusal(decide(input({ ref })))).toContain('releases refs/heads/main only');
    },
  );

  // The image release (CMS-294) alone names the tag's commit; Deploy and Player release never do.
  describe('the device image release, on a tag', () => {
    const IMAGE_TAG = 'refs/tags/player-image-v0.1.0';
    const TAG_OBJECT = 'e'.repeat(40);
    const tagged = (over: Partial<GuardInput> = {}): GuardInput =>
      input({ ref: IMAGE_TAG, tagCommit: CODE, compareWithMain: 'ahead', ...over });
    const red = green(CODE, {
      conclusion: 'failure',
      jobs: green(CODE).jobs.map((j, i) => (i === 1 ? { ...j, conclusion: 'failure' } : j)),
    });
    const running = green(CODE, { status: 'in_progress', conclusion: null });

    it('releases a tag on a main commit whose CI is green', () => {
      const result = decide(tagged());
      expect(result.ok && result.codeSha).toBe(CODE);
    });

    it('releases a tag on a board-only commit on top of a green code commit', () => {
      const result = decide(
        tagged({
          deployedSha: BOARD2,
          tagCommit: BOARD2,
          chain: boardOnTop,
          treeDiff: ['STATUS.md'],
        }),
      );
      expect(result.ok && result.codeSha).toBe(CODE);
    });

    it.each<[string, Partial<GuardInput>, string]>([
      ['a tag on a main commit whose CI is red', { runs: { [CODE]: [red] } }, 'ended as failure'],
      [
        'a tag on a main commit whose CI is not finished',
        { runs: { [CODE]: [running] } },
        'is in_progress',
      ],
      ['a tag on a main commit with no CI run', { runs: {} }, 'no run of'],
      [
        'a tag on a commit that is not on main, its CI green',
        { compareWithMain: 'diverged' },
        'is not on main now',
      ],
      ['a tag of another name', { ref: 'refs/tags/v0.1.0' }, 'releases refs/tags/player-image-v*'],
      [
        'a branch named like the tag',
        { ref: 'refs/heads/player-image-v0.1.0' },
        'releases refs/tags/player-image-v*',
      ],
      [
        'a branch whose name holds the whole tag ref',
        { ref: `refs/heads/${IMAGE_TAG}` },
        'releases refs/tags/player-image-v*',
      ],
      ['main itself', { ref: 'refs/heads/main' }, 'releases refs/tags/player-image-v*'],
      [
        'a tag that names another commit now',
        { tagCommit: BOARD1 },
        'not the commit being released',
      ],
    ])('refuses %s', (_label, over, reason) => {
      expect(refusal(decide(tagged(over)))).toContain(reason);
    });

    it("judges an annotated tag by its commit, and refuses the tag object's id in its place", () => {
      expect(decide(tagged({ deployedSha: CODE, tagCommit: CODE })).ok).toBe(true);
      // Everything read for the object's id looks right, so only the comparison can refuse.
      const asObject = tagged({
        deployedSha: TAG_OBJECT,
        chain: [{ sha: TAG_OBJECT, files: ['apps/api/src/server.ts'] }],
        runs: { [TAG_OBJECT]: [green(TAG_OBJECT)] },
      });
      expect(refusal(decide(asObject))).toContain('not the commit being released');
    });

    it('refuses the tag to a release that does not ask for it (Deploy, Player release)', () => {
      expect(refusal(decide(input({ ref: IMAGE_TAG })))).toContain('releases refs/heads/main only');
    });
  });

  it.each(['diverged', 'behind'])('refuses a commit no longer on main (compare %s)', (status) => {
    expect(refusal(decide(input({ compareWithMain: status })))).toContain('force-pushed');
  });

  it('refuses when the history read does not start at the deployed commit', () => {
    expect(decide(input({ deployedSha: BOARD1 })).ok).toBe(false);
  });

  it('refuses when no commit in reach changed code', () => {
    const chain: ChainCommit[] = [{ sha: BOARD1, files: ['STATUS.md'] }];
    expect(refusal(decide(input({ deployedSha: BOARD1, chain })))).toContain('refusing');
  });

  it.each<[string, Partial<CiRun>]>([
    ['another workflow file with the same job names', { path: '.github/workflows/spoof.yml' }],
    ['a pull_request run', { event: 'pull_request' }],
    ['a run on another branch', { headBranch: 'feature' }],
    ['a run from a fork', { headRepository: 'someone/tinnox-cms' }],
    ['a run on another commit', { headSha: BOARD1 }],
  ])('does not count %s', (_label, over) => {
    expect(refusal(decide(input({ runs: { [CODE]: [green(CODE, over)] } })))).toContain('no run');
  });

  it('names exactly the jobs of ci.yml', () => {
    const workflow = mapOf(parseWorkflowYaml(readFileSync(CI_WORKFLOW_PATH, 'utf8')));
    const jobs = mapOf(workflow.jobs);
    // The integration tests' parts are one matrix job, whose check names carry the matrix values
    // ("…, part 1"): the guard reads them through job integration, which needs them and fails
    // unless every part passed (scripts/lib/ci-workflow-check.ts holds that shape).
    const named = Object.entries(jobs).filter(([id]) => id !== 'integration-part');
    expect(Object.keys(jobs)).toContain('integration-part');
    const names = named.map(([, job]) => mapOf(job).name);
    expect(names.sort()).toEqual([...REQUIRED_JOBS].sort());
    // A job-level `if:` could skip a required job; a skipped job refuses, but keep none. The one
    // exception is `always()`, which never skips: the summaries of the quality job and of the
    // integration tests run that way behind their parts (scripts/lib/ci-workflow-check.ts).
    for (const job of Object.values(jobs)) {
      const condition = mapOf(job).if;
      if (condition !== undefined) expect(bareExpression(condition)).toBe('always()');
    }
    expect(listOf(mapOf(mapOf(workflow.on).push).branches)).toEqual(['main']);
  });
});
