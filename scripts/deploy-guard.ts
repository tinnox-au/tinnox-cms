// The CI guard of the Deploy, Player release and Player image workflows (CMS-66, CMS-294): reads
// main's history from the checkout and the CI runs from GitHub's API (`gh api`, with GH_TOKEN),
// then lets scripts/lib/deploy-guard.ts decide. Exits 1, with the reason as an error annotation,
// unless the release may go ahead.
// Run with plain Node (type stripping), no `npm ci`: it imports nothing but Node's own modules and
// that file. Needs the whole history (fetch-depth: 0). `--image-tag`, given by player-image.yml
// only, releases a player-image-v* tag in place of main.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import {
  CI_WORKFLOW_PATH,
  type ChainCommit,
  type CiJob,
  type CiRun,
  MAIN_BRANCH,
  MAX_COMMITS,
  decide,
  findCodeCommit,
  onlyBoard,
} from './lib/deploy-guard.ts';

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

function run(command: string, args: readonly string[]): string {
  return execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const paths = (output: string): string[] => output.split('\0').filter((p) => p !== '');

/** Main's first-parent history from `sha`, newest first, read until the first code commit. */
function readChain(sha: string): ChainCommit[] {
  const shas = run('git', ['rev-list', '--first-parent', `--max-count=${MAX_COMMITS}`, sha])
    .split('\n')
    .filter((s) => s !== '');
  const chain: ChainCommit[] = [];
  for (const commit of shas) {
    const [, parent] = run('git', ['rev-list', '--parents', '-n', '1', commit]).trim().split(' ');
    const files = paths(
      parent === undefined
        ? run('git', [
            'diff-tree',
            '--root',
            '-r',
            '--no-renames',
            '--ignore-submodules=none',
            '--name-only',
            '-z',
            commit,
          ])
        : run('git', [
            'diff',
            '--no-renames',
            '--ignore-submodules=none',
            '--name-only',
            '-z',
            parent,
            commit,
          ]),
    );
    chain.push({ sha: commit, files });
    if (!onlyBoard(files)) break;
  }
  return chain;
}

/** Each page's array under `key`, flattened: `gh api --paginate --slurp`. */
function apiList<T>(path: string, key: string): T[] {
  const pages = JSON.parse(run('gh', ['api', '--paginate', '--slurp', path])) as Record<
    string,
    T[]
  >[];
  return pages.flatMap((page) => page[key] ?? []);
}

interface ApiCompare {
  status: string;
}

interface ApiCommit {
  sha: string;
}

interface ApiRun {
  id: number;
  path: string;
  event: string;
  head_branch: string | null;
  head_sha: string;
  head_repository: { full_name: string } | null;
  status: string;
  conclusion: string | null;
}

function readRuns(repository: string, sha: string): CiRun[] {
  const workflow = CI_WORKFLOW_PATH.split('/').at(-1) ?? '';
  const runs = apiList<ApiRun>(
    `repos/${repository}/actions/workflows/${workflow}/runs?head_sha=${sha}&per_page=100`,
    'workflow_runs',
  );
  return runs.map((r) => ({
    id: r.id,
    path: r.path,
    event: r.event,
    headBranch: r.head_branch,
    headSha: r.head_sha,
    headRepository: r.head_repository?.full_name ?? null,
    status: r.status,
    conclusion: r.conclusion,
    jobs: apiList<CiJob>(
      `repos/${repository}/actions/runs/${r.id}/jobs?filter=latest&per_page=100`,
      'jobs',
    ).map((j) => ({ name: j.name, status: j.status, conclusion: j.conclusion })),
  }));
}

/**
 * The commit a tag names on GitHub now: the API follows an annotated tag to its commit. By the
 * whole ref (refs/tags/...), so a branch of the same name is never read in its place.
 */
function readTagCommit(repository: string, ref: string): string {
  return (JSON.parse(run('gh', ['api', `repos/${repository}/commits/${ref}`])) as ApiCommit).sha;
}

function main(): void {
  const repository = env('GITHUB_REPOSITORY');
  const ref = env('GITHUB_REF');
  const deployedSha = env('GITHUB_SHA');
  const tagCommit = process.argv.includes('--image-tag')
    ? readTagCommit(repository, ref)
    : undefined;
  const chain = readChain(deployedSha);
  const code = findCodeCommit(chain);
  const compare = JSON.parse(
    run('gh', ['api', `repos/${repository}/compare/${deployedSha}...${MAIN_BRANCH}`]),
  ) as ApiCompare;
  const runs: Record<string, CiRun[]> = {};
  let treeDiff: string[] = [];
  if (code.ok) {
    treeDiff = paths(
      run('git', [
        'diff',
        '--no-renames',
        '--ignore-submodules=none',
        '--name-only',
        '-z',
        code.codeSha,
        deployedSha,
      ]),
    );
    for (const sha of code.sameCode) runs[sha] = readRuns(repository, sha);
  }
  const result = decide({
    repository,
    ref,
    ...(tagCommit === undefined ? {} : { tagCommit }),
    deployedSha,
    compareWithMain: compare.status,
    chain,
    treeDiff,
    runs,
  });
  for (const line of result.lines) console.log(line);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary !== undefined && summary !== '')
    appendFileSync(
      summary,
      `### CI guard: ${result.ok ? 'passed' : 'refused'}\n\n${result.lines.map((l) => `- ${l}`).join('\n')}\n`,
    );
  if (!result.ok) {
    console.log(`::error::release refused: ${result.lines.at(-1) ?? ''}`);
    process.exitCode = 1;
  }
}

try {
  main();
} catch (error) {
  console.log(`::error::release refused: the CI guard failed: ${(error as Error).message}`);
  process.exitCode = 1;
}
