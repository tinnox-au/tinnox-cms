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
  it.each(['push', 'workflow_dispatch'])(
    '[S14.1] releases a main commit with a green %s run',
    (event) => {
      const result = decide(input({ runs: { [CODE]: [green(CODE, { event })] } }));
      expect(result.ok).toBe(true);
      expect(result.ok && result.codeSha).toBe(CODE);
    },
  );

  it('refuses a commit whose CI failed, naming the job', () => {
    const run = green(CODE, {
      conclusion: 'failure',
      jobs: green(CODE).jobs.map((j, i) => (i === 1 ? { ...j, conclusion: 'failure' } : j)),
    });
    const text = refusal(decide(input({ runs: { [CODE]: [run] } })));
    expect(text).toContain(`job "${REQUIRED_JOBS[1]}" of run 1 ended as failure`);
    expect(text).toContain(CODE.slice(0, 12));
  });

  it('[S14.1] refuses a commit with no CI run', () => {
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

  // Isolate status from conclusion. Even a stale success must not pass an unfinished run or job.
  it('[S14.1] refuses an unfinished run even when its conclusion and every job say success', () => {
    const run = green(CODE, { status: 'in_progress' });
    expect(decide(input({ runs: { [CODE]: [run] } })).ok).toBe(false);
  });

  it('[S14.1] refuses an unfinished required job even when both conclusions say success', () => {
    const jobs = green(CODE).jobs.map((job, i) => (i === 0 ? { ...job, status: 'queued' } : job));
    expect(decide(input({ runs: { [CODE]: [green(CODE, { jobs })] } })).ok).toBe(false);
  });

  it.each(['failure', 'skipped', 'cancelled', 'neutral', null])(
    '[S14.1] refuses a completed run with conclusion %s even when every job passed',
    (conclusion) => {
      const run = green(CODE, { conclusion });
      expect(decide(input({ runs: { [CODE]: [run] } })).ok).toBe(false);
    },
  );

  it.each(['failure', 'skipped', 'cancelled', 'neutral', null])(
    '[S14.1] refuses a required job with conclusion %s even when the run says success',
    (c) => {
      const run = green(CODE, {
        jobs: green(CODE).jobs.map((j, i) => (i === 0 ? { ...j, conclusion: c } : j)),
      });
      expect(decide(input({ runs: { [CODE]: [run] } })).ok).toBe(false);
    },
  );

  it('[S14.1] refuses a run missing any required job, even with a similarly named job', () => {
    const jobs = green(CODE).jobs;
    for (const job of jobs) {
      const rest = jobs.filter((other) => other !== job);
      const similar = { ...job, name: `${job.name} (optional)` };
      for (const remaining of [rest, [...rest, similar]]) {
        const run = green(CODE, { jobs: remaining });
        expect(decide(input({ runs: { [CODE]: [run] } })).ok, job.name).toBe(false);
      }
    }
  });

  it('[S14.1] refuses duplicate required jobs even when both succeeded', () => {
    const jobs = green(CODE).jobs;
    for (const conclusion of ['success', 'failure']) {
      const run = green(CODE, { jobs: [...jobs, { ...jobs[0]!, conclusion }] });
      expect(decide(input({ runs: { [CODE]: [run] } })).ok).toBe(false);
    }
  });

  it('[S14.1] releases board-only commits on top of a green code commit', () => {
    const result = decide(
      input({ deployedSha: BOARD2, chain: boardOnTop, treeDiff: ['STATUS.md'] }),
    );
    expect(result.ok).toBe(true);
    expect(result.ok && result.codeSha).toBe(CODE);
  });

  it('[S14.1] counts a green run on a board-only commit on top, which has the same code', () => {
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

  it('[S14.1] refuses when any counted run of the same code is red, even beside a green one', () => {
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
    expect(decide(input({ runs: { [CODE]: [redCode, green(CODE)] } })).ok).toBe(false);
  });

  it('[S14.1] treats a commit that changes STATUS.md and another file as a code commit', () => {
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

  it('[S14.1] does not treat a STATUS.md outside the root as board-only', () => {
    const chain: ChainCommit[] = [
      { sha: BOARD1, files: ['docs/STATUS.md'] },
      { sha: CODE, files: ['a'] },
    ];
    const result = decide(input({ deployedSha: BOARD1, chain, runs: { [CODE]: [green(CODE)] } }));
    expect(result.ok).toBe(false);
  });

  it('[S14.1] refuses a deployed tree that differs from the code commit in more than STATUS.md', () => {
    const text = refusal(
      decide(
        input({ deployedSha: BOARD2, chain: boardOnTop, treeDiff: ['STATUS.md', 'apps/x.ts'] }),
      ),
    );
    expect(text).toContain('apps/x.ts');
  });

  it.each(['refs/heads/feature', 'refs/tags/v1', 'refs/pull/7/merge'])(
    '[S14.1] refuses the ref %s for deploys and signing runs',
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

    it('[S14.1] releases an image tag on an earlier main commit whose CI is green', () => {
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
    ])('[S14.1] refuses %s for a device image release', (_label, over, reason) => {
      expect(refusal(decide(tagged(over)))).toContain(reason);
    });

    it("[S14.1] judges an annotated tag by its commit, and refuses the tag object's id in its place", () => {
      expect(decide(tagged({ deployedSha: CODE, tagCommit: CODE })).ok).toBe(true);
      // Everything read for the object's id looks right, so only the comparison can refuse.
      const asObject = tagged({
        deployedSha: TAG_OBJECT,
        chain: [{ sha: TAG_OBJECT, files: ['apps/api/src/server.ts'] }],
        runs: { [TAG_OBJECT]: [green(TAG_OBJECT)] },
      });
      expect(refusal(decide(asObject))).toContain('not the commit being released');
    });

    it('[S14.1] refuses an image tag for deploys and signing runs', () => {
      expect(refusal(decide(input({ ref: IMAGE_TAG })))).toContain('releases refs/heads/main only');
    });
  });

  it.each(['diverged', 'behind', 'unknown'])(
    '[S14.1] refuses a commit that is not known to be on main (compare %s)',
    (status) => {
      expect(refusal(decide(input({ compareWithMain: status })))).toContain('force-pushed');
    },
  );

  it('[S14.1] refuses when the history read does not start at the deployed commit', () => {
    expect(decide(input({ deployedSha: BOARD1 })).ok).toBe(false);
  });

  it('[S14.1] refuses when no commit in reach changed code, even with green CI on the board', () => {
    const chain: ChainCommit[] = [{ sha: BOARD1, files: ['STATUS.md'] }];
    const runs = { [BOARD1]: [green(BOARD1)] };
    expect(refusal(decide(input({ deployedSha: BOARD1, chain, runs })))).toContain(
      'changed anything but STATUS.md',
    );
  });

  it.each<[string, Partial<CiRun>]>([
    ['another workflow file with the same job names', { path: '.github/workflows/spoof.yml' }],
    ['a pull_request run', { event: 'pull_request' }],
    ['a run on another branch', { headBranch: 'feature' }],
    ['a run from a fork', { headRepository: 'someone/tinnox-cms' }],
    ['a run on another commit', { headSha: BOARD1 }],
  ])('[S14.1] does not count %s as evidence for this code', (_label, over) => {
    expect(refusal(decide(input({ runs: { [CODE]: [green(CODE, over)] } })))).toContain('no run');
    const unrelated = green(CODE, { id: 2, conclusion: 'failure', ...over });
    expect(decide(input({ runs: { [CODE]: [unrelated, green(CODE)] } })).ok).toBe(true);
  });

  // The player workflows must build and sign the commit the guard checked. The image's
  // publish job uses only artifacts. Deploy checks all its jobs in deploy-workflow.test.ts.
  it.each([
    ['player-release.yml', ['ci-guard', 'build', 'sign']],
    ['player-image.yml', ['ci-guard', 'supervisor-on-image-node', 'build-release']],
  ] as const)(
    '[S14.1] %s checks out the event commit from this repository in each release job that uses code',
    (file, names) => {
      const workflow = mapOf(parseWorkflowYaml(readFileSync(`.github/workflows/${file}`, 'utf8')));
      const jobs = mapOf(workflow['jobs']);
      for (const name of names) {
        const checkouts = listOf(mapOf(jobs[name])['steps'])
          .map(mapOf)
          .filter(
            ({ uses }) =>
              typeof uses === 'string' && uses.toLowerCase().startsWith('actions/checkout@'),
          );
        expect(checkouts, name).toHaveLength(1);
        const inputs = mapOf(checkouts[0]?.['with']);
        expect(inputs, name).not.toHaveProperty('ref');
        expect(inputs, name).not.toHaveProperty('repository');
      }
    },
  );

  it('[S14.1] requires exactly the jobs of ci.yml on main, reading the integration parts through their summary', () => {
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
