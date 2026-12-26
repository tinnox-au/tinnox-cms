import { describe, expect, it } from 'vitest';
import type { TaggedTitle } from './controls-check.ts';
import {
  type Files,
  type Mutation,
  type FunctionChange,
  checkMutations,
  functionMigration,
  holdingLock,
  leftoverFindings,
  mutationSeeder,
  nextMigrationName,
  occurrences,
  outcomes,
  parseShare,
  pendingUndo,
  proofDigest,
  readMutations,
  readReport,
  shareOf,
  testOnly,
  titlePattern,
  verdicts,
  withFailedOn,
} from './mutations-check.ts';

const TODAY = '2026-12-01';
const PRODUCT = 'apps/api/src/auth/session.ts';
const TEST = 'tests/integration/session-csrf.test.ts';
const TITLE = '[B2.2] requires the CSRF token of this session';

function filesOf(files: Record<string, string>): Files {
  return { files: new Set(Object.keys(files)), read: (path) => files[path] };
}
const REPO = filesOf({
  [PRODUCT]: 'if (!safeEqual(token, session.csrfToken)) refuse();\nrefuse();\n',
  [TEST]: `it('${TITLE}', () => {\n  expect(refuse()).toBe(true);\n});\n`,
  'db/migrations/0013_roles.sql': 'CREATE FUNCTION sec.session_create(\n  p text) AS $$ old $$;\n',
  'db/migrations/0015_more.sql':
    'CREATE OR REPLACE FUNCTION sec.session_create(\n  p text) AS $$ IF v_removed IS NOT NULL $$;\n',
  'db/migrations/0016_grants.sql': 'GRANT EXECUTE ON FUNCTION sec.session_create(text) TO x;\n',
});
const TAGGED: TaggedTitle[] = [{ path: TEST, line: 1, title: TITLE, ids: ['B2.2'] }];

const ENTRY = {
  id: 'csrf-any-token',
  change: 'The CSRF check accepts any token',
  edits: [
    { file: PRODUCT, find: 'if (!safeEqual(token, session.csrfToken))', replace: 'if (false)' },
  ],
  tests: [{ file: TEST, title: TITLE }],
  failedOn: '2026-12-01',
};

function read(entries: unknown[]): Mutation[] {
  const { mutations, findings } = readMutations({ mutations: entries });
  expect(findings).toEqual([]);
  return mutations;
}
// Each entry as a run that recorded it leaves it, with the digest of its change and tests; the
// digest rule has its own cases below.
const recorded = (entries: unknown[], repo = REPO) =>
  read(entries).map((m) =>
    m.digest === undefined ? { ...m, digest: proofDigest(m, (path) => repo.read(path)) } : m,
  );
const check = (entries: unknown[], tagged = TAGGED, repo = REPO, today = TODAY) =>
  checkMutations(recorded(entries, repo), tagged, repo, today);
const readRepo = (path: string) => REPO.read(path);

describe('the record of mutations reads (section 4.8)', () => {
  it('reads the three kinds of change: edits, a migration and a function', () => {
    const mutations = read([
      ENTRY,
      { ...ENTRY, id: 'grant', edits: undefined, migration: 'GRANT DELETE ON t TO r;' },
      {
        ...ENTRY,
        id: 'function',
        edits: undefined,
        function: 'sec.session_create(text)',
        find: 'IF v_removed IS NOT NULL',
        replace: 'IF false',
      },
    ]);
    expect(mutations.map((m) => m.edit.kind)).toEqual(['files', 'migration', 'function']);
  });

  it('needs a "mutations" array', () => {
    expect(readMutations({}).findings).toEqual([
      'docs/security/mutations.json must be an object with a "mutations" array: one entry per change to the product code that must fail the tests that prove a control (adoption plan section 4.8)',
    ]);
  });

  it('names what an entry lacks, and refuses two kinds at once, an empty change and a repeated id', () => {
    const { mutations, findings } = readMutations({
      mutations: [
        { id: 'Bad Id', tests: [], failedOn: '2026-12-01', edits: [] },
        { ...ENTRY, migration: 'GRANT x;' },
        { ...ENTRY, id: 'same', edits: [{ file: PRODUCT, find: 'a', replace: 'a' }] },
        { ...ENTRY, id: 'same' },
      ],
    });
    expect(mutations).toEqual([]);
    expect(findings).toEqual([
      'docs/security/mutations.json: mutation Bad Id needs an "id" in lower case words joined by hyphens, such as "csrf-any-token": npm run mutations takes it',
      'docs/security/mutations.json: mutation Bad Id needs a "change": what it takes out, the safeguard its tests must miss',
      'docs/security/mutations.json: mutation Bad Id has "edits" that needs each a "file", a "find" that occurs once in that file and a "replace" (what it becomes)',
      'docs/security/mutations.json: mutation Bad Id needs "tests": each a "file" and the exact "title" of a test or describe block that carries a control id and fails under the change',
      'docs/security/mutations.json: mutation csrf-any-token needs one of "edits" (each a "file", a "find" that occurs once in that file and a "replace"), "migration" (SQL the runner applies to the test database as the next migration) or "function" with "find" and "replace" (a database function as the migrations leave it)',
      'docs/security/mutations.json: mutation same has an edit whose "replace" equals its "find": it changes nothing',
      'docs/security/mutations.json: mutation same is listed twice: give each mutation its own id',
    ]);
  });

  // A new entry is committed with no date, and only a recording run may read it (the header).
  const { failedOn: _day, ...NEVER_RUN } = ENTRY;

  it('refuses an entry with no failedOn for check:controls and for a run that does not record', () => {
    const finding =
      'docs/security/mutations.json: mutation csrf-any-token needs "failedOn": the day npm run mutations saw each of its tests fail (npm run mutations -- --record <id> writes it)';
    expect(readMutations({ mutations: [NEVER_RUN] })).toEqual({
      mutations: [],
      findings: [finding],
    });
    expect(readMutations({ mutations: [NEVER_RUN] }, {})).toEqual({
      mutations: [],
      findings: [finding],
    });
    expect(readMutations({ mutations: [NEVER_RUN] }, { firstRun: false })).toEqual({
      mutations: [],
      findings: [finding],
    });
    // An empty date, or one that is not text, is no date: refused here, and a first run for a
    // recording run, which reads none of it.
    for (const failedOn of ['', null, 20261214, {}]) {
      const entries = { mutations: [{ ...NEVER_RUN, failedOn, digest: 'written by hand' }] };
      expect(readMutations(entries).findings).toEqual([finding]);
      const recording = readMutations(entries, { firstRun: true });
      expect(recording.findings).toEqual([]);
      expect(recording.mutations.map((m) => [m.failedOn, m.digest])).toEqual([['', undefined]]);
    }
  });

  it('reads an entry with no failedOn for a recording run, with no date and no digest of its own', () => {
    const { mutations, findings } = readMutations(
      {
        mutations: [
          { ...NEVER_RUN, digest: 'written by hand' },
          { ...ENTRY, id: 'run-before' },
        ],
      },
      { firstRun: true },
    );
    expect(findings).toEqual([]);
    expect(mutations.map((m) => [m.id, m.failedOn, m.digest])).toEqual([
      ['csrf-any-token', '', undefined],
      ['run-before', '2026-12-01', undefined],
    ]);
  });

  it('still names every other fault of an entry for a recording run', () => {
    const { mutations, findings } = readMutations(
      { mutations: [{ ...NEVER_RUN, tests: [] }] },
      { firstRun: true },
    );
    expect(mutations).toEqual([]);
    expect(findings).toEqual([
      'docs/security/mutations.json: mutation csrf-any-token needs "tests": each a "file" and the exact "title" of a test or describe block that carries a control id and fails under the change',
    ]);
  });

  it('fails an entry read for a recording run if it reached check:controls unrecorded', () => {
    const { mutations } = readMutations({ mutations: [NEVER_RUN] }, { firstRun: true });
    expect(checkMutations(mutations, TAGGED, REPO, '2026-12-02')).toEqual([
      'docs/security/mutations.json: mutation csrf-any-token has no "digest", the fingerprint of the change and tests its run saw fail: run it, and npm run mutations -- --record csrf-any-token writes the digest with failedOn',
      'docs/security/mutations.json: mutation csrf-any-token: failedOn must be a date as YYYY-MM-DD, got ""',
    ]);
  });

  it('records a first run as it records a later one: the day and the digest, on the entry that had neither', () => {
    expect(
      withFailedOn(
        { mutations: [NEVER_RUN, { ...ENTRY, id: 'not-proved' }] },
        [{ id: 'csrf-any-token', digest: 'new' }],
        '2026-12-14',
      ),
    ).toEqual({
      mutations: [
        { ...NEVER_RUN, failedOn: '2026-12-14', digest: 'new' },
        { ...ENTRY, id: 'not-proved' },
      ],
    });
  });
});

describe('the record holds against the repository (section 4.8)', () => {
  it('passes a mutation whose text occurs once and whose test carries a control id', () => {
    expect(check([ENTRY])).toEqual([]);
  });

  it('fails a title that carries a control id and no mutation names', () => {
    expect(check([])).toEqual([
      `${TEST}:1 carries [B2.2] but no mutation in docs/security/mutations.json names it: record the change to the product code that makes it fail (adoption plan section 4.8), run it with npm run mutations -- --record <id>, and see it fail`,
    ]);
  });

  it('asks nothing of a browser spec, which npm run mutations does not run', () => {
    const spec: TaggedTitle = {
      path: 'tests/e2e/01.spec.ts',
      line: 3,
      title: '[B9.1] x',
      ids: ['B9.1'],
    };
    expect(check([ENTRY], [...TAGGED, spec])).toEqual([]);
  });

  it('fails a find that no longer occurs once, or that edits a merged migration', () => {
    expect(
      check([
        { ...ENTRY, id: 'gone', edits: [{ file: PRODUCT, find: 'csrfTokens', replace: 'x' }] },
        { ...ENTRY, id: 'twice', edits: [{ file: PRODUCT, find: 'refuse', replace: 'x' }] },
        {
          ...ENTRY,
          id: 'merged',
          edits: [{ file: 'db/migrations/0013_roles.sql', find: 'old', replace: 'new' }],
        },
      ]),
    ).toEqual([
      'docs/security/mutations.json: mutation gone: its "find" text no longer occurs in apps/api/src/auth/session.ts: record it again against today\'s code and run it: npm run mutations -- --record gone',
      'docs/security/mutations.json: mutation twice: its "find" text occurs 2 times in apps/api/src/auth/session.ts: lengthen it until it names one place',
      'docs/security/mutations.json: mutation merged changes db/migrations/0013_roles.sql: a merged migration is never edited, not even for one run; give the mutation "migration" instead, SQL the runner applies to the test database as the next migration',
    ]);
  });

  it('reads a function in the last migration that creates it, not one that only grants it', () => {
    const fn = (find: string) => ({
      ...ENTRY,
      edits: undefined,
      function: 'sec.session_create(text)',
      find,
      replace: 'IF false',
    });
    expect(check([fn('IF v_removed IS NOT NULL')])).toEqual([]);
    expect(check([fn('old')])).toEqual([
      'docs/security/mutations.json: mutation csrf-any-token: db/migrations/0015_more.sql, the last migration that defines sec.session_create: its definition of sec.session_create holds the "find" text 0 times, not once: record it again against today\'s code and run it: npm run mutations -- --record csrf-any-token',
    ]);
    expect(check([{ ...fn('x'), function: 'sec.nothing(text)' }])).toEqual([
      'docs/security/mutations.json: mutation csrf-any-token changes function sec.nothing(text), which no migration of db/migrations/ defines: name a function the migrations create',
    ]);
  });

  it('fails a test that is a browser spec, not a test file, or has lost its title or tag (bite proof of step 46)', () => {
    const named = (file: string, title: string) => ({ ...ENTRY, tests: [{ file, title }] });
    expect(
      check([
        named('tests/e2e/01.spec.ts', '[B9.1] x'),
        { ...named('docs/x.md', TITLE), id: 'doc' },
        { ...named(TEST, '[B2.2] reworded'), id: 'reworded' },
      ]),
    ).toEqual([
      'docs/security/mutations.json: mutation csrf-any-token names "[B9.1] x" in tests/e2e/01.spec.ts, a spec of the browser suite, which npm run mutations does not run: name a Vitest test, and hold a control only the browser suite proves as "e2e-only"',
      'docs/security/mutations.json: mutation doc names "[B2.2] requires the CSRF token of this session" in docs/x.md, which is not a Vitest test file of the repository: name one',
      'docs/security/mutations.json: mutation reworded names "[B2.2] reworded" in tests/integration/session-csrf.test.ts, but no test or describe of that file has that title with a control id at its start: copy the title exactly as written, tag and all',
      `${TEST}:1 carries [B2.2] but no mutation in docs/security/mutations.json names it: record the change to the product code that makes it fail (adoption plan section 4.8), run it with npm run mutations -- --record <id>, and see it fail`,
    ]);
  });

  it('fails an entry whose change or tests were edited after the run that dated it, or that was never run (review of step 46)', () => {
    const [entry] = read([ENTRY]);
    if (entry === undefined) throw new Error('ENTRY did not read');
    const digest = proofDigest(entry, readRepo);
    expect(checkMutations([{ ...entry, digest }], TAGGED, REPO, TODAY)).toEqual([]);
    const moved = read([
      {
        ...ENTRY,
        digest,
        edits: [
          {
            file: PRODUCT,
            find: 'if (!safeEqual(token, session.csrfToken))',
            replace: 'if (true)',
          },
        ],
      },
    ]);
    expect(checkMutations(moved, TAGGED, REPO, TODAY)).toEqual([
      'docs/security/mutations.json: mutation csrf-any-token: its change, its tests (their titles or their code) or its failedOn are not the ones the run of 2026-12-01 saw (its "digest" differs), so that date proves nothing: run it again: npm run mutations -- --record csrf-any-token',
    ]);
    expect(checkMutations(read([ENTRY]), TAGGED, REPO, TODAY)).toEqual([
      'docs/security/mutations.json: mutation csrf-any-token has no "digest", the fingerprint of the change and tests its run saw fail: run it, and npm run mutations -- --record csrf-any-token writes the digest with failedOn',
    ]);
  });

  it('fingerprints the change and the tests, not the sentence that describes them', () => {
    const [entry] = read([ENTRY]);
    if (entry === undefined) throw new Error('ENTRY did not read');
    const digest = (m: Mutation) => proofDigest(m, readRepo);
    expect(digest(entry)).toMatch(/^[0-9a-f]{64}$/);
    expect(digest({ ...entry, change: 'reworded' })).toBe(digest(entry));
    expect(digest({ ...entry, tests: [{ file: TEST, title: '[B2.2] other' }] })).not.toBe(
      digest(entry),
    );
    expect(digest({ ...entry, edit: { kind: 'migration', sql: 'GRANT x;' } })).not.toBe(
      digest({ ...entry, edit: { kind: 'migration', sql: 'GRANT y;' } }),
    );
  });

  it('asks for a new run when a tagged test is hollowed, and not when it is only reformatted (group F review, CHK-2, SEC-10)', () => {
    const [entry] = read([ENTRY]);
    if (entry === undefined) throw new Error('ENTRY did not read');
    const ran = { ...entry, digest: proofDigest(entry, readRepo) };
    const withTest = (test: string) =>
      filesOf({
        ...Object.fromEntries([...REPO.files].map((f) => [f, REPO.read(f) ?? ''])),
        [TEST]: test,
      });
    const hollowed = withTest(`it('${TITLE}', () => {});\n`);
    expect(checkMutations([ran], TAGGED, hollowed, TODAY)).toEqual([
      'docs/security/mutations.json: mutation csrf-any-token: its change, its tests (their titles or their code) or its failedOn are not the ones the run of 2026-12-01 saw (its "digest" differs), so that date proves nothing: run it again: npm run mutations -- --record csrf-any-token',
    ]);
    const reformatted = withTest(
      `// the CSRF check\nit(\n  '${TITLE}',\n  () => {\n    // the token of another session\n    expect(refuse()).toBe(true);\n  },\n);\n`,
    );
    expect(checkMutations([ran], TAGGED, reformatted, TODAY)).toEqual([]);
  });

  it('notices a run date typed by hand over a recorded one (group F review, CHK-8)', () => {
    const [entry] = read([ENTRY]);
    if (entry === undefined) throw new Error('ENTRY did not read');
    const ran = { ...entry, digest: proofDigest(entry, readRepo) };
    expect(checkMutations([{ ...ran, failedOn: '2026-11-30' }], TAGGED, REPO, TODAY)).toEqual([
      'docs/security/mutations.json: mutation csrf-any-token: its change, its tests (their titles or their code) or its failedOn are not the ones the run of 2026-11-30 saw (its "digest" differs), so that date proves nothing: run it again: npm run mutations -- --record csrf-any-token',
    ]);
  });

  it('refuses a change to a test or test-support file, its own tests above all (group F review, CHK-8, CTL-6)', () => {
    const support = 'apps/portal/src/draftSaves.test-support.tsx';
    const repo = filesOf({
      ...Object.fromEntries([...REPO.files].map((f) => [f, REPO.read(f) ?? ''])),
      [support]: 'export const x = 1;\n',
      'scripts/lib/audit-row-scan.ts': 'const QUERY = /\\?/;\n',
    });
    const editing = (id: string, file: string, find: string) => ({
      ...ENTRY,
      id,
      edits: [{ file, find, replace: 'changed' }],
    });
    expect(
      check(
        [
          ENTRY,
          editing('own-test', TEST, `it('${TITLE}'`),
          editing('support', support, 'x = 1'),
          editing('check', 'scripts/lib/audit-row-scan.ts', 'QUERY'),
        ],
        TAGGED,
        repo,
      ),
    ).toEqual([
      `docs/security/mutations.json: mutation own-test changes ${TEST}, a file of its own tests: a change there alters the proof, not the safeguard; take the safeguard out of the product code (or the check that enforces it) instead`,
      `docs/security/mutations.json: mutation support changes ${support}, a test or test-support file: a change there alters the proof, not the safeguard; take the safeguard out of the product code (or the check that enforces it) instead`,
    ]);
    expect(testOnly('packages/db/test/levels/seed-0013.ts')).toBe(true);
    expect(testOnly('tests/e2e/support/stack.ts')).toBe(true);
    expect(testOnly('scripts/vitest-integration-file-setup.ts')).toBe(true);
    expect(testOnly('vitest.config.ts')).toBe(true);
    // The component project's setup file and the API's generated test media (step 45 re-review).
    expect(testOnly('apps/portal/src/componentTests.setup.ts')).toBe(true);
    expect(testOnly('apps/api/test-fixtures/generate.mjs')).toBe(true);
    expect(testOnly('apps/api/src/auth/session.ts')).toBe(false);
    expect(testOnly('scripts/lib/audit-row-scan.ts')).toBe(false);
  });

  it('says a file that holds the replace text and not the find may be a mutation left applied (group F review, CHK-9)', () => {
    const left = filesOf({
      ...Object.fromEntries([...REPO.files].map((f) => [f, REPO.read(f) ?? ''])),
      [PRODUCT]: 'if (false) refuse();\nrefuse();\n',
    });
    const [entry] = recorded([ENTRY]);
    if (entry === undefined) throw new Error('ENTRY did not read');
    expect(checkMutations([entry], TAGGED, left, TODAY)).toEqual([
      `docs/security/mutations.json: mutation csrf-any-token: ${PRODUCT} holds its "replace" text and not its "find": a run of npm run mutations that was killed may have left the mutation applied; put the file back (git diff ${PRODUCT}), then run it again`,
    ]);
  });

  it('fails a run day that is not a date or lies ahead, allowing the author’s local day', () => {
    expect(check([{ ...ENTRY, failedOn: '2026-12-02' }])).toEqual([]);
    expect(check([{ ...ENTRY, failedOn: '2026-12-03' }])).toEqual([
      'docs/security/mutations.json: mutation csrf-any-token: failedOn 2026-12-03 is in the future: give the day the run saw its tests fail',
    ]);
    expect(check([{ ...ENTRY, failedOn: 'today' }])).toEqual([
      'docs/security/mutations.json: mutation csrf-any-token: failedOn must be a date as YYYY-MM-DD, got "today"',
    ]);
  });
});

describe('the runner’s pure parts', () => {
  it('counts occurrences, overlapping ones included', () => {
    expect(occurrences('aaa', 'aa')).toBe(2);
    expect(occurrences('abc', 'd')).toBe(0);
  });

  it('matches an it.each title with its placeholders filled in, and only a whole title', () => {
    const pattern = titlePattern('[B11] records a sign-in ended by %s (%s) as locked');
    expect(pattern.test('[B11] records a sign-in ended by a deadlock (40P01) as locked')).toBe(
      true,
    );
    expect(pattern.test('[B11] records a sign-in ended by a deadlock as locked')).toBe(false);
    expect(
      pattern.test('reauth [B11] records a sign-in ended by a deadlock (40P01) as locked'),
    ).toBe(false);
    expect(titlePattern('[B17] alert addresses').test('[B17] alert addresses and more')).toBe(
      false,
    );
  });

  it('proves a mutation only by a failed test under each title: not by a pass, a skip or a file that did not load', () => {
    const root = '/repo';
    const tests = [
      { file: 'a.test.ts', title: '[B1] describe' },
      { file: 'a.test.ts', title: '[B2] passes' },
      { file: 'b.test.ts', title: '[B3] not loaded' },
      { file: 'a.test.ts', title: '[B4] skipped' },
    ];
    const report = [
      {
        name: '/repo/a.test.ts',
        assertionResults: [
          { titles: ['[B1] describe', 'first'], status: 'passed' },
          { titles: ['[B1] describe', 'second'], status: 'failed' },
          { titles: ['[B2] passes'], status: 'passed' },
          { titles: ['[B4] skipped'], status: 'skipped' },
        ],
      },
    ];
    expect(outcomes(tests, report, root)).toEqual(['failed', 'passed', 'not run', 'not run']);
  });

  it('does not take a failure under a longer title that starts with the named one as proof (review of step 46)', () => {
    const tests = [{ file: 'a.test.ts', title: '[B17] alert addresses' }];
    const report = (failing: string) => [
      {
        name: '/repo/a.test.ts',
        assertionResults: [
          { titles: ['[B17] alert addresses', 'keeps at most 20'], status: 'passed' },
          { titles: [failing, 'names the member'], status: 'failed' },
        ],
      },
    ];
    expect(outcomes(tests, report('[B17] alert addresses and who added them'), '/repo')).toEqual([
      'passed',
    ]);
    expect(outcomes(tests, report('[B17] alert addresses'), '/repo')).toEqual(['failed']);
  });

  it('builds a function change from the last definition in its migration, under that file\u2019s own role lines', () => {
    const change: FunctionChange = {
      kind: 'function',
      name: 'sec.f(text)',
      find: 'IF x THEN',
      replace: 'IF false THEN',
    };
    const owned = [
      'SET LOCAL ROLE tinnox_definer;',
      'CREATE FUNCTION sec.f(p text) RETURNS void AS $$ BEGIN IF x THEN RETURN; END IF; END $$;',
      'GRANT EXECUTE ON FUNCTION sec.f(text) TO tinnox_app;',
      'RESET ROLE;',
    ].join('\n');
    expect(functionMigration(owned, change)).toEqual({
      sql: [
        'SET LOCAL ROLE tinnox_definer;',
        'CREATE OR REPLACE FUNCTION sec.f(p text) RETURNS void AS $$ BEGIN IF false THEN RETURN; END IF; END $$;',
        'RESET ROLE;',
      ].join('\n'),
    });
    const plain = 'CREATE FUNCTION public.g() RETURNS uuid AS $$ SELECT 1 $$;\n';
    expect(
      functionMigration(plain, {
        ...change,
        name: 'public.g()',
        find: 'SELECT 1',
        replace: 'SELECT 2',
      }),
    ).toEqual({ sql: 'CREATE OR REPLACE FUNCTION public.g() RETURNS uuid AS $$ SELECT 2 $$;' });
    expect(functionMigration(owned, { ...change, find: 'IF y THEN' })).toEqual({
      problem: 'its definition of sec.f holds the "find" text 0 times, not once',
    });
  });

  it('reads Vitest\u2019s JSON report, its titles apart, and drops what it cannot read', () => {
    expect(
      readReport({
        testResults: [
          {
            name: '/r/a.test.ts',
            assertionResults: [
              {
                ancestorTitles: ['outer', 'inner'],
                title: 'x',
                fullName: 'outer inner x',
                status: 'failed',
              },
              { ancestorTitles: [], title: 'y', status: 'passed' },
              { fullName: 'z', status: 'failed' },
              {},
            ],
          },
          { assertionResults: [] },
        ],
      }),
    ).toEqual([
      {
        name: '/r/a.test.ts',
        assertionResults: [
          { titles: ['outer', 'inner', 'x'], status: 'failed' },
          { titles: ['y'], status: 'passed' },
        ],
      },
    ]);
    expect(readReport(null)).toEqual([]);
  });

  it('records the day and the digest of what ran on the mutations that passed, and leaves the others', () => {
    expect(
      withFailedOn(
        {
          about: 'a',
          mutations: [
            { id: 'a', failedOn: '2026-11-01', digest: 'old' },
            { id: 'b', failedOn: 'x' },
          ],
        },
        [{ id: 'a', digest: 'new' }],
        '2026-12-01',
      ),
    ).toEqual({
      about: 'a',
      mutations: [
        { id: 'a', failedOn: '2026-12-01', digest: 'new' },
        { id: 'b', failedOn: 'x' },
      ],
    });
  });

  it('proves a mutation only by a test that passed without it and failed with it (group F review, CHK-3)', () => {
    expect(
      verdicts(
        ['passed', 'failed', 'not run', 'passed', 'passed'],
        ['failed', 'failed', 'failed', 'passed', 'not run'],
      ),
    ).toEqual([
      'proved',
      'fails without the mutation',
      'not run without the mutation',
      'passes with the mutation',
      'not run with the mutation',
    ]);
  });

  it('names what a run killed outright left: its lock, its migration and its seeder (group F review, CHK-9)', () => {
    const migration = '0018_mutation_grant_x.sql';
    const seeder = mutationSeeder(migration);
    const repo = filesOf({
      [`db/migrations/${migration}`]: 'GRANT x;\n',
      [seeder.path]: seeder.text,
      'packages/db/test/levels/seed-0017.ts': "export const seeder = { level: '0017' };\n",
      'db/migrations/0017_delete.sql': 'SELECT 1;\n',
    });
    const lock = JSON.stringify({
      pid: 42,
      started: '2026-12-01T00:00:00.000Z',
      mutation: 'csrf-any-token',
      changed: [{ file: PRODUCT, copy: '/tmp/x/csrf-any-token-session.ts' }],
    });
    expect(leftoverFindings(repo, lock)).toEqual([
      `db/migrations/${migration} was written by a run of npm run mutations that did not finish: delete it (it is no migration of the repository), and check that no database applied it`,
      `${seeder.path} was written by a run of npm run mutations that did not finish: delete it (it is no migration of the repository), and check that no database applied it`,
      `a run of npm run mutations (pid 42, started 2026-12-01T00:00:00.000Z) did not finish while mutation csrf-any-token was applied: put back ${PRODUCT} (its original is at /tmp/x/csrf-any-token-session.ts; or git diff ${PRODUCT}); then delete the lock, tinnox-mutations.lock in the git directory (git rev-parse --git-path tinnox-mutations.lock)`,
    ]);
    expect(leftoverFindings(filesOf({ 'db/migrations/0017_delete.sql': '' }), undefined)).toEqual(
      [],
    );
  });

  it('removes the lock when the run ends in an error, after putting the tree back (group F review, step 45 re-review)', async () => {
    const steps: string[] = [];
    const lock = {
      write: () => steps.push('write'),
      putBack: () => steps.push('put back'),
      remove: () => steps.push('remove'),
    };
    await expect(
      holdingLock(lock, () => Promise.reject(new Error('the test database is down'))),
    ).rejects.toThrow('the test database is down');
    expect(steps).toEqual(['write', 'put back', 'remove']);
    // When the tree cannot be put back, the lock stays to say so.
    steps.length = 0;
    const stuck = {
      ...lock,
      putBack: () => {
        throw new Error('cannot write the file');
      },
    };
    await expect(holdingLock(stuck, () => Promise.resolve(1))).rejects.toThrow(
      'cannot write the file',
    );
    expect(steps).toEqual(['write']);
    steps.length = 0;
    await expect(holdingLock(lock, () => Promise.resolve(2))).resolves.toBe(2);
    expect(steps).toEqual(['write', 'put back', 'remove']);
  });

  it('keeps the lock and the copy when the put-back after a mutation fails, as the runner composes them (group F review, step 45 round 2)', async () => {
    // The runner's shape: holdingLock around the run, the mutation's own put-back in a finally.
    async function runOnce(failures: number): Promise<Map<string, string>> {
      const tree = new Map([[PRODUCT, 'guarded']]);
      const undo = pendingUndo();
      let left = failures;
      await holdingLock(
        {
          write: () => tree.set('lock', 'held'),
          putBack: undo.putBack,
          remove: () => {
            tree.delete('lock');
            tree.delete('copy');
          },
        },
        async () => {
          tree.set('copy', 'guarded');
          tree.set(PRODUCT, 'mutated');
          undo.set(() => {
            if (left > 0) {
              left -= 1;
              throw new Error('cannot write the original back');
            }
            tree.set(PRODUCT, tree.get('copy') ?? '');
          });
          try {
            await Promise.resolve();
          } finally {
            undo.putBack();
          }
        },
      ).catch(() => undefined);
      return tree;
    }
    // A put-back that keeps failing leaves the mutated file, and the lock and copy that name it.
    expect(Object.fromEntries(await runOnce(Infinity))).toEqual({
      [PRODUCT]: 'mutated',
      lock: 'held',
      copy: 'guarded',
    });
    // One that fails once is tried again by holdingLock, and the tree is whole before the lock goes.
    expect(Object.fromEntries(await runOnce(1))).toEqual({ [PRODUCT]: 'guarded' });
    expect(Object.fromEntries(await runOnce(0))).toEqual({ [PRODUCT]: 'guarded' });
  });

  it('names the migration of a run after the last one', () => {
    expect(nextMigrationName(['0016_twin.sql', '0017_delete.sql', 'README'], 'grant-x')).toBe(
      '0018_mutation_grant_x.sql',
    );
  });

  it('reads a share as k/n, with k from 1 to n, and refuses any other form', () => {
    expect(parseShare('3/7')).toEqual({ share: 3, of: 7 });
    expect(parseShare('1/1')).toEqual({ share: 1, of: 1 });
    for (const text of ['0/7', '8/7', '3', '3/0', 'a/7', '3/7x', ' 3/7', '-1/7', '1.5/7', '']) {
      expect(parseShare(text), text).toBeUndefined();
    }
  });

  it('puts every mutation in exactly one share, by its id, so an entry added or removed moves no other', () => {
    const ids = Array.from({ length: 70 }, (_, n) => `mutation-${String(n)}`);
    const shares = (list: readonly string[]) =>
      [1, 2, 3, 4, 5, 6, 7].map((share) => list.filter((id) => shareOf(id, 7) === share));
    const before = shares(ids);
    expect(before.flat().sort()).toEqual([...ids].sort());
    // Each night has some of them: the rotation leaves no night empty with a record this size.
    for (const share of before) expect(share.length).toBeGreaterThan(0);
    // The first entry removed and a new one added: every other entry keeps its night.
    const after = shares([...ids.slice(1), 'mutation-new']);
    before.forEach((share, n) => {
      expect(after[n]?.filter((id) => id !== 'mutation-new')).toEqual(
        share.filter((id) => id !== 'mutation-0'),
      );
    });
  });
});
