import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import {
  type NpmPackage,
  PLAYWRIGHT_CONFIG,
  type RunStep,
  configsRunBy,
  recordingProblems,
  unrunConfigProblems,
  workflowRunSteps,
} from './playwright-configs.ts';
import { parseWorkflowYaml } from './workflow-yaml.ts';

const OFF = { trace: 'off', video: 'off', screenshot: 'off' };

describe('recordingProblems (OTH-05)', () => {
  it('passes a config with every recording off, in either form', () => {
    expect(recordingProblems('a.config.ts', { use: OFF })).toEqual([]);
    expect(
      recordingProblems('a.config.ts', {
        use: {
          trace: { mode: 'off' },
          video: { mode: 'off', size: { width: 1, height: 1 } },
          screenshot: 'off',
        },
        projects: [{ name: 'chromium', use: { viewport: { width: 1, height: 1 } } }],
      }),
    ).toEqual([]);
  });

  it('fails a recording that is on, and one left to the default', () => {
    expect(
      recordingProblems('tests/a.config.ts', { use: { trace: 'on-first-retry', video: 'off' } }),
    ).toEqual([
      "tests/a.config.ts: use.trace is not 'off'; set it to 'off' in tests/a.config.ts: a recording would hold the sign-in form and its one-time code (OTH-05)",
      "tests/a.config.ts: use.screenshot is not 'off'; set it to 'off' in tests/a.config.ts: a recording would hold the sign-in form and its one-time code (OTH-05)",
    ]);
  });

  it('fails a project that turns a recording back on', () => {
    expect(
      recordingProblems('a.config.ts', {
        use: OFF,
        projects: [{ name: 'chromium', use: { video: { mode: 'retain-on-failure' } } }],
      }),
    ).toEqual([
      "a.config.ts: project chromium sets use.video other than 'off'; set it to 'off' in a.config.ts: a recording would hold the sign-in form and its one-time code (OTH-05)",
    ]);
  });

  it('recognises Playwright config names', () => {
    expect(
      [
        'tests/playwright.config.ts',
        'tests/playwright.layout.config.ts',
        'playwright.config.mjs',
      ].every((path) => PLAYWRIGHT_CONFIG.test(path)),
    ).toBe(true);
    expect(PLAYWRIGHT_CONFIG.test('tests/playwright/helpers.ts')).toBe(false);
  });
});

const stepsOf = (workflow: string[]): RunStep[] =>
  workflowRunSteps('w.yml', parseWorkflowYaml(workflow.join('\n')));

describe('workflowRunSteps (step 36, CHK-8)', () => {
  it('reads one-line, quoted and block run steps with their working directory', () => {
    const workflow = [
      'on:',
      '  pull_request:',
      'defaults:',
      '  run:',
      '    working-directory: apps',
      'jobs:',
      '  quality:',
      '    defaults:',
      '      run:',
      '        working-directory: ./tests/',
      '    steps:',
      '      - run: npm ci',
      "      - run: 'npx playwright test -c a.config.ts' # quoted",
      '      - name: Two lines',
      '        run: |',
      '          npm run build',
      '          npm test',
      '        working-directory: .',
      '      - run: >-',
      '          npx playwright test',
      '          --config b.config.ts',
      '      - uses: actions/checkout@0000000000000000000000000000000000000000',
      '  other:',
      '    steps:',
      '      - run: npm test',
    ];
    expect(stepsOf(workflow).map(({ command, cwd, gate }) => ({ command, cwd, gate }))).toEqual([
      { command: 'npm ci', cwd: 'tests', gate: null },
      { command: 'npx playwright test -c a.config.ts', cwd: 'tests', gate: null },
      { command: 'npm run build\nnpm test\n', cwd: '', gate: null },
      { command: 'npx playwright test --config b.config.ts', cwd: 'tests', gate: null },
      { command: 'npm test', cwd: 'apps', gate: null },
    ]);
    expect(stepsOf(workflow)[4]?.where).toBe('w.yml job other, step 1');
  });

  it('counts a step on every pull request only with no gate on its workflow, job or step', () => {
    const job = (lines: string[]): string[] => [
      'on: [push, pull_request]',
      'jobs:',
      '  a:',
      ...lines,
      '    steps:',
      '      - run: npx playwright test',
    ];
    const gates = (workflow: string[]): (string | null)[] =>
      stepsOf(workflow).map((step) => step.gate);
    expect(gates(job([]))).toEqual([null]);
    expect(gates(job(["    if: ${{ github.event_name == 'workflow_dispatch' }}"]))).toEqual([
      'job a has `if:`',
    ]);
    expect(gates(job(['    continue-on-error: true']))).toEqual(['job a may fail quietly']);
    expect(gates(job(['    continue-on-error: false']))).toEqual([null]);
    expect(
      gates([
        'on: pull_request',
        'jobs:',
        '  b:',
        "    if: github.ref == 'refs/heads/main'",
        '    steps: []',
        '  a:',
        '    needs: [b]',
        '    steps:',
        '      - run: npx playwright test',
        '  c:',
        '    steps:',
        '      - run: npx playwright test',
        '        if: ${{ always() }}',
        '      - run: npx playwright test',
        '        continue-on-error: true',
      ]),
    ).toEqual([
      'job a needs job b, which can be skipped',
      'the step has `if:`',
      'the step may fail quietly',
    ]);
  });

  it('gates every step of a workflow that is dispatched by hand, scheduled or filtered', () => {
    const gates = (on: string[]): (string | null)[] =>
      stepsOf([...on, 'jobs:', '  a:', '    steps:', '      - run: npm test']).map(
        (step) => step.gate,
      );
    expect(gates(['on:', '  workflow_dispatch:'])).toEqual([
      'the workflow does not run on pull_request',
    ]);
    expect(gates(['on:', '  schedule:', "    - cron: '0 3 * * *'", '  push:'])).toEqual([
      'the workflow does not run on pull_request',
    ]);
    expect(gates(['on:', '  pull_request:', "    paths: ['apps/**']"])).toEqual([
      'its pull_request trigger has a filter',
    ]);
    expect(gates(['on:', '  pull_request: {}', '  workflow_dispatch:'])).toEqual([null]);
  });
});

describe('configsRunBy (steps 4 and 36)', () => {
  const configs = [
    'tests/playwright.config.ts',
    'tests/playwright.layout.config.ts',
    'playwright.config.mjs',
  ];
  const packages: NpmPackage[] = [
    {
      dir: '',
      name: 'root',
      scripts: {
        'test:e2e': 'npm run e2e -w @tinnox/tests',
        'test:layout': 'CI=1 playwright test --config=tests/playwright.layout.config.ts',
        test: 'vitest run',
        loop: 'npm run loop',
      },
    },
    { dir: 'tests', name: '@tinnox/tests', scripts: { e2e: 'playwright test' } },
  ];
  const runBy = (...commands: string[]): string[] =>
    [
      ...configsRunBy(
        commands.map((command) => ({ command, cwd: '' })),
        packages,
        configs,
      ),
    ].sort();

  it('reads -c, --config and --config= relative to the working directory', () => {
    expect(runBy('npx playwright test -c tests/playwright.layout.config.ts')).toEqual([
      'tests/playwright.layout.config.ts',
    ]);
    expect(runBy('npx --yes playwright test --config ./tests/playwright.config.ts')).toEqual([
      'tests/playwright.config.ts',
    ]);
    expect(runBy('npm run test:layout')).toEqual(['tests/playwright.layout.config.ts']);
  });

  it('finds the config in the working directory, or in a folder given as the config', () => {
    expect(runBy('npx playwright test')).toEqual(['playwright.config.mjs']);
    expect(runBy('npx playwright test -c tests')).toEqual(['tests/playwright.config.ts']);
  });

  it('follows npm scripts into workspaces, and arguments after --', () => {
    expect(runBy('npm run test:e2e')).toEqual(['tests/playwright.config.ts']);
    expect(runBy('npm run e2e --workspace=tests -- -c playwright.layout.config.ts')).toEqual([
      'tests/playwright.layout.config.ts',
    ]);
    expect(runBy('npm ci && npm run e2e --workspaces --if-present')).toEqual([
      'tests/playwright.config.ts',
    ]);
  });

  it('runs nothing for another tool, a command that only names a config, `playwright install`, a missing script or a loop', () => {
    expect(
      runBy(
        'npm test',
        'npm run loop',
        'cat tests/playwright.layout.config.ts',
        'npx playwright install --with-deps chromium',
        'npm run e2e',
      ),
    ).toEqual([]);
  });

  it('follows cd, npm exec and the working directory of the step (CHK-8)', () => {
    expect(runBy('cd tests && npx playwright test')).toEqual(['tests/playwright.config.ts']);
    expect(
      runBy('cd tests; cd ..; npx playwright test -c tests/playwright.layout.config.ts'),
    ).toEqual(['tests/playwright.layout.config.ts']);
    expect(runBy('cd tests && npm run e2e')).toEqual(['tests/playwright.config.ts']);
    // npm takes an option forwarded before the inner script's own `--` for itself.
    expect(runBy('npm run test:e2e -- --list')).toEqual(['tests/playwright.config.ts']);
    expect(runBy('npm exec -- playwright test -c tests/playwright.layout.config.ts')).toEqual([
      'tests/playwright.layout.config.ts',
    ]);
    expect(runBy('npm exec -w @tinnox/tests playwright test')).toEqual([
      'tests/playwright.config.ts',
    ]);
    expect(runBy('npx -p @playwright/test playwright test --config=tests')).toEqual([
      'tests/playwright.config.ts',
    ]);
    expect([
      ...configsRunBy([{ command: 'npx playwright test', cwd: 'tests' }], packages, configs),
    ]).toEqual(['tests/playwright.config.ts']);
  });

  it('runs nothing for a listing, a help page, or after cd to a place it cannot name (CHK-8)', () => {
    expect(
      runBy(
        'npx playwright test --list',
        'npm run e2e -w tests -- --list',
        'npm exec playwright test -- --help',
        'npx playwright test -h -c tests',
        'cd "$RUNNER_TEMP" && npx playwright test -c tests',
        'cd .. && npx playwright test',
        'cd && npx playwright test',
        'npm exec -w tests -- playwright install',
      ),
    ).toEqual([]);
  });
});

describe('unrunConfigProblems (steps 4 and 36)', () => {
  const configs = ['tests/playwright.config.ts', 'tests/playwright.layout.config.ts'];
  const step = (command: string, gate: string | null): RunStep => ({
    command,
    cwd: '',
    where: 'e2e.yml job e2e, step 9',
    gate,
  });

  it('names each config no CI step runs, and how to run it', () => {
    expect(unrunConfigProblems(configs, [step('npx playwright test -c tests', null)], [])).toEqual([
      'tests/playwright.layout.config.ts is run by no CI step: add one (`npx playwright test -c tests/playwright.layout.config.ts`, or an npm script that runs it) to the job that has what it needs, job quality-browser of .github/workflows/ci.yml for a config that needs no service or job e2e-part of .github/workflows/e2e.yml for one that needs the stack, or delete the config if nothing needs it',
    ]);
  });

  it('fails the full suite when only a job dispatched by hand runs it (D14, CHK-8)', () => {
    const dispatched = stepsOf([
      'on:',
      '  workflow_dispatch:',
      'jobs:',
      '  e2e:',
      '    steps:',
      '      - run: npx playwright test -c tests',
    ]);
    expect(
      unrunConfigProblems(
        configs,
        [...dispatched, step('npx playwright test -c tests/playwright.layout.config.ts', null)],
        [],
      ),
    ).toEqual([
      'tests/playwright.config.ts is run only by steps that can be skipped on a pull request (w.yml job e2e, step 1: the workflow does not run on pull_request): run it in a step and job with no `if:`, `continue-on-error` or `needs` on such a job, of a workflow whose pull_request trigger has no filter, as job e2e-part of .github/workflows/e2e.yml runs the full suite in parts (D14, CHK-8)',
    ]);
  });

  it('passes a config that one ungated step runs, whatever gated steps also run it', () => {
    expect(
      unrunConfigProblems(
        configs,
        [
          step('npx playwright test -c tests', 'job e2e-nightly has `if:`'),
          step('npx playwright test -c tests', null),
          step('npx playwright test -c tests/playwright.layout.config.ts', null),
        ],
        [],
      ),
    ).toEqual([]);
  });
});

describe('the repository', () => {
  const files = spawnSync(
    'git',
    ['-C', repoRoot, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { encoding: 'utf8' },
  ).stdout.split('\0');
  const configs = files.filter((path) => PLAYWRIGHT_CONFIG.test(path));

  it('finds both Playwright configs', () => {
    expect(configs).toEqual(
      expect.arrayContaining(['tests/playwright.config.ts', 'tests/playwright.layout.config.ts']),
    );
  });

  it.each(configs)('keeps traces, videos and screenshots off in %s (OTH-05)', async (path) => {
    const config: unknown = ((await import(join(repoRoot, path))) as { default: unknown }).default;
    expect(recordingProblems(path, config)).toEqual([]);
  });

  it('runs every Playwright config in a CI step that runs on every pull request (steps 4 and 36, CHK-8, CHK-11)', () => {
    const read = (path: string): string => readFileSync(join(repoRoot, path), 'utf8');
    const workflows = files.filter((path) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path));
    // The root package and every workspace (package.json "workspaces", one folder level).
    const root = JSON.parse(read('package.json')) as {
      workspaces: string[];
      scripts: Record<string, string>;
    };
    const inWorkspace = (dir: string): boolean =>
      root.workspaces.some((pattern) =>
        new RegExp(`^${pattern.replaceAll('.', '\\.').replaceAll('*', '[^/]+')}$`).test(dir),
      );
    const packages: NpmPackage[] = [{ dir: '', name: 'root', scripts: root.scripts }];
    for (const path of files.filter((file) => file.endsWith('/package.json'))) {
      const dir = posix.dirname(path);
      if (!inWorkspace(dir)) continue;
      const pkg = JSON.parse(read(path)) as { name: string; scripts?: Record<string, string> };
      packages.push({ dir, name: pkg.name, scripts: pkg.scripts ?? {} });
    }
    expect(workflows).toEqual(
      expect.arrayContaining(['.github/workflows/ci.yml', '.github/workflows/e2e.yml']),
    );
    const steps = workflows.flatMap((path) =>
      workflowRunSteps(path, parseWorkflowYaml(read(path))),
    );
    expect(unrunConfigProblems(configs, steps, packages)).toEqual([]);
  });
});

/**
 * The repository files `entry` loads through static imports and re-exports, followed through
 * workspace packages (their package.json exports) but not into installed libraries.
 */
function staticImportGraph(entry: string): string[] {
  const options: ts.CompilerOptions = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    allowImportingTsExtensions: true,
  };
  const seen = new Set<string>();
  const queue = [join(repoRoot, entry)];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const { fileName } of ts.preProcessFile(readFileSync(file, 'utf8'), true, true)
      .importedFiles) {
      // A workspace package resolves to its real path in the repository, a library does not.
      const resolved = ts.resolveModuleName(fileName, file, options, ts.sys).resolvedModule;
      const path = resolved?.resolvedFileName;
      if (path !== undefined && !path.includes('/node_modules/') && /\.tsx?$/.test(path)) {
        queue.push(path);
      }
    }
  }
  return [...seen].map((file) => relative(repoRoot, file)).sort();
}

describe('the stackless layout checks (CHK-9)', { timeout: 30_000 }, () => {
  // The spec files tests/playwright.layout.config.ts matches, as its testMatch names them.
  const layoutSpecs = [
    ...readFileSync(join(repoRoot, 'tests', 'playwright.layout.config.ts'), 'utf8').matchAll(
      /'([\w.-]+\.spec\.ts)'/g,
    ),
  ].map((match) => `tests/e2e/${match[1] ?? ''}`);

  it('match the review spec and the rendering properties', () => {
    expect(layoutSpecs).toEqual([
      'tests/e2e/09-review-round-2.spec.ts',
      'tests/e2e/17-rendering-properties.spec.ts',
    ]);
  });

  it("load the API's configuration at most, never its test harness", () => {
    // The harness loads buildApp, sharp and the root .env: a break there would fail a check about
    // layout. The review spec loads the API's configuration through support/stack.ts.
    expect(staticImportGraph('tests/e2e/09-review-round-2.spec.ts')).toEqual(
      expect.arrayContaining(['tests/e2e/support/stack.ts', 'apps/api/src/config.ts']),
    );
    for (const spec of layoutSpecs) {
      expect(
        staticImportGraph(spec),
        `${spec} must not load the API's test harness: import RUNTIME_ENV_NAMES from ` +
          "'@tinnox/api/test-support/runtime-env', and keep tests/e2e/support/stack.ts and its " +
          "imports off '@tinnox/api/test-support'",
      ).not.toContain('apps/api/test/support.ts');
    }
  });
});
