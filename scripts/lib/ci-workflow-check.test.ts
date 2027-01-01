import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CI_WORKFLOW, checkCiWorkflow } from './ci-workflow-check.ts';
import { repoRoot } from './env.ts';

// The smallest workflow that holds every condition: the quality job in two parts and the
// integration tests in a matrix of two; each case below breaks one. `swap` changes a line's first
// occurrence, so a line both summaries share is the quality job's.
const GOOD = [
  'on:',
  '  push:',
  '    branches: [main]',
  '  pull_request:',
  'jobs:',
  '  quality-a:',
  '    runs-on: ubuntu-24.04',
  '    steps:',
  '      - run: npm run lint',
  '  quality-b:',
  '    runs-on: ubuntu-24.04',
  '    steps:',
  '      - run: npm test',
  '  quality:',
  '    name: Lint, types, unit tests, build, audit',
  '    needs: [quality-a, quality-b]',
  '    if: ${{ always() }}',
  '    runs-on: ubuntu-24.04',
  '    steps:',
  '      - if: ${{ always() }}',
  '        env:',
  "          PARTS: ${{ join(needs.*.result, ' ') }}",
  '        run: test "$PARTS" = "success success"',
  '  integration-part:',
  '    strategy:',
  '      matrix:',
  '        part: [1, 2]',
  '    runs-on: ubuntu-24.04',
  '    steps:',
  '      - run: npm run test:integration -- --shard="$VITEST_SHARD"',
  '        env:',
  '          VITEST_SHARD: ${{ matrix.part }}/2',
  '  integration:',
  '    name: Integration and security-boundary tests (PostgreSQL, API, media worker)',
  '    needs: integration-part',
  '    if: ${{ always() }}',
  '    runs-on: ubuntu-24.04',
  '    steps:',
  '      - if: ${{ !cancelled() }}',
  '        run: npx vitest --merge-reports',
  '      - if: ${{ always() }}',
  '        env:',
  "          PARTS: ${{ join(needs.*.result, ' ') }}",
  '        run: test "$PARTS" = success',
];

const check = (lines: string[]): string[] => checkCiWorkflow(lines.join('\n'));
const swap = (from: string, to: string[]): string[] => {
  const index = GOOD.indexOf(from);
  if (index === -1) throw new Error(`no line "${from}"`);
  return [...GOOD.slice(0, index), ...to, ...GOOD.slice(index + 1)];
};

describe('checkCiWorkflow (the quality job in parts, 19 December 2026; the integration tests, 20 December)', () => {
  it('passes the shape the ruleset on main depends on', () => {
    expect(check(GOOD)).toEqual([]);
    // A bare `if:` is the same expression.
    expect(check(swap('    if: ${{ always() }}', ['    if: always()']))).toEqual([]);
  });

  it('fails a missing or unreadable workflow', () => {
    expect(checkCiWorkflow(undefined)).toEqual([
      expect.stringMatching(/^\.github\/workflows\/ci\.yml: is missing: /),
    ]);
    expect(check(['on: &a x'])).toEqual([
      expect.stringMatching(/^\.github\/workflows\/ci\.yml: line 1: .*anchor/),
    ]);
  });

  it('fails a filter on the pull_request trigger, and a missing trigger', () => {
    expect(
      check(swap('  pull_request:', ['  pull_request:', "    paths-ignore: ['docs/**']"])),
    ).toEqual([expect.stringMatching(/its pull_request trigger has a filter \(paths-ignore\)/)]);
    expect(check(swap('  pull_request:', []))).toEqual([
      expect.stringMatching(/does not run on pull_request/),
    ]);
  });

  it('fails a summary without `if: always()`, or that does not need exactly the parts', () => {
    const finding = `${CI_WORKFLOW}: job quality: must need every part of the quality job (the jobs whose id starts with "quality-": quality-a, quality-b) and nothing else, with \`if: \${{ always() }}\`: without \`always()\` a failed, cancelled or skipped part skips it, and a required check whose job is skipped reports as passed.`;
    expect(check(swap('    if: ${{ always() }}', []))).toEqual([finding]);
    expect(check(swap('    if: ${{ always() }}', ['    if: ${{ !cancelled() }}']))).toEqual([
      finding,
    ]);
    expect(check(swap('    needs: [quality-a, quality-b]', ['    needs: [quality-a]']))).toEqual([
      finding,
    ]);
    expect(
      check(swap('    needs: [quality-a, quality-b]', ['    needs: [quality-a, quality-b, lint]'])),
    ).toEqual([finding]);
    // A new part that the summary does not need.
    expect(
      check(
        swap('  quality:', [
          '  quality-c:',
          '    runs-on: ubuntu-24.04',
          '    steps:',
          '      - run: npm run build',
          '  quality:',
        ]),
      ),
    ).toEqual([expect.stringMatching(/quality-a, quality-b, quality-c\) and nothing else/)]);
  });

  it('fails a renamed summary, a matrix, continue-on-error, a missing summary or a step that reads no result', () => {
    expect(
      check(swap('    name: Lint, types, unit tests, build, audit', ['    name: Lint and tests'])),
    ).toEqual([
      expect.stringMatching(
        /job quality: its name must be exactly "Lint, types, unit tests, build, audit"/,
      ),
    ]);
    expect(
      check(
        swap('    if: ${{ always() }}', [
          '    if: ${{ always() }}',
          '    strategy:',
          '      matrix:',
          '        node: [22]',
        ]),
      ),
    ).toEqual([expect.stringMatching(/job quality: has a strategy or `continue-on-error`/)]);
    expect(
      check(
        swap('    if: ${{ always() }}', ['    if: ${{ always() }}', '    continue-on-error: true']),
      ),
    ).toEqual([expect.stringMatching(/job quality: has a strategy or `continue-on-error`/)]);
    expect(
      check(
        swap("          PARTS: ${{ join(needs.*.result, ' ') }}", ['          PARTS: success']),
      ),
    ).toEqual([
      expect.stringMatching(/job quality: needs a step with `if: \$\{\{ always\(\) \}\}`/),
    ]);
    expect(check(swap('      - if: ${{ always() }}', ['      - if: ${{ success() }}']))).toEqual([
      expect.stringMatching(/job quality: needs a step with/),
    ]);
    const start = GOOD.indexOf('  quality:');
    const end = GOOD.indexOf('  integration-part:');
    expect(check([...GOOD.slice(0, start), ...GOOD.slice(end)])).toEqual([
      expect.stringMatching(/has no job "quality"/),
    ]);
  });

  it('fails a part that can be skipped or fail quietly', () => {
    const finding: unknown = expect.stringMatching(
      /^\.github\/workflows\/ci\.yml: job quality-b: a part of the quality job has no `if:`, `needs` or `continue-on-error`/,
    );
    expect(
      check(swap('      - run: npm test', ['      - run: npm test', '    if: false'])),
    ).toEqual([finding]);
    expect(
      check(swap('      - run: npm test', ['      - run: npm test', '    needs: [quality-a]'])),
    ).toEqual([finding]);
    expect(
      check(
        swap('      - run: npm test', ['      - run: npm test', '    continue-on-error: true']),
      ),
    ).toEqual([finding]);
  });

  it('holds the integration tests in parts as it holds the quality job (20 December 2026)', () => {
    expect(
      check(
        swap('    name: Integration and security-boundary tests (PostgreSQL, API, media worker)', [
          '    name: Integration tests, part ${{ matrix.part }}',
        ]),
      ),
    ).toEqual([
      expect.stringMatching(
        /job integration: its name must be exactly "Integration and security-boundary tests \(PostgreSQL, API, media worker\)"/,
      ),
    ]);
    expect(check(swap('    needs: integration-part', []))).toEqual([
      expect.stringMatching(
        /job integration: must need every part of the integration tests \(the jobs whose id starts with "integration-": integration-part\)/,
      ),
    ]);
    expect(check(swap('        part: [1, 2]', ['        part: [1, 2]', '    if: false']))).toEqual([
      expect.stringMatching(
        /job integration-part: a part of the integration tests has no `if:`, `needs` or `continue-on-error`/,
      ),
    ]);
    const start = GOOD.indexOf('  integration:');
    expect(check(GOOD.slice(0, start))).toEqual([
      expect.stringMatching(/has no job "integration": .* the parts of the integration tests/),
    ]);
  });

  it("fails job integration without a merge of the parts' reports that only a cancellation skips", () => {
    const finding = `${CI_WORKFLOW}: job integration: needs a step that runs \`npx vitest --merge-reports\`, with no \`continue-on-error\` and no \`if:\` but \`\${{ !cancelled() }}\` or \`\${{ always() }}\`: the merged reports are where the floor of tests/test-counts.json is counted over every part, and where a part's missing report fails. Restore it.`;
    const merge = GOOD.indexOf('      - if: ${{ !cancelled() }}');
    expect(check([...GOOD.slice(0, merge), ...GOOD.slice(merge + 2)])).toEqual([finding]);
    expect(
      check(
        swap('        run: npx vitest --merge-reports', [
          '        run: npx vitest --merge-reports',
          '        continue-on-error: true',
        ]),
      ),
    ).toEqual([finding]);
    expect(
      check(swap('      - if: ${{ !cancelled() }}', ['      - if: ${{ failure() }}'])),
    ).toEqual([finding]);
    expect(
      check(swap('        run: npx vitest --merge-reports', ['        run: npx vitest run'])),
    ).toEqual([finding]);
    // Running it always, or with no condition, keeps it.
    expect(check(swap('      - if: ${{ !cancelled() }}', ['      - if: ${{ always() }}']))).toEqual(
      [],
    );
  });

  it('[S14.1] CI runs every part and its two summaries require every result the release guard relies on', () => {
    expect(checkCiWorkflow(readFileSync(join(repoRoot, CI_WORKFLOW), 'utf8'))).toEqual([]);
  });
});
