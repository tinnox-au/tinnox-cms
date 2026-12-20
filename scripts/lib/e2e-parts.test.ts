import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PARTS_FILE, SPEC_DIR, checkE2eParts, mergePartReports, readParts } from './e2e-parts.ts';
import { repoRoot } from './env.ts';
import { PLAYWRIGHT_SUITES, e2eVerdict } from './test-results-check.ts';

const FILES = ['01-a.spec.ts', '02-b.spec.ts', '03-c.spec.ts', 'support', 'global-setup.ts'];
const parts = (...lists: string[][]): string => JSON.stringify({ note: 'n', parts: lists });

describe('checkE2eParts', () => {
  it('passes every spec file in exactly one part, and counts the parts', () => {
    expect(checkE2eParts(parts(['01-a.spec.ts', '03-c.spec.ts'], ['02-b.spec.ts']), FILES)).toEqual(
      { findings: [], count: 2 },
    );
  });

  it('fails a spec file in no part, in two parts, or a name that is no spec file', () => {
    const { findings, count } = checkE2eParts(
      parts(['01-a.spec.ts', '04-gone.spec.ts'], ['01-a.spec.ts', 'support']),
      FILES,
    );
    expect(count).toBe(2);
    expect(findings).toEqual([
      `${PARTS_FILE}: part 1 lists "04-gone.spec.ts", which is not a spec file of ${SPEC_DIR}: correct the name, or remove it if the file was deleted or renamed.`,
      `${PARTS_FILE}: part 2 lists "support", which is not a spec file of ${SPEC_DIR}: correct the name, or remove it if the file was deleted or renamed.`,
      `${PARTS_FILE}: "01-a.spec.ts" is in parts 1 and 2: a spec file belongs to exactly one part, or it runs twice and the results gate fails it. Keep it in one.`,
      expect.stringMatching(
        /^tests\/e2e-parts\.json: tests\/e2e\/02-b\.spec\.ts is in no part, so no job of \.github\/workflows\/e2e\.yml runs it/,
      ),
      expect.stringMatching(/tests\/e2e\/03-c\.spec\.ts is in no part/),
    ]);
  });

  it('fails a missing file, one that is not JSON, and one without parts', () => {
    expect(checkE2eParts(undefined, FILES)).toEqual({
      findings: [expect.stringMatching(/^tests\/e2e-parts\.json: is missing: /)],
      count: 0,
    });
    expect(checkE2eParts('{', FILES).findings).toEqual([
      expect.stringMatching(/^tests\/e2e-parts\.json: is not JSON \(/),
    ]);
    for (const text of [
      '{}',
      parts(),
      parts([]),
      JSON.stringify({ parts: [['01-a.spec.ts', 3]] }),
      JSON.stringify({ parts: '01-a.spec.ts' }),
    ]) {
      expect(checkE2eParts(text, FILES)).toEqual({
        findings: [`${PARTS_FILE}: ${String(readParts(JSON.parse(text)))}`],
        count: 0,
      });
    }
  });

  it('passes the repository parts against the spec files of tests/e2e', () => {
    expect(
      checkE2eParts(
        readFileSync(join(repoRoot, PARTS_FILE), 'utf8'),
        readdirSync(join(repoRoot, SPEC_DIR)),
      ).findings,
    ).toEqual([]);
  });
});

/** A Playwright JSON report of one part: one passing test per file. */
const partReport = (
  part: number | undefined,
  files: string[],
  options: { start?: string; duration?: number; errors?: unknown[] } = {},
): unknown => ({
  config: { metadata: { e2ePart: part, e2eParts: 2, gitCommit: { hash: 'abc' } } },
  suites: files.map((file) => ({
    title: file,
    file,
    specs: [
      {
        title: 'works',
        tests: [
          {
            expectedStatus: 'passed',
            status: 'expected',
            results: [{ status: 'passed', retry: 0, duration: 5 }],
          },
        ],
      },
    ],
  })),
  errors: options.errors ?? [],
  stats: {
    startTime: options.start ?? '2026-12-19T00:00:00.000Z',
    duration: options.duration ?? 1000,
    expected: files.length,
    skipped: 0,
    unexpected: 0,
    flaky: 0,
  },
});

describe('mergePartReports', () => {
  it('merges the parts into one report of the whole suite, files in name order', () => {
    const { merged, problems } = mergePartReports(
      [
        {
          source: 'b',
          report: partReport(2, ['02-b.spec.ts'], {
            start: '2026-12-19T00:00:10.000Z',
            duration: 5000,
          }),
        },
        {
          source: 'a',
          report: partReport(1, ['03-c.spec.ts', '01-a.spec.ts'], {
            errors: [{ message: 'global set-up failed' }],
          }),
        },
      ],
      2,
    );
    expect(problems).toEqual([]);
    expect(merged).toMatchObject({
      config: { metadata: { e2eParts: 2, e2eMergedParts: [1, 2], gitCommit: { hash: 'abc' } } },
      errors: [{ message: 'part 1: global set-up failed' }],
      // From the first part's start to the last part's end.
      stats: {
        startTime: '2026-12-19T00:00:00.000Z',
        duration: 15_000,
        expected: 3,
        skipped: 0,
        unexpected: 0,
        flaky: 0,
      },
    });
    expect((merged?.['config'] as { metadata: object }).metadata).not.toHaveProperty('e2ePart');
    expect((merged?.['suites'] as { file: string }[]).map((suite) => suite.file)).toEqual([
      '01-a.spec.ts',
      '02-b.spec.ts',
      '03-c.spec.ts',
    ]);
  });

  it('names a missing part, a part reported twice and a file that is no part report, and merges the rest', () => {
    const { merged, problems } = mergePartReports(
      [
        { source: 'one', report: partReport(1, ['01-a.spec.ts']) },
        { source: 'again', report: partReport(1, ['01-a.spec.ts']) },
        { source: 'whole', report: partReport(undefined, ['02-b.spec.ts']) },
        { source: 'nine', report: partReport(9, ['02-b.spec.ts']) },
        { source: 'broken', report: undefined },
      ],
      2,
    );
    expect(problems).toEqual([
      "again and one both report part 1: only the first is merged. Each part's job uploads one result file under its own name.",
      'whole is not the Playwright report of a part from 1 to 2 (config.metadata.e2ePart, written under E2E_PART): it is left out.',
      'nine is not the Playwright report of a part from 1 to 2 (config.metadata.e2ePart, written under E2E_PART): it is left out.',
      'broken is not the Playwright report of a part from 1 to 2 (config.metadata.e2ePart, written under E2E_PART): it is left out.',
      'part 2 has no result file: its job did not get as far as the suite, or its upload failed. See the job "End-to-end, part 2" of this run; the results gate names its tests as not run.',
    ]);
    expect((merged?.['suites'] as { file: string }[]).map((suite) => suite.file)).toEqual([
      '01-a.spec.ts',
    ]);
    expect(mergePartReports([], 2)).toEqual({
      merged: undefined,
      problems: [
        expect.stringMatching(/^part 1 has no result file/),
        expect.stringMatching(/^part 2/),
      ],
    });
  });

  it('gives the results gate what one whole run gives: a missing part fails it by name', () => {
    const suite = PLAYWRIGHT_SUITES['e2e'];
    if (suite === undefined) throw new Error('no e2e suite');
    const counts = new Map([
      ['01-a.spec.ts', 1],
      ['02-b.spec.ts', 1],
      ['03-c.spec.ts', 1],
    ]);
    const whole = mergePartReports(
      [
        { source: 'a', report: partReport(1, ['01-a.spec.ts', '03-c.spec.ts']) },
        { source: 'b', report: partReport(2, ['02-b.spec.ts']) },
      ],
      2,
    ).merged;
    const verdict = (report: unknown): string[] =>
      e2eVerdict(report, counts, [], '2026-12-19', { ...suite, subset: true }).blocking;
    expect(verdict(whole)).toEqual([]);
    const short = mergePartReports(
      [{ source: 'a', report: partReport(1, ['01-a.spec.ts', '03-c.spec.ts']) }],
      2,
    ).merged;
    expect(verdict(short)).toEqual([expect.stringMatching(/^02-b\.spec\.ts is not in this run/)]);
  });
});
