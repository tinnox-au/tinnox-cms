// CMS-66: the Deploy workflow (.github/workflows/deploy.yml) releases a commit only when the
// code in it has passed CI. The status board (STATUS.md) is changed by one-commit pushes to
// main that CI's path filter skips, so the newest commit on main often has no CI run; what
// must be green is the newest commit that changed anything else, and the deployed tree must
// equal that commit's tree apart from STATUS.md. Player release asks the same, and so does the
// device image release (.github/workflows/player-image.yml, CMS-294), which runs on a tag of a
// commit of main.
//
// The decision is pure, over the commits and the CI runs the wrapper (scripts/deploy-guard.ts)
// reads from git and from GitHub's API, so scripts/lib/deploy-guard.test.ts holds it without
// GitHub. Every doubt refuses: no run, a run not finished, skipped, cancelled or failed, a run
// of another workflow file, event, branch or repository, or a red run beside a green one.

/** The one file a commit may change and still not need CI of its own. Root only. */
export const BOARD_FILE = 'STATUS.md';
/** The workflow whose runs count, by path: the name is not checked (another file may copy it). */
export const CI_WORKFLOW_PATH = '.github/workflows/ci.yml';
/** The events of ci.yml that run on main itself. A pull_request run tests another commit. */
export const CI_EVENTS: readonly string[] = ['push', 'workflow_dispatch'];
/** The branch every run must be on, and the only ref Deploy and Player release may release. */
export const MAIN_BRANCH = 'main';
export const MAIN_REF = `refs/heads/${MAIN_BRANCH}`;
/** What every ref the device image release may release starts with; a branch's never does. */
export const IMAGE_TAG_REF = 'refs/tags/player-image-v';
/**
 * The jobs of ci.yml, by their `name:` (the check names): each must have succeeded. The test
 * fails when ci.yml no longer has a job of one of these names, or has one that is not here, but
 * for the integration tests' parts: a matrix job, read through job integration, which fails
 * unless every part passed.
 */
export const REQUIRED_JOBS: readonly string[] = [
  'Lint, format, repository checks, types, build, audit',
  'Unit tests',
  'Component and layout tests (Chromium)',
  'Lint, types, unit tests, build, audit',
  'Integration and security-boundary tests (PostgreSQL, API, media worker)',
  'Secret scan (gitleaks)',
  'Shipped API image (arm64 container, PostgreSQL, Keycloak, media worker)',
  'Semantic SAST',
];
/** How far back along main's first-parent history a code commit is looked for. */
export const MAX_COMMITS = 200;

/** One commit of main's first-parent history, newest first, from the deployed commit down. */
export interface ChainCommit {
  readonly sha: string;
  /** The paths it changed against its first parent (every path for a root commit), no renames. */
  readonly files: readonly string[];
}

export interface CiJob {
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
}

/** One workflow run with the jobs of its latest attempt. */
export interface CiRun {
  readonly id: number;
  readonly path: string;
  readonly event: string;
  readonly headBranch: string | null;
  readonly headSha: string;
  readonly headRepository: string | null;
  readonly status: string;
  readonly conclusion: string | null;
  readonly jobs: readonly CiJob[];
}

export type CodeCommit =
  | {
      readonly ok: true;
      /** The newest commit that changed more than the board. */
      readonly codeSha: string;
      /** The deployed commit down to the code commit: each has the code commit's tree, board apart. */
      readonly sameCode: readonly string[];
    }
  | { readonly ok: false; readonly message: string };

const short = (sha: string): string => sha.slice(0, 12);

export function onlyBoard(files: readonly string[]): boolean {
  return files.every((file) => file === BOARD_FILE);
}

/** The newest commit of the chain that changed a file other than the board. */
export function findCodeCommit(chain: readonly ChainCommit[]): CodeCommit {
  const sameCode: string[] = [];
  for (const commit of chain) {
    sameCode.push(commit.sha);
    if (!onlyBoard(commit.files)) return { ok: true, codeSha: commit.sha, sameCode };
  }
  return {
    ok: false,
    message: `none of the ${chain.length} newest commits of main up to ${short(chain[0]?.sha ?? '?')} changed anything but ${BOARD_FILE}; refusing to release`,
  };
}

/** Why a run does not count for a commit, or null when it does. */
export function runMismatch(run: CiRun, sha: string, repository: string): string | null {
  if (run.path !== CI_WORKFLOW_PATH) return `it is a run of ${run.path}, not ${CI_WORKFLOW_PATH}`;
  if (run.headSha !== sha) return `it ran on ${short(run.headSha)}`;
  if (!CI_EVENTS.includes(run.event)) return `it ran for a ${run.event} event`;
  if (run.headBranch !== MAIN_BRANCH) return `it ran on the branch ${run.headBranch ?? '(none)'}`;
  if (run.headRepository !== repository)
    return `it ran for the repository ${run.headRepository ?? '(none)'}`;
  return null;
}

/** What is not green in one counted run, empty when everything required succeeded. */
export function runProblems(run: CiRun): string[] {
  const problems: string[] = [];
  if (run.status !== 'completed') problems.push(`run ${run.id} is ${run.status}`);
  else if (run.conclusion !== 'success')
    problems.push(`run ${run.id} ended as ${run.conclusion ?? 'nothing'}`);
  for (const name of REQUIRED_JOBS) {
    const jobs = run.jobs.filter((job) => job.name === name);
    const [job] = jobs;
    if (job === undefined) problems.push(`run ${run.id} has no job "${name}"`);
    else if (jobs.length > 1) problems.push(`run ${run.id} has ${jobs.length} jobs "${name}"`);
    else if (job.status !== 'completed')
      problems.push(`job "${name}" of run ${run.id} is ${job.status}`);
    else if (job.conclusion !== 'success')
      problems.push(`job "${name}" of run ${run.id} ended as ${job.conclusion ?? 'nothing'}`);
  }
  return problems;
}

export interface GuardInput {
  /** owner/name, from GITHUB_REPOSITORY. */
  readonly repository: string;
  /** The ref the release was started on, from GITHUB_REF. */
  readonly ref: string;
  /**
   * Given by the device image release only, which releases a player-image-v* tag and nothing
   * else: the commit the tag names on GitHub now, an annotated tag followed to its commit.
   * Without it, main is the only ref released.
   */
  readonly tagCommit?: string;
  /** The commit being released, from GITHUB_SHA. */
  readonly deployedSha: string;
  /**
   * GitHub's compare status of the deployed commit against main's tip now: `identical` or
   * `ahead` (main has commits after it) mean the deployed commit is on main.
   */
  readonly compareWithMain: string;
  /** Main's first-parent history from the deployed commit, newest first. */
  readonly chain: readonly ChainCommit[];
  /** The paths that differ between the code commit's tree and the deployed tree, no renames. */
  readonly treeDiff: readonly string[];
  /** Every run of the CI workflow GitHub lists for each commit of `sameCode`. */
  readonly runs: Readonly<Record<string, readonly CiRun[]>>;
}

export type GuardResult =
  | { readonly ok: true; readonly codeSha: string; readonly lines: readonly string[] }
  | { readonly ok: false; readonly lines: readonly string[] };

/**
 * Release only if: the release runs on main (the device image's: on its tag, which names the
 * deployed commit), the deployed commit is on main, the code commit's tree equals the
 * deployed tree apart from the board, at least one run of ci.yml on main counts for a commit
 * with that code, and every counted run is finished and green in every required job.
 */
export function decide(input: GuardInput): GuardResult {
  const refuse = (...lines: string[]): GuardResult => ({ ok: false, lines });
  const deployed = short(input.deployedSha);
  if (input.tagCommit === undefined) {
    if (input.ref !== MAIN_REF)
      return refuse(`Deploy was started on ${input.ref}; it releases ${MAIN_REF} only`);
  } else {
    if (!input.ref.startsWith(IMAGE_TAG_REF))
      return refuse(
        `the image release was started on ${input.ref}; it releases ${IMAGE_TAG_REF}* only`,
      );
    if (input.tagCommit !== input.deployedSha)
      return refuse(
        `${input.ref} names ${short(input.tagCommit)}, not the commit being released, ${deployed}`,
      );
  }
  if (input.compareWithMain !== 'identical' && input.compareWithMain !== 'ahead')
    return refuse(
      `${deployed} is not on ${MAIN_BRANCH} now (compare: ${input.compareWithMain}); was ${MAIN_BRANCH} force-pushed?`,
    );
  if (input.chain[0]?.sha !== input.deployedSha)
    return refuse(`the history read does not start at ${deployed}`);
  const code = findCodeCommit(input.chain);
  if (!code.ok) return refuse(code.message);
  const codeSha = short(code.codeSha);
  if (!onlyBoard(input.treeDiff))
    return refuse(
      `${deployed} differs from ${codeSha}, the newest commit that changed code, in more than ${BOARD_FILE}: ${input.treeDiff.filter((f) => f !== BOARD_FILE).join(', ')}`,
    );

  const lines: string[] = [
    code.codeSha === input.deployedSha
      ? `${deployed} is the newest commit on ${MAIN_BRANCH} that changed more than ${BOARD_FILE}`
      : `${deployed} differs only in ${BOARD_FILE} from ${codeSha}, the newest commit on ${MAIN_BRANCH} that changed more`,
  ];
  const problems: string[] = [];
  let counted = 0;
  for (const sha of code.sameCode) {
    for (const run of input.runs[sha] ?? []) {
      const mismatch = runMismatch(run, sha, input.repository);
      if (mismatch !== null) {
        lines.push(`ignored run ${run.id} for ${short(sha)}: ${mismatch}`);
        continue;
      }
      counted += 1;
      const found = runProblems(run);
      if (found.length === 0) lines.push(`run ${run.id} of CI on ${short(sha)} is green`);
      problems.push(...found.map((p) => `${short(sha)}: ${p}`));
    }
  }
  if (counted === 0)
    return refuse(
      ...lines,
      `no run of ${CI_WORKFLOW_PATH} on ${MAIN_BRANCH} (push or workflow_dispatch) for ${codeSha} or a board-only commit after it; run CI on ${MAIN_BRANCH} (Actions, CI, Run workflow) and start the release again`,
    );
  if (problems.length > 0)
    return refuse(...lines, ...problems, `CI for ${codeSha} is not green; refusing to release`);
  return { ok: true, codeSha: code.codeSha, lines: [...lines, `CI for ${codeSha} is green`] };
}
