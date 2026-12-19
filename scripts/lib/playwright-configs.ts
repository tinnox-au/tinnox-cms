// Rules over the repository's Playwright configs, read by scripts/lib/playwright-configs.test.ts
// over every Playwright config in the repository:
// - OTH-05: traces, videos and screenshots stay off, because they would record the sign-in form
//   and its one-time code.
// - Every config is run on every pull request (adoption plan steps 4 and 36): a config that no
//   workflow step runs, directly or through an npm script, checks nothing and nobody notices
//   (tests/playwright.layout.config.ts until step 4). Since step 36 only a step that cannot be
//   skipped counts (CHK-8): one of a workflow that runs on `pull_request` with no filter, in a
//   job and a step with no `if:`, no `continue-on-error` and no `needs` on a job that can be
//   skipped, and not a `--list` or `--help` run. Any `if:` counts as one that can skip, even
//   `always()`: the rule reads the workflow, not the expression. The full suite therefore counts
//   through the parts of .github/workflows/e2e.yml (job e2e-part, each copy a part of the suite
//   by E2E_PART), not the End-to-end job that sums them up (it has `if: always()`), their nightly
//   copies or a hand-dispatched run (D14).
import { posix } from 'node:path';
import { type Yaml, isMap, listOf, mapOf, mayFailQuietly } from './workflow-yaml.ts';

/** A Playwright config file, by name. */
export const PLAYWRIGHT_CONFIG = /(^|\/)playwright(\.[^/]+)?\.config\.[cm]?[jt]s$/;

const RECORDINGS = ['trace', 'video', 'screenshot'] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

// Each option takes a mode string or an object with a mode ({ mode: 'off', size }).
function isOff(value: unknown): boolean {
  return value === 'off' || (isObject(value) && value['mode'] === 'off');
}

/**
 * One problem per recording option that is not off. The top-level `use` must say 'off' for
 * each, so the intent is visible; a project's `use` may leave one out and inherit it.
 * @param config the config's default export
 */
export function recordingProblems(path: string, config: unknown): string[] {
  const fix = `set it to 'off' in ${path}: a recording would hold the sign-in form and its one-time code (OTH-05)`;
  const top = isObject(config) && isObject(config['use']) ? config['use'] : {};
  const problems = RECORDINGS.filter((option) => !isOff(top[option])).map(
    (option) => `${path}: use.${option} is not 'off'; ${fix}`,
  );
  const projects = isObject(config) && Array.isArray(config['projects']) ? config['projects'] : [];
  for (const [index, project] of projects.entries()) {
    const use = isObject(project) && isObject(project['use']) ? project['use'] : {};
    const name =
      isObject(project) && typeof project['name'] === 'string' ? project['name'] : `#${index}`;
    for (const option of RECORDINGS) {
      if (option in use && !isOff(use[option])) {
        problems.push(`${path}: project ${name} sets use.${option} other than 'off'; ${fix}`);
      }
    }
  }
  return problems;
}

/** A `run:` step of a workflow: its command, where it runs, and why it may not run. */
export interface RunStep {
  readonly command: string;
  /** The step's `name:`, when it has one (check:controls reads a control id in it). */
  readonly name?: string;
  /** The working directory, from the repository root; '' for the root. */
  readonly cwd: string;
  /** "<workflow> job <id>, step <n>", for messages. */
  readonly where: string;
  /** Why the step can be skipped on a pull request, or null when it cannot. */
  readonly gate: string | null;
}

// A pull_request trigger with a filter skips some pull requests (D14).
function pullRequestGate(on: Yaml | undefined): string | null {
  const triggers = typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(mapOf(on));
  if (!triggers.includes('pull_request')) return 'the workflow does not run on pull_request';
  const filter = isMap(on) ? on['pull_request'] : null;
  return filter === null || filter === undefined || Object.keys(mapOf(filter)).length === 0
    ? null
    : 'its pull_request trigger has a filter';
}

function workingDirectory(holder: Yaml | undefined): string | undefined {
  const dir = mapOf(mapOf(mapOf(holder)['defaults'])['run'])['working-directory'];
  return typeof dir === 'string' ? dir : undefined;
}

/**
 * The `run:` steps of a workflow read by parseWorkflowYaml, each with its working directory
 * (the step's `working-directory`, else the job's or the workflow's `defaults.run`) and the
 * reason it can be skipped on a pull request, if any.
 * @param name the workflow's path, for messages
 */
export function workflowRunSteps(name: string, workflow: Yaml): RunStep[] {
  const root = mapOf(workflow);
  const workflowGate = pullRequestGate(root['on']);
  const jobs = mapOf(root['jobs']);
  const gates = new Map<string, string | null>();
  const jobGate = (id: string, seen: ReadonlySet<string>): string | null => {
    const known = gates.get(id);
    if (known !== undefined) return known;
    const job = mapOf(jobs[id]);
    const needs = typeof job['needs'] === 'string' ? [job['needs']] : listOf(job['needs']);
    let gate: string | null = null;
    if (job['if'] !== undefined) gate = `job ${id} has \`if:\``;
    else if (mayFailQuietly(job['continue-on-error'])) gate = `job ${id} may fail quietly`;
    for (const need of needs) {
      if (gate !== null || typeof need !== 'string' || seen.has(need)) continue;
      if (jobGate(need, new Set([...seen, need])) !== null) {
        gate = `job ${id} needs job ${need}, which can be skipped`;
      }
    }
    gates.set(id, gate);
    return gate;
  };
  const steps: RunStep[] = [];
  for (const [id, value] of Object.entries(jobs)) {
    const job = mapOf(value);
    for (const [index, item] of listOf(job['steps']).entries()) {
      const step = mapOf(item);
      const command = step['run'];
      if (typeof command !== 'string') continue;
      const dir = step['working-directory'];
      const cwd =
        typeof dir === 'string' ? dir : (workingDirectory(job) ?? workingDirectory(root) ?? '');
      const stepGate =
        step['if'] !== undefined
          ? 'the step has `if:`'
          : mayFailQuietly(step['continue-on-error'])
            ? 'the step may fail quietly'
            : null;
      steps.push({
        command,
        ...(typeof step['name'] === 'string' ? { name: step['name'] } : {}),
        cwd: within('', cwd),
        where: `${name} job ${id}, step ${index + 1}`,
        gate: workflowGate ?? jobGate(id, new Set([id])) ?? stepGate,
      });
    }
  }
  return steps;
}

function unquote(value: string): string {
  return /^(['"]).*\1$/.test(value) ? value.slice(1, -1) : value;
}

/** A package.json of the repository: the root (dir '') or a workspace. */
export interface NpmPackage {
  /** from the repository root, with forward slashes; '' for the root package */
  readonly dir: string;
  readonly name: string;
  readonly scripts: Readonly<Record<string, string>>;
}

// npm's aliases for `npm run <script>`, and the commands that run the script of their own name.
const NPM_RUN = new Set(['run', 'run-script', 'rum', 'urn']);
const NPM_LIFECYCLE: Readonly<Record<string, string>> = {
  test: 'test',
  t: 'test',
  tst: 'test',
  start: 'start',
  stop: 'stop',
  restart: 'restart',
};
const CONFIG_EXTENSIONS = ['ts', 'js', 'mts', 'mjs', 'cts', 'cjs'];

/** A shell command and the directory it starts in, from the repository root ('' for the root). */
export interface Command {
  readonly command: string;
  readonly cwd: string;
}

// A directory no rule can name: after `cd` to an absolute path, a variable, `~` or `-`, or out
// of the repository. A config found from there is not counted, so the rule errs towards a finding.
const ELSEWHERE = '\0elsewhere';

function within(dir: string, path: string): string {
  if (dir === ELSEWHERE || /^[/~$-]/.test(path) || path.includes('$')) return ELSEWHERE;
  const joined = posix.normalize(posix.join(dir, path));
  if (joined === '..' || joined.startsWith('../')) return ELSEWHERE;
  return joined === '.' ? '' : joined.replace(/\/$/, '');
}

/**
 * The Playwright configs that the given commands run: `playwright test` with its `-c` or
 * `--config` option (a file or a folder), or the config Playwright finds in its working directory
 * without one; through `npx` or `npm exec` (`-w`, `--workspace`), after `cd` in the same command,
 * and through npm scripts of the root package or a workspace (`npm run x`, `npm test`, `-w`,
 * `--workspace`, `--workspaces`, arguments after `--`). A `--list` or `--help` run runs no test,
 * so it does not count. It reads commands only: which steps may count is the caller's choice
 * (unrunConfigProblems passes only the steps that cannot be skipped).
 * @param commands shell commands, each with the directory it starts in
 * @param configs every Playwright config in the repository, from the repository root
 */
export function configsRunBy(
  commands: readonly Command[],
  packages: readonly NpmPackage[],
  configs: readonly string[],
): Set<string> {
  const run = new Set<string>();
  const known = new Set(configs);
  const defaultConfig = (dir: string): string[] =>
    CONFIG_EXTENSIONS.map((ext) => posix.join(dir, `playwright.config.${ext}`)).filter((path) =>
      known.has(path),
    );

  const visit = (command: string, cwd: string, depth: number): void => {
    // A script that calls itself would never end; npm itself would loop too.
    if (depth > 20) return;
    let here = cwd;
    for (const simple of command.split(/&&|\|\||[;|\n]/)) {
      const words = simple
        .trim()
        .split(/\s+/)
        .map(unquote)
        .filter((word) => word !== '');
      // Leading environment assignments (CI=true npm test) do not change what runs.
      while (words[0] !== undefined && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift();
      const [first, second] = words;
      if (first === 'cd') here = within(here, second ?? '~');
      else if (first === 'npx') exec(words.slice(1), here);
      else if (first === 'npm' && (second === 'exec' || second === 'x')) exec(words.slice(2), here);
      else if (first === 'npm') npmScript(words.slice(1), here, depth);
      else playwright(words, here);
    }
  };

  // `playwright test` and its options, run in `cwd`.
  const playwright = (words: readonly string[], cwd: string): void => {
    const [bin, command, ...args] = words;
    const isPlaywright = bin === 'playwright' || bin?.endsWith('/playwright') === true;
    if (!isPlaywright || command !== 'test' || cwd === ELSEWHERE) return;
    if (args.some((arg) => arg === '--list' || arg === '--help' || arg === '-h')) return;
    const option = configOption(args);
    if (option === null) {
      for (const path of defaultConfig(cwd)) run.add(path);
      return;
    }
    const path = within(cwd, option);
    for (const found of known.has(path) ? [path] : defaultConfig(path)) run.add(found);
  };

  // `npx` and `npm exec`: their own options, then the command, in each named workspace.
  const exec = (args: readonly string[], cwd: string): void => {
    const named: string[] = [];
    let all = false;
    let index = 0;
    for (; index < args.length; index += 1) {
      const arg = args[index] ?? '';
      if (arg === '--') {
        index += 1;
        break;
      }
      if (!arg.startsWith('-')) break;
      if (arg === '-w' || arg === '--workspace') named.push(args[(index += 1)] ?? '');
      else if (arg.startsWith('--workspace=')) named.push(arg.slice('--workspace='.length));
      else if (arg === '--workspaces' || arg === '-ws') all = true;
      else if (arg === '-p' || arg === '--package') index += 1;
    }
    for (const dir of workspaceDirs(named, all, cwd)) playwright(args.slice(index), dir);
  };

  const workspaceDirs = (named: readonly string[], all: boolean, cwd: string): string[] =>
    all
      ? packages.filter((pkg) => pkg.dir !== '').map((pkg) => pkg.dir)
      : named.length > 0
        ? packages
            .filter((pkg) =>
              named.some((name) => name === pkg.name || posix.normalize(name) === pkg.dir),
            )
            .map((pkg) => pkg.dir)
        : [cwd];

  const npmScript = (args: readonly string[], cwd: string, depth: number): void => {
    const [command, ...rest] = args;
    if (command === undefined) return;
    let script: string | undefined;
    let options: readonly string[];
    if (NPM_RUN.has(command)) {
      [script, ...options] = rest;
    } else {
      script = NPM_LIFECYCLE[command];
      options = rest;
    }
    if (script === undefined) return;
    const separator = options.indexOf('--');
    const extra = separator === -1 ? [] : options.slice(separator + 1);
    const flags = separator === -1 ? options : options.slice(0, separator);
    const named: string[] = [];
    let all = false;
    for (let index = 0; index < flags.length; index += 1) {
      const flag = flags[index] ?? '';
      if (flag === '-w' || flag === '--workspace') named.push(flags[(index += 1)] ?? '');
      else if (flag.startsWith('--workspace=')) named.push(flag.slice('--workspace='.length));
      else if (flag === '--workspaces' || flag === '-ws') all = true;
    }
    for (const dir of workspaceDirs(named, all, cwd)) {
      const body = packages.find((pkg) => pkg.dir === dir)?.scripts[script];
      if (body !== undefined) visit([body, ...extra].join(' '), dir, depth + 1);
    }
  };

  for (const { command, cwd } of commands) visit(command, cwd, 0);
  return run;
}

function configOption(args: readonly string[]): string | null {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    if (arg === '-c' || arg === '--config') return args[index + 1] ?? null;
    if (arg.startsWith('--config=')) return arg.slice('--config='.length);
  }
  return null;
}

/**
 * One problem per Playwright config that no CI step runs on every pull request: none runs it
 * at all, or only steps that can be skipped do (RunStep.gate).
 */
export function unrunConfigProblems(
  configs: readonly string[],
  steps: readonly RunStep[],
  packages: readonly NpmPackage[],
): string[] {
  const ungated = configsRunBy(
    steps.filter((step) => step.gate === null),
    packages,
    configs,
  );
  return configs
    .filter((path) => !ungated.has(path))
    .sort()
    .map((path) => {
      const gated = steps.filter(
        (step) => step.gate !== null && configsRunBy([step], packages, configs).has(path),
      );
      if (gated.length === 0) {
        return `${path} is run by no CI step: add one (\`npx playwright test -c ${path}\`, or an npm script that runs it) to the job that has what it needs, job quality-browser of .github/workflows/ci.yml for a config that needs no service or job e2e-part of .github/workflows/e2e.yml for one that needs the stack, or delete the config if nothing needs it`;
      }
      const why = gated.map((step) => `${step.where}: ${step.gate ?? ''}`).join('; ');
      return `${path} is run only by steps that can be skipped on a pull request (${why}): run it in a step and job with no \`if:\`, \`continue-on-error\` or \`needs\` on such a job, of a workflow whose pull_request trigger has no filter, as job e2e-part of .github/workflows/e2e.yml runs the full suite in parts (D14, CHK-8)`;
    });
}
