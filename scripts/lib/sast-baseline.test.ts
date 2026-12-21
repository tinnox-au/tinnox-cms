import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import {
  BASELINE_FILE,
  type BaselineEntry,
  TARGETED_CONFIG,
  baselineVerdict,
  parseBaseline,
  readSarif,
  readSarifFile,
  targetedRules,
} from './sast-baseline.ts';

const TODAY = '2026-12-21';
const RULES = ['js/path-injection', 'js/request-forgery', 'js/sql-injection'];

// The shape of a targeted run's SARIF file as codeql-action writes it (output: sarif): the
// rules under the query pack's extension, the extractor's notes at level none, and each result
// with its primaryLocationLineHash. The two results are the flows planted to try PR 229.
interface Result {
  rule: string;
  path: string;
  line: number;
  fingerprint: string;
}
const PLANTED: Result = {
  rule: 'js/sql-injection',
  path: 'apps/api/src/sast-plant/lookup.ts',
  line: 8,
  fingerprint: '3c7578cb2dc727ba:1',
};
const SECOND_FLOW: Result = {
  rule: 'js/sql-injection',
  path: 'apps/api/src/sast-plant/baseline.ts',
  line: 11,
  fingerprint: '4b44a74c6b0c09a5:1',
};

function sarif(
  results: readonly Result[] = [],
  {
    rules = RULES,
    notes = [{ id: 'cli/expected-extracted-files/typescript', level: 'none' }],
    successful = true,
  }: {
    rules?: readonly string[];
    notes?: readonly { id: string; level?: string; file?: string; line?: number }[];
    successful?: boolean;
  } = {},
): unknown {
  return {
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: { name: 'CodeQL', rules: [] },
          extensions: [
            { name: 'codeql/javascript-queries', rules: rules.map((id) => ({ id })) },
            { name: 'codeql/javascript-all', rules: [] },
          ],
        },
        invocations: [
          {
            executionSuccessful: successful,
            toolExecutionNotifications: notes.map(({ id, level, file, line }) => ({
              descriptor: { id },
              message: { text: `note ${id}` },
              ...(level === undefined ? {} : { level }),
              ...(file === undefined
                ? {}
                : {
                    locations: [
                      {
                        physicalLocation: {
                          artifactLocation: { uri: file },
                          region: { startLine: line },
                        },
                      },
                    ],
                  }),
            })),
          },
        ],
        results: results.map((result) => ({
          ruleId: result.rule,
          rule: { id: result.rule, index: 1, toolComponent: { index: 0 } },
          message: { text: 'This query string depends on a [user-provided value](1).' },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: result.path, uriBaseId: '%SRCROOT%', index: 0 },
                region: { startLine: result.line, startColumn: 21, endColumn: 68 },
              },
            },
          ],
          partialFingerprints: {
            primaryLocationLineHash: result.fingerprint,
            primaryLocationStartColumnFingerprint: '18',
          },
        })),
        automationDetails: { id: '/sast/targeted/' },
      },
    ],
  };
}

function entry(result: Result, change: Partial<BaselineEntry> = {}): BaselineEntry {
  return {
    rule: result.rule,
    path: result.path,
    fingerprint: result.fingerprint,
    reason: 'The id is checked against a list of known values before it reaches the query.',
    owner: 'Platform',
    signedOffBy: 'Repository owner',
    reviewBy: '2027-02-01',
    ...change,
  };
}

const verdict = (file: unknown, entries: readonly BaselineEntry[] = [], rules = RULES) =>
  baselineVerdict(readSarif(file), rules, entries, TODAY);

describe('the expiring SAST baseline', () => {
  it('reads the rule ids of targeted.yml and nothing else', () => {
    const config = readFileSync(join(repoRoot, TARGETED_CONFIG), 'utf8');
    expect(targetedRules(config).sort()).toEqual([
      ...RULES,
      'tinnox/media-tool-argument',
      'tinnox/player-request-destination',
      'tinnox/sql-text',
      'tinnox/storage-path',
    ]);
  });

  it('starts empty, and its file parses', () => {
    const file = JSON.parse(readFileSync(join(repoRoot, BASELINE_FILE), 'utf8')) as unknown;
    expect(parseBaseline(file)).toEqual([]);
    expect(() => parseBaseline({ exceptions: [] })).toThrow(/"entries" array/);
  });

  it('passes a clean run with no result, and a result its entry accepts', () => {
    expect(verdict(sarif())).toEqual({ baselined: [], blocking: [] });
    const accepted = verdict(sarif([PLANTED]), [entry(PLANTED)]);
    expect(accepted.blocking).toEqual([]);
    expect(accepted.baselined).toEqual([
      expect.stringContaining('js/sql-injection at apps/api/src/sast-plant/lookup.ts:8'),
    ]);
  });

  // The three checks the plan names, each failing on its own.
  it('fails an entry past its review date', () => {
    expect(
      verdict(sarif([PLANTED]), [entry(PLANTED, { reviewBy: '2026-12-20' })]).blocking,
    ).toEqual([
      expect.stringMatching(/passed its review date 2026-12-20/),
      expect.stringMatching(/lookup\.ts:8 .*a new result/),
    ]);
    // The last day of its review date still holds.
    expect(verdict(sarif([PLANTED]), [entry(PLANTED, { reviewBy: TODAY })]).blocking).toEqual([]);
  });

  it('fails when the SARIF file is missing or is not JSON', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sast-baseline-'));
    const missing = readSarifFile(join(dir, 'javascript.sarif'));
    expect(missing.problems).toEqual([
      expect.stringMatching(/^no SARIF file at .*javascript\.sarif/),
    ]);
    expect(baselineVerdict(missing, RULES, [], TODAY).blocking).toContainEqual(
      expect.stringMatching(/^no SARIF file/),
    );
    writeFileSync(join(dir, 'broken.sarif'), '{"version": "2.1.0", "runs": [');
    expect(readSarifFile(join(dir, 'broken.sarif')).problems).toEqual([
      expect.stringMatching(/broken\.sarif is not JSON/),
    ]);
    writeFileSync(join(dir, 'whole.sarif'), JSON.stringify(sarif()));
    expect(readSarifFile(join(dir, 'whole.sarif'))).toEqual({
      rules: RULES,
      findings: [],
      problems: [],
    });
  });

  it('fails a second flow of a rule already listed, in another file or the same one', () => {
    expect(verdict(sarif([PLANTED, SECOND_FLOW]), [entry(PLANTED)]).blocking).toEqual([
      expect.stringMatching(
        /^js\/sql-injection at apps\/api\/src\/sast-plant\/baseline\.ts:11 \(fingerprint 4b44a74c6b0c09a5:1\): a new result/,
      ),
    ]);
    const sameFile = { ...PLANTED, line: 14, fingerprint: '9d1e5f0a7c33b2e4:1' };
    expect(verdict(sarif([PLANTED, sameFile]), [entry(PLANTED)]).blocking).toEqual([
      expect.stringMatching(/lookup\.ts:14 \(fingerprint 9d1e5f0a7c33b2e4:1\): a new result/),
    ]);
  });

  it('fails a run CodeQL did not report clean', () => {
    expect(verdict(sarif([], { successful: false })).blocking).toEqual([
      'run 0: CodeQL did not report the run successful',
    ]);
    // An extraction or query error, a warning, and a note with no level, which SARIF reads as a
    // warning; the extractor's counts at level none pass.
    const notes = [
      { id: 'js/diagnostics/extraction-errors', level: 'error' },
      { id: 'cli/some-warning', level: 'warning' },
      { id: 'cli/no-level' },
      // A file CodeQL could not parse, as a run on GitHub reported one: no level, and where.
      { id: 'js/parse-error', file: 'apps/api/src/sast-plant/broken.ts', line: 2 },
      { id: 'codeql-action/overlay-disabled', level: 'none' },
      { id: 'cli/a-note', level: 'note' },
    ];
    expect(verdict(sarif([], { notes })).blocking).toEqual([
      'run 0: CodeQL error js/diagnostics/extraction-errors: note js/diagnostics/extraction-errors',
      'run 0: CodeQL warning cli/some-warning: note cli/some-warning',
      'run 0: CodeQL warning cli/no-level: note cli/no-level',
      'run 0: CodeQL warning js/parse-error at apps/api/src/sast-plant/broken.ts:2: note js/parse-error',
    ]);
    expect(verdict({ version: '2.1.0', runs: [] }).blocking).toContain(
      'the SARIF file holds no run',
    );
    expect(verdict({ runs: [] }).blocking[0]).toMatch(/not a SARIF 2\.1\.0 file/);
  });

  it('fails a rule that did not run, one targeted.yml does not list, and an empty rule list', () => {
    const run = sarif([], { rules: ['js/sql-injection', 'js/path-injection', 'js/xss'] });
    expect(verdict(run).blocking).toEqual([
      'js/request-forgery did not run',
      `js/xss ran, but ${TARGETED_CONFIG} does not list it`,
    ]);
    expect(verdict(sarif([], { rules: [] }), [], []).blocking).toEqual([
      `${TARGETED_CONFIG} lists no rule, so there is nothing to hold the run to`,
    ]);
  });

  it('fails a result it cannot identify', () => {
    const file = sarif([{ ...PLANTED, fingerprint: '' }]);
    expect(verdict(file).blocking).toEqual([
      expect.stringMatching(
        /result 0 \(js\/sql-injection at .*lookup\.ts\): no rule, path or primaryLocationLineHash/,
      ),
    ]);
  });

  it('fails an incomplete, duplicated, far-off or unmatched entry', () => {
    const run = sarif([PLANTED]);
    expect(verdict(run, [entry(PLANTED, { signedOffBy: ' ', reason: '' })]).blocking).toEqual([
      expect.stringMatching(/entry 0 .*: reason, signedOffBy required$/),
      expect.stringMatching(/a new result/),
    ]);
    expect(verdict(run, [entry(PLANTED), entry(PLANTED)]).blocking).toEqual([
      expect.stringMatching(/entry 1 .*: listed twice$/),
    ]);
    expect(verdict(run, [entry(PLANTED, { reviewBy: '2027-03-22' })]).blocking).toEqual([
      expect.stringMatching(/reviewBy 2027-03-22 is more than 90 days ahead/),
      expect.stringMatching(/a new result/),
    ]);
    expect(verdict(run, [entry(PLANTED, { reviewBy: '2027-03-21' })]).blocking).toEqual([]);
    expect(verdict(run, [entry(PLANTED, { reviewBy: '21/03/2027' })]).blocking[0]).toMatch(
      /reviewBy must be a date as YYYY-MM-DD/,
    );
    // The flow is gone, or its line was edited: the entry no longer matches.
    expect(verdict(sarif(), [entry(PLANTED)]).blocking).toEqual([
      expect.stringMatching(/entry 0 .* matches no result of this run/),
    ]);
    expect(
      verdict(run, [entry(PLANTED, { path: 'apps/api/src/sast-plant/moved.ts' })]).blocking,
    ).toEqual([
      expect.stringMatching(/entry 0 .*moved\.ts.* matches no result/),
      expect.stringMatching(/lookup\.ts:8 .*a new result/),
    ]);
  });
});
