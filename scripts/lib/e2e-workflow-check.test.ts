import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PARTS_FILE, readParts } from './e2e-parts.ts';
import { E2E_WORKFLOW, checkE2eWorkflow } from './e2e-workflow-check.ts';
import { repoRoot } from './env.ts';

// The smallest workflow that holds every condition, with two parts; each case below breaks one.
const PART_STEPS = [
  '    steps:',
  '      - run: npm run test:e2e',
  '        env:',
  '          E2E_PART: ${{ matrix.part }}',
  '      - if: ${{ always() }}',
  '        uses: actions/upload-artifact@0000000000000000000000000000000000000000',
  '        with:',
  '          name: e2e-part-report-${{ github.job }}-${{ matrix.copy }}-${{ matrix.part }}',
  '          path: tests/.run/e2e-results.json',
  '          overwrite: true',
];
const SUMMARY_STEPS = [
  '    steps:',
  '      - uses: actions/download-artifact@0000000000000000000000000000000000000000',
  '        with:',
  '          pattern: e2e-part-report-${{ github.job }}-part-${{ matrix.copy }}-*',
  '          path: tests/.run/parts',
  '      - run: npm run e2e:merge-parts',
  '      - if: ${{ !cancelled() }}',
  '        run: npm run check:test-results',
  '      - if: ${{ always() }}',
  '        uses: actions/upload-artifact@0000000000000000000000000000000000000000',
  '        with:',
  '          name: e2e-results-${{ github.job }}',
  '          path: tests/.run/e2e-results.json',
  '      - if: ${{ always() }}',
  '        env:',
  "          PARTS: ${{ join(needs.*.result, ' ') }}",
  '        run: test "$PARTS" = success',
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
  '  e2e-part:',
  '    name: End-to-end, part ${{ matrix.part }}',
  '    strategy:',
  '      fail-fast: false',
  '      matrix:',
  '        part: [1, 2]',
  '    runs-on: ubuntu-24.04',
  ...PART_STEPS,
  '  e2e:',
  '    name: End-to-end',
  '    needs: e2e-part',
  '    if: ${{ always() }}',
  '    runs-on: ubuntu-24.04',
  ...SUMMARY_STEPS,
  '  e2e-nightly-part:',
  '    name: End-to-end, nightly copy ${{ matrix.copy }}, part ${{ matrix.part }}',
  "    if: ${{ github.event_name == 'schedule' }}",
  '    strategy:',
  '      fail-fast: false',
  '      matrix:',
  '        copy: [1, 2, 3]',
  '        part: [1, 2]',
  '    runs-on: ubuntu-24.04',
  ...PART_STEPS,
  '  e2e-nightly:',
  '    name: End-to-end, nightly copy ${{ matrix.copy }}',
  '    needs: e2e-nightly-part',
  "    if: ${{ always() && github.event_name == 'schedule' }}",
  '    strategy:',
  '      fail-fast: false',
  '      matrix:',
  '        copy: [1, 2, 3]',
  '    runs-on: ubuntu-24.04',
  ...SUMMARY_STEPS,
];
const PARTS = 2;

const check = (lines: string[], parts = PARTS): string[] =>
  checkE2eWorkflow(lines.join('\n'), parts);
/** The first `from` at or after the line `  <job>:` becomes `to`. */
const inJob = (job: string, from: string, to: string[]): string[] => {
  const start = GOOD.indexOf(`  ${job}:`);
  const index = GOOD.indexOf(from, start);
  if (start === -1 || index === -1) throw new Error(`no line "${from}" in job ${job}`);
  return [...GOOD.slice(0, index), ...to, ...GOOD.slice(index + 1)];
};
/** Every `from` becomes `to`, so the nightly-differs rules stay quiet. */
const everywhere = (from: string, to: string[]): string[] => {
  if (!GOOD.includes(from)) throw new Error(`no line "${from}"`);
  return GOOD.flatMap((line) => (line === from ? to : [line]));
};
const withoutJob = (job: string): string[] => {
  const start = GOOD.indexOf(`  ${job}:`);
  const next = GOOD.findIndex((line, index) => index > start && /^ {2}\S/.test(line));
  return [...GOOD.slice(0, start), ...(next === -1 ? [] : GOOD.slice(next))];
};

describe('checkE2eWorkflow (D14, step 36, the parts of 19 December 2026)', () => {
  it('passes the shape D14 asks for', () => {
    expect(check(GOOD)).toEqual([]);
  });

  it('fails a missing or unreadable workflow', () => {
    expect(checkE2eWorkflow(undefined, PARTS)).toEqual([
      expect.stringMatching(
        /^\.github\/workflows\/e2e\.yml: is missing: .*\(D14, adoption plan step 36\)/,
      ),
    ]);
    expect(check(['on: &a x'])).toEqual([
      expect.stringMatching(/^\.github\/workflows\/e2e\.yml: line 1: .*anchor/),
    ]);
  });

  it('D14: fails a summary without `if: always()` or without needing the parts', () => {
    const finding = `${E2E_WORKFLOW}: job e2e: must have \`needs: e2e-part\` and \`if: \${{ always() }}\`, and no other: it sums up the parts once they end, and without \`always()\` a failed, cancelled or skipped part skips it, and a required check whose job is skipped reports as passed without running the suite (D14).`;
    expect(check(inJob('e2e', '    if: ${{ always() }}', []))).toEqual([finding]);
    expect(check(inJob('e2e', '    if: ${{ always() }}', ['    if: ${{ !cancelled() }}']))).toEqual(
      [finding],
    );
    expect(
      check(
        inJob('e2e', '    if: ${{ always() }}', ["    if: github.event_name == 'pull_request'"]),
      ),
    ).toEqual([finding]);
    expect(check(inJob('e2e', '    needs: e2e-part', []))).toEqual([finding]);
    expect(check(inJob('e2e', '    needs: e2e-part', ['    needs: [e2e-part, lint]']))).toEqual([
      finding,
    ]);
    // A list of the one job is the same need, and a bare `if:` is the same expression.
    expect(check(inJob('e2e', '    needs: e2e-part', ['    needs: [e2e-part]']))).toEqual([]);
    expect(check(inJob('e2e', '    if: ${{ always() }}', ['    if: always()']))).toEqual([]);
  });

  it('D14: fails a renamed or templated check name, a matrix or continue-on-error on the summary', () => {
    expect(
      check(
        inJob('e2e', '    name: End-to-end', ['    name: End-to-end (${{ github.event_name }})']),
      ),
    ).toEqual([expect.stringMatching(/job e2e: its name must be exactly "End-to-end".*\(D14\)/)]);
    expect(
      check(
        inJob('e2e', '    name: End-to-end', [
          '    name: End-to-end',
          '    strategy:',
          '      matrix:',
          '        node: [22]',
        ]),
      ),
    ).toEqual([
      expect.stringMatching(/job e2e: has a strategy \(matrix\): GitHub adds the matrix values/),
    ]);
    expect(
      check(
        inJob('e2e', '    name: End-to-end', [
          '    name: End-to-end',
          '    continue-on-error: true',
        ]),
      ),
    ).toEqual([
      expect.stringMatching(/job e2e: has `continue-on-error`/),
      expect.stringMatching(/job e2e-nightly: differs from job e2e in continue-on-error:/),
    ]);
  });

  it('D14: fails a filter on the pull_request trigger, and a missing trigger', () => {
    expect(
      check(everywhere('  pull_request:', ['  pull_request:', "    paths-ignore: ['docs/**']"])),
    ).toEqual([
      expect.stringMatching(/its pull_request trigger has a filter \(paths-ignore\): .*\(D14\)/),
    ]);
    expect(
      check(everywhere('  pull_request:', ['  pull_request:', '    branches: [main]'])),
    ).toEqual([expect.stringMatching(/filter \(branches\)/)]);
    expect(check(everywhere('  pull_request:', ['  push:']))).toEqual([
      expect.stringMatching(/does not run on pull_request: .*\(D14\)/),
    ]);
    expect(check(everywhere('  workflow_dispatch:', []))).toEqual([
      expect.stringMatching(/has no `workflow_dispatch` trigger/),
    ]);
    expect(check(everywhere("    - cron: '17 17 * * *'", []))).toEqual([
      expect.stringMatching(/has no `schedule` trigger with a cron/),
    ]);
  });

  it('fails parts that are not one copy per part of tests/e2e-parts.json, on every pull request', () => {
    const matrixFinding: unknown = expect.stringMatching(
      /job e2e-part: must run one copy per part of tests\/e2e-parts\.json with `strategy: \{ fail-fast: false, matrix: \{ part: \[1, 2\] \} \}`/,
    );
    expect(check(inJob('e2e-part', '        part: [1, 2]', ['        part: [1, 2, 3]']))).toEqual([
      matrixFinding,
    ]);
    expect(check(inJob('e2e-part', '        part: [1, 2]', ['        part: [1]']))).toEqual([
      matrixFinding,
    ]);
    expect(check(inJob('e2e-part', '      fail-fast: false', []))).toEqual([matrixFinding]);
    // Three parts in tests/e2e-parts.json: both matrices fall short.
    expect(check(GOOD, 3)).toEqual([
      expect.stringMatching(/job e2e-part: must run one copy per part .*part: \[1, 2, 3\]/),
      expect.stringMatching(/job e2e-nightly-part: must run three copies of every part/),
    ]);
    // A parts file that cannot be read gives no part numbers to compare (it has its own finding).
    expect(check(GOOD, 0)).toEqual([]);
    expect(
      check(
        inJob('e2e-part', '    runs-on: ubuntu-24.04', [
          "    if: github.event_name == 'pull_request'",
          '    runs-on: ubuntu-24.04',
        ]),
      ),
    ).toEqual([expect.stringMatching(/job e2e-part: has `if:`: the parts must run on every pull/)]);
    expect(
      check(
        inJob('e2e-part', '    runs-on: ubuntu-24.04', [
          '    needs: [lint]',
          '    runs-on: ubuntu-24.04',
        ]),
      ),
    ).toEqual([
      expect.stringMatching(/job e2e-part: has `needs` or `continue-on-error`/),
      expect.stringMatching(/job e2e-nightly-part: differs from job e2e-part in needs:/),
    ]);
    expect(
      check(GOOD.slice(0, GOOD.indexOf('  e2e-part:')).concat(GOOD.slice(GOOD.indexOf('  e2e:')))),
    ).toEqual([expect.stringMatching(/has no job "e2e-part"/)]);
  });

  it('fails a part whose suite step does not name its part, or whose upload the summary cannot find once', () => {
    const suiteFinding: unknown = expect.stringMatching(
      /job e2e-part: needs a step `run: npm run test:e2e` with `env: \{ E2E_PART: \$\{\{ matrix\.part \}\} \}`/,
    );
    expect(
      check(everywhere('          E2E_PART: ${{ matrix.part }}', ['          E2E_PART: 1'])),
    ).toEqual([suiteFinding]);
    expect(
      check(
        everywhere('      - run: npm run test:e2e', [
          '      - run: npm run test:e2e',
          "        if: ${{ github.event_name != 'push' }}",
        ]),
      ),
    ).toEqual([suiteFinding]);
    expect(
      check(
        everywhere('          E2E_PART: ${{ matrix.part }}', [
          '          E2E_PART: ${{ matrix.part }}',
          '        continue-on-error: true',
        ]),
      ),
    ).toEqual([suiteFinding]);
    const nameFinding: unknown = expect.stringMatching(
      /job e2e-part: its upload must have `name: e2e-part-report-\$\{\{ github\.job \}\}-\$\{\{ matrix\.copy \}\}-\$\{\{ matrix\.part \}\}` and `overwrite: true`/,
    );
    expect(
      check(
        everywhere(
          '          name: e2e-part-report-${{ github.job }}-${{ matrix.copy }}-${{ matrix.part }}',
          ['          name: e2e-part-report-${{ matrix.part }}'],
        ),
      ),
    ).toEqual([nameFinding]);
    expect(check(everywhere('          overwrite: true', []))).toEqual([nameFinding]);
    expect(
      check(everywhere('      - if: ${{ always() }}', ['      - if: ${{ success() }}'])),
    ).toEqual([
      expect.stringMatching(/job e2e-part: needs a step that uploads the part's result file/),
      expect.stringMatching(/job e2e: needs a step that uploads the merged result file/),
      expect.stringMatching(
        /job e2e: needs a step with `if: \$\{\{ always\(\) \}\}`, `env: \{ PARTS:/,
      ),
    ]);
  });

  it('fails a summary that does not fetch and merge the parts, or has no last word on their results', () => {
    const fetchFinding: unknown = expect.stringMatching(
      /job e2e: needs a step that fetches the parts' result files with actions\/download-artifact, `pattern: e2e-part-report-\$\{\{ github\.job \}\}-part-\$\{\{ matrix\.copy \}\}-\*` and `path: tests\/\.run\/parts`, and a step `run: npm run e2e:merge-parts`/,
    );
    expect(
      check(
        everywhere(
          '          pattern: e2e-part-report-${{ github.job }}-part-${{ matrix.copy }}-*',
          ['          pattern: e2e-part-report-*'],
        ),
      ),
    ).toEqual([fetchFinding]);
    expect(
      check(everywhere('          path: tests/.run/parts', ['          path: tests/.run'])),
    ).toEqual([fetchFinding]);
    expect(check(everywhere('      - run: npm run e2e:merge-parts', []))).toEqual([fetchFinding]);
    const lastWordFinding: unknown = expect.stringMatching(
      /job e2e: needs a step with `if: \$\{\{ always\(\) \}\}`, `env: \{ PARTS: \$\{\{ join\(needs\.\*\.result, ' '\) \}\} \}` and no `continue-on-error` that fails unless every part passed/,
    );
    expect(
      check(
        everywhere("          PARTS: ${{ join(needs.*.result, ' ') }}", [
          '          PARTS: success',
        ]),
      ),
    ).toEqual([lastWordFinding]);
    expect(
      check(
        everywhere('        run: test "$PARTS" = success', [
          '        run: test "$PARTS" = success',
          '        continue-on-error: true',
        ]),
      ),
    ).toEqual([lastWordFinding]);
  });

  it('D14: fails nightly jobs that are not three copies of the same jobs on schedule', () => {
    expect(
      check(inJob('e2e-nightly-part', '        copy: [1, 2, 3]', ['        copy: [1, 2]'])),
    ).toEqual([expect.stringMatching(/job e2e-nightly-part: must run three copies of every part/)]);
    expect(check(inJob('e2e-nightly-part', '        part: [1, 2]', ['        part: [1]']))).toEqual(
      [expect.stringMatching(/job e2e-nightly-part: must run three copies of every part/)],
    );
    expect(check(inJob('e2e-nightly-part', '      fail-fast: false', []))).toEqual([
      expect.stringMatching(/job e2e-nightly-part: must run three copies of every part/),
    ]);
    expect(
      check(
        inJob('e2e-nightly-part', "    if: ${{ github.event_name == 'schedule' }}", [
          "    if: github.event_name == 'schedule'",
        ]),
      ),
    ).toEqual([]);
    expect(
      check(inJob('e2e-nightly-part', "    if: ${{ github.event_name == 'schedule' }}", [])),
    ).toEqual([
      expect.stringMatching(
        /job e2e-nightly-part: must have `if: \$\{\{ github.event_name == 'schedule' \}\}`/,
      ),
    ]);
    expect(
      check(inJob('e2e-nightly-part', '    runs-on: ubuntu-24.04', ['    runs-on: ubuntu-22.04'])),
    ).toEqual([
      expect.stringMatching(
        /job e2e-nightly-part: differs from job e2e-part in runs-on: .*Make the change in both jobs/,
      ),
    ]);
    expect(check(withoutJob('e2e-nightly-part'))).toEqual([
      expect.stringMatching(/has no job "e2e-nightly-part"/),
    ]);

    const summaryFinding: unknown = expect.stringMatching(
      /job e2e-nightly: must have `needs: e2e-nightly-part` and `if: \$\{\{ always\(\) && github.event_name == 'schedule' \}\}`/,
    );
    expect(
      check(
        inJob('e2e-nightly', "    if: ${{ always() && github.event_name == 'schedule' }}", [
          "    if: ${{ github.event_name == 'schedule' }}",
        ]),
      ),
    ).toEqual([summaryFinding]);
    expect(
      check(inJob('e2e-nightly', '    needs: e2e-nightly-part', ['    needs: e2e-part'])),
    ).toEqual([summaryFinding]);
    expect(check(inJob('e2e-nightly', '        copy: [1, 2, 3]', ['        copy: [1]']))).toEqual([
      expect.stringMatching(/job e2e-nightly: must sum up three copies/),
    ]);
    expect(
      check(inJob('e2e-nightly', '    runs-on: ubuntu-24.04', ['    runs-on: ubuntu-22.04'])),
    ).toEqual([
      expect.stringMatching(
        /job e2e-nightly: differs from job e2e in runs-on: .*may differ only in name, if, strategy and needs/,
      ),
    ]);
    expect(check(withoutJob('e2e-nightly'))).toEqual([
      expect.stringMatching(/has no job "e2e-nightly"/),
    ]);
  });

  it('fails a summary without the results gate or the upload, a secret, or pull_request_target', () => {
    expect(
      check(
        GOOD.filter(
          (line) =>
            line !== '      - if: ${{ !cancelled() }}' &&
            line !== '        run: npm run check:test-results',
        ),
      ),
    ).toEqual([
      expect.stringMatching(
        /job e2e: needs a step `run: npm run check:test-results` with `if: \$\{\{ !cancelled\(\) \}\}`/,
      ),
    ]);
    expect(check([...GOOD, '    env:', '      TOKEN: ${{ secrets.TOKEN }}'])).toEqual([
      expect.stringMatching(/uses a secret or the pull_request_target trigger/),
      expect.stringMatching(/job e2e-nightly: differs from job e2e in env:/),
    ]);
    expect(
      check(everywhere('  workflow_dispatch:', ['  workflow_dispatch:', '  pull_request_target:'])),
    ).toEqual([expect.stringMatching(/uses a secret or the pull_request_target trigger/)]);
  });

  it('SEC-4, SECR-1: fails the workflow token or the github context, `secrets: inherit` and a secret read past a brace, comments and command text aside', () => {
    // In every job, so the nightly-differs rules stay quiet and only the secret rule can flag it.
    const ALL_JOBS = ['e2e-part', 'e2e', 'e2e-nightly-part', 'e2e-nightly'];
    const inAll = (where: string): string =>
      ALL_JOBS.map((job) => `workflow\\.jobs\\.${job}\\.${where}`).join(', ');
    const secretFinding = (where: string): unknown[] => [
      expect.stringMatching(
        new RegExp(
          `^\\.github/workflows/e2e\\.yml: uses a secret or the pull_request_target trigger \\(${where}\\): .*\\(D14\\)\\. Read only named fields such as \`github\\.sha\`, or remove it\\.$`,
        ),
      ),
    ];
    const env = (value: string): string[] =>
      everywhere('    runs-on: ubuntu-24.04', [
        '    runs-on: ubuntu-24.04',
        '    env:',
        `      X: ${value}`,
      ]);
    expect(check(env('${{ github.token }}'))).toEqual(secretFinding(inAll('env\\.X')));
    expect(check(env("${{ format('{0}', secrets.X) }}"))).toHaveLength(1);
    expect(check(env("${{ format('{{0}}', secrets.X) }}"))).toHaveLength(1);
    expect(check(env('${{ toJSON(secrets) }}'))).toHaveLength(1);
    expect(check(env("${{ github['token'] }}"))).toHaveLength(1);
    expect(check(env("${{ format('}}', secrets.X) }}"))).toHaveLength(1);
    // The whole github context carries the token, and GitHub reads names in any case.
    expect(check(env('${{ toJSON(github) }}'))).toEqual(secretFinding(inAll('env\\.X')));
    expect(check(env("${{ github[format('{0}', 'token')] }}"))).toHaveLength(1);
    expect(check(env('${{ github.* }}'))).toHaveLength(1);
    expect(check(env('${{ GitHub.Token }}'))).toHaveLength(1);
    expect(check(env('${{ toJSON(Secrets) }}'))).toHaveLength(1);
    expect(check(env("${{ 'it''s' }}${{ github .token }}"))).toHaveLength(1);
    // A string that does not end is read to the end of the value.
    expect(check(env("${{ format('}} ${{ secrets.X }}"))).toHaveLength(1);
    // Named fields of github, the needs and matrix contexts, and the word inside a string, read no
    // token.
    expect(
      check(env("${{ github.sha }}-${{ github . run_id }}-${{ contains(github.ref, 'github') }}")),
    ).toEqual([]);
    expect(check(env('${{ toJSON(needs) }}-${{ matrix.copy }}-${{ github.job }}'))).toEqual([]);
    expect(
      check(
        everywhere('    runs-on: ubuntu-24.04', [
          '    runs-on: ubuntu-24.04',
          '    secrets: inherit',
        ]),
      ),
    ).toEqual(secretFinding(inAll('secrets')));
    expect(
      check(
        everywhere('      - run: npm run e2e:merge-parts', [
          '      - run: npm run e2e:merge-parts',
          "        if: secrets.X != ''",
        ]),
      ),
    ).toHaveLength(1);
    // A comment, and a plain word in a command, are not a read, also after an expression in the
    // same value; an expression later in that value still is.
    expect(
      check(
        everywhere('    runs-on: ubuntu-24.04', [
          '    runs-on: ubuntu-24.04',
          '    # no secrets.X and no github.token here',
          '    env:',
          "      NOTE: 'no secrets used'",
        ]),
      ),
    ).toEqual([]);
    const runBlock = (...lines: string[]): string[] =>
      everywhere('        run: test "$PARTS" = success', [
        '        run: |',
        ...lines.map((line) => `          ${line}`),
      ]);
    expect(
      check(
        runBlock('echo ${{ github.sha }}', 'test "$PARTS" = success # no secrets, no github.token'),
      ),
    ).toEqual([]);
    expect(check(runBlock('echo ${{ github.sha }}', 'echo ${{ secrets.X }}'))).toEqual(
      secretFinding(
        'workflow\\.jobs\\.e2e\\.steps\\[4\\]\\.run, workflow\\.jobs\\.e2e-nightly\\.steps\\[4\\]\\.run',
      ),
    );
  });

  it('SEC-4: fails a wider token or a job of its own, and an upload of more than the result file', () => {
    expect(
      check(GOOD.filter((line) => line !== 'permissions:' && line !== '  contents: read')),
    ).toEqual([
      expect.stringMatching(/must grant the token `permissions: contents: read` and nothing more/),
    ]);
    expect(check(everywhere('  contents: read', ['  contents: write']))).toEqual([
      expect.stringMatching(/must grant the token `permissions: contents: read`/),
    ]);
    expect(
      check(everywhere('  contents: read', ['  contents: read', '  pull-requests: write'])),
    ).toEqual([expect.stringMatching(/must grant the token `permissions: contents: read`/)]);
    expect(
      check(
        everywhere('    runs-on: ubuntu-24.04', [
          '    runs-on: ubuntu-24.04',
          '    permissions:',
          '      contents: read',
        ]),
      ),
    ).toEqual([
      expect.stringMatching(
        /^\.github\/workflows\/e2e\.yml: job e2e-part: has `permissions`: a job's own block replaces/,
      ),
      expect.stringMatching(/job e2e: has `permissions`/),
      expect.stringMatching(/job e2e-nightly-part: has `permissions`/),
      expect.stringMatching(/job e2e-nightly: has `permissions`/),
    ]);
    const pathFinding = (job: string): unknown =>
      expect.stringMatching(
        new RegExp(
          `job ${job}: its upload must have \`path: tests/\\.run/e2e-results\\.json\` exactly and no \`include-hidden-files\`.*\\(SEC-4\\)`,
        ),
      );
    expect(
      check(
        everywhere('          path: tests/.run/e2e-results.json', ['          path: tests/.run']),
      ),
    ).toEqual([pathFinding('e2e-part'), pathFinding('e2e')]);
    expect(
      check(
        everywhere('          path: tests/.run/e2e-results.json', [
          '          path: tests/.run/e2e-results.json',
          '          include-hidden-files: true',
        ]),
      ),
    ).toEqual([pathFinding('e2e-part'), pathFinding('e2e')]);
  });

  it('fails a results gate or an upload under `continue-on-error`, in every job alike', () => {
    expect(
      check(
        everywhere('        run: npm run check:test-results', [
          '        run: npm run check:test-results',
          '        continue-on-error: true',
        ]),
      ),
    ).toEqual([
      expect.stringMatching(
        /job e2e: needs a step `run: npm run check:test-results` with `if: \$\{\{ !cancelled\(\) \}\}` and no `continue-on-error`/,
      ),
    ]);
    expect(
      check(
        everywhere(
          '        uses: actions/upload-artifact@0000000000000000000000000000000000000000',
          [
            '        uses: actions/upload-artifact@0000000000000000000000000000000000000000',
            "        continue-on-error: 'true'",
          ],
        ),
      ),
    ).toEqual([
      expect.stringMatching(/job e2e-part: needs a step that uploads the part's result file/),
      expect.stringMatching(/job e2e: needs a step that uploads the merged result file/),
    ]);
    // Near miss: an explicit false fails the job as usual.
    expect(
      check(
        everywhere('        run: npm run check:test-results', [
          '        run: npm run check:test-results',
          '        continue-on-error: false',
        ]),
      ),
    ).toEqual([]);
  });

  it('passes the repository workflow with the parts of tests/e2e-parts.json', () => {
    const parts = readParts(JSON.parse(readFileSync(join(repoRoot, PARTS_FILE), 'utf8')));
    expect(typeof parts).not.toBe('string');
    expect(
      checkE2eWorkflow(
        readFileSync(join(repoRoot, E2E_WORKFLOW), 'utf8'),
        typeof parts === 'string' ? 0 : parts.length,
      ),
    ).toEqual([]);
  });
});
