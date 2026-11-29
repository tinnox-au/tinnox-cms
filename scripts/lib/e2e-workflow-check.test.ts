import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { E2E_WORKFLOW, checkE2eWorkflow } from './e2e-workflow-check.ts';
import { repoRoot } from './env.ts';

// The smallest workflow that holds every condition; each case below breaks one.
const STEPS = [
  '    steps:',
  '      - run: npm run test:e2e',
  '      - if: ${{ !cancelled() }}',
  '        run: npm run check:test-results',
  '      - if: ${{ always() }}',
  '        uses: actions/upload-artifact@0000000000000000000000000000000000000000',
  '        with:',
  '          name: e2e-results-${{ github.job }}',
  '          path: tests/.run/e2e-results.json',
];
const GOOD = [
  'on:',
  '  pull_request:',
  '  schedule:',
  "    - cron: '17 17 * * *'",
  '  workflow_dispatch:',
  'permissions:',
  '  contents: read',
  'jobs:',
  '  e2e:',
  '    name: End-to-end',
  '    runs-on: ubuntu-24.04',
  ...STEPS,
  '  e2e-nightly:',
  '    name: End-to-end, nightly copy ${{ matrix.copy }}',
  "    if: ${{ github.event_name == 'schedule' }}",
  '    strategy:',
  '      fail-fast: false',
  '      matrix:',
  '        copy: [1, 2, 3]',
  '    runs-on: ubuntu-24.04',
  ...STEPS,
];

const check = (lines: string[]): string[] => checkE2eWorkflow(lines.join('\n'));
const replace = (from: string, to: string[]): string[] => {
  const index = GOOD.indexOf(from);
  if (index === -1) throw new Error(`no line "${from}"`);
  return [...GOOD.slice(0, index), ...to, ...GOOD.slice(index + 1)];
};
// The same line in the pull-request job only (the first time it appears).
const inPrJob = (line: string, extra: string[]): string[] => replace(line, [line, ...extra]);

describe('checkE2eWorkflow (D14, step 36)', () => {
  it('passes the shape D14 asks for', () => {
    expect(check(GOOD)).toEqual([]);
  });

  it('fails a missing or unreadable workflow', () => {
    expect(checkE2eWorkflow(undefined)).toEqual([
      expect.stringMatching(
        /^\.github\/workflows\/e2e\.yml: is missing: .*\(D14, adoption plan step 36\)/,
      ),
    ]);
    expect(check(['on: &a x'])).toEqual([
      expect.stringMatching(/^\.github\/workflows\/e2e\.yml: line 1: .*anchor/),
    ]);
  });

  it('D14: fails an `if:` on the pull-request job, naming D14', () => {
    expect(
      check(inPrJob('    name: End-to-end', ["    if: github.event_name == 'pull_request'"])),
    ).toEqual([
      `${E2E_WORKFLOW}: job e2e: has \`if:\`: a required check whose job is skipped reports as passed without running the suite (D14). Remove it; the nightly job carries the schedule condition.`,
    ]);
  });

  it('D14: fails a renamed or templated check name, a matrix, needs or continue-on-error', () => {
    expect(
      check(replace('    name: End-to-end', ['    name: End-to-end (${{ github.event_name }})'])),
    ).toEqual([expect.stringMatching(/job e2e: its name must be exactly "End-to-end".*\(D14\)/)]);
    expect(
      check(
        inPrJob('    name: End-to-end', ['    strategy:', '      matrix:', '        node: [22]']),
      ),
    ).toEqual([
      expect.stringMatching(/job e2e: has a strategy \(matrix\): GitHub adds the matrix values/),
    ]);
    expect(check(inPrJob('    name: End-to-end', ['    needs: [lint]']))).toEqual([
      expect.stringMatching(/job e2e: has `needs` or `continue-on-error`/),
      expect.stringMatching(/differs from job e2e in needs:/),
    ]);
  });

  it('D14: fails a filter on the pull_request trigger, and a missing trigger', () => {
    expect(
      check(replace('  pull_request:', ['  pull_request:', "    paths-ignore: ['docs/**']"])),
    ).toEqual([
      expect.stringMatching(/its pull_request trigger has a filter \(paths-ignore\): .*\(D14\)/),
    ]);
    expect(check(replace('  pull_request:', ['  pull_request:', '    branches: [main]']))).toEqual([
      expect.stringMatching(/filter \(branches\)/),
    ]);
    expect(check(replace('  pull_request:', ['  push:']))).toEqual([
      expect.stringMatching(/does not run on pull_request: .*\(D14\)/),
    ]);
    expect(check(replace('  workflow_dispatch:', []))).toEqual([
      expect.stringMatching(/has no `workflow_dispatch` trigger/),
    ]);
    expect(check(replace("    - cron: '17 17 * * *'", []))).toEqual([
      expect.stringMatching(/has no `schedule` trigger with a cron/),
    ]);
  });

  it('D14: fails a nightly job that is not three copies of the same job on schedule', () => {
    expect(check(replace('        copy: [1, 2, 3]', ['        copy: [1, 2]']))).toEqual([
      expect.stringMatching(/job e2e-nightly: must run three copies/),
    ]);
    expect(check(replace('      fail-fast: false', []))).toEqual([
      expect.stringMatching(/job e2e-nightly: must run three copies/),
    ]);
    expect(
      check(
        replace("    if: ${{ github.event_name == 'schedule' }}", [
          "    if: github.event_name == 'schedule'",
        ]),
      ),
    ).toEqual([]);
    expect(check(replace("    if: ${{ github.event_name == 'schedule' }}", []))).toEqual([
      expect.stringMatching(
        /job e2e-nightly: must have `if: \$\{\{ github.event_name == 'schedule' \}\}`/,
      ),
    ]);
    const lastRunsOn = GOOD.lastIndexOf('    runs-on: ubuntu-24.04');
    expect(
      check([
        ...GOOD.slice(0, lastRunsOn),
        '    runs-on: ubuntu-22.04',
        ...GOOD.slice(lastRunsOn + 1),
      ]),
    ).toEqual([
      expect.stringMatching(
        /job e2e-nightly: differs from job e2e in runs-on: .*Make the change in both jobs/,
      ),
    ]);
    expect(check(GOOD.slice(0, GOOD.indexOf('  e2e-nightly:')))).toEqual([
      expect.stringMatching(/has no job "e2e-nightly"/),
    ]);
  });

  it('fails a pull-request job without the results gate or the upload, a secret, or pull_request_target', () => {
    const lines = GOOD.filter(
      (line) =>
        line !== '      - if: ${{ !cancelled() }}' &&
        line !== '        run: npm run check:test-results',
    );
    expect(check(lines)).toEqual([
      expect.stringMatching(
        /job e2e: needs a step `run: npm run check:test-results` with `if: \$\{\{ !cancelled\(\) \}\}`/,
      ),
    ]);
    expect(
      check(
        GOOD.map((line) =>
          line === '      - if: ${{ always() }}' ? '      - if: success()' : line,
        ),
      ),
    ).toEqual([expect.stringMatching(/job e2e: needs a step that uploads the result file/)]);
    expect(check([...GOOD, '    env:', '      TOKEN: ${{ secrets.TOKEN }}'])).toEqual([
      expect.stringMatching(/uses a secret or the pull_request_target trigger/),
      expect.stringMatching(/differs from job e2e in env:/),
    ]);
    expect(
      check(replace('  workflow_dispatch:', ['  workflow_dispatch:', '  pull_request_target:'])),
    ).toEqual([expect.stringMatching(/uses a secret or the pull_request_target trigger/)]);
  });

  it('SEC-4, SECR-1: fails the workflow token or the github context, `secrets: inherit` and a secret read past a brace, comments and command text aside', () => {
    // In both jobs, so the nightly-differs rule stays quiet and only the secret rule can flag it.
    const inBoth = (line: string, extra: string[]): string[] =>
      GOOD.flatMap((each) => (each === line ? [each, ...extra] : [each]));
    const secretFinding = (where: string): unknown[] => [
      expect.stringMatching(
        new RegExp(
          `^\\.github/workflows/e2e\\.yml: uses a secret or the pull_request_target trigger \\(${where}\\): .*\\(D14\\)\\. Read only named fields such as \`github\\.sha\`, or remove it\\.$`,
        ),
      ),
    ];
    const env = (value: string): string[] =>
      inBoth('    runs-on: ubuntu-24.04', ['    env:', `      X: ${value}`]);
    expect(check(env('${{ github.token }}'))).toEqual(
      secretFinding('workflow\\.jobs\\.e2e\\.env\\.X, workflow\\.jobs\\.e2e-nightly\\.env\\.X'),
    );
    expect(check(env("${{ format('{0}', secrets.X) }}"))).toHaveLength(1);
    expect(check(env("${{ format('{{0}}', secrets.X) }}"))).toHaveLength(1);
    expect(check(env('${{ toJSON(secrets) }}'))).toHaveLength(1);
    expect(check(env("${{ github['token'] }}"))).toHaveLength(1);
    expect(check(env("${{ format('}}', secrets.X) }}"))).toHaveLength(1);
    // The whole github context carries the token, and GitHub reads names in any case.
    expect(check(env('${{ toJSON(github) }}'))).toEqual(
      secretFinding('workflow\\.jobs\\.e2e\\.env\\.X, workflow\\.jobs\\.e2e-nightly\\.env\\.X'),
    );
    expect(check(env("${{ github[format('{0}', 'token')] }}"))).toHaveLength(1);
    expect(check(env('${{ github.* }}'))).toHaveLength(1);
    expect(check(env('${{ GitHub.Token }}'))).toHaveLength(1);
    expect(check(env('${{ toJSON(Secrets) }}'))).toHaveLength(1);
    expect(check(env("${{ 'it''s' }}${{ github .token }}"))).toHaveLength(1);
    // A string that does not end is read to the end of the value.
    expect(check(env("${{ format('}} ${{ secrets.X }}"))).toHaveLength(1);
    // Named fields of github, and the word inside a string, read no token.
    expect(
      check(env("${{ github.sha }}-${{ github . run_id }}-${{ contains(github.ref, 'github') }}")),
    ).toEqual([]);
    expect(check(inBoth('    runs-on: ubuntu-24.04', ['    secrets: inherit']))).toEqual(
      secretFinding('workflow\\.jobs\\.e2e\\.secrets, workflow\\.jobs\\.e2e-nightly\\.secrets'),
    );
    expect(
      check(inBoth('      - run: npm run test:e2e', ["        if: secrets.X != ''"])),
    ).toHaveLength(1);
    // A comment, and a plain word in a command, are not a read, also after an expression in the
    // same value; an expression later in that value still is.
    expect(
      check(
        inBoth('    runs-on: ubuntu-24.04', [
          '    # no secrets.X and no github.token here',
          '    env:',
          "      NOTE: 'no secrets used'",
        ]),
      ),
    ).toEqual([]);
    const runBlock = (...lines: string[]): string[] =>
      GOOD.flatMap((each) =>
        each === '      - run: npm run test:e2e'
          ? ['      - run: |', ...lines.map((line) => `          ${line}`)]
          : [each],
      );
    expect(
      check(
        runBlock('echo ${{ github.sha }}', 'npm run test:e2e # no secrets here, no github.token'),
      ),
    ).toEqual([]);
    expect(check(runBlock('echo ${{ github.sha }}', 'echo ${{ secrets.X }}'))).toEqual(
      secretFinding(
        'workflow\\.jobs\\.e2e\\.steps\\[0\\]\\.run, workflow\\.jobs\\.e2e-nightly\\.steps\\[0\\]\\.run',
      ),
    );
  });

  it('SEC-4: fails a wider token or a job of its own, and an upload of more than the result file', () => {
    expect(
      check(GOOD.filter((line) => line !== 'permissions:' && line !== '  contents: read')),
    ).toEqual([
      expect.stringMatching(/must grant the token `permissions: contents: read` and nothing more/),
    ]);
    expect(check(replace('  contents: read', ['  contents: write']))).toEqual([
      expect.stringMatching(/must grant the token `permissions: contents: read`/),
    ]);
    expect(
      check(replace('  contents: read', ['  contents: read', '  pull-requests: write'])),
    ).toEqual([expect.stringMatching(/must grant the token `permissions: contents: read`/)]);
    const inBoth = (line: string, extra: string[]): string[] =>
      GOOD.flatMap((each) => (each === line ? [each, ...extra] : [each]));
    expect(
      check(inBoth('    runs-on: ubuntu-24.04', ['    permissions:', '      contents: read'])),
    ).toEqual([
      expect.stringMatching(
        /^\.github\/workflows\/e2e\.yml: job e2e: has `permissions`: a job's own block replaces/,
      ),
      expect.stringMatching(/job e2e-nightly: has `permissions`/),
    ]);
    const swapped = (from: string, to: string[]): string[] =>
      GOOD.flatMap((each) => (each === from ? to : [each]));
    expect(
      check(swapped('          path: tests/.run/e2e-results.json', ['          path: tests/.run'])),
    ).toEqual([
      expect.stringMatching(
        /job e2e: its upload must have `path: tests\/\.run\/e2e-results\.json` exactly and no `include-hidden-files`.*\(SEC-4\)/,
      ),
    ]);
    expect(
      check(
        swapped('          path: tests/.run/e2e-results.json', [
          '          path: tests/.run/e2e-results.json',
          '          include-hidden-files: true',
        ]),
      ),
    ).toEqual([expect.stringMatching(/job e2e: its upload must have `path: /)]);
  });

  it('fails a results gate or an upload under `continue-on-error`, in both jobs alike', () => {
    // In both jobs, so the nightly-differs rule stays quiet and only this rule can flag it.
    const after = (line: string, extra: string): string[] =>
      GOOD.flatMap((each) => (each === line ? [each, extra] : [each]));
    expect(
      check(after('        run: npm run check:test-results', '        continue-on-error: true')),
    ).toEqual([
      expect.stringMatching(
        /job e2e: needs a step `run: npm run check:test-results` with `if: \$\{\{ !cancelled\(\) \}\}` and no `continue-on-error`/,
      ),
    ]);
    expect(
      check(
        after(
          '        uses: actions/upload-artifact@0000000000000000000000000000000000000000',
          "        continue-on-error: 'true'",
        ),
      ),
    ).toEqual([expect.stringMatching(/job e2e: needs a step that uploads the result file/)]);
    // Near miss: an explicit false fails the job as usual.
    expect(
      check(after('        run: npm run check:test-results', '        continue-on-error: false')),
    ).toEqual([]);
  });

  it('passes the repository workflow', () => {
    expect(checkE2eWorkflow(readFileSync(join(repoRoot, E2E_WORKFLOW), 'utf8'))).toEqual([]);
  });
});
