import { describe, expect, it } from 'vitest';
import {
  type Register,
  type Repo,
  CI_STEP_EXCEPTIONS,
  checkAboutDate,
  checkBackfilledResiduals,
  checkCiSteps,
  checkManualControls,
  checkMatrixRows,
  carriesId,
  checkResidualCitations,
  checkResiduals,
  checkReviewFolders,
  checkReviewOutcomes,
  checkTags,
  checkThreats,
  dueSoon,
  dueWarnings,
  firstReviewDate,
  matrixIds,
  PENDING_ACCEPTANCE,
  readRegister,
  taggedTitles,
  testTitles,
  testSource,
  titleHoldsTest,
  titleTags,
  BACKFILLED_RESIDUALS,
} from './controls-check.ts';

const TODAY = '2026-12-01';

const MATRIX = [
  '# Matrix',
  '',
  '| # | Requirement | Evidence |',
  '|---|---|---|',
  '| B1 | Identity | TESTED |',
  '| B2 | Sessions | TESTED |',
  '',
  '| # | Foundation | State |',
  '|---|---|---|',
  '| F1 | Organisation | NOT DONE |',
].join('\n');

const THREATS = [
  '| # | Threat |',
  '|---|---|',
  '| T1 | Upload |',
  '| T2 | Cross-organisation |',
  '',
  '## As built',
  '| Threat | Change |',
  '|---|---|',
  '| T1 | as designed |',
  '| T1, T2 | a later note |',
].join('\n');

const REVIEW_PATH = 'docs/reviews/2026-11-16-round-1/README.md';
const REVIEW = ['# Round 1', '', 'CX-01 is an accepted residual (the logout fallback).', ''].join(
  '\n',
);
const GUARD_PATH = 'tests/integration/sign-out.test.ts';
const GUARD = [
  "describe('sign-out (CX-01)', () => {",
  "  it('ends the session when its audit row fails', async () => {});",
  '});',
].join('\n');

function repoOf(files: Record<string, string>): Repo {
  return { files: new Set(Object.keys(files)), read: (path) => files[path] };
}
const REPO = repoOf({ [REVIEW_PATH]: REVIEW, [GUARD_PATH]: GUARD });
const lines = (...rows: string[]): string => rows.join('\n');

const RESIDUAL = {
  findings: ['CX-01'],
  reason: 'Ending a session is the safe direction.',
  owner: 'Michael',
  acceptedBy: 'Michael',
  acceptedOn: '2026-11-17',
  source: `${REVIEW_PATH}:3`,
  guard: { file: GUARD_PATH, title: 'sign-out (CX-01)' },
};

const REGISTER_JSON = {
  controls: [
    { id: 'B1', title: 'Identity', threats: ['T1'], proof: 'test' },
    { id: 'B2', title: 'Sessions', threats: ['T2'], proof: 'ci-step', step: 'npm test' },
    {
      id: 'F1',
      title: 'Organisation',
      threats: [],
      proof: 'none',
      owner: 'TINNOX',
      reason: 'organisational',
    },
  ],
  residuals: [RESIDUAL],
};

function register(json: unknown): Register {
  const { register: read, findings } = readRegister(json);
  expect(findings).toEqual([]);
  return read;
}

function withResidual(changes: Record<string, unknown>): Register {
  const residual: Record<string, unknown> = { ...RESIDUAL, ...changes };
  for (const [key, value] of Object.entries(changes)) if (value === undefined) delete residual[key];
  return register({ ...REGISTER_JSON, residuals: [residual] });
}

describe('the register reads (D26)', () => {
  it('reads a register whose entries have the fields their kind needs', () => {
    const read = register(REGISTER_JSON);
    expect(read.controls.map((c) => [c.id, c.proof])).toEqual([
      ['B1', 'test'],
      ['B2', 'ci-step'],
      ['F1', 'none'],
    ]);
    expect(read.residuals[0]?.guard).toEqual(RESIDUAL.guard);
  });

  it('needs a controls array and a residuals array, kept apart', () => {
    expect(readRegister({ controls: [] }).findings).toEqual([
      'docs/security/controls.json must be an object with a "controls" array and a "residuals" array, kept apart so that a residual never counts as cover for a threat (D26)',
    ]);
  });

  it('names the fields each kind of proof needs', () => {
    const { findings } = readRegister({
      controls: [
        { id: 'B1', title: 'a', threats: [], proof: 'ci-step' },
        { id: 'B2', title: 'b', threats: [], proof: 'manual', owner: 'M' },
        { id: 'B3', title: 'c', threats: [], proof: 'none' },
        { id: 'B4', title: 'd', threats: [], proof: 'proven' },
        { id: 'b5', title: 'e', threats: [], proof: 'test' },
        { id: 'B6', title: 'f', threats: [], proof: 'e2e-only', owner: 'M' },
      ],
      residuals: [],
    });
    expect(findings).toEqual([
      'docs/security/controls.json: control B1 is proven "ci-step", so it needs "step": the command CI runs that proves it',
      'docs/security/controls.json: control B2 is proven "manual", so it needs "lastVerified" and "reviewBy": who verifies it, when they last did, and when they do it again',
      'docs/security/controls.json: control B3 is proven "none", so it needs "owner" and "reason": who owns the gap, and why nothing proves it yet',
      'docs/security/controls.json: control B4 needs a "proof", one of "test", "ci-step", "manual", "e2e-only", "none"',
      'docs/security/controls.json: control b5 needs an "id": the row id of docs/security/control-matrix.md, such as B4, or a part of a row, such as B2.1',
      'docs/security/controls.json: control B6 is proven "e2e-only", so it needs "lastRun" and "reviewBy": who owns it, the day the browser suite last passed it, and when it is looked at again',
    ]);
  });

  it('reads an e2e-only control with its owner, last run and review date', () => {
    const { register: read, findings } = readRegister({
      controls: [
        {
          id: 'B2.1',
          title: 'cookie attributes',
          threats: [],
          proof: 'e2e-only',
          owner: 'M',
          lastRun: '2026-11-29',
          reviewBy: '2027-02-26',
        },
      ],
      residuals: [],
    });
    expect(findings).toEqual([]);
    expect(read.controls[0]).toMatchObject({ proof: 'e2e-only', lastRun: '2026-11-29' });
  });

  it('refuses a control listed twice', () => {
    const control = { id: 'B1', title: 'a', threats: [], proof: 'test' };
    expect(readRegister({ controls: [control, control], residuals: [] }).findings).toEqual([
      'docs/security/controls.json: control B1 is listed twice: keep one entry per id',
    ]);
  });

  it('refuses an id listed in two residuals of one round (step 45, RES-NN)', () => {
    const other = { ...RESIDUAL, findings: ['CX-01', 'RES-01'] };
    expect(readRegister({ controls: [], residuals: [RESIDUAL, other] }).findings).toEqual([
      'docs/security/controls.json: residual id CX-01 is listed in 2 residuals of round 2026-11-16-round-1: give each its own id (the next free RES-NN when the finding ids repeat), and keep a shared finding id in the reason; a finding of another review round names that round in "round" or cites its README as the source',
    ]);
    const inCode = { ...RESIDUAL, findings: ['RES-01'], source: 'eslint.config.js:10' };
    expect(readRegister({ controls: [], residuals: [inCode, inCode] }).findings).toEqual([
      'docs/security/controls.json: residual id RES-01 is listed in 2 residuals: give each its own id (the next free RES-NN when the finding ids repeat), and keep a shared finding id in the reason; a finding of another review round names that round in "round" or cites its README as the source',
    ]);
    // One id in two rounds is two findings: each round keeps its own.
    const laterRound = { ...RESIDUAL, source: 'eslint.config.js:10', round: '2026-12-05-round-9' };
    expect(readRegister({ controls: [], residuals: [RESIDUAL, laterRound] }).findings).toEqual([]);
  });

  it('names what a residual lacks: ids, the acceptance fields, a whole guard', () => {
    const { findings } = readRegister({
      controls: [],
      residuals: [
        { reason: 'r' },
        { findings: ['CX-01'], reason: 'r', guard: { file: GUARD_PATH } },
      ],
    });
    expect(findings).toEqual([
      'docs/security/controls.json: residual #1 needs "findings": the ids its source line carries (a finding id such as CX-01, or a decision, card or rule name), one word each',
      'docs/security/controls.json: residual CX-01 needs "owner", "acceptedBy", "acceptedOn", "source": why it is kept, who owns it, who accepted it and on which day, and the path:line of the record that accepts it or of a comment carrying its id where it lives',
      'docs/security/controls.json: residual CX-01 has a "guard" without a "file" and a "title": name the test file and the exact title of the test or describe block that fails when the residual grows',
    ]);
  });
});

describe("a residual pending the owner's acceptance", () => {
  const pending = {
    ...RESIDUAL,
    acceptedBy: `${PENDING_ACCEPTANCE}: recorded by a step for his decision`,
  };

  it('needs no acceptedOn, and is read with none', () => {
    const { acceptedOn: _day, ...withoutDay } = pending;
    const { register: read, findings } = readRegister({ controls: [], residuals: [withoutDay] });
    expect(findings).toEqual([]);
    expect(read.residuals[0]?.acceptedOn).toBe('');
  });

  it('refuses an acceptedOn, which would read as an acceptance that did not happen', () => {
    expect(readRegister({ controls: [], residuals: [pending] }).findings).toEqual([
      `docs/security/controls.json: residual CX-01 has "acceptedOn" while "acceptedBy" says "${PENDING_ACCEPTANCE}": leave "acceptedOn" out until the owner accepts it, then give that day and who accepted it`,
    ]);
  });
});

describe('the controls are the rows of the control matrix', () => {
  it('passes when every row is registered and every control is a row', () => {
    expect(checkMatrixRows(register(REGISTER_JSON), MATRIX)).toEqual([]);
  });

  it('reads the row ids of every table', () => {
    expect(matrixIds(MATRIX)).toEqual([
      { id: 'B1', line: 5 },
      { id: 'B2', line: 6 },
      { id: 'F1', line: 10 },
    ]);
  });

  it('fails on a row the register leaves out, and on a control that is no row', () => {
    const read = register({
      ...REGISTER_JSON,
      controls: [
        ...REGISTER_JSON.controls.filter((c) => c.id !== 'B2'),
        { id: 'B9', title: 'x', threats: [], proof: 'test' },
      ],
    });
    expect(checkMatrixRows(read, MATRIX)).toEqual([
      'docs/security/control-matrix.md:6: row B2 is not in docs/security/controls.json: add a control with id "B2", its threats and its proof',
      'docs/security/controls.json: control B9 is not a row of docs/security/control-matrix.md: give the matrix a row with id B9, or remove the control',
    ]);
  });

  it('counts a row split into parts (B2.1, B2.2) as registered', () => {
    const read = register({
      ...REGISTER_JSON,
      controls: [
        ...REGISTER_JSON.controls.filter((c) => c.id !== 'B2'),
        { id: 'B2.1', title: 'cookie attributes', threats: ['T2'], proof: 'test' },
        { id: 'B2.2', title: 'CSRF token', threats: ['T2'], proof: 'test' },
      ],
    });
    expect(checkMatrixRows(read, MATRIX)).toEqual([]);
  });
});

describe('every threat has a control', () => {
  it('passes when each threat of the threat model is a control’s', () => {
    expect(checkThreats(register(REGISTER_JSON), THREATS)).toEqual([]);
  });

  it('fails on a threat without a control, as T9 was before step 45', () => {
    const read = register({
      ...REGISTER_JSON,
      controls: REGISTER_JSON.controls.filter((c) => c.id !== 'B2'),
    });
    expect(checkThreats(read, THREATS)).toEqual([
      'threat T2 has no control: add the control that answers it to docs/security/control-matrix.md and docs/security/controls.json with "T2" in its threats (a residual does not count)',
    ]);
  });

  it('does not count a residual as cover for a threat (D26)', () => {
    const read = register({
      ...REGISTER_JSON,
      controls: REGISTER_JSON.controls.filter((c) => c.id !== 'B2'),
      residuals: [{ ...RESIDUAL, threats: ['T2'] }],
    });
    expect(checkThreats(read, THREATS)).toHaveLength(1);
  });

  it('does not count a control marked "none" as cover: nothing proves it (group F review, CHK-13)', () => {
    const read = register({
      ...REGISTER_JSON,
      controls: [
        ...REGISTER_JSON.controls.filter((c) => c.id !== 'B2'),
        { id: 'B2', title: 'x', threats: ['T2'], proof: 'none', owner: 'TINNOX', reason: 'later' },
      ],
    });
    expect(checkThreats(read, THREATS)).toEqual([
      'threat T2 is answered only by B2, marked "none": nothing proves it yet, so the threat has no control: prove one (a test, a CI step, a manual verification) or add the control that answers it to docs/security/control-matrix.md and docs/security/controls.json',
    ]);
  });

  it('fails on a threat id the threat model does not have', () => {
    const read = register({
      ...REGISTER_JSON,
      controls: [{ id: 'B1', title: 'x', threats: ['T1', 'T2', 'T99'], proof: 'test' }],
    });
    expect(checkThreats(read, THREATS)).toEqual([
      'docs/security/controls.json: control B1 names threat T99, which is not a row of docs/security/threat-model.md: use a threat id of its table',
    ]);
  });
});

describe('manual controls are verified again in time', () => {
  const manual = (lastVerified: string, reviewBy: string) =>
    register({
      controls: [
        { id: 'B15', title: 'x', threats: [], proof: 'manual', owner: 'M', lastVerified, reviewBy },
      ],
      residuals: [],
    });

  it('passes a review date at most 90 days after the verification, not yet passed', () => {
    expect(checkManualControls(manual('2026-11-23', '2027-02-21'), TODAY)).toEqual([]);
  });

  it('fails once the review date has passed', () => {
    expect(checkManualControls(manual('2026-09-01', '2026-11-30'), TODAY)).toEqual([
      'docs/security/controls.json: manual control B15 passed its review date 2026-11-30: verify again and update lastVerified and reviewBy',
    ]);
  });

  it('fails on a review date more than 90 days after the verification', () => {
    expect(checkManualControls(manual('2026-11-23', '2027-02-22'), TODAY)).toEqual([
      'docs/security/controls.json: manual control B15: reviewBy 2027-02-22 is more than 90 days after lastVerified 2026-11-23: set it at most 90 days after the verification',
    ]);
  });

  it('passes a verification on the next UTC day, the author’s local day in the Australian morning', () => {
    expect(checkManualControls(manual('2026-12-02', '2027-01-01'), TODAY)).toEqual([]);
  });

  it('fails on a verification dated in the future, or a date it cannot read', () => {
    expect(checkManualControls(manual('2026-12-03', '2027-01-01'), TODAY)).toEqual([
      'docs/security/controls.json: manual control B15: lastVerified 2026-12-03 is in the future: give the day it was verified',
    ]);
    expect(checkManualControls(manual('2026-11-23', '21/02/2027'), TODAY)).toEqual([
      'docs/security/controls.json: manual control B15: reviewBy must be a date as YYYY-MM-DD, got "21/02/2027"',
    ]);
  });
});

describe('residuals: source, guard or review date (D26)', () => {
  it('passes a residual whose source line carries its id and whose guard title carries it too', () => {
    expect(checkResiduals(register(REGISTER_JSON), REPO, TODAY)).toEqual([]);
  });

  it('fails when the source line no longer carries the id, and says where it is now', () => {
    expect(checkResiduals(withResidual({ source: `${REVIEW_PATH}:1` }), REPO, TODAY)).toEqual([
      `docs/security/controls.json: residual CX-01: source line ${REVIEW_PATH}:1 does not carry CX-01: point "source" at the line that accepts it; it is on ${REVIEW_PATH}:3`,
    ]);
    const moved = repoOf({ [REVIEW_PATH]: '# Round 1\n\nAn edit.\n', [GUARD_PATH]: GUARD });
    expect(checkResiduals(register(REGISTER_JSON), moved, TODAY)).toEqual([
      `docs/security/controls.json: residual CX-01: source line ${REVIEW_PATH}:3 does not carry CX-01: point "source" at the line that accepts it; ${REVIEW_PATH} does not carry it on any line`,
    ]);
  });

  it('fails on a source that is not a repository file or not path:line', () => {
    expect(
      checkResiduals(withResidual({ source: 'docs/reviews/gone/README.md:3' }), REPO, TODAY),
    ).toEqual([
      'docs/security/controls.json: residual CX-01: source docs/reviews/gone/README.md is not a repository file: cite the review record, decision or code comment that accepts it',
    ]);
    expect(checkResiduals(withResidual({ source: REVIEW_PATH }), REPO, TODAY)).toEqual([
      `docs/security/controls.json: residual CX-01: source "${REVIEW_PATH}" must be path:line, the line of the record that accepts it or of a comment carrying its id where it lives`,
    ]);
  });

  it('holds a residual\'s "round" to a folder of docs/reviews/ and to the round of its source', () => {
    const code = 'apps/api/src/auth.ts';
    const repo = repoOf({
      [REVIEW_PATH]: REVIEW,
      [GUARD_PATH]: GUARD,
      [code]: '// residual CX-01\n',
    });
    expect(
      checkResiduals(
        withResidual({ source: `${code}:1`, round: '2026-11-16-round-1' }),
        repo,
        TODAY,
      ),
    ).toEqual([]);
    expect(
      checkResiduals(withResidual({ source: `${code}:1`, round: '2026-12-09-gone' }), repo, TODAY),
    ).toEqual([
      'docs/security/controls.json: residual CX-01: round 2026-12-09-gone is not a folder of docs/reviews/: name the folder of the review round its finding came from',
    ]);
    const other = repoOf({
      [REVIEW_PATH]: REVIEW,
      [GUARD_PATH]: GUARD,
      'docs/reviews/2026-12-05-round-9/README.md': '# Round 9\n',
    });
    expect(checkResiduals(withResidual({ round: '2026-12-05-round-9' }), other, TODAY)).toEqual([
      'docs/security/controls.json: residual CX-01: round 2026-12-05-round-9 differs from the round of its source, 2026-11-16-round-1: cite that round\'s README or a code comment as the source, or drop "round"',
    ]);
  });

  it('fails when the guard file is missing, or has no test of that title', () => {
    expect(
      checkResiduals(
        withResidual({ guard: { file: 'tests/gone.test.ts', title: 'sign-out (CX-01)' } }),
        REPO,
        TODAY,
      ),
    ).toEqual([
      'docs/security/controls.json: residual CX-01: guard file tests/gone.test.ts is not a repository file: name the test file that holds the guard',
    ]);
    expect(
      checkResiduals(
        withResidual({ guard: { file: GUARD_PATH, title: 'sign-out (CX-01) ends it' } }),
        REPO,
        TODAY,
      ),
    ).toEqual([
      `docs/security/controls.json: residual CX-01: ${GUARD_PATH} has no test or describe titled "sign-out (CX-01) ends it": copy the title exactly as written, or name the test that guards it`,
    ]);
  });

  it('fails a guard in a file no Vitest project runs, or a describe that holds no test (group F review, CHK-6)', () => {
    const spec = 'tests/e2e/zz-guard.spec.ts';
    const script = 'scripts/zz-notes.ts';
    const repo = repoOf({
      [REVIEW_PATH]: REVIEW,
      [GUARD_PATH]: lines("describe('sign-out (CX-01)', () => {});"),
      [spec]: "test.describe('sign-out (CX-01)', () => { test('x', () => {}); });\n",
      [script]: "describe('sign-out (CX-01)', () => { it('x', () => {}); });\n",
    });
    const guarded = (file: string) =>
      checkResiduals(withResidual({ guard: { file, title: 'sign-out (CX-01)' } }), repo, TODAY);
    expect(guarded(GUARD_PATH)).toEqual([
      `docs/security/controls.json: residual CX-01: the guard "sign-out (CX-01)" in ${GUARD_PATH} is a describe that holds no test, so nothing fails when the residual grows: name a test, or a describe that holds the test that guards it`,
    ]);
    for (const file of [spec, script]) {
      expect(guarded(file)).toEqual([
        `docs/security/controls.json: residual CX-01: guard file ${file} is run by no Vitest project, so its test fails nothing in full CI: move the guard into a test file a project of vitest.config.ts runs (the lists are in scripts/lib/vitest-projects.ts)`,
      ]);
    }
  });

  it('reads whether a title names a test, or a describe that holds one at any depth', () => {
    const source = lines(
      "describe('empty (RES-1)', () => {});",
      "describe('outer (RES-2)', () => {",
      "  describe('inner', () => {",
      "    it.each([1])('case %s', () => {});",
      '  });',
      '});',
      "it('a test (RES-3)', () => {});",
    );
    expect(titleHoldsTest('a.test.ts', source, 'empty (RES-1)')).toBe(false);
    expect(titleHoldsTest('a.test.ts', source, 'outer (RES-2)')).toBe(true);
    expect(titleHoldsTest('a.test.ts', source, 'a test (RES-3)')).toBe(true);
    expect(titleHoldsTest('a.test.ts', source, 'missing')).toBe(false);
  });

  it('refuses a register line as a source: the register carries the id whatever the code does (group F review, CHK-6)', () => {
    for (const path of [
      'docs/security/controls.json',
      'docs/security/mutations.json',
      'docs/shortcuts.json',
    ]) {
      const repo = repoOf({ [path]: '{\n  "findings": ["CX-01"]\n}\n', [GUARD_PATH]: GUARD });
      expect(checkResiduals(withResidual({ source: `${path}:2` }), repo, TODAY)).toEqual([
        `docs/security/controls.json: residual CX-01: source ${path}:2 is a line of a register, which carries its id whatever happens to the residual: cite the review record, decision or code comment that accepts it`,
      ]);
    }
  });

  it('fails when the guard title does not carry an id of the residual', () => {
    expect(
      checkResiduals(
        withResidual({
          guard: { file: GUARD_PATH, title: 'ends the session when its audit row fails' },
        }),
        REPO,
        TODAY,
      ),
    ).toEqual([
      'docs/security/controls.json: residual CX-01: the guard title "ends the session when its audit row fails" does not carry CX-01: put the id in the title, as "(round 3, SCU-02)" does, so a reader of the test knows what it holds',
    ]);
  });

  it('fails with neither a guard nor a review date', () => {
    expect(checkResiduals(withResidual({ guard: undefined }), REPO, TODAY)).toEqual([
      'docs/security/controls.json: residual CX-01 has no guard test whose title carries CX-01 and no review date within 90 days: add "guard" (a test file and the title of a test that fails when the residual grows) or "reviewBy"',
    ]);
  });

  it('passes a review date 90 days ahead and fails one 91 days ahead', () => {
    expect(
      checkResiduals(withResidual({ guard: undefined, reviewBy: '2027-03-01' }), REPO, TODAY),
    ).toEqual([]);
    expect(
      checkResiduals(withResidual({ guard: undefined, reviewBy: '2027-03-02' }), REPO, TODAY),
    ).toEqual([
      'docs/security/controls.json: residual CX-01: reviewBy 2027-03-02 is more than 90 days ahead: set it at most 90 days ahead, or add a guard test whose title carries CX-01',
    ]);
  });

  it('fails once the review date has passed', () => {
    expect(
      checkResiduals(withResidual({ guard: undefined, reviewBy: '2026-11-30' }), REPO, TODAY),
    ).toEqual([
      'docs/security/controls.json: residual CX-01 passed its review date 2026-11-30: Michael reviews the entry and decides again whether it stays, then sets a new reviewBy at most 90 days ahead, or adds a guard test whose title carries CX-01',
    ]);
  });

  it('passes an acceptance on the next UTC day, the author’s local day in the Australian morning', () => {
    expect(checkResiduals(withResidual({ acceptedOn: '2026-12-02' }), REPO, TODAY)).toEqual([]);
  });

  it('fails on an acceptance dated in the future and on a control the register does not have', () => {
    expect(
      checkResiduals(withResidual({ acceptedOn: '2026-12-03', controls: ['B7'] }), REPO, TODAY),
    ).toEqual([
      'docs/security/controls.json: residual CX-01: acceptedOn 2026-12-03 is in the future: give the day it was accepted',
      'docs/security/controls.json: residual CX-01 names control B7, which is not in docs/security/controls.json: use the id of the control it leaves a gap in',
    ]);
  });

  it('takes a decision, card or rule name as an id, when its source line carries it', () => {
    const repo = repoOf({
      'docs/plan.md': 'a\nD24: a screen PATCH is last-writer-wins per field\n',
      [GUARD_PATH]: GUARD,
    });
    expect(
      checkResiduals(
        withResidual({
          findings: ['D24'],
          source: 'docs/plan.md:2',
          guard: undefined,
          reviewBy: '2027-01-01',
        }),
        repo,
        TODAY,
      ),
    ).toEqual([]);
  });

  it('matches whole ids: CX-01 is not carried by a line that names only FCX-01', () => {
    const renamed = repoOf({
      [REVIEW_PATH]: '# Round 1\n\nFCX-01 is an accepted residual (the logout fallback).\n',
      [GUARD_PATH]: GUARD,
    });
    expect(checkResiduals(register(REGISTER_JSON), renamed, TODAY)).toEqual([
      `docs/security/controls.json: residual CX-01: source line ${REVIEW_PATH}:3 does not carry CX-01: point "source" at the line that accepts it; ${REVIEW_PATH} does not carry it on any line`,
    ]);
  });

  it('matches whole ids: a guard title that carries D24 does not carry D2', () => {
    const repo = repoOf({
      'docs/plan.md': 'a\nD2: a refusal recorded on its own\n',
      [GUARD_PATH]:
        "describe('a screen PATCH (D24)', () => {\n  it('keeps the other field', () => {});\n});\n",
    });
    expect(
      checkResiduals(
        withResidual({
          findings: ['D2'],
          source: 'docs/plan.md:2',
          guard: { file: GUARD_PATH, title: 'a screen PATCH (D24)' },
        }),
        repo,
        TODAY,
      ),
    ).toEqual([
      'docs/security/controls.json: residual D2: the guard title "a screen PATCH (D24)" does not carry D2: put the id in the title, as "(round 3, SCU-02)" does, so a reader of the test knows what it holds',
    ]);
  });
});

describe('ids are matched as whole words', () => {
  it('finds an id between punctuation, and not inside a longer id', () => {
    expect(carriesId('kept (SCR-32, D2).', 'D2')).toBe(true);
    expect(carriesId('`CX-01` is accepted', 'CX-01')).toBe(true);
    expect(carriesId('FCX-01 is accepted', 'CX-01')).toBe(false);
    expect(carriesId('see D24', 'D2')).toBe(false);
    expect(carriesId('SEC-12 only', 'SEC-1')).toBe(false);
    expect(carriesId('EAX-11a', 'EAX-11')).toBe(false);
    expect(carriesId('UNAUDITED_REASONS_V2', 'UNAUDITED_REASONS')).toBe(false);
  });
});

describe('test titles, as the guard rule reads them', () => {
  it('reads the literal titles of it, test and describe, with their modifiers', () => {
    const source = [
      "import { describe, it, test } from 'vitest';",
      "describe('outer (SCR-32, D2)', () => {",
      "  it('one', () => {});",
      '  it.concurrent(`two`, () => {});',
      "  test.describe.serial('three', () => {});",
      '  it(`four ${1}`, () => {});',
      "  it.each([1])('five %s', () => {});",
      "  expect('not a title').toBe('not a title');",
      '});',
    ].join('\n');
    expect(testTitles('a.test.ts', source)).toEqual([
      { title: 'outer (SCR-32, D2)', line: 2 },
      { title: 'one', line: 3 },
      { title: 'two', line: 4 },
      { title: 'three', line: 5 },
      { title: 'five %s', line: 7 },
    ]);
  });

  it('reads each literal branch of a title chosen by a condition (step 46, the B11 callback rows)', () => {
    const source = [
      'for (const route of routes) {',
      "  describe(route === 'GET /a' ? '[B11] GET /a: rows' : `${route}: rows`, () => {});",
      '}',
    ].join('\n');
    expect(testTitles('a.test.ts', source)).toEqual([{ title: '[B11] GET /a: rows', line: 2 }]);
  });

  it('reads a component test written in TSX', () => {
    const source = 'it(\'renders\', () => { render(<Page title="x" />); });';
    expect(testTitles('Page.test.tsx', source)).toEqual([{ title: 'renders', line: 1 }]);
  });
});

describe('control ids in test titles (step 46)', () => {
  const TAG_REGISTER = {
    controls: [
      { id: 'B1', title: 'Identity', threats: ['T1'], proof: 'test' },
      { id: 'B2.1', title: 'Cookie attributes', threats: ['T2'], proof: 'test' },
      { id: 'B2.2', title: 'CSRF token', threats: ['T2'], proof: 'test' },
      {
        id: 'B9.1',
        title: 'Page headers in a browser',
        threats: [],
        proof: 'e2e-only',
        owner: 'M',
        lastRun: '2026-11-29',
        reviewBy: '2027-02-26',
      },
      { id: 'F1', title: 'Organisation', threats: [], proof: 'none', owner: 'T', reason: 'r' },
    ],
    residuals: [],
  };
  const FILES = {
    'tests/integration/sign-in.test.ts': [
      "describe('[B1] sign-in', () => {",
      "  it('[B2.1][B2.2] sets the cookie and asks for the token', () => {});",
      "  it('is not tagged', () => {});",
      '});',
    ].join('\n'),
    'tests/e2e/05-hardening.spec.ts': "test('[B9.1] refuses to be framed', async () => {});\n",
    'docs/notes.md': "it('[B1] not a test file', () => {});\n",
  };
  const tagged = (files: Record<string, string>) => taggedTitles(repoOf(files));
  const tags = (files: Record<string, string>, json: unknown = TAG_REGISTER, today = TODAY) =>
    checkTags(register(json), tagged(files).tagged, today);

  it('reads the ids at the start of a title, alone or several, and the ones written elsewhere', () => {
    expect(titleTags('[B2.2] requires the token')).toEqual({ ids: ['B2.2'], misplaced: [] });
    expect(titleTags('[B1.1][B2.1][S23.1] signs in')).toEqual({
      ids: ['B1.1', 'B2.1', 'S23.1'],
      misplaced: [],
    });
    expect(titleTags('signs in [B4] somewhere')).toEqual({ ids: [], misplaced: ['B4'] });
    expect(titleTags('reads [x] and [a1] as text')).toEqual({ ids: [], misplaced: [] });
  });

  it('collects the tagged titles of test files only, with their lines', () => {
    expect(tagged(FILES)).toEqual({
      tagged: [
        {
          path: 'tests/e2e/05-hardening.spec.ts',
          line: 1,
          title: '[B9.1] refuses to be framed',
          ids: ['B9.1'],
        },
        { path: 'tests/integration/sign-in.test.ts', line: 1, title: '[B1] sign-in', ids: ['B1'] },
        {
          path: 'tests/integration/sign-in.test.ts',
          line: 2,
          title: '[B2.1][B2.2] sets the cookie and asks for the token',
          ids: ['B2.1', 'B2.2'],
        },
      ],
      findings: [],
    });
  });

  it('passes when every test control is carried by a Vitest test and the e2e-only one by a spec', () => {
    expect(tags(FILES)).toEqual([]);
  });

  it('fails on an id written inside a title, where it proves nothing', () => {
    const { findings } = tagged({
      'tests/integration/x.test.ts': "it('signs in [B1] again', () => {});\n",
    });
    expect(findings).toEqual([
      'tests/integration/x.test.ts:1 writes [B1] inside its title: a control id proves the test only at the start of the title, as "[B2.2] title"; move it there, or drop the brackets',
    ]);
  });

  it('fails on a tag that names no control, and names the parts of a row registered in parts', () => {
    expect(
      tags({
        ...FILES,
        'tests/integration/x.test.ts': "it('[B99] a', () => {});\nit('[B2] b', () => {});\n",
      }),
    ).toEqual([
      'tests/integration/x.test.ts:1 carries [B99], which is not in docs/security/controls.json: carry the id of a control it proves, or register the control',
      'tests/integration/x.test.ts:2 carries [B2], a row docs/security/controls.json registers in parts: carry the part it proves (B2.1, B2.2)',
    ]);
  });

  it('fails a test control that no title carries: the tag removed (bite proof of step 46)', () => {
    expect(
      tags({
        ...FILES,
        'tests/integration/sign-in.test.ts':
          "describe('sign-in', () => {\n  it('[B2.1][B2.2] x', () => {});\n});\n",
      }),
    ).toEqual([
      'control B1 is marked "test" but no test title carries [B1]: tag the test that proves it, or change its proof in docs/security/controls.json',
    ]);
  });

  it('fails a tag in a test file no Vitest project runs, which then proves nothing', () => {
    expect(
      tags({
        ...FILES,
        'tests/integration/sign-in.test.ts': "it('[B2.1][B2.2] x', () => {});\n",
        'packages/db/src/sign-in.integration.test.ts': "it('[B1] signs in', () => {});\n",
      }),
    ).toEqual([
      'packages/db/src/sign-in.integration.test.ts:1 carries [B1], but no Vitest project runs packages/db/src/sign-in.integration.test.ts and it is not a spec of tests/e2e/, so it proves nothing: move the test where a project of vitest.config.ts includes it (the lists are in scripts/lib/vitest-projects.ts)',
      'control B1 is marked "test" but no test title carries [B1]: tag the test that proves it, or change its proof in docs/security/controls.json',
    ]);
  });

  it('fails a test control proven only by the browser suite, which blocks no merge yet (D14)', () => {
    expect(
      tags({
        ...FILES,
        'tests/integration/sign-in.test.ts': "it('[B2.1][B2.2] x', () => {});\n",
        'tests/e2e/01-journey.spec.ts': "test('[B1] signs in', async () => {});\n",
      }),
    ).toEqual([
      'control B1 is proven only by tests/e2e/01-journey.spec.ts:1; the browser suite does not block a merge yet (D14): add a unit or integration test that carries [B1], or mark it "e2e-only" with owner, lastRun and reviewBy in docs/security/controls.json',
    ]);
  });

  it('fails an e2e-only control that a Vitest test carries: its proof is "test" now', () => {
    expect(
      tags({
        ...FILES,
        'apps/portal/src/build-checks.test.ts': "it('[B9.1] headers', () => {});\n",
      }),
    ).toEqual([
      'docs/security/controls.json: e2e-only control B9.1 is carried by apps/portal/src/build-checks.test.ts:1, which a Vitest project runs in full CI: make its proof "test" and drop lastRun and reviewBy',
    ]);
  });

  it('fails an e2e-only control whose spec lost its tag (bite proof of step 46)', () => {
    const rest = Object.fromEntries(
      Object.entries(FILES).filter(([path]) => !path.startsWith('tests/e2e/')),
    );
    expect(tags(rest)).toEqual([
      'docs/security/controls.json: e2e-only control B9.1 is carried by no spec of tests/e2e/: put [B9.1] at the start of the title of the browser test that proves it, or change its proof',
    ]);
  });

  it('holds an e2e-only control to a past run and a review date at most 90 days after it', () => {
    const withDates = (lastRun: string, reviewBy: string) => ({
      ...TAG_REGISTER,
      controls: TAG_REGISTER.controls.map((c) =>
        c.id === 'B9.1' ? { ...c, lastRun, reviewBy } : c,
      ),
    });
    expect(tags(FILES, withDates('2026-11-29', '2027-02-27'))).toEqual([]);
    expect(tags(FILES, withDates('2026-11-29', '2027-02-28'))).toEqual([
      'docs/security/controls.json: e2e-only control B9.1: reviewBy 2027-02-28 is more than 90 days after lastRun 2026-11-29: set it at most 90 days after that run',
    ]);
    expect(tags(FILES, withDates('2026-11-29', '2027-02-26'), '2027-02-27')).toEqual([
      'docs/security/controls.json: e2e-only control B9.1 passed its review date 2027-02-26: find a browser run on main that passed it, then update lastRun and reviewBy, or prove it with a unit or integration test',
    ]);
    expect(tags(FILES, withDates('2026-12-05', '2027-02-26'))).toEqual([
      'docs/security/controls.json: e2e-only control B9.1: lastRun 2026-12-05 is in the future: give the day of the browser run that passed it',
    ]);
    expect(tags(FILES, withDates('soon', '2027-02-26'))).toEqual([
      'docs/security/controls.json: e2e-only control B9.1: lastRun must be a date as YYYY-MM-DD, got "soon"',
    ]);
  });

  it('fails a "none" control that a test carries: something proves it after all', () => {
    expect(
      tags({ ...FILES, 'tests/integration/org.test.ts': "it('[F1] has an owner', () => {});\n" }),
    ).toEqual([
      'control F1 is marked "none", nothing proves it, but tests/integration/org.test.ts:1 carries [F1]: change its proof in docs/security/controls.json to what the test proves, or take the id off the title',
    ]);
  });
});

describe('review outcomes from the next round on (D26)', () => {
  const DECISIONS = '| DEC-37 | E-mail alerts. Kept by Michael (round 8, EAX-03). |';
  const NEW = 'docs/reviews/2026-12-05-group-f-round-9/README.md';
  const table = (...rows: string[]) =>
    [
      '# Round 9',
      '',
      '| ID | Reviewers | Our severity | Outcome |',
      '|---|---|---|---|',
      ...rows,
      '',
    ].join('\n');

  it('passes a round whose outcomes start with the closed words and whose kept ids are registered', () => {
    const review = table(
      '| GFX-01 | High | Medium | Fixed: the check reads the source line |',
      '| GFX-02 | Low | Low | **Accepted**: the logout fallback |',
      '| GFX-03 | Low | Info | Refuted: the code does not do that |',
    );
    const kept = { ...RESIDUAL, findings: ['GFX-02'], source: `${NEW}:6` };
    const json = { ...REGISTER_JSON, residuals: [RESIDUAL, kept] };
    expect(checkReviewOutcomes([{ path: NEW, text: review }], register(json), DECISIONS)).toEqual(
      [],
    );
  });

  it('counts an accepted id only through a residual of its own round, as rounds reuse ids (step 45)', () => {
    // CX-01 of round 1 is registered (REVIEW_PATH); round 9 reuses the id for another finding.
    const review = table('| CX-01 | Low | Low | Accepted: a different finding |');
    const accepts = `${NEW}:5: accepts CX-01, which no residual of this round in docs/security/controls.json lists: register it there with this line as its source (or with "round": "2026-12-05-group-f-round-9" when its source is a code comment), or, if it touches a client decision, cite it as "(round 9, CX-01)" in that decision's row of docs/decisions-2026-11.md (D26)`;
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([accepts]);
    // Its own residual, by its source in the round's folder or by "round", registers it; the
    // one-residual-per-id rule keys on the round, so it may sit beside round 1's CX-01.
    for (const own of [
      { ...RESIDUAL, source: `${NEW}:5` },
      {
        ...RESIDUAL,
        source: 'apps/api/src/routes/auth.ts:10',
        round: '2026-12-05-group-f-round-9',
      },
    ]) {
      const json = { ...REGISTER_JSON, residuals: [RESIDUAL, own] };
      expect(checkReviewOutcomes([{ path: NEW, text: review }], register(json), DECISIONS)).toEqual(
        [],
      );
    }
  });

  it('fails an outcome that starts with another word', () => {
    const review = table('| GFX-01 | High | Low | Kept by Michael |');
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([
      `${NEW}:5: the outcome "Kept by Michael" of GFX-01 must start with Fixed, Accepted, Refuted or No change`,
    ]);
  });

  it('fails an Accepted or No change id that the residuals do not list', () => {
    const review = table(
      '| GFX-01 | High | Low | Accepted, not changed |',
      '| [GFX-02](codex.md#gfx-02) | Info | Info | No change |',
    );
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([
      `${NEW}:5: accepts GFX-01, which no residual of this round in docs/security/controls.json lists: register it there with this line as its source (or with "round": "2026-12-05-group-f-round-9" when its source is a code comment), or, if it touches a client decision, cite it as "(round 9, GFX-01)" in that decision's row of docs/decisions-2026-11.md (D26)`,
      `${NEW}:6: keeps with no change GFX-02, which no residual of this round in docs/security/controls.json lists: register it there with this line as its source (or with "round": "2026-12-05-group-f-round-9" when its source is a code comment), or, if it touches a client decision, cite it as "(round 9, GFX-02)" in that decision's row of docs/decisions-2026-11.md (D26)`,
    ]);
  });

  it('fails a row that holds two ids', () => {
    const review = table('| GFX-01 / GFU-01 | Medium | Low | Fixed |');
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([
      `${NEW}:5: the ID cell "GFX-01 / GFU-01" must hold one finding id: give each finding its own row`,
    ]);
  });

  it('fails a round with no outcome table', () => {
    const review = '# Round 9\n\n| ID | Severity | Claim |\n|---|---|---|\n| GFX-01 | Low | x |\n';
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([
      `${NEW}: no outcome table: add one with the columns ID, Reviewers, Our severity and Outcome, one finding per row, each outcome starting with Fixed, Accepted, Refuted or No change`,
    ]);
  });

  it('leaves the backfilled rounds as they were written', () => {
    const old = {
      path: 'docs/reviews/2026-11-21-email-alerts-round-8/README.md',
      text: table('| EAX-03 / EAU-01 | Medium | Low | EAU-01 fixed. EAX-03 kept by Michael |'),
    };
    expect(checkReviewOutcomes([old], register(REGISTER_JSON), DECISIONS)).toEqual([]);
  });

  it('reads only the README of a round folder', () => {
    const notes = { path: 'docs/reviews/2026-12-05-group-f-round-9/codex.md', text: '# notes' };
    expect(checkReviewOutcomes([notes], register(REGISTER_JSON), DECISIONS)).toEqual([]);
  });

  it('counts a kept id named in the decisions register as registered, as D26 sends one there', () => {
    const review = table(
      '| GFX-04 | Medium | Low | Accepted by Michael: it is the decided behaviour |',
    );
    const decisions = '| DEC-37 | E-mail alerts. Kept by Michael (round 9, GFX-04). | ... |';
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), decisions),
    ).toEqual([]);
    expect(
      checkReviewOutcomes(
        [{ path: NEW, text: review }],
        register(REGISTER_JSON),
        '| DEC-37 | Kept by Michael (round 9, GFX-041). |',
      ),
    ).toEqual([
      `${NEW}:5: accepts GFX-04, which no residual of this round in docs/security/controls.json lists: register it there with this line as its source (or with "round": "2026-12-05-group-f-round-9" when its source is a code comment), or, if it touches a client decision, cite it as "(round 9, GFX-04)" in that decision's row of docs/decisions-2026-11.md (D26)`,
    ]);
  });

  it('counts a decision row only when it cites the id with this round, as rounds reuse ids (step 45)', () => {
    // A later round accepts SEC-6, an id the register already names for an earlier round.
    const review = table('| SEC-6 | Low | Low | Accepted by Michael: the decided behaviour |');
    const run = (decisions: string) =>
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), decisions);
    const missing = `${NEW}:5: accepts SEC-6, which no residual of this round in docs/security/controls.json lists: register it there with this line as its source (or with "round": "2026-12-05-group-f-round-9" when its source is a code comment), or, if it touches a client decision, cite it as "(round 9, SEC-6)" in that decision's row of docs/decisions-2026-11.md (D26)`;
    // Named for an earlier round, with no round, or with this round on another row or apart.
    for (const decisions of [
      '| DEC-38 | Open: whether sign-out keeps clearing its cookie (round 7, SEC-6). |',
      '| DEC-38 | Open: whether sign-out keeps clearing its cookie (SEC-6). |',
      '| DEC-37 | Kept (round 9, GFX-04). |\n| DEC-38 | Open: sign-out (SEC-6). |',
      '| DEC-38 | Kept (round 9, GFX-04); sign-out (round 7, SEC-6). |',
      '| DEC-38 | Kept (round 90, SEC-6). |',
    ]) {
      expect(run(decisions)).toEqual([missing]);
    }
    // Cited with this round, by its number or its folder, it counts.
    for (const decisions of [
      '| DEC-38 | Kept by Michael (review round 9, GFX-04 and SEC-6: "keep it"). |',
      '| DEC-38 | Kept by Michael (2026-12-05-group-f-round-9, SEC-6). |',
    ]) {
      expect(run(decisions)).toEqual([]);
    }
  });

  it('fails a finding the README names that has no row in the outcome table', () => {
    const review = [
      '# Round 9',
      '',
      '| Item | Value |',
      '|---|---|',
      '| Finding IDs | `GFX-01` to `GFX-03` (static), `GFU-01` (runtime) |',
      '',
      '| ID | Severity | Title |',
      '|---|---|---|',
      '| GFX-01 / GFU-01 | High | One race |',
      '| GFX-04 | Low | Named only here |',
      '',
      '| ID | Reviewers | Our severity | Outcome |',
      '|---|---|---|---|',
      '| GFX-01 | High | Low | Fixed |',
      '| GFX-03 | Low | Low | Refuted |',
      '',
    ].join('\n');
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([
      `${NEW}:5: GFX-02 has no row in the outcome table: add one starting with Fixed, Accepted, Refuted or No change`,
      `${NEW}:5: GFU-01 has no row in the outcome table: add one starting with Fixed, Accepted, Refuted or No change`,
      `${NEW}:10: GFX-04 has no row in the outcome table: add one starting with Fixed, Accepted, Refuted or No change`,
    ]);
  });

  it('fails a Fixed or Refuted outcome that keeps part of the finding, as EAX-11 did in round 8', () => {
    const review = table(
      '| GFX-01 | Medium | Low | Fixed b, c and d; a and e no action |',
      '| GFX-02 | Low | Low | Fixed in part; the rest Accepted, not changed |',
      '| GFX-03 | Low | Low | Refuted in part: the second claim holds and is deferred |',
      '| GFX-04 | Low | Info | Refuted: the code already does this, so no change |',
      '| GFX-05 | High | High | Fixed: the guard now refuses it |',
    );
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([
      `${NEW}:5: the outcome of GFX-01 starts with Fixed but keeps part of it ("no action"): give the kept part its own id and row (GFX-01a), or start the cell with Accepted and register GFX-01 in docs/security/controls.json`,
      `${NEW}:6: the outcome of GFX-02 starts with Fixed but keeps part of it ("in part"): give the kept part its own id and row (GFX-02a), or start the cell with Accepted and register GFX-02 in docs/security/controls.json`,
      `${NEW}:7: the outcome of GFX-03 starts with Refuted but keeps part of it ("in part"): give the kept part its own id and row (GFX-03a), or start the cell with Accepted and register GFX-03 in docs/security/controls.json`,
    ]);
  });

  it('reads a kept part only where a cell says it, not in words that describe the fix (group F review, KEPT_AFTER_FIXED)', () => {
    const review = table(
      '| GFX-01 | Low | Low | Fixed in 3f2a1c: the endpoint now accepts only the token of this session |',
      '| GFX-02 | Low | Low | Fixed: the worker defers the retry until the lock is free |',
      '| GFX-03 | Low | Low | Fixed: pairing codes are accepted once, then spent |',
      '| GFX-04 | Low | Low | Fixed in 3f2a1c; no change to the API |',
      '| GFX-05 | Low | Low | Refuted: the code accepts only what the schema allows |',
    );
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([]);
    const kept = table(
      '| GFX-01 | Low | Low | Fixed a; the rest deferred to stage D |',
      '| GFX-02 | Low | Low | Fixed b, (c) accepted |',
      '| GFX-03 | Low | Low | Fixed in 3f2a1c; deferred the second half |',
      '| GFX-04 | Low | Low | Refuted the first claim; the second claim is kept |',
    );
    expect(
      checkReviewOutcomes([{ path: NEW, text: kept }], register(REGISTER_JSON), DECISIONS).map(
        (f) => /keeps part of it \("([^"]+)"\)/.exec(f)?.[1],
      ),
    ).toEqual(['deferred', 'accepted', 'deferred', 'kept']);
  });

  it('fails closed: a kept word anywhere else in a Fixed cell keeps a part (group F review, step 45 re-review)', () => {
    const cells = [
      'Fixed b, accepted a',
      'Fixed b; a: accepted',
      'Fixed b; a: no action',
      'Fixed b; residual a deferred to stage D',
      'Fixed except a, which is accepted',
      'Fixed b; the first part accepted',
      'Fixed b; we accept a',
      'Fixed b; the other parts are accepted',
      'Fixed b; a and c tokens are kept',
    ];
    const review = table(
      ...cells.map((cell, n) => `| GFX-${String(n + 1).padStart(2, '0')} | Low | Low | ${cell} |`),
    );
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS).map(
        (f) => /keeps part of it \("([^"]+)"\)/.exec(f)?.[1],
      ),
    ).toEqual([
      'accepted',
      'accepted',
      'no action',
      'deferred',
      'accepted',
      'accepted',
      'accept',
      'accepted',
      'kept',
    ]);
  });

  it('reads a remainder before a plural noun, and a part left open, as a kept part (group F review, step 45 round 2)', () => {
    const cells = [
      'Fixed b; the remaining risks are accepted',
      'Fixed b; other concerns are deferred to stage D',
      'Fixed b; a remains open',
      'Fixed b; a is left for TINNOX',
      'Fixed b; a stays as is',
      'Fixed b; the risks are accepted',
      'Fixed b; the rest left unchanged',
      'Fixed b; the outstanding checks are deferred',
      // "Open" after a form of be or left, or bare at the end of its clause (step 47 review).
      'Fixed b; a is open',
      'Fixed b; a left open until stage D',
      'Fixed: (a) open; (b) closed in routes/auth.ts',
      // "Open" is no remainder word, but the nouns an open remainder takes keep it.
      'Fixed b; the open issues are accepted',
      // A bare "open" before a qualifier, and an open remainder's own noun (step 47 review,
      // batch E).
      'Fixed b; (a) open for now',
      'Fixed b; a open until stage D',
      'Fixed b; a open (see DEC-3)',
      'Fixed b; the open questions are deferred',
    ];
    const review = table(
      ...cells.map((cell, n) => `| GFX-${String(n + 1).padStart(2, '0')} | Low | Low | ${cell} |`),
    );
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS).map(
        (f) => /keeps part of it \("([^"]+)"\)/.exec(f)?.[1],
      ),
    ).toEqual([
      'accepted',
      'deferred',
      'remains',
      'left for',
      'stays',
      'accepted',
      'left unchanged',
      'deferred',
      'open',
      'open',
      'open',
      'accepted',
      'open',
      'open',
      'open',
      'deferred',
    ]);
    // The fix itself may still say what stays and what is accepted. A part letter before a noun
    // that starts with "open" names the finding, not a kept part, and "open" before a noun names
    // a state of the thing fixed, not what is left of the finding (step 47 review).
    const fixes = table(
      '| GFX-01 | Low | Low | Fixed: pairing codes are accepted once, then spent |',
      '| GFX-02 | Low | Low | Fixed: the session stays valid until it expires |',
      '| GFX-03 | Low | Low | Fixed: a request is left for the worker to retry |',
      '| GFX-04 | Low | Low | Fixed: (a) open redirect closed in routes/auth.ts; (b) header set |',
      '| GFX-05 | Low | Low | Fixed: open sessions are kept until expiry, then dropped |',
      '| GFX-06 | Low | Low | Fixed: (a) open-ended retries capped; (b) header set |',
      // Questions and threads keep a part only after "open" (step 47 review, batch E).
      '| GFX-07 | Low | Low | Fixed: worker threads are kept alive between jobs |',
      '| GFX-08 | Low | Low | Fixed: comment threads are kept when a media item is renamed |',
      '| GFX-09 | Low | Low | Fixed: threads are deferred to the worker pool |',
      '| GFX-10 | Low | Low | Fixed: security questions are accepted only after sign-in |',
    );
    expect(
      checkReviewOutcomes([{ path: NEW, text: fixes }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([]);
  });

  it('fails a table with an Outcome column and no ID column, and a finding kept in prose (group F review, CHK-4)', () => {
    const review = [
      '# Round 9',
      '',
      '| ID | Reviewers | Our severity | Outcome |',
      '|---|---|---|---|',
      '| RRX-01 | High | High | Fixed in abc |',
      '',
      '| Finding | Outcome |',
      '|---|---|',
      '| RRX-02 | Kept: the timeout stays |',
      '',
      'RRX-04 (High) is accepted as is. DEC-35 and CX-01 are not findings of this round.',
      '',
    ].join('\n');
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([
      `${NEW}:7: a table with an Outcome column and no ID column: head its finding column "ID", one finding id per row, so the outcome rule reads it`,
      `${NEW}:9: RRX-02 has no row in the outcome table: add one starting with Fixed, Accepted, Refuted or No change, or, if it is another round's finding, cite it with its round ("RRX-02 of round 7", "round 7's RRX-02" or "(round 7, RRX-02)")`,
      `${NEW}:11: RRX-04 has no row in the outcome table: add one starting with Fixed, Accepted, Refuted or No change, or, if it is another round's finding, cite it with its round ("RRX-04 of round 7", "round 7's RRX-04" or "(round 7, RRX-04)")`,
    ]);
  });

  it("lets prose cite another round's finding with its round, as rounds reuse prefixes (group F review, step 45 re-review)", () => {
    const review = (prose: string) =>
      [
        '# Round 9',
        '',
        '| ID | Reviewers | Our severity | Outcome |',
        '|---|---|---|---|',
        '| SEC-01 | High | High | Fixed in abc |',
        '',
        prose,
        '',
      ].join('\n');
    const run = (prose: string) =>
      checkReviewOutcomes([{ path: NEW, text: review(prose) }], register(REGISTER_JSON), DECISIONS);
    for (const prose of [
      'This round re-checks SEC-4 of round 7.',
      'This round re-checks `SEC-4` of review round 7 and SEC-5 (round 7).',
      "Round 7's SEC-4 and the earlier finding (round 7, SEC-5 and SEC-6) still hold.",
      'SEC-4 in 2026-11-20-stage-c-review is the same race.',
    ]) {
      expect(run(prose)).toEqual([]);
    }
    // Cited with no round, or with this round's own number, it is this round's finding.
    for (const prose of [
      'This round re-checks SEC-4.',
      'SEC-4 of round 9 is new.',
      'Round 7 saw it; SEC-4 is ours.',
    ]) {
      expect(run(prose)).toEqual([
        `${NEW}:7: SEC-4 has no row in the outcome table: add one starting with Fixed, Accepted, Refuted or No change, or, if it is another round's finding, cite it with its round ("SEC-4 of round 7", "round 7's SEC-4" or "(round 7, SEC-4)")`,
      ]);
    }
  });

  it('asks outcome rows only for the prefixes the "Finding IDs" row names, and not for decisions', () => {
    const review = [
      '# Round 9',
      '',
      '| Item | Value |',
      '|---|---|',
      '| Finding IDs | `GFX-01` to `GFX-02` |',
      '',
      '| ID | Decision |',
      '|---|---|',
      '| DEC-35 | 404 for another organisation |',
      '| CMS-36 | The unaudited writes card |',
      '',
      '| ID | Reviewers | Our severity | Outcome |',
      '|---|---|---|---|',
      '| GFX-01 | High | Low | Fixed |',
      '| GFX-02 | Low | Low | Refuted |',
      '',
    ].join('\n');
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([]);
    const noHeader = review.replace('| Finding IDs | `GFX-01` to `GFX-02` |', '| Round | 9 |');
    expect(
      checkReviewOutcomes([{ path: NEW, text: noHeader }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([]);
  });

  it('expands a "Finding IDs" range written with an en dash or ".."', () => {
    const outcomes = [
      '| ID | Reviewers | Our severity | Outcome |',
      '|---|---|---|---|',
      '| GFX-01 | High | Low | Fixed |',
      '| GFX-04 | High | Low | Fixed |',
      '| GFU-01 | High | Low | Fixed |',
      '| GFU-03 | High | Low | Fixed |',
      '',
    ];
    const review = [
      '# Round 9',
      '',
      '| Finding IDs | `GFX-01` – `GFX-04`, `GFU-01`..`GFU-03` |',
      '|---|---|',
      '',
      ...outcomes,
    ].join('\n');
    expect(
      checkReviewOutcomes([{ path: NEW, text: review }], register(REGISTER_JSON), DECISIONS),
    ).toEqual([
      `${NEW}:3: GFX-02 has no row in the outcome table: add one starting with Fixed, Accepted, Refuted or No change`,
      `${NEW}:3: GFX-03 has no row in the outcome table: add one starting with Fixed, Accepted, Refuted or No change`,
      `${NEW}:3: GFU-02 has no row in the outcome table: add one starting with Fixed, Accepted, Refuted or No change`,
    ]);
  });
});

describe('every review round after the backfilled ones has a README', () => {
  it('fails a round written as one file directly in docs/reviews/ (group F review, CHK-4)', () => {
    expect(
      checkReviewFolders([
        'docs/reviews/2026-11-16-backend-round-1/README.md',
        'docs/reviews/2027-01-10-round-10.md',
      ]),
    ).toEqual([
      'docs/reviews/2027-01-10-round-10.md sits directly in docs/reviews/, where the outcome rule does not read it: put the round in a folder of its own (docs/reviews/<date>-<name>/) with a README.md that records it, with an outcome table',
    ]);
  });

  it('fails a new round folder that holds reports but no README, and passes one with it', () => {
    expect(
      checkReviewFolders([
        'docs/reviews/2026-11-16-backend-round-1/codex-areas-1-2.md',
        'docs/reviews/2026-12-05-group-f-round-9/codex.md',
        'docs/reviews/2026-12-05-group-f-round-9/screenshots/a.png',
        'docs/reviews/2026-12-06-round-10/README.md',
        'docs/reviews/2026-12-06-round-10/codex.md',
        'docs/reviews/index.md',
      ]),
    ).toEqual([
      'docs/reviews/index.md sits directly in docs/reviews/, where the outcome rule does not read it: put the round in a folder of its own (docs/reviews/<date>-<name>/) with a README.md that records it, with an outcome table',
      'docs/reviews/2026-12-05-group-f-round-9/ has no README.md: add one that records the round, with an outcome table (columns ID, Reviewers, Our severity and Outcome, one finding per row, each outcome starting with Fixed, Accepted, Refuted or No change)',
    ]);
  });
});

describe('a ci-step control is a step that runs on every pull request (group F review, CTL-1, CHK-1)', () => {
  const CI = '.github/workflows/ci.yml';
  const workflow = (...steps: string[]) =>
    lines(
      'on:',
      '  push:',
      '  pull_request:',
      'jobs:',
      '  quality:',
      '    runs-on: ubuntu-24.04',
      '    steps:',
      '      - run: npm ci',
      ...steps,
    );
  const ciRegister = (step: string, extra: Record<string, unknown> = {}) =>
    register({
      ...REGISTER_JSON,
      controls: [
        ...REGISTER_JSON.controls.filter((c) => c.id !== 'B2'),
        { id: 'B2', title: 'Sessions', threats: ['T2'], proof: 'ci-step', step, ...extra },
      ],
    });
  const check = (text: string, step = 'npm run audit', extra: Record<string, unknown> = {}) =>
    checkCiSteps(ciRegister(step, extra), new Map([[CI, text]]), []);

  it('passes a step whose run line is the command, alone or in a block', () => {
    expect(check(workflow('      - run: npm run audit'))).toEqual([]);
    expect(
      check(
        workflow(
          '      - name: Audit',
          '        run: |',
          '          npm ci',
          '          npm run audit',
        ),
      ),
    ).toEqual([]);
  });

  it('fails when the step is deleted or its command changed (bite proof)', () => {
    const gone = [
      `docs/security/controls.json: control B2 is proven by "ci-step", but no step of ${CI} runs "npm run audit": give "step" the exact \`run:\` line of the step that proves it, add that step to ${CI} with no \`if:\` and no \`continue-on-error\`, or change its proof`,
    ];
    expect(check(workflow())).toEqual(gone);
    expect(check(workflow('      - run: npm run audit -- --omit=dev'))).toEqual(gone);
  });

  it('fails a step that can be skipped: an if:, continue-on-error, a gated job, no pull_request trigger', () => {
    const skipped = (reason: string) => [
      `docs/security/controls.json: control B2 is proven by "ci-step", but every step of ${CI} that runs "npm run audit" can be skipped on a pull request (${reason}): run it in a step and job with no \`if:\` and no \`continue-on-error\`, on a workflow that runs on every pull request`,
    ];
    expect(
      check(
        workflow("      - if: ${{ github.event_name == 'push' }}", '        run: npm run audit'),
      ),
    ).toEqual(skipped(`${CI} job quality, step 2: the step has \`if:\``));
    expect(
      check(workflow('      - run: npm run audit', '        continue-on-error: true')),
    ).toEqual(skipped(`${CI} job quality, step 2: the step may fail quietly`));
    const gatedJob = workflow('      - run: npm run audit').replace(
      '    runs-on: ubuntu-24.04',
      "    if: github.ref == 'refs/heads/main'\n    runs-on: ubuntu-24.04",
    );
    expect(check(gatedJob)).toEqual(skipped(`${CI} job quality, step 2: job quality has \`if:\``));
    const pushOnly = workflow('      - run: npm run audit').replace('  pull_request:\n', '');
    expect(check(pushOnly)).toEqual(
      skipped(`${CI} job quality, step 2: the workflow does not run on pull_request`),
    );
  });

  it('reads another workflow when the control names it, and fails one that is not there', () => {
    const e2e = '.github/workflows/e2e.yml';
    const extra = { workflow: e2e };
    expect(
      checkCiSteps(
        ciRegister('npm run test:e2e', extra),
        new Map([
          [CI, workflow()],
          [e2e, workflow('      - run: npm run test:e2e')],
        ]),
        [],
      ),
    ).toEqual([]);
    expect(check(workflow(), 'npm run test:e2e', extra)).toEqual([
      `docs/security/controls.json: control B2 is proven by "ci-step", but ${e2e} is not a file of the repository: name the workflow that runs "npm run test:e2e"`,
    ]);
  });

  it('reads the control id a step name carries: it must be that control, run by that step', () => {
    const named = (name: string, command = 'npm run audit') =>
      check(workflow(`      - name: '${name}'`, `        run: ${command}`));
    expect(named('Audit [B2]')).toEqual([]);
    expect(named('Audit [B1]')).toEqual([
      `${CI} job quality, step 2 is named "Audit [B1]", which carries [B1], but control B1 is proven by "test", not by this step: carry the id of the ci-step control whose "step" this step runs, or take it out of the name`,
    ]);
    expect(named('Lint [B2]', 'npm run lint')).toEqual([
      `docs/security/controls.json: control B2 is proven by "ci-step", but no step of ${CI} runs "npm run audit": give "step" the exact \`run:\` line of the step that proves it, add that step to ${CI} with no \`if:\` and no \`continue-on-error\`, or change its proof`,
      `${CI} job quality, step 2 is named "Lint [B2]", which carries [B2], but control B2's "step" is not a line of this step's \`run:\`: carry the id of the ci-step control whose "step" this step runs, or take it out of the name`,
    ]);
  });

  it('keeps a dated exception only while the control still needs it', () => {
    const exception = { id: 'B2', since: '2026-12-01', reason: 'its step is a file name' };
    const register = ciRegister('.github/workflows/ci.yml');
    expect(checkCiSteps(register, new Map([[CI, workflow()]]), [exception])).toEqual([]);
    expect(
      checkCiSteps(
        ciRegister('npm run audit'),
        new Map([[CI, workflow('      - run: npm run audit')]]),
        [exception],
      ),
    ).toEqual([
      'scripts/lib/controls-check.ts: CI_STEP_EXCEPTIONS still lists B2 (since 2026-12-01), but its step now passes the rule: remove the entry',
    ]);
    expect(
      checkCiSteps(register, new Map([[CI, workflow()]]), [exception, { ...exception, id: 'B1' }]),
    ).toEqual([
      'scripts/lib/controls-check.ts: CI_STEP_EXCEPTIONS lists B1 (since 2026-12-01), which is no "ci-step" control of docs/security/controls.json: remove the entry',
    ]);
    expect(CI_STEP_EXCEPTIONS.map((e) => e.id)).toEqual([]);
  });
});

describe('a residual leaves only with the lines that cite it (group F review, CHK-5, RSD-4)', () => {
  const CODE = 'apps/api/src/auth/permissions.ts';
  const res = (id: string, source: string) => ({
    ...RESIDUAL,
    findings: [id],
    source,
    guard: undefined,
    reviewBy: '2027-01-01',
  });
  const files = {
    'AGENTS.md': 'A known residual (RES-03) is reported as such.\n',
    [CODE]: '// Residual RES-90 in docs/security/controls.json.\nexport {};\n',
    'scripts/lib/shortcuts-check.test.ts': "residual: 'RES-1'\n",
    'docs/reviews/2026-11-16-round-1/README.md': 'RES-77 in a dated record\n',
  };
  const both = register({
    ...REGISTER_JSON,
    residuals: [res('RES-03', 'docs/plan.md:1'), res('RES-90', `${CODE}:1`)],
  });

  it('passes when every cited register id is a residual, its code residual sourced in the code', () => {
    expect(checkResidualCitations(both, repoOf(files))).toEqual([]);
  });

  it('fails when a residual AGENTS.md cites is deleted from the register (bite proof)', () => {
    const without = register({ ...REGISTER_JSON, residuals: [res('RES-90', `${CODE}:1`)] });
    expect(checkResidualCitations(without, repoOf(files))).toEqual([
      'AGENTS.md:1 cites RES-03, which no residual of docs/security/controls.json lists: a residual leaves the register only with the lines that cite it, so remove or reword this citation in the same change, or restore the residual if it still holds',
    ]);
  });

  it('does not read the board: a card may name a residual its pull request has not landed', () => {
    const withBoard = { ...files, 'STATUS.md': '| CMS-63 | closes RES-113 |\n' };
    expect(checkResidualCitations(both, repoOf(withBoard))).toEqual([]);
  });

  it('fails a residual that lives in code but cites a document as its source', () => {
    const misplaced = register({
      ...REGISTER_JSON,
      residuals: [res('RES-03', 'docs/plan.md:1'), res('RES-90', 'docs/plan.md:2')],
    });
    expect(checkResidualCitations(misplaced, repoOf(files))).toEqual([
      `docs/security/controls.json: residual RES-90 lives in code (${CODE}:1 cites it), but its source is docs/plan.md:2: point "source" at the comment in the code, so the residual cannot outlive it`,
    ]);
  });
});

describe('a residual of a backfilled round leaves only with its entry in BACKFILLED_RESIDUALS (group F review, CHK-5, step 45 re-review)', () => {
  const ROUND_1 = '2026-11-16-backend-round-1';
  const backfilled = (id: string, round = ROUND_1) => ({
    ...RESIDUAL,
    findings: [id],
    source: `docs/reviews/${round}/README.md:155`,
  });
  const frozen = [{ round: ROUND_1, ids: ['CX-01'] }];

  it('fails when CX-01, which AGENTS.md cites, is deleted from the register', () => {
    const json = { ...REGISTER_JSON, residuals: [backfilled('CX-01')] };
    expect(checkBackfilledResiduals(register(json), frozen)).toEqual([]);
    expect(checkBackfilledResiduals(register({ ...json, residuals: [] }), frozen)).toEqual([
      'docs/security/controls.json: no residual of docs/reviews/2026-11-16-backend-round-1/ lists CX-01, which BACKFILLED_RESIDUALS (scripts/lib/controls-check.ts) freezes: restore the residual if it still holds, or, if it was fixed, remove CX-01 from that list in the same change and say which change fixed it',
    ]);
    // The same id in another round is not it: rounds reuse ids.
    const other = { ...json, residuals: [{ ...RESIDUAL, source: `${REVIEW_PATH}:3` }] };
    expect(checkBackfilledResiduals(register(other), frozen)).toHaveLength(1);
  });

  it('fails a residual of a backfilled round that the list does not name', () => {
    const json = { ...REGISTER_JSON, residuals: [backfilled('CX-01'), backfilled('CX-02')] };
    expect(checkBackfilledResiduals(register(json), frozen)).toEqual([
      'docs/security/controls.json: residual CX-02 of the backfilled round 2026-11-16-backend-round-1 is not in BACKFILLED_RESIDUALS (scripts/lib/controls-check.ts): add it there, so it cannot leave the register unseen',
    ]);
  });

  it('freezes CX-01 and SCR-32, which AGENTS.md cites', () => {
    const ids = BACKFILLED_RESIDUALS.flatMap((entry) => entry.ids);
    expect(ids).toContain('CX-01');
    expect(ids).toContain('SCR-32');
  });
});

describe('review dates due soon are warned of, not failed (group F review, CHK-7, RSD-11)', () => {
  const dated = register({
    ...REGISTER_JSON,
    controls: [
      ...REGISTER_JSON.controls,
      {
        id: 'B3',
        title: 'Threat model',
        threats: [],
        proof: 'manual',
        owner: 'Michael',
        lastVerified: '2026-11-23',
        reviewBy: '2027-02-21',
      },
    ],
    residuals: [
      { ...RESIDUAL, findings: ['UTX-06'], guard: undefined, reviewBy: '2027-02-26' },
      { ...RESIDUAL, findings: ['RES-02'], guard: undefined, reviewBy: '2027-02-26' },
      RESIDUAL,
    ],
  });

  it('warns 30 days before a date and not 31, in UTC days, the date itself included (boundary)', () => {
    expect(dueSoon(dated, '2027-01-21')).toEqual([]);
    expect(dueSoon(dated, '2027-01-22')).toEqual([
      { date: '2027-02-21', entries: ['manual control B3 (Michael)'] },
    ]);
    expect(dueSoon(dated, '2027-01-28')).toEqual([
      { date: '2027-02-21', entries: ['manual control B3 (Michael)'] },
      { date: '2027-02-26', entries: ['residual UTX-06 (Michael)', 'residual RES-02 (Michael)'] },
    ]);
    expect(dueSoon(dated, '2027-02-26')).toEqual([
      { date: '2027-02-26', entries: ['residual UTX-06 (Michael)', 'residual RES-02 (Michael)'] },
    ]);
    expect(dueSoon(dated, '2027-02-27')).toEqual([]);
  });

  it('says, 29 days before, what falls due and what to do, grouped by date', () => {
    expect(dueWarnings(dueSoon(dated, '2027-01-28'), '2027-01-28')).toEqual([
      '2027-02-21 (in 24 days): 1 review date of docs/security/controls.json falls due: manual control B3 (Michael)',
      '2027-02-26 (in 29 days): 2 review dates of docs/security/controls.json fall due: residual UTX-06 (Michael), residual RES-02 (Michael)',
      '3 review dates fall due within 30 days; check:controls fails the day after each: before then, the owner reviews each entry (a residual is decided again, a manual control verified again, an e2e-only control matched to a passing browser run) and sets a new date at most 90 days ahead, or gives the residual a guard test',
    ]);
    expect(dueWarnings([], '2027-01-28')).toEqual([]);
  });

  it('fails on the day after, saying what to do', () => {
    expect(
      checkResiduals(dated, REPO, '2027-02-27').filter((f) => f.includes('passed its review date')),
    ).toEqual([
      'docs/security/controls.json: residual UTX-06 passed its review date 2027-02-26: Michael reviews the entry and decides again whether it stays, then sets a new reviewBy at most 90 days ahead, or adds a guard test whose title carries UTX-06',
      'docs/security/controls.json: residual RES-02 passed its review date 2027-02-26: Michael reviews the entry and decides again whether it stays, then sets a new reviewBy at most 90 days ahead, or adds a guard test whose title carries RES-02',
    ]);
    expect(checkResiduals(dated, REPO, '2027-02-26').filter((f) => f.includes('passed'))).toEqual(
      [],
    );
  });

  it('holds the register\'s "about" text to the first review date', () => {
    expect(firstReviewDate(dated)).toBe('2027-02-21');
    expect(checkAboutDate({ about: 'The first review date 2027-02-21 is named.' }, dated)).toEqual(
      [],
    );
    expect(checkAboutDate({ about: 'The first review date 2027-02-26 is named.' }, dated)).toEqual([
      'docs/security/controls.json: its "about" text names the first review date 2027-02-26, but the earliest reviewBy in the register is 2027-02-21: write "first review date 2027-02-21" in it',
    ]);
    expect(checkAboutDate({ about: 'no date' }, dated)).toEqual([
      'docs/security/controls.json: its "about" text does not name the first review date, but the earliest reviewBy in the register is 2027-02-21: write "first review date 2027-02-21" in it',
    ]);
    expect(checkAboutDate({}, register(REGISTER_JSON))).toEqual([]);
  });
});

describe('the code of a test, as a mutation digest reads it (group F review, CHK-2)', () => {
  it('reads the tokens of the titled call, without comments or layout', () => {
    const a = testSource(
      'a.test.ts',
      lines("it('[B1] x', () => {", '  // why', '  expect(f()).toBe(1);', '});'),
      '[B1] x',
    );
    const b = testSource('a.test.ts', "it('[B1] x', () => { expect(f()).toBe(1) })", '[B1] x');
    expect(a).toBe(b);
    expect(testSource('a.test.ts', "it('[B1] x', () => {})", '[B1] x')).not.toBe(a);
    expect(testSource('a.test.ts', "it('[B1] x', () => {})", '[B1] y')).toBeUndefined();
  });
});
