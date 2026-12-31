// The database-access lints of eslint.config.js (adoption plan steps 15 and 17), run against
// fixture text: no query off a transaction (AG-2.1), SQL fragments (OTH-12), raw sec.* SQL and
// the unscoped helpers (AG-2.2), the role switch (D25), raw audit inserts (AG-3.1, D25), and the
// entries of @tinnox/db (AG-1.10).
// Each case takes the entry that eslint.config.js resolves for a real path, so the file globs
// and the lists the config exports are tested with the rules: a block that took a rule away from
// a file group would fail here. The fixtures are linted without type information, so the two
// custom rules use their fallback; how they judge by type is in their own RuleTester cases
// (scripts/eslint-rules/no-query-off-transaction.test.ts, sql-fragments.test.ts).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ESLint, type Linter } from 'eslint';
import ts from 'typescript';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import tinnox from '../eslint-rules/index.ts';
import { repoRoot } from './env.ts';
import { resolvedConfig } from './lint-config.test-support.ts';

const QUERY = 'tinnox/no-query-off-transaction';
const AUDIT_INSERT = 'tinnox/no-raw-audit-insert';
const FRAGMENTS = 'tinnox/sql-fragments';
const SYNTAX = 'no-restricted-syntax';
const IMPORTS = 'no-restricted-imports';
const repository = new ESLint({ cwd: repoRoot });

/** The entry of `rule` that eslint.config.js resolves for `path`. */
async function entryFor(path: string, rule: string): Promise<Linter.RuleEntry | undefined> {
  const resolved = (await resolvedConfig(repository, path)).rules ?? {};
  return resolved[rule];
}

/** True when `entry` leaves a rule off: absent, 'off' or 0. */
function isOff(entry: Linter.RuleEntry | undefined): boolean {
  const severity: unknown = Array.isArray(entry) ? entry[0] : entry;
  return severity === undefined || severity === 'off' || severity === 0;
}

/** The messages of `rule`, as eslint.config.js resolves it for `path`, for `code` at `path`. */
async function flagged(path: string, code: string, rule: string): Promise<string[]> {
  const entry = await entryFor(path, rule);
  const fixture = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ['**/*.ts', '**/*.tsx', '**/*.mjs'],
        plugins: { tinnox },
        languageOptions: {
          sourceType: 'module',
          parser: tseslint.parser,
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        rules: entry === undefined ? {} : { [rule]: entry },
      },
    ],
  });
  const [result] = await fixture.lintText(code, { filePath: path });
  return (result?.messages ?? []).map((message) => message.message);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** A list or table that eslint.config.js exports. */
async function exported(name: string): Promise<Record<string, unknown>> {
  // A computed specifier keeps the type checker away from the untyped config file.
  const config = pathToFileURL(join(repoRoot, 'eslint.config.js')).href;
  const loaded: unknown = await import(config);
  const value = isRecord(loaded) ? loaded[name] : undefined;
  if (!isRecord(value)) throw new Error(`eslint.config.js exports no ${name}`);
  return value;
}

const source = (path: string): string => readFileSync(join(repoRoot, path), 'utf8');

// Product code that can hold a database handle: the API's source and the offline tools.
const DB_CALLERS = [
  'apps/api/src/routes/fixture.ts',
  'apps/api/src/fixture.ts',
  // Files with a list of their own for other rules keep these.
  'apps/api/src/main.ts',
  'apps/api/src/alerts-once.ts',
  'apps/api/src/config.ts',
  'apps/api/src/mail.ts',
  'apps/api/src/auth/oidc.ts',
  'apps/api/src/billing/stripe.ts',
  'apps/api/src/media/pipeline.ts',
  // D25: scripts with no exception.
  'scripts/seed.ts',
  'scripts/migrate.ts',
  'scripts/provision-member.ts',
  'scripts/lib/provision.ts',
  'scripts/lib/fixture.ts',
  'scripts/fixture.ts',
] as const;
// Tests arrange data on clients of their own and call sec.* raw to test it.
const TESTS = [
  'apps/api/src/fixture.test.ts',
  'apps/api/test/support.ts',
  'apps/api/test/fixture.integration.test.ts',
  'packages/db/src/fixture.test.ts',
  'packages/db/test/support.ts',
  'tests/integration/fixture.test.ts',
  'tests/e2e/support/database.ts',
  'scripts/lib/fixture.test.ts',
  'scripts/vitest-integration-setup.ts',
] as const;

const OFF_TRANSACTION =
  /^Do not call query\(\) on .+: only a transaction handle with an organisation takes a statement \(the tx that the callback of readOrg or changeOrg receives, or that enterOrg returns inside changePreOrg\)\. .* Use readOrg\(ctx\.db, orgId, \(tx\) => tx\.query\(\.\.\.\)\) for a read, changeAsOperator\(ctx, request, fn\) from apps\/api\/src\/auth\/permissions\.ts for an operator change, a typed sec\.\* wrapper from @tinnox\/db .*, or ping\(ctx\.db\) for a liveness probe\. An offline tool that reads across organisations sends the statement on the handle asDefiner gives its work \(@tinnox\/db\/migrate\)\.$/;

// The first case of each describe may be the one that loads eslint.config.js, which a busy CI
// runner can stretch towards the unit project's 5 s default (GAP-1).
describe('query() off a transaction (AG-2.1)', { timeout: 30_000 }, () => {
  const CODE = `
    await pool.query('SELECT 1');
    await withOrg(pool, orgId, (tx) => tx.query('SELECT 1'));
  `;

  it.each(DB_CALLERS)('is reported in %s', async (path) => {
    expect(await flagged(path, CODE, QUERY)).toEqual([expect.stringMatching(OFF_TRANSACTION)]);
  });

  it.each([
    ...TESTS,
    // packages/db is where the handles are made, and the browser apps have no database:
    // `.query()` there is something else (a locator, a permission).
    'packages/db/src/pool.ts',
    'packages/db/src/migrate.ts',
    'apps/portal/src/fixture.tsx',
    'apps/player-web/src/app.ts',
    'apps/media-worker/src/main.ts',
  ])('is off in %s', async (path) => {
    expect(isOff(await entryFor(path, QUERY))).toBe(true);
  });

  it('lists the two statements of org-delete that no transaction can hold, and nothing else (CMS-195)', async () => {
    // The alert check takes its session lock through withSessionLock (EAX-06).
    const list = await exported('QUERY_OFF_TRANSACTION');
    expect(Object.keys(list)).toEqual(['scripts/lib/org-delete.ts']);
    const tables =
      'public\\.play_record, public\\.play_batch, public\\.play_quarter, public\\.play_day';
    expect(allowedStatements(list['scripts/lib/org-delete.ts']).map(({ sql }) => sql)).toEqual([
      `^VACUUM ${tables}$`,
      `^ANALYZE ${tables}$`,
    ]);
  });

  it('lets org-delete send those two whole statements on the pool, and no other', async () => {
    const path = 'scripts/lib/org-delete.ts';
    const tables = 'public.play_record, public.play_batch, public.play_quarter, public.play_day';
    expect(
      await flagged(
        path,
        `await pool.query('VACUUM ${tables}'); await pool.query('ANALYZE ${tables}');`,
        QUERY,
      ),
    ).toEqual([]);
    for (const other of [
      `VACUUM FULL ${tables}`,
      `VACUUM ${tables}, public.media`,
      `ANALYZE ${tables}; DELETE FROM public.media`,
      'VACUUM',
      'DELETE FROM public.play_record',
    ]) {
      expect(await flagged(path, `await pool.query('${other}');`, QUERY), other).toEqual([
        expect.stringMatching(OFF_TRANSACTION),
      ]);
    }
    const elsewhere = `await pool.query('VACUUM ${tables}');`;
    expect(await flagged('scripts/lib/provision.ts', elsewhere, QUERY)).toHaveLength(1);
  });

  it('keeps no entry whose statement its file no longer sends', async () => {
    for (const [file, entries] of Object.entries(await exported('QUERY_OFF_TRANSACTION'))) {
      // Every single-quoted string of the file; the statements are among them.
      const strings = [...source(file).matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map((m) => m[1] ?? '');
      for (const entry of allowedStatements(entries)) {
        expect(
          strings.some((text) => new RegExp(entry.sql).test(text)),
          `${file} no longer sends a statement that matches ${entry.sql}: remove the entry from QUERY_OFF_TRANSACTION in eslint.config.js`,
        ).toBe(true);
      }
    }
  });

  it('refuses the old session-lock statements on a connection in the alert check (EAX-06)', async () => {
    const path = 'apps/api/src/alerts.ts';
    const old = `
      await client.query('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok', [KEY]);
      await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0)) AS ok', [KEY]);
    `;
    expect(await flagged(path, old, QUERY)).toEqual([
      expect.stringMatching(OFF_TRANSACTION),
      expect.stringMatching(OFF_TRANSACTION),
    ]);
  });
});

/** The entries of one file of QUERY_OFF_TRANSACTION or RAW_AUDIT_INSERTS. */
function allowedStatements(value: unknown): { sql: string; reason: string }[] {
  if (!Array.isArray(value)) throw new Error('an entry of QUERY_OFF_TRANSACTION is no list');
  return value.map((entry: unknown) => {
    if (
      !isRecord(entry) ||
      typeof entry['sql'] !== 'string' ||
      typeof entry['reason'] !== 'string'
    ) {
      throw new Error('an entry of QUERY_OFF_TRANSACTION needs sql and reason');
    }
    return { sql: entry['sql'], reason: entry['reason'] };
  });
}

describe('SQL fragments (OTH-12)', { timeout: 30_000 }, () => {
  const INTERPOLATION =
    /^SQL text may interpolate only an UPPER_CASE module constant or a SqlFragment, and `name` is neither\. Pass a value as a parameter \(\$1, \$2; see OrgTx in packages\/db\/src\/tx\.ts\)\. .* make a SqlFragment with sql`\.\.\.`, sqlParameter\(position\) or joinSql\(parts, separator\) from @tinnox\/db/;
  const STATEMENT =
    /^The statement given to query\(\) must be text from the source: .*`(text|sql)` is none of these\. Write the statement at the call and pass values as parameters/;
  const CODE = `
    const COLUMNS = 'id, name';
    await tx.query(\`SELECT \${COLUMNS} FROM folder WHERE id = $1\`, [id]);
    await tx.query(\`SELECT \${COLUMNS} FROM folder WHERE name = '\${name}'\`);
  `;

  it.each([
    ...DB_CALLERS,
    // packages/db holds the sec.* wrappers and the runner.
    'packages/db/src/fixture.ts',
    'packages/db/src/sec.ts',
    'packages/db/src/schema-invariants.ts',
    'packages/db/src/tx.ts',
    'packages/db/src/migrate.ts',
  ])('is reported in %s', async (path) => {
    expect(await flagged(path, CODE, FRAGMENTS)).toEqual([expect.stringMatching(INTERPOLATION)]);
  });

  it.each(TESTS)('is off in %s', async (path) => {
    expect(isOff(await entryFor(path, FRAGMENTS))).toBe(true);
  });

  it('names the three files of packages/db that pass a statement on, and the name it has there', async () => {
    expect(await exported('SQL_PASS_THROUGH')).toEqual({
      'packages/db/src/tx.ts': ['text'],
      'packages/db/src/migrate.ts': ['sql'],
      // Step 18: the handle asDefiner gives its work sends what the offline tool wrote.
      'packages/db/src/definer.ts': ['text'],
    });
  });

  it('lets each of them pass on that name only, and no other file any', async () => {
    const forwards = 'await client.query(text); await client.query(sql);';
    expect(await flagged('packages/db/src/tx.ts', forwards, FRAGMENTS)).toEqual([
      expect.stringMatching(/`sql` is none of these/),
    ]);
    expect(await flagged('packages/db/src/migrate.ts', forwards, FRAGMENTS)).toEqual([
      expect.stringMatching(/`text` is none of these/),
    ]);
    expect(await flagged('packages/db/src/definer.ts', forwards, FRAGMENTS)).toEqual([
      expect.stringMatching(/`sql` is none of these/),
    ]);
    for (const path of [
      'packages/db/src/sec.ts',
      'apps/api/src/publishing.ts',
      'scripts/seed.ts',
    ]) {
      expect(await flagged(path, forwards, FRAGMENTS)).toEqual([
        expect.stringMatching(STATEMENT),
        expect.stringMatching(STATEMENT),
      ]);
    }
  });

  it('keeps no pass-through name its file no longer hands to query()', async () => {
    for (const [file, names] of Object.entries(await exported('SQL_PASS_THROUGH'))) {
      for (const name of Array.isArray(names) ? names : []) {
        expect(
          new RegExp(`\\.query(<[^(]*>)?\\(${String(name)}[,)]`).test(source(file)),
          `${file} no longer calls query(${String(name)}): remove the name from SQL_PASS_THROUGH in eslint.config.js`,
        ).toBe(true);
      }
    }
  });
});

// Every file group that has a no-restricted-syntax list of its own and is not a test.
const PRODUCT_AND_SCRIPTS = [
  'apps/api/src/routes/fixture.ts',
  'apps/api/src/main.ts',
  'apps/api/src/alerts-once.ts',
  'apps/api/src/config.ts',
  'apps/api/src/mail.ts',
  'apps/api/src/auth/oidc.ts',
  'apps/api/src/billing/stripe.ts',
  'apps/media-worker/src/fixture.ts',
  'packages/db/src/pool.ts',
  'packages/delivery/src/fixture.ts',
  'packages/storage/src/fixture.ts',
  'scripts/seed.ts',
  'scripts/migrate.ts',
  'scripts/provision-member.ts',
  'scripts/lib/provision.ts',
  'scripts/lib/fixture.ts',
  'scripts/fixture.mjs',
  'scripts/setup-dev.mjs',
] as const;
// The files of packages/db that are the one place for something: each is excused from one list
// and must keep the others.
const ONE_PLACES = [
  'packages/db/src/sec.ts',
  'packages/db/src/definer.ts',
  'packages/db/src/sql.ts',
  'packages/db/src/migrate.ts',
] as const;

describe('raw sec.* SQL (AG-2.2)', { timeout: 30_000 }, () => {
  const RAW_SEC =
    /^Call sec\.\* through a typed wrapper in packages\/db\/src\/sec\.ts \(exported from @tinnox\/db\); add the wrapper if it is missing\./;

  it.each([
    ['a string', "export const q = 'SELECT org_id FROM sec.display_alert_orgs()';"],
    ['a template', 'export const q = `SELECT media_id FROM sec.media_processing_jobs($1)`;'],
    ['a template after an interpolation', 'export const q = `SELECT ${COLUMNS} FROM sec.x ($1)`;'],
    ['a call without FROM', "export const q = 'SELECT sec.session_purge_expired() AS n';"],
    // CHK-10: the schema quoted, or spaced from the dot.
    ['a quoted schema', 'export const q = \'SELECT "sec".session_revoke($1)\';'],
    ['a schema spaced from the dot', "export const q = 'SELECT sec . session_revoke($1)';"],
  ])('flags %s', async (_name, code) => {
    expect(await flagged('apps/api/src/routes/fixture.ts', code, SYNTAX)).toEqual([
      expect.stringMatching(RAW_SEC),
    ]);
  });

  it.each([...PRODUCT_AND_SCRIPTS, ...ONE_PLACES.filter((path) => !path.endsWith('/sec.ts'))])(
    'flags it in %s',
    async (path) => {
      const code = "export const q = 'SELECT 1 FROM sec.device_by_registration_id($1)';";
      expect(await flagged(path, code, SYNTAX)).toEqual([expect.stringMatching(RAW_SEC)]);
    },
  );

  it('leaves alone a sentence that names a function, and a comment', async () => {
    const code = [
      "export const m = 'sec.session_create did not return exactly one row';",
      '// SELECT 1 FROM sec.session_revoke($1)',
      'export const n = secrets.read(1);',
    ].join('\n');
    expect(await flagged('apps/api/src/routes/fixture.ts', code, SYNTAX)).toEqual([]);
  });

  it.each(TESTS)('leaves the test file %s alone', async (path) => {
    const code = "export const q = 'SELECT sec.session_revoke_membership($1)';";
    expect(await flagged(path, code, SYNTAX)).toEqual([]);
  });

  it('lets packages/db/src/sec.ts write the wrappers, and keeps that file the rest of its list', async () => {
    const path = 'packages/db/src/sec.ts';
    expect(
      await flagged(path, "export const q = 'SELECT 1 FROM sec.session_revoke($1)';", SYNTAX),
    ).toEqual([]);
    const rest = "export const v = a!; export const r = 'SET LOCAL ROLE tinnox_definer';";
    expect(await flagged(path, rest, SYNTAX)).toEqual([
      expect.stringMatching(/^Do not assert a value is not null/),
      expect.stringMatching(/^Do not switch the database role here/),
    ]);
  });
});

describe('the role switch (D25)', { timeout: 30_000 }, () => {
  const ROLE_SWITCH =
    /^Do not switch the database role here \(D25\): the only SET ROLE text is in asDefiner \(packages\/db\/src\/definer\.ts, exported from @tinnox\/db\/migrate\)\. An offline tool that holds a MigratorPool calls asDefiner\(pool, tx, work\)/;

  it.each([
    "'SET LOCAL ROLE tinnox_definer'",
    "'SET ROLE tinnox_definer'",
    "'set session role tinnox_definer'",
    "'  SET  LOCAL  ROLE tinnox_definer'",
    "'RESET ROLE'",
    // 'BEGIN; SET LOCAL ROLE ...' is refused by both rules: the transaction text cases below.
    "'SELECT 1; SET LOCAL ROLE tinnox_definer'",
    "'SET SESSION AUTHORIZATION postgres'",
    "'RESET SESSION AUTHORIZATION'",
    '"SELECT set_config(\'role\', $1, true)"',
    // The name in every quoting that spells it out (SEC-8).
    '"SELECT set_config(E\'role\', $1, true)"',
    '"SELECT set_config(u&\'role\', $1, true)"',
    '"SELECT set_config(($$role$$), $1, true)"',
    '"SELECT set_config($r$session_authorization$r$, $1, true)"',
    // Anything but a comma before the name, a quoted function name, and a session default.
    '"SELECT set_config(CAST(\'role\' AS text), $1, true)"',
    '"SELECT pg_catalog.\\"set_config\\"(/* c */ \'role\', $1, true)"',
    "'ALTER ROLE tinnox_migrator SET role = tinnox_definer'",
    '\'SET LOCAL "role" TO tinnox_definer\'',
    '\'set u&"role" = tinnox_definer\'',
    "'SET session_authorization = postgres'",
    '\'ALTER USER CURRENT_USER IN DATABASE tinnox SET "role" TO tinnox_definer\'',
    // Unicode-quoted, as SET u&"role" above (step 47 review).
    '\'ALTER ROLE tinnox_migrator SET U&"role" TO tinnox_definer\'',
    // A routine's SET clause switches the role for each call (step 47 review).
    "'ALTER FUNCTION f() SET role = tinnox_definer'",
    "'ALTER PROCEDURE p(int) SET ROLE TO tinnox_definer'",
    // The statement's own grammar, in its quoting and with other actions before SET (step 47
    // review, batch E).
    '\'ALTER ROLE "a""b" IN DATABASE "t" SET role = tinnox_definer\'',
    "'ALTER FUNCTION public.f(int, text) STRICT SECURITY INVOKER SET role = tinnox_definer'",
    "'ALTER ROUTINE r SET role = tinnox_definer'",
    // A name that only looks like a reserved word: quoted, or one that starts with it (step 47
    // review, batch E).
    '\'ALTER ROLE "and" SET role = tinnox_definer\'',
    "'ALTER ROLE android SET role = tinnox_definer'",
    "'ALTER ROLE ALL SET role = tinnox_definer'",
    '`SET LOCAL ROLE ${ROLE}`',
    '`SET LOCAL ROLE tinnox_definer`',
    '`SELECT 1 FROM ${TABLE}; SET LOCAL ROLE tinnox_definer`',
  ])('flags %s', async (text) => {
    const code = `export const q = ${text};`;
    expect(await flagged('scripts/lib/fixture.ts', code, SYNTAX)).toEqual([
      expect.stringMatching(ROLE_SWITCH),
    ]);
  });

  it('leaves alone a column called role, and a sentence that mentions the statement', async () => {
    const code = [
      "export const a = 'UPDATE membership SET role = $2 WHERE id = $1';",
      'export const b = `UPDATE membership\n           SET role = $2, display_name = $3 WHERE id = $1`;',
      "export const c = 'switches role without LOCAL. Use `SET LOCAL ROLE tinnox_definer;` so the switch ends, and close it with `RESET ROLE;`.';",
      'export const d = `between SET LOCAL ROLE ${DEFINER_ROLE} and RESET ROLE, as ${EXAMPLE} does`;',
      'export const f = `UPDATE ${TABLE} SET role = $2 WHERE id = $1`;',
      'export const e = /^SET LOCAL ROLE\\b/;',
      '// SET LOCAL ROLE tinnox_definer',
      // A routine's body may set the column before its own SET clause: the rule does not read a
      // CREATE FUNCTION's SET clause, which it cannot tell from this (step 47 review).
      "export const g = 'CREATE FUNCTION f(int) RETURNS void LANGUAGE sql AS $$ UPDATE membership SET role = $1 $$';",
      "export const h = 'use ALTER ROLE to set role defaults';",
      // A sentence that starts with the statement's words but not its grammar: one name then
      // SET, or a routine's name or argument list then SET (step 47 review, batch E).
      "export const i = 'Alter user records and set role to admin';",
      "export const j = 'alter role x, then set role';",
      "export const k = 'Alter function names to set session authorization headers';",
      "export const l = 'ALTER ROLE x NOLOGIN -- then: UPDATE membership SET role = $1';",
      // A reserved word cannot be an unquoted role's or database's name, so a sentence that joins
      // two statements with one is no statement (must_fix of the step 47 review, batch E).
      "export const m = 'alter user and set role';",
      "export const n = 'ALTER ROLE and SET ROLE are refused';",
      "export const o = 'ALTER USER or SET SESSION AUTHORIZATION';",
      "export const p = 'Alter database then set role defaults';",
      'export const r = `ALTER ROLE and SET ROLE are refused in ${place}`;',
    ].join('\n');
    expect(await flagged('scripts/lib/fixture.ts', code, SYNTAX)).toEqual([]);
  });

  it.each([...PRODUCT_AND_SCRIPTS, ...ONE_PLACES.filter((path) => !path.endsWith('/definer.ts'))])(
    'flags it in %s',
    async (path) => {
      const code = "export const q = 'SET LOCAL ROLE tinnox_definer';";
      expect(await flagged(path, code, SYNTAX)).toEqual([expect.stringMatching(ROLE_SWITCH)]);
    },
  );

  it.each(TESTS)('leaves the test file %s alone', async (path) => {
    const code = "await migrator.query('SET LOCAL ROLE tinnox_definer');";
    expect(await flagged(path, code, SYNTAX)).toEqual([]);
  });

  it('lets packages/db/src/definer.ts switch, and keeps that file the rest of its list', async () => {
    const path = 'packages/db/src/definer.ts';
    const code = "await tx.query('SET LOCAL ROLE tinnox_definer'); await tx.query('RESET ROLE');";
    expect(await flagged(path, code, SYNTAX)).toEqual([]);
    const rest =
      "export const v = a!; export const q = 'SELECT 1 FROM sec.session_revoke($1)'; export const p = pool as MigratorPool;";
    expect(await flagged(path, rest, SYNTAX)).toEqual([
      expect.stringMatching(/^Do not assert a value is not null/),
      expect.stringMatching(/^Call sec\.\* through a typed wrapper/),
      expect.stringMatching(/^Do not cast to MigratorPool/),
    ]);
  });
});

// CHK-12 (group B review): a file excused from an entry of a no-restricted-syntax list is the one
// place for what that entry refuses. An excusal whose file no longer does the thing would keep
// the entry off it for nothing, so each excused entry must still fire on its file's own text.
describe('the one-place excusals are each still needed (CHK-12)', { timeout: 30_000 }, () => {
  it('lists the files of packages/db, the planner of @tinnox/domain, the API configuration, the error handler and the 403 constructors', async () => {
    expect(Object.keys(await exported('ONE_PLACE_EXCUSALS')).sort()).toEqual([
      // Step 28: the named constructors of the 403s (D1).
      'apps/api/src/auth/map-refusals.ts',
      'apps/api/src/auth/permissions.ts',
      'apps/api/src/auth/player-refusals.ts',
      'apps/api/src/auth/session.ts',
      'apps/api/src/config.ts',
      // Step 27: the handler asks isCommitOutcomeUnknown (D9)...
      'apps/api/src/errors.ts',
      // ...and unconfirmedCommit is the one test for the class.
      'packages/db/src/commit-outcome.ts',
      'packages/db/src/definer.ts',
      'packages/db/src/migrate.ts',
      'packages/db/src/org-id.ts',
      'packages/db/src/sec.ts',
      'packages/db/src/sql.ts',
      'packages/domain/src/planned.ts',
    ]);
  });

  it('fires each excused entry on the current text of its file', async () => {
    for (const [file, entries] of Object.entries(await exported('ONE_PLACE_EXCUSALS'))) {
      expect(Array.isArray(entries) && entries.length > 0, `${file} excuses nothing`).toBe(true);
      for (const entry of entries as Linter.RuleEntry[]) {
        const fixture = new ESLint({
          cwd: repoRoot,
          overrideConfigFile: true,
          overrideConfig: [
            {
              files: ['**/*.ts'],
              languageOptions: { sourceType: 'module', parser: tseslint.parser },
              rules: { [SYNTAX]: ['error', entry] },
            },
          ],
        });
        const [result] = await fixture.lintText(source(file), { filePath: file });
        const message = isRecord(entry) ? String(entry['message']).slice(0, 60) : '';
        expect(
          (result?.messages ?? []).length,
          `${file} no longer needs its excusal from "${message}...": remove it from ONE_PLACE_EXCUSALS (and the list it comes from) in eslint.config.js`,
        ).toBeGreaterThan(0);
      }
    }
  });
});

// SEC-1 (group B review): run() sets the organisation of a transaction and begins and ends it;
// SQL text sent on the handle does neither, in API source and the offline tools.
describe('organisation and transaction text (SEC-1)', { timeout: 30_000 }, () => {
  const ORG_TEXT =
    /^Do not set app\.org_id in SQL text \(SEC-1\): run\(\) in packages\/db\/src\/tx\.ts sets the organisation of a transaction once, from the OrgId its opener took, and row-level security trusts it\. Read with readOrg\(ctx\.db, orgId, fn\) and change through changeAsOperator\(ctx, request, fn\)/;
  const TX_TEXT =
    /^Do not begin, end or mark a transaction in SQL text \(SEC-1\): run\(\) in packages\/db\/src\/tx\.ts begins the transaction before its callback and commits or rolls it back after, so the audit rows the change returns commit with it \(AGENTS\.md section 3\)\. Return from the callback to commit, and throw to roll back\./;
  // API source and the offline tools; packages/db/src, where run() is, and the media worker,
  // which has no database, are outside.
  const API_AND_SCRIPTS = PRODUCT_AND_SCRIPTS.filter(
    (path) => path.startsWith('apps/api/') || path.startsWith('scripts/'),
  );

  it.each([
    'await tx.query("SELECT set_config(\'app.org_id\', $1, true)", [request.params.id]);',
    "await tx.query('SET LOCAL app.org_id = $1', [id]);",
    "await tx.query('set app.org_id = 1');",
    "await tx.query('RESET app.org_id');",
    "await tx.query(`SELECT 1 FROM ${TABLE}; SET LOCAL app.org_id = '1'`);",
    'export const q = "SELECT 1, set_config( \'app.org_id\', $1, true)";',
    // The name in any quoting: each form re-points the organisation as tinnox_app.
    'await tx.query(\'SET LOCAL "app.org_id" = $1\', [id]);',
    'await tx.query(\'SET app."org_id" TO DEFAULT\');',
    'await tx.query(\'reset "app" . "org_id"\');',
    // pg_settings sets the session's value on the pooled connection.
    'await tx.query("UPDATE pg_settings SET setting = $1 WHERE name = \'app.org_id\'", [id]);',
    'export const q = "update pg_catalog.pg_settings set setting = $1 where name = \'app.org_id\'";',
    // The name in every quoting that spells it out (SEC-8).
    'await tx.query("SELECT set_config(E\'app.org_id\', $1, true)", [id]);',
    'await tx.query("SELECT set_config(U&\'app.org_id\', $1, true)", [id]);',
    'await tx.query("SELECT set_config(n\'APP.ORG_ID\', $1, true)", [id]);',
    'await tx.query("SELECT set_config($$app.org_id$$, $1, true)", [id]);',
    'await tx.query("SELECT set_config( ( $n$app.org_id$n$ ), $1, true)", [id]);',
    'await tx.query(\'SET LOCAL U&"app.org_id" = $1\', [id]);',
    'await tx.query("UPDATE pg_settings SET setting = $1 WHERE name = E\'app.org_id\'", [id]);',
    // Anything but a comma before the name, a quoted function name, a session default, ONLY.
    'await tx.query("SELECT set_config(lower(\'APP.ORG_ID\'), $1, true)", [id]);',
    "await tx.query('SELECT \"set_config\"(/* c */ \\'app.org_id\\', $1, true)', [id]);",
    "await tx.query('ALTER ROLE CURRENT_USER SET app.org_id = $1', [id]);",
    'await tx.query(\'ALTER DATABASE tinnox SET "app"."org_id" TO DEFAULT\');',
    'await tx.query("UPDATE ONLY pg_settings SET setting = $1 WHERE name = \'app.org_id\'", [id]);',
    // A set_config whose setting is not one plain quoted name, and any UPDATE of pg_settings:
    // a parameter, adjacent constants, a name computed in SQL, a comment, a name built in
    // TypeScript (SEC-8 of the step 47 review).
    'await tx.query("SELECT set_config($1, $2, true)", [name, id]);',
    "await tx.query(\"SELECT set_config('app'\\n'.org_id', $1, true)\", [other]);",
    "await tx.query(\"SELECT set_config('app.' || 'org_id', $1, true)\", [id]);",
    'await tx.query("SELECT set_config(coalesce($2, \'app.org_id\'), $1, true)", [id, null]);',
    'await tx.query("SELECT set_config/**/(\'app.org_id\', $1, true)", [id]);',
    "await tx.query(`SELECT set_config('${name}', $1, true)`, [id]);",
    'await tx.query("UPDATE pg_settings SET setting = $2 WHERE name = $1", [name, id]);',
    // A call with a comment before its bracket, and UPDATE pg_settings with an alias, `*`, a
    // bracket after ONLY or a comment before its SET: each is still the statement.
    'await tx.query("SELECT set_config -- c\\n(\'app.org_id\', $1, true)", [id]);',
    'await tx.query("UPDATE pg_settings AS s SET setting = $2 WHERE s.name = $1", [name, id]);',
    'await tx.query("UPDATE pg_settings * SET setting = $2 WHERE name = $1", [name, id]);',
    'await tx.query("UPDATE ONLY ( pg_settings ) SET setting = $2 WHERE name = $1", [name, id]);',
    'await tx.query("UPDATE pg_settings /* c */ SET setting = $2 WHERE name = $1", [name, id]);',
    'await tx.query("WITH n AS (SELECT 1) UPDATE pg_settings SET setting = $1", [id]);',
    'await tx.query(\'UPDATE pg_settings AS "the row" SET setting = $1\', [id]);',
    'await tx.query(`UPDATE pg_settings ${alias} SET setting = $1`, [id]);',
    'await tx.query(`SELECT set_config${open}$1, $2, true)`, [name, id]);',
    // The view's name Unicode-quoted with no escape, and a routine's SET clause, which sets the
    // organisation for each call (step 47 review).
    'await tx.query(\'UPDATE U&"pg_settings" SET setting = $1 WHERE name = $2\', [id, name]);',
    'await tx.query(\'UPDATE pg_catalog.U&"pg_settings" SET setting = $1\', [id]);',
    "await tx.query(\"CREATE FUNCTION public.f() RETURNS int LANGUAGE sql SET app.org_id = '1' AS 'SELECT 1'\");",
    'await tx.query(\'CREATE OR REPLACE PROCEDURE p() LANGUAGE sql SET "app".org_id TO DEFAULT AS $$ SELECT 1 $$\');',
    'await tx.query("ALTER FUNCTION f() SET app.org_id = \'1\'");',
    'await tx.query("ALTER PROCEDURE p(int) SET app.org_id TO \'1\'");',
    "await tx.query('ALTER ROUTINE r SET app.org_id FROM CURRENT');",
    // An alias, schema or view with doubled quotes or UESCAPE, SET before an interpolation or a
    // comment, a role with IN DATABASE, a routine with other actions before SET, and a name
    // computed in a bracket or held in a column (step 47 review, batch E).
    'await tx.query(\'UPDATE pg_settings AS "a""b" SET setting = $1 WHERE name = $2\', [id, name]);',
    "await tx.query('UPDATE U&\"pg_settings\" UESCAPE \\'!\\' SET setting = $1 WHERE name = $2', [id, name]);",
    "await tx.query('UPDATE pg_settings AS U&\"s\" UESCAPE \\'!\\' SET setting = $1 WHERE name = $2', [id, name]);",
    'await tx.query(`UPDATE pg_settings s SET ${column} = $1 WHERE name = $2`, [id, name]);',
    'await tx.query("UPDATE pg_settings SET -- the value\\n setting = $1 WHERE name = $2", [id, name]);',
    'await tx.query("UPDATE pg_settings SET (setting) = ($1) WHERE name = $2", [id, name]);',
    'await tx.query(\'ALTER ROLE "a""b" IN DATABASE tinnox SET app.org_id = $1\', [id]);',
    'await tx.query("ALTER FUNCTION public.f(int) STRICT SET app.org_id = \'1\'");',
    'await tx.query("SELECT set_config(name, value, true) FROM t", [id]);',
    'await tx.query("SELECT set_config((SELECT \'app.org_id\'), $1, true)", [id]);',
    'await tx.query("SELECT set_config(lower(\'APP.ORG_ID\'), $1, true)", [id]);',
    'await tx.query(`SELECT set_config(${name}, $1, true)`, [id]);',
    // Known costs: text that ends at the word before an interpolation may go on as a call there,
    // a closed comment may stand before the bracket (the brief's choice for batch E), and a
    // bracket with a comma or an inner bracket may be the call.
    'export const note = `the app calls set_config ${n} times`;',
    'export const note = `we update pg_settings as ${role}`;',
    "export const note = 'set_config /* the function */ is refused';",
    "export const note = 'set_config (see AGENTS.md, section 2)';",
    "export const note = 'set_config (use run() instead)';",
    // Main's rule read neither: its UPDATE pattern stopped at the first interpolation.
    "await tx.query(`UPDATE pg_settings SET setting = ${value} WHERE name = 'app.org_id'`);",
    "await tx.query(`UPDATE pg_settings AS ${alias} SET setting = $1 WHERE name = 'app.org_id'`, [id]);",
    // The role's name hidden the same way: the role rule cannot read it, so this rule refuses it.
    "await tx.query(\"SELECT set_config('ro'\\n'le', $1, true)\", [definer]);",
    "await tx.query(\"SELECT set_config('ro' || 'le', $1, true)\", [definer]);",
  ])('flags the organisation set in %s', async (code) => {
    expect(await flagged('apps/api/src/routes/fixture.ts', code, SYNTAX)).toEqual([
      expect.stringMatching(ORG_TEXT),
    ]);
  });

  it.each([
    "await tx.query('COMMIT');",
    "await tx.query('BEGIN');",
    "await tx.query('BEGIN READ ONLY');",
    "await tx.query('START TRANSACTION ISOLATION LEVEL SERIALIZABLE');",
    "await tx.query('END;');",
    "await tx.query('ROLLBACK TO SAVEPOINT a');",
    "await tx.query('SAVEPOINT a');",
    "await tx.query('RELEASE SAVEPOINT a');",
    "await tx.query('SET TRANSACTION READ WRITE');",
    "await tx.query('UPDATE folder SET name = $1; COMMIT', [name]);",
    'await tx.query(`UPDATE ${TABLE} SET name = $1; COMMIT`, [name]);',
    "export const DONE = 'COMMIT';",
    'const ROLLBACK_SQL = `ROLLBACK;`;',
    "export const phase = 'BEGIN READ ONLY';",
    // In any case where it is the statement given to query().
    "await tx.query('commit');",
    'await tx.query(`rollback`);',
  ])('flags the transaction statement in %s', async (code) => {
    expect(await flagged('apps/api/src/routes/fixture.ts', code, SYNTAX)).toEqual([
      expect.stringMatching(TX_TEXT),
    ]);
  });

  // Every form the rule on main refused (its patterns before the step 47 review rewrote them):
  // each alternative of its SET, set_config and UPDATE pg_settings patterns, and each
  // transaction word, in other case, spacing, quoting and aliases. Each was linted with main's
  // eslint.config.js and with this one, as a route and as a script: main refused all of them, so
  // this rule must too (must_fix of the step 47 review: no regression against main).
  const ORG_SET_ON_MAIN = [
    "await tx.query('SET app.org_id = $1', [id]);",
    "await tx.query('SET LOCAL app.org_id = $1', [id]);",
    "await tx.query('SET SESSION app.org_id = $1', [id]);",
    "await tx.query('RESET app.org_id');",
    "await tx.query('set local App.Org_Id to 1');",
    "await tx.query('  \\n SET\\tLOCAL\\n app.org_id = $1', [id]);",
    'await tx.query(\'SET LOCAL "app.org_id" = $1\', [id]);',
    'await tx.query(\'SET "app"."org_id" = $1\', [id]);',
    'await tx.query(\'SET app . "org_id" TO DEFAULT\');',
    'await tx.query(\'reset "app" . org_id\');',
    "await tx.query('SELECT 1; SET LOCAL app.org_id = $1', [id]);",
    "await tx.query('SELECT 1;set app.org_id=1');",
    "await tx.query(`SELECT ${COLUMNS}; SET LOCAL app.org_id = '1'`);",
    'await tx.query(`SET LOCAL app.org_id = ${literal}`);',
    'await tx.query("SELECT set_config(\'app.org_id\', $1, true)", [id]);',
    'await tx.query("select SET_CONFIG ( \'app.org_id\' , $1, false)", [id]);',
    'await tx.query("SELECT set_config(\\n  \'app.org_id\', $1, true)", [id]);',
    'await tx.query("SELECT pg_catalog.set_config(\'app.org_id\', $1, true)", [id]);',
    'await tx.query("SELECT id FROM t WHERE set_config(\'app.org_id\', $1, true) IS NOT NULL", [id]);',
    "await tx.query(`SELECT set_config('app.org_id', ${value}, true)`);",
    'export const q = "SELECT 1, set_config(\'app.org_id\', $1, true)";',
    'await tx.query("UPDATE pg_settings SET setting = $1 WHERE name = \'app.org_id\'", [id]);',
    'await tx.query("update pg_catalog.pg_settings set setting = $1 where name = \'app.org_id\'", [id]);',
    "await tx.query('UPDATE \"pg_settings\" SET setting = $1 WHERE name = \\'app.org_id\\'', [id]);",
    'await tx.query(\'UPDATE "pg_catalog"."pg_settings" SET setting = $1 WHERE name = \\\'app.org_id\\\'\', [id]);',
    'await tx.query("UPDATE pg_catalog . pg_settings SET setting = $1 WHERE name = \'app.org_id\'", [id]);',
    'await tx.query(\'UPDATE pg_settings AS "a""b" SET setting = $1 WHERE name = \\\'app.org_id\\\'\', [id]);',
    "await tx.query('UPDATE pg_settings AS U&\"s\" UESCAPE \\'!\\' SET setting = $1 WHERE name = \\'app.org_id\\'', [id]);",
    "await tx.query('UPDATE pg_settings AS \"x\" /* note */ SET setting = $1 WHERE name = \\'app.org_id\\'', [id]);",
    'await tx.query("UPDATE pg_settings s SET setting = $1 WHERE s.name = \'app.org_id\'", [id]);',
    'await tx.query("UPDATE pg_settings AS settings_row SET setting = $1 WHERE name = \'app.org_id\' RETURNING *", [id]);',
    'await tx.query("UPDATE pg_settings\\n  SET setting = $1\\n  WHERE name = \'app.org_id\'", [id]);',
    "await tx.query(\"UPDATE pg_settings -- the session's value\\n SET setting = $1 WHERE name = 'app.org_id'\", [id]);",
    "await tx.query(\"UPDATE pg_settings SET setting = $1 FROM (SELECT 1) x WHERE name IN ('x', 'app.org_id')\", [id]);",
    'await tx.query("WITH x AS (SELECT 1) UPDATE pg_settings SET setting = $1 WHERE name = \'app.org_id\'", [id]);',
    'await tx.query("UPDATE pg_settings \\"x y\\" SET setting = $1 WHERE name = \'app.org_id\'");',
    // Only main's form reads these: what follows the view is no one alias and no comment.
    'await tx.query("UPDATE pg_settings AS x(y) SET setting = $1 WHERE name = \'app.org_id\'");',
    'await tx.query("UPDATE pg_settings \\"x\\" \\"y\\" SET setting = $1 WHERE name = \'app.org_id\'");',
    'await tx.query("UPDATE pg_settings AS s, t SET setting = $1 WHERE name = \'app.org_id\'");',
    // Other case, spacing, quoting and comments, read by both forms.
    'await tx.query("UPDATE pg_settings /* a */ AS /* b */ s SET setting = $1 WHERE name = \'app.org_id\'");',
    'await tx.query("UPDATE pg_settings\\tAS\\ts\\tSET setting = $1 WHERE name = \'app.org_id\'");',
    'await tx.query("UpDaTe Pg_Settings SeT setting = $1 WHERE name = \'APP.ORG_ID\'");',
    'await tx.query("UPDATE \\"pg_catalog\\" . \\"pg_settings\\" s SET setting = $1 WHERE name = \'app.org_id\'");',
    'await tx.query("UPDATE pg_settings AS \\"set\\" SET setting = $1 WHERE name = \'app.org_id\'");',
    'await tx.query("UPDATE pg_settings AS s SET (setting) = ($1) WHERE name = \'app.org_id\'");',
    'await tx.query("SELECT 1; UPDATE pg_settings SET setting = $1 WHERE name = \'app.org_id\'");',
    'await tx.query("UPDATE pg_settings\\nAS\\n\\"q\\"\\nSET setting = $1 WHERE name = \'app.org_id\'");',
    'await tx.query("SELECT SET_CONFIG(\'APP.ORG_ID\', $1, TRUE)");',
    'await tx.query("SELECT x.set_config(\'app.org_id\', $1, true)");',
    'await tx.query("SELECT set_config(\'app.org_id\'::text, $1, true)");',
    'await tx.query("SELECT\\tset_config\\t(\\t\'app.org_id\', $1, true)");',
    'await tx.query("SET SESSION \\"app\\".\\"org_id\\" = $1");',
    'await tx.query("SET \\"app\\" .org_id TO $1");',
    'await tx.query("RESET   app . org_id");',
    'await tx.query("SELECT 1 ;  SET app.org_id = 1");',
    'await tx.query("SET app.org_id FROM CURRENT");',
    // Main's set_config and SET alternatives in template text.
    "await tx.query(`SELECT ${c} WHERE set_config('app.org_id', $1, true) IS NOT NULL`);",
    "await tx.query(`SELECT ${c} FROM t; UPDATE pg_settings SET setting = $1 WHERE name = 'app.org_id'`);",
  ];
  const TRANSACTION_ON_MAIN = [
    "await tx.query('BEGIN');",
    "await tx.query('BEGIN;');",
    "await tx.query('BEGIN WORK');",
    "await tx.query('BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE');",
    "await tx.query('BEGIN READ ONLY');",
    "await tx.query('BEGIN ISOLATION LEVEL REPEATABLE READ');",
    "await tx.query('BEGIN NOT DEFERRABLE');",
    "await tx.query('BEGIN DEFERRABLE');",
    "await tx.query('START TRANSACTION');",
    "await tx.query('COMMIT');",
    "await tx.query('COMMIT WORK');",
    "await tx.query('COMMIT TRANSACTION');",
    "await tx.query('COMMIT AND CHAIN');",
    'await tx.query("COMMIT PREPARED \'x\'");',
    "await tx.query('END');",
    "await tx.query('END TRANSACTION');",
    "await tx.query('ABORT');",
    "await tx.query('ABORT WORK');",
    "await tx.query('ROLLBACK');",
    "await tx.query('ROLLBACK TO SAVEPOINT a');",
    "await tx.query('ROLLBACK TO a');",
    'await tx.query("ROLLBACK PREPARED \'x\'");',
    "await tx.query('SAVEPOINT a');",
    "await tx.query('RELEASE SAVEPOINT a');",
    "await tx.query('SET TRANSACTION READ WRITE');",
    "await tx.query('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY');",
    'await tx.query("PREPARE TRANSACTION \'x\'");',
    "await tx.query('UPDATE folder SET name = $1; COMMIT', [name]);",
    "await tx.query('SELECT 1;ROLLBACK');",
    'await tx.query(`UPDATE ${TABLE} SET name = $1; COMMIT`, [name]);',
    'await tx.query(`BEGIN; SELECT ${COLUMNS}`);',
    "export const DONE = 'COMMIT';",
    'const ROLLBACK_SQL = `ROLLBACK;`;',
    "export const phase = 'BEGIN READ ONLY';",
    "export const step = 'SAVEPOINT before_move';",
    "await tx.query('commit');",
    'await tx.query(`rollback`);',
    "await tx.query('begin isolation level serializable');",
    "await tx.query('  Commit  ;');",
    "await tx.query('end work');",
    'await tx.query("BEGIN TRANSACTION");',
    'await tx.query("Begin");',
    'await tx.query("START  TRANSACTION READ ONLY");',
    'await tx.query("COMMIT ;");',
    'await tx.query("END WORK");',
    'await tx.query("ABORT TRANSACTION");',
    'await tx.query("ROLLBACK WORK");',
    'await tx.query("ROLLBACK AND NO CHAIN");',
    'await tx.query("release savepoint a");',
    'await tx.query("set transaction read only");',
    'await tx.query("SELECT 1; BEGIN");',
    'await tx.query("SELECT 1;COMMIT;");',
    'await tx.query("UPDATE t SET a = 1;\\nROLLBACK");',
    'await tx.query("\\n  BEGIN\\n");',
    'await tx.query("SELECT 1; END");',
    'await tx.query("SELECT 1; ABORT;");',
    "export const BEGIN_SQL = 'BEGIN TRANSACTION';",
    "export const STEP = 'START TRANSACTION';",
    'await tx.query(`SELECT ${c}; COMMIT`);',
    'await tx.query(`BEGIN`);',
  ];
  const ROUTE_AND_SCRIPT = ['apps/api/src/routes/ops.ts', 'scripts/seed.ts'];

  it.each(ROUTE_AND_SCRIPT.flatMap((path) => ORG_SET_ON_MAIN.map((code) => [path, code])))(
    'flags in %s, as the rule on main did, the organisation set in %s',
    async (path, code) => {
      expect(await flagged(path, code, SYNTAX)).toEqual([expect.stringMatching(ORG_TEXT)]);
    },
  );

  it.each(ROUTE_AND_SCRIPT.flatMap((path) => TRANSACTION_ON_MAIN.map((code) => [path, code])))(
    'flags in %s, as the rule on main did, the transaction statement in %s',
    async (path, code) => {
      expect(await flagged(path, code, SYNTAX)).toEqual([expect.stringMatching(TX_TEXT)]);
    },
  );

  it('flags both a transaction statement and a role switch in one string', async () => {
    const code = "export const q = 'BEGIN; SET LOCAL ROLE tinnox_definer';";
    expect(await flagged('scripts/lib/fixture.ts', code, SYNTAX)).toEqual([
      expect.stringMatching(/^Do not switch the database role here/),
      expect.stringMatching(TX_TEXT),
    ]);
  });

  it('leaves alone a read of the setting, event names, sentences and a column', async () => {
    const code = [
      'export const a = "SELECT current_setting(\'app.org_id\', true) AS org";',
      "signal.addEventListener('abort', stop);",
      "stream.on('end', done);",
      "export const b = 'Commit the change first, then begin the next one';",
      "export const c = 'BEGIN and COMMIT are added by the runner';",
      "export const d = 'END of list';",
      "export const e = 'UPDATE job SET commit_sha = $1 WHERE id = $2';",
      "export const f = 'the organisation is app.org_id, set by run()';",
      "// await tx.query('COMMIT');",
      'export const g = "SELECT setting FROM pg_settings WHERE name = \'app.org_id\'";',
      'export const h = "SELECT current_setting(E\'app.org_id\', true)";',
      // Every set_config of the tree names another setting as one plain quoted constant.
      'export const k = "SELECT set_config(\'lock_timeout\', $1, false)";',
      "export const l = `SELECT set_config('audit_debt.skipped_tables', $1, true),\n set_config( 'audit_debt.exempt_columns'\n, $2, true)`;",
      "export const i = \"SELECT set_config('application_name', 'app.org_id', true)\";",
      "export const j = 'ALTER ROLE tinnox_app SET search_path = public, pg_temp';",
      // A bare word that is no statement: a literal type, a value of it, a comparison, a note.
      "type Phase = 'COMMIT' | 'ROLLBACK';",
      "export const phase: Phase = 'COMMIT';",
      "export const note = 'END';",
      "if (phase === 'ROLLBACK') stop();",
      "switch (phase) { case 'BEGIN': break; }",
    ].join('\n');
    expect(await flagged('apps/api/src/routes/fixture.ts', code, SYNTAX)).toEqual([]);
  });

  // A sentence that names set_config or UPDATE pg_settings is no call and no statement: a check
  // message may say so (should_fix of the step 47 review's second round, and of its batch E: a
  // string that ends at the word).
  it.each(['scripts/lib/migrations-check.ts', 'apps/api/src/routes/ops.ts'])(
    'leaves alone a sentence that mentions set_config or UPDATE pg_settings in %s',
    async (path) => {
      const code = [
        "export const a = 'switches role by set_config, which this check does not read';",
        "export const b = 'the pg_settings view is read here: UPDATE pg_settings is refused';",
        // A string that ends at the word: only text before an interpolation continues there.
        "export const c = 'the role is switched by set_config';",
        "export const d = 'a call to set_config ' + 'is refused';",
        'export const e = `the setting ${name} is set by set_config`;',
        "export const f = 'never UPDATE pg_settings';",
        "export const g = 'do not UPDATE pg_settings directly';",
        // A routine's or role's SET clause counts only where a statement starts.
        "export const h = 'use ALTER ROLE to set app.org_id defaults, never in run()';",
        'export const i = "CREATE FUNCTION f() RETURNS int SET search_path = public AS \'SELECT 1\'";',
        // A bracket of bare words after set_config, a SET with nothing it assigns, an open line
        // comment, and a sentence that starts with a statement's words but not its grammar
        // (must_fix and should_fix of the step 47 review, batch E).
        "export const j = 'the organisation is set by set_config (packages/db/src/tx.ts)';",
        "export const k = 'set_config (the function) sets a setting';",
        "export const l = 'we call set_config(name) here';",
        "export const m = 'an UPDATE pg_settings SET is refused';",
        "export const n = 'UPDATE pg_settings and SET are both refused';",
        "export const o = 'UPDATE pg_settings or set anything';",
        "export const p = 'uses set_config -- not SET';",
        "export const q = 'UPDATE pg_settings -- never';",
        "export const r = 'alter role x, then set app.org_id';",
        "export const s = 'create function f to set app.org_id';",
        // A closed bracket after set_config that no call of three arguments has: an id, a
        // hyphenated word, a path (must_fix of the step 47 review, batch E).
        "export const t = 'the organisation is set once by set_config (SEC-1)';",
        "export const u = 'set_config (RES-103)';",
        "export const v = 'set_config (run-time only)';",
        "export const w = 'set_config (read-only transactions too)';",
        "export const x = 'set_config (see docs/security/control-matrix.md#b4)';",
        "export const y = 'set_config(\u2026) is refused';",
        "export const z = 'ALTER ROLE and SET app.org_id are refused';",
        "export const a2 = 'update pg_settings to set x = 1';",
        "export const b2 = 'update pg_settings then set name = value';",
        // The same sentences before an interpolation: a reserved word is no alias there either.
        'export const c2 = `update pg_settings to set ${name}`;',
        'export const d2 = `UPDATE pg_settings and SET ${name} are refused`;',
        'export const e2 = `we update pg_settings and set ${name} to its default`;',
      ].join('\n');
      expect(await flagged(path, code, SYNTAX)).toEqual([]);
    },
  );

  it.each(API_AND_SCRIPTS)('flags both in %s', async (path) => {
    const code = "await tx.query('RESET app.org_id'); await tx.query('ROLLBACK');";
    expect(await flagged(path, code, SYNTAX)).toEqual([
      expect.stringMatching(ORG_TEXT),
      expect.stringMatching(TX_TEXT),
    ]);
  });

  it.each([
    ...TESTS,
    'packages/db/src/tx.ts',
    'packages/db/src/pool.ts',
    'packages/db/src/migrate.ts',
    'apps/media-worker/src/fixture.ts',
  ])('leaves %s alone', async (path) => {
    const code =
      "await client.query('BEGIN'); await client.query(\"SELECT set_config('app.org_id', $1, true)\", [org]);";
    expect(await flagged(path, code, SYNTAX)).toEqual([]);
  });
});

// CHK-6 (group B review): a file of a list may not hand the name it holds to a file on no list.
describe('re-exports of a gated name (CHK-6)', { timeout: 30_000 }, () => {
  const REEXPORT =
    /^Do not re-export a name the import rules hold to a list \(CHK-6\): poolAsTx and the cross-organisation sec\.\* wrappers \(UNSCOPED_HELPER_FILES\), issueWritePermit \(WRITE_PERMIT_ISSUERS\), issueAuditStatement \(STATEMENT_ISSUERS\), changePreOrg \(PRE_ORG_CHANGE_FILES\), licenceGrantPaid \(PAID_LICENCE_FILES\), newOrgId \(NEW_ORG_ID_FILES\) and changeAsJob \(JOB_CHANGE_FILES\), all in eslint\.config\.js\. A re-export hands the name to files on no list\. Import it in the file that calls it/;

  it.each([
    ['apps/api/src/alerts.ts', "export { poolAsTx } from '@tinnox/db';"],
    ['apps/api/src/alerts.ts', "export { changeAsJob } from './jobs.ts';"],
    ['apps/api/src/alerts.ts', "export { changeAsJob as change } from './jobs.js';"],
    [
      'apps/api/src/alerts.ts',
      "import { displayAlertOrgs } from '@tinnox/db'; export { displayAlertOrgs };",
    ],
    [
      'apps/api/src/routes/player.ts',
      "export { deviceByRegistrationId, changePreOrg } from '@tinnox/db';",
    ],
    [
      'apps/api/src/auth/permissions.ts',
      "import { issueWritePermit } from '@tinnox/db'; export { issueWritePermit as issue };",
    ],
    ['apps/api/src/route-audit.ts', "export { issueAuditStatement } from '@tinnox/db';"],
    ['apps/api/src/routes/stripe-webhook.ts', "export { licenceGrantPaid } from '@tinnox/db';"],
    ['apps/api/src/media/pipeline.ts', "export * from '../jobs.ts';"],
    ['apps/api/src/housekeeping.ts', "export * from '@tinnox/db';"],
    ['scripts/lib/provision.ts', "export { newOrgId } from '@tinnox/db/migrate';"],
    ['scripts/seed.ts', "export * from '@tinnox/db/migrate';"],
  ])('flags it in %s: %s', async (path, code) => {
    const messages = await flagged(path, code, SYNTAX);
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) expect(message).toMatch(REEXPORT);
  });

  const BY_NAME =
    /^Import a name the import rules hold to a list under its own name, and @tinnox\/db, @tinnox\/db\/migrate and the entry of the jobs \(apps\/api\/src\/jobs\.ts\) by name with a static import, not as a namespace and not with import\(\) \(CHK-6\): the re-export check reads the name of what a file exports, and the import rules see only a static import/;

  // A selector cannot follow `export { alias }` back to its import, so the alias and the
  // namespace are refused where they are made.
  it.each([
    [
      'apps/api/src/alerts.ts',
      "import { poolAsTx as pAlias } from '@tinnox/db'; export { pAlias };",
    ],
    [
      'apps/api/src/alerts.ts',
      "import { changeAsJob as cjAlias } from './jobs.ts'; export { cjAlias };",
    ],
    ['apps/api/src/alerts.ts', "import { changeAsJob as run } from './jobs.js';"],
    ['apps/api/src/alerts.ts', "import * as jobs from './jobs.ts'; export { jobs };"],
    ['apps/api/src/media/pipeline.ts', "import * as jobs from '../jobs.js'; export { jobs };"],
    ['apps/api/src/housekeeping.ts', "import * as db from '@tinnox/db'; export { db };"],
    ['scripts/lib/provision.ts', "import * as m from '@tinnox/db/migrate'; export { m };"],
    [
      'apps/api/src/auth/permissions.ts',
      "import { issueWritePermit as issue } from '@tinnox/db'; export { issue };",
    ],
    [
      'apps/api/src/routes/stripe-webhook.ts',
      "import { licenceGrantPaid as pay } from '@tinnox/db'; export { pay };",
    ],
  ])('flags the alias or namespace in %s: %s', async (path, code) => {
    expect(await flagged(path, code, SYNTAX)).toEqual([expect.stringMatching(BY_NAME)]);
  });

  // CHK-8 (group C review): the import rules' importNames see only a static import, so a dynamic
  // one would carry the constraint reader or poolAsTx past them.
  it.each([
    [
      'apps/api/src/routes/fixture.ts',
      "const { violatedConstraint } = await import('@tinnox/db');",
    ],
    ['apps/api/src/alerts.ts', 'const { poolAsTx } = await import(`@tinnox/db`);'],
    ['apps/api/src/media/pipeline.ts', "const jobs = await import('../jobs.ts');"],
    ['scripts/lib/provision.ts', "const { newOrgId } = await import('@tinnox/db/migrate');"],
  ])('flags the dynamic import in %s: %s', async (path, code) => {
    expect(await flagged(path, code, SYNTAX)).toEqual([expect.stringMatching(BY_NAME)]);
  });

  it('leaves alone a dynamic import of another module', async () => {
    const code = "const rows = await import('./rows.ts'); void rows;";
    for (const path of ['apps/api/src/alerts.ts', 'scripts/lib/provision.ts']) {
      expect(await flagged(path, code, SYNTAX), path).toEqual([]);
    }
  });

  it('leaves alone an alias of another name and a namespace of another module', async () => {
    const code = [
      "import { readOrg as read } from '@tinnox/db';",
      "import * as rows from './rows.ts';",
      "import * as jobsheet from './jobsheet.ts';",
      "import { poolAsTx } from '@tinnox/db';",
      'void read; void rows; void jobsheet; void poolAsTx;',
    ].join('\n');
    for (const path of ['apps/api/src/alerts.ts', 'scripts/lib/provision.ts']) {
      expect(await flagged(path, code, SYNTAX), path).toEqual([]);
    }
  });

  it('leaves alone a re-export of other names, and an export of what the file makes', async () => {
    const code = [
      "export { readOrg, type OrgId } from '@tinnox/db';",
      "export * from './rows.ts';",
      'export async function changeAsJobLater(): Promise<void> {}',
      "export * from './jobsheet.ts';",
    ].join('\n');
    for (const path of ['apps/api/src/alerts.ts', 'scripts/lib/provision.ts']) {
      expect(await flagged(path, code, SYNTAX), path).toEqual([]);
    }
  });
});

describe('session advisory locks (EAX-06)', { timeout: 30_000 }, () => {
  const SESSION_LOCK =
    /^Take a session lock through withSessionLock, so work on other connections stops when the lock is lost \(EAX-06\): withSessionLock\(ctx\.db, name, \(signal\) => work\) from @tinnox\/db \(packages\/db\/src\/session-lock\.ts\)/;
  // packages/db/src holds the helper and the migration runner's lock.
  const OUTSIDE_DB = PRODUCT_AND_SCRIPTS.filter((path) => !path.startsWith('packages/db/'));

  it.each([
    "'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok'",
    "'SELECT pg_advisory_unlock(hashtextextended($1, 0)) AS ok'",
    "'SELECT pg_advisory_lock($1)'",
    "'select PG_ADVISORY_LOCK (1)'",
    "'SELECT pg_try_advisory_lock_shared(1)'",
    "'SELECT pg_advisory_unlock_shared(1)'",
    "'SELECT pg_advisory_unlock_all()'",
    '`SELECT pg_try_advisory_lock(hashtextextended(${KEY}, 0))`',
    '`SELECT ${COLUMNS}, pg_advisory_lock(1)`',
  ])('flags %s', async (text) => {
    const code = `export const q = ${text};`;
    expect(await flagged('apps/api/src/routes/fixture.ts', code, SYNTAX)).toEqual([
      expect.stringMatching(SESSION_LOCK),
    ]);
  });

  it('leaves alone a transaction lock and a sentence that names the lock', async () => {
    const code = [
      "export const a = 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))';",
      "export const b = 'SELECT pg_try_advisory_xact_lock(1) AS got';",
      "export const c = 'another runner holds the advisory lock; pg_advisory_lock is not taken';",
      '// SELECT pg_advisory_lock(1)',
    ].join('\n');
    expect(await flagged('apps/api/src/routes/fixture.ts', code, SYNTAX)).toEqual([]);
  });

  it.each(OUTSIDE_DB)('flags it in %s', async (path) => {
    const code = "export const q = 'SELECT pg_try_advisory_lock(1) AS ok';";
    expect(await flagged(path, code, SYNTAX)).toEqual([expect.stringMatching(SESSION_LOCK)]);
  });

  it.each(TESTS)('leaves the test file %s alone', async (path) => {
    const code = "await holder.query('SELECT pg_advisory_lock(1)');";
    expect(await flagged(path, code, SYNTAX)).toEqual([]);
  });

  it.each(['packages/db/src/session-lock.ts', 'packages/db/src/pool.ts', ...ONE_PLACES])(
    'lets %s take one, and keeps that file the rest of its list',
    async (path) => {
      const code = "export const q = 'SELECT pg_try_advisory_lock(1) AS ok';";
      expect(await flagged(path, code, SYNTAX)).toEqual([]);
      expect(await flagged(path, 'export const v = a!;', SYNTAX)).toEqual([
        expect.stringMatching(/^Do not assert a value is not null/),
      ]);
    },
  );
});

describe('raw audit inserts (AG-3.1, D25)', { timeout: 30_000 }, () => {
  const RAW_INSERT =
    /^Do not write an audit row with a statement of your own: return the event from the change it records, as \{ value, audit \}, and changeOrg or changePreOrg \(or the wrapper the route calls: changeAsOperator, changeAsDevice, changeAsJob, changeOrgAsMigrator\) writes it on the transaction of that change\./;
  const CODE = `
    await tx.query("INSERT INTO audit_event (org_id, action) VALUES (app_org_id(), 'x.y')");
    await auditScoped(tx, event);
  `;
  const PROVISION = 'scripts/lib/provision.ts';
  const PLAYER_UPDATE = 'scripts/lib/player-update.ts';

  it.each([
    ...DB_CALLERS,
    // packages/db outside the one file that holds the writers.
    'packages/db/src/pool.ts',
    'packages/db/src/migrate.ts',
    'packages/db/src/definer.ts',
    'packages/db/src/audit-debt-guard.ts',
  ])('are reported in %s', async (path) => {
    expect(await flagged(path, CODE, AUDIT_INSERT)).toEqual([expect.stringMatching(RAW_INSERT)]);
  });

  it.each(['apps/api/src/routes/media.ts', 'scripts/lib/provision.ts'])(
    'are reported in %s with the table or schema quoted, and with the schema interpolated',
    async (path) => {
      const spellings = `
        await tx.query('INSERT INTO "audit_event" (action) VALUES ($1)', [action]);
        await tx.query('INSERT INTO public."audit_event" (action) VALUES ($1)', [action]);
        await tx.query(\`INSERT INTO \${SCHEMA}.audit_event (action) VALUES ($1)\`, [action]);
      `;
      expect(await flagged(path, spellings, AUDIT_INSERT)).toEqual([
        expect.stringMatching(RAW_INSERT),
        expect.stringMatching(RAW_INSERT),
        expect.stringMatching(RAW_INSERT),
      ]);
    },
  );

  it.each([
    ...TESTS,
    // The audit writers themselves.
    'packages/db/src/sec.ts',
    // No database handle exists in these.
    'apps/portal/src/fixture.tsx',
    'apps/player-web/src/app.ts',
    'apps/media-worker/src/main.ts',
  ])('are off in %s', async (path) => {
    expect(isOff(await entryFor(path, AUDIT_INSERT))).toBe(true);
  });

  /** The one entry of RAW_AUDIT_INSERTS for provisioning. */
  async function onlyEntry(): Promise<{ sql: string; reason: string }> {
    const table = await exported('RAW_AUDIT_INSERTS');
    expect(Object.keys(table)).toEqual([PROVISION, PLAYER_UPDATE]);
    const entries = allowedStatements(table[PROVISION]);
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    if (entry === undefined) throw new Error('RAW_AUDIT_INSERTS has no entry');
    return entry;
  }

  /** Every template of the file `text` with nothing interpolated. */
  function plainTemplates(text: string): string[] {
    const found: string[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isNoSubstitutionTemplateLiteral(node)) found.push(node.text);
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile('fixture.ts', text, ts.ScriptTarget.Latest, true));
    return found;
  }

  it('has one entry: the set-based expiry of provisioning, with its reason (D25)', async () => {
    const entry = await onlyEntry();
    expect(entry.reason).toMatch(
      /^provisioning's `pending`: one statement as tinnox_definer expires/,
    );
    expect(entry.reason).toContain('D25');
    // Anchored at both ends: the entry names one whole statement, not a file.
    expect(entry.sql.startsWith('^')).toBe(true);
    expect(entry.sql.endsWith('$')).toBe(true);
  });

  it("has the player-update tool's two statements, each held whole in its file (design 14.2)", async () => {
    const entries = allowedStatements((await exported('RAW_AUDIT_INSERTS'))[PLAYER_UPDATE]);
    expect(entries.map((entry) => /^player-update (\S+)/.exec(entry.reason)?.[1])).toEqual([
      'release-publish',
      'channel-move',
    ]);
    const templates = plainTemplates(source(PLAYER_UPDATE));
    for (const entry of entries) {
      expect(entry.reason).toContain('D25');
      expect(entry.sql.startsWith('^') && entry.sql.endsWith('$')).toBe(true);
      expect(templates.filter((text) => new RegExp(entry.sql).test(text))).toHaveLength(1);
    }
    // Anything else that writes an audit row by hand in that file is still refused.
    const other = `await tx.query("INSERT INTO public.audit_event (action) VALUES ('player_update.pin')");`;
    expect(await flagged(PLAYER_UPDATE, other, AUDIT_INSERT)).toEqual([
      expect.stringMatching(RAW_INSERT),
    ]);
  });

  it('keeps no entry whose statement the file no longer holds', async () => {
    const entry = await onlyEntry();
    expect(
      plainTemplates(source(PROVISION)).filter((text) => new RegExp(entry.sql).test(text)),
      `${PROVISION} no longer holds the statement RAW_AUDIT_INSERTS names: remove the entry from eslint.config.js`,
    ).toHaveLength(1);
  });

  it('lets provisioning keep that one statement, and nothing else', async () => {
    const entry = await onlyEntry();
    const [statement] = plainTemplates(source(PROVISION)).filter((text) =>
      new RegExp(entry.sql).test(text),
    );
    if (statement === undefined) throw new Error('the expiry statement was not found');
    const expiry = `await tx.query(\`${statement}\`, [args.executedBy]);`;
    expect(await flagged(PROVISION, expiry, AUDIT_INSERT)).toEqual([]);
    const others = [
      // Another audit row written by hand in the same file.
      `await tx.query("INSERT INTO public.audit_event (action) VALUES ('membership.create')");`,
      // The same statement with another action, and with something after it.
      `await tx.query(\`${statement.replace("'invite.cancel'", "'invite.create'")}\`);`,
      `await tx.query(\`${statement}; DELETE FROM public.member_invite\`);`,
    ].join('\n');
    expect(await flagged(PROVISION, others, AUDIT_INSERT)).toEqual([
      expect.stringMatching(RAW_INSERT),
      expect.stringMatching(RAW_INSERT),
      expect.stringMatching(RAW_INSERT),
    ]);
    // The entry belongs to that file only.
    for (const path of ['scripts/seed.ts', 'apps/api/src/alerts.ts', 'packages/db/src/pool.ts']) {
      expect(await flagged(path, expiry, AUDIT_INSERT)).toEqual([
        expect.stringMatching(RAW_INSERT),
      ]);
    }
  });
});

describe('casts to SqlFragment (OTH-12)', { timeout: 30_000 }, () => {
  const FRAGMENT_CAST =
    /^Do not cast to SqlFragment: .* Make one with sql`\.\.\.`, sqlParameter\(position\) or joinSql\(parts, separator\) from @tinnox\/db/;

  it.each([
    ['a plain cast', 'export const f = text as SqlFragment;'],
    ['a double cast', 'export const f = text as unknown as SqlFragment;'],
    ['an angle-bracket assertion', 'export const f = <SqlFragment>text;'],
    ['a list', 'export const f = parts as SqlFragment[];'],
    ['a qualified name', 'export const f = text as db.SqlFragment;'],
  ])('flags %s', async (_name, code) => {
    expect(await flagged('apps/api/src/routes/fixture.ts', code, SYNTAX)).toEqual([
      expect.stringMatching(FRAGMENT_CAST),
    ]);
  });

  it.each([
    ...PRODUCT_AND_SCRIPTS.filter((path) => path.endsWith('.ts')),
    ...ONE_PLACES.filter((path) => !path.endsWith('/sql.ts')),
    // Tests too, as for Tx and MigratorPool: nothing needs to make one by a cast.
    ...TESTS,
    'apps/portal/src/fixture.tsx',
  ])('flags it in %s', async (path) => {
    expect(await flagged(path, 'export const f = text as SqlFragment;', SYNTAX)).toEqual([
      expect.stringMatching(FRAGMENT_CAST),
    ]);
  });

  it('lets packages/db/src/sql.ts make it, and keeps that file the rest of its list', async () => {
    const path = 'packages/db/src/sql.ts';
    expect(await flagged(path, 'export const f = text as SqlFragment;', SYNTAX)).toEqual([]);
    const rest = "export const v = a!; export const r = 'RESET ROLE'; export const t = h as Tx;";
    expect(await flagged(path, rest, SYNTAX)).toEqual([
      expect.stringMatching(/^Do not assert a value is not null/),
      expect.stringMatching(/^Do not switch the database role here/),
      expect.stringMatching(/^Do not cast to a transaction handle/),
    ]);
  });
});

describe('the unscoped helpers (AG-2.2)', { timeout: 30_000 }, () => {
  const unscoped = (name: string): RegExp =>
    new RegExp(
      `^'${name}' import from '@tinnox/db' is restricted from being used by a pattern\\. poolAsTx runs without an organisation \\(AG-2\\.2\\)\\. Use readOrg\\(ctx\\.db, orgId, fn\\) for a read, or changeAsOperator\\(ctx, request, fn\\) from apps/api/src/auth/permissions\\.ts for an operator change .* add this file to UNSCOPED_HELPER_FILES in eslint\\.config\\.js with its reason, and say why in the pull request\\.$`,
    );
  const CROSS_ORG = [
    'displayAlertOrgs',
    'mediaProcessingJobs',
    'deviceByRegistrationId',
    'sessionPurgeExpired',
    'pairingPurge',
    'heartbeatLogPurge',
    'playRecordPurge',
    'playTotalPurge',
    'membershipByOidcSub',
    'wayfindingLinkByTokenHash',
    'billingOrgByCustomer',
  ];
  const CROSS_ORG_MESSAGE =
    'is restricted from being used by a pattern\\. This sec\\.\\* wrapper reads or changes every organisation \\(SEC-2\\): it names an OrgId the caller did not prove, or deletes across organisations with no audit row\\. A route reads its own organisation with readOrg\\(ctx\\.db, operatorOf\\(request\\)\\.orgId, fn\\), and a player route resolves its device with verifyDeviceCredential \\(apps/api/src/auth/device\\.ts\\)\\. Only the files of UNSCOPED_HELPER_FILES in eslint\\.config\\.js call these: .* A new caller is added there with its reason, in its pull request\\.$';
  const crossOrg = (name: string): RegExp =>
    new RegExp(`^'${name}' import from '@tinnox/db' ${CROSS_ORG_MESSAGE}`);
  const CROSS_ORG_NAMESPACE = new RegExp(
    `^\\* import is invalid because ${CROSS_ORG.slice(0, -1)
      .map((name) => `'${name}'`)
      .join(
        ', ',
      )}, and '${CROSS_ORG.at(-1) ?? ''}' from '@tinnox/db' are restricted from being used by a pattern\\. This sec\\.\\* wrapper reads or changes every organisation \\(SEC-2\\)`,
  );
  // withoutOrg left this rule in step 20: @tinnox/db no longer exports it, and
  // tinnox/no-legacy-transaction refuses the name (scripts/lib/legacy-transaction-lint.test.ts).
  const BOTH = "import { poolAsTx, readOrg, type Pool } from '@tinnox/db';";
  const ALLOW_LIST = [
    'apps/api/src/alerts.ts',
    'apps/api/src/auth/session.ts',
    'apps/api/src/copy-episodes.ts',
    'apps/api/src/housekeeping.ts',
    'apps/api/src/licence-notices.ts',
    'apps/api/src/media/pipeline.ts',
    'apps/api/src/org-files-delete.ts',
    'apps/api/src/routes/auth.ts',
    'apps/api/src/routes/map.ts',
    'apps/api/src/routes/player.ts',
    'apps/api/src/routes/stripe-webhook.ts',
  ];

  it.each([
    'apps/api/src/routes/fixture.ts',
    'apps/api/src/routes/displays.ts',
    'apps/api/src/fixture.ts',
    'apps/api/src/main.ts',
    'apps/api/src/alerts-once.ts',
    'apps/api/src/mail.ts',
    'apps/api/src/auth/oidc.ts',
    'apps/api/src/billing/stripe.ts',
    'apps/api/scripts/fixture.mjs',
    'scripts/seed.ts',
    'scripts/provision-member.ts',
    // Left the list in step 20: `pending` runs in changePreOrg, as the other commands do.
    'scripts/lib/provision.ts',
    'scripts/lib/fixture.ts',
    'scripts/fixture.mjs',
  ])('are refused in %s', async (path) => {
    expect(await flagged(path, BOTH, IMPORTS)).toEqual([
      expect.stringMatching(unscoped('poolAsTx')),
    ]);
  });

  it('are refused under another name, as a re-export and as a namespace', async () => {
    const path = 'apps/api/src/routes/fixture.ts';
    expect(await flagged(path, "import { poolAsTx as open } from '@tinnox/db';", IMPORTS)).toEqual([
      expect.stringMatching(unscoped('poolAsTx')),
    ]);
    expect(await flagged(path, "export { poolAsTx } from '@tinnox/db';", IMPORTS)).toEqual([
      expect.stringMatching(unscoped('poolAsTx')),
    ]);
    expect(await flagged(path, "import * as db from '@tinnox/db';", IMPORTS)).toEqual([
      // A namespace carries the constraint reader, which API source does not import (step 26;
      // scripts/lib/sqlstate-lint.test.ts)...
      expect.stringMatching(
        /^\* import is invalid because 'violatedConstraint' from '@tinnox\/db' is restricted from being used by a pattern\. Do not read the constraint of a database error in API source \(step 26\)/,
      ),
      expect.stringMatching(
        /^\* import is invalid because 'poolAsTx' from '@tinnox\/db' is restricted from being used by a pattern\. poolAsTx runs without an organisation/,
      ),
      // ...the sec.* wrappers that work across organisations (SEC-2)...
      expect.stringMatching(CROSS_ORG_NAMESPACE),
      // A namespace also carries the maker of a WritePermit, which only the role guard imports
      // (step 19; scripts/lib/legacy-transaction-lint.test.ts).
      expect.stringMatching(
        /^\* import is invalid because 'issueWritePermit' from '@tinnox\/db' is restricted from being used by a pattern\. Only what judges the caller of a change issues its WritePermit \(SCR-34; the files of WRITE_PERMIT_ISSUERS in eslint\.config\.js\)/,
      ),
      // ...the maker of an audit statement, which only the files that read the tables import
      // (step 20 review; the same file)...
      expect.stringMatching(
        /^\* import is invalid because 'issueAuditStatement' from '@tinnox\/db' is restricted from being used by a pattern\. Only the helpers that read a statement from its table make an AuditStatement \(SCR-34; the files of STATEMENT_ISSUERS in eslint\.config\.js\)/,
      ),
      // ...the openers that enter an organisation with no permit, which only the files
      // whose transactions start before the organisation is known import (the same file).
      expect.stringMatching(
        /^\* import is invalid because 'changePreOrg' from '@tinnox\/db' is restricted from being used by a pattern\. changePreOrg is for a transaction that starts before the organisation is known/,
      ),
      // ...and the writer of a paid licence, which only the route that reads the invoice back from
      // Stripe imports (the same file).
      expect.stringMatching(
        /^\* import is invalid because 'licenceGrantPaid' from '@tinnox\/db' is restricted from being used by a pattern\. licenceGrantPaid writes a licence on its caller's word/,
      ),
    ]);
  });

  // SEC-2 (group B review): the wrappers that read or change every organisation take any handle,
  // so only the files of UNSCOPED_HELPER_FILES may import them.
  it.each(CROSS_ORG)(
    'refuses %s in a route file, under its name and another, and as a re-export',
    async (name) => {
      for (const code of [
        `import { ${name}, readOrg } from '@tinnox/db';`,
        `import { ${name} as lookup } from '@tinnox/db';`,
        `export { ${name} } from '@tinnox/db';`,
      ]) {
        for (const path of ['apps/api/src/routes/fixture.ts', 'apps/api/src/routes/displays.ts']) {
          expect(await flagged(path, code, IMPORTS), `${path}: ${code}`).toEqual([
            expect.stringMatching(crossOrg(name)),
          ]);
        }
      }
    },
  );

  it('refuses them in the offline tools and the other API files too', async () => {
    const code = "import { deviceByRegistrationId, displayAlertOrgs } from '@tinnox/db';";
    for (const path of ['scripts/lib/fixture.ts', 'scripts/seed.ts', 'apps/api/src/fixture.ts']) {
      expect(await flagged(path, code, IMPORTS), path).toEqual([
        expect.stringMatching(crossOrg('deviceByRegistrationId')),
        expect.stringMatching(crossOrg('displayAlertOrgs')),
      ]);
    }
  });

  it('lets the files of the list import them, each the one its reason names', async () => {
    const uses: Record<string, string> = {
      'apps/api/src/alerts.ts': 'displayAlertOrgs',
      'apps/api/src/licence-notices.ts': 'displayAlertOrgs',
      'apps/api/src/copy-episodes.ts': 'displayAlertOrgs',
      'apps/api/src/media/pipeline.ts': 'mediaProcessingJobs',
      'apps/api/src/routes/player.ts': 'deviceByRegistrationId',
      'apps/api/src/routes/stripe-webhook.ts': 'billingOrgByCustomer',
      'apps/api/src/housekeeping.ts': 'sessionPurgeExpired',
      'apps/api/src/org-files-delete.ts': 'displayAlertOrgs',
    };
    const list = await exported('UNSCOPED_HELPER_FILES');
    for (const [file, name] of Object.entries(uses)) {
      expect(await flagged(file, `import { ${name} } from '@tinnox/db';`, IMPORTS), file).toEqual(
        [],
      );
      // The reason names what the file reads across organisations, and the file still does.
      expect(String(list[file]), `${file}: its reason`).toContain(name);
      expect(source(file), file).toMatch(new RegExp(`\\b${name}\\(`));
    }
  });

  /** The cross-organisation wrappers `code` imports that `reason` does not name. */
  const unnamed = (code: string, reason: string): string[] => {
    // Read by the parser, not a pattern: a comment inside the braces hides nothing.
    const imported = ts
      .createSourceFile('fixture.ts', code, ts.ScriptTarget.Latest)
      .statements.filter(ts.isImportDeclaration)
      .filter(
        (s) => ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === '@tinnox/db',
      )
      .flatMap((s) => {
        const bindings = s.importClause?.namedBindings;
        return bindings && ts.isNamedImports(bindings) ? [...bindings.elements] : [];
      })
      .map((element) => (element.propertyName ?? element.name).text);
    return CROSS_ORG.filter(
      (name) => imported.includes(name) && !new RegExp(`\\b${name}\\b`).test(reason),
    );
  };

  // The list is per file, so the import rule lets a listed file import every one of them, the
  // purges included. Accepted by Michael with the entry of the copy episodes job (2026-12-26).
  // An alias, a namespace, a re-export or an import() of them is refused by lint (CHK-6, CHK-8).
  it('a file of the list imports only the cross-organisation wrappers its reason names', async () => {
    const list = Object.entries(await exported('UNSCOPED_HELPER_FILES'));
    expect(list.length).toBeGreaterThan(0);
    for (const [file, reason] of list) {
      const code = source(file);
      expect(
        unnamed(code, String(reason)),
        `${file} imports a wrapper that works across organisations and that its reason in UNSCOPED_HELPER_FILES (eslint.config.js) does not name: remove the import, or have the new use accepted and named there`,
      ).toEqual([]);
      // The check sees one that is planted, whichever file and wrapper it is.
      for (const name of CROSS_ORG.filter((n) => !String(reason).includes(n))) {
        const planted = `${code}\nimport { /* } */ ${name} } from '@tinnox/db';\n`;
        expect(unnamed(planted, String(reason)), `${file}: ${name}`).toEqual([name]);
      }
    }
  });

  it('every importer of a cross-organisation wrapper outside packages/db is on the list or a test', () => {
    const listed = new Set(ALLOW_LIST);
    const files = ts.sys
      .readDirectory(join(repoRoot, 'apps'), ['.ts'], ['**/node_modules/**'], ['**/*'])
      .concat(ts.sys.readDirectory(join(repoRoot, 'scripts'), ['.ts'], [], ['**/*']))
      .map((file) => file.slice(repoRoot.length + 1))
      .filter((file) => !/\.test(-support)?\.ts$|(^|\/)test\//.test(file));
    const importers = files.filter((file) => {
      const imports = [...source(file).matchAll(/import\s*\{([^}]*)\}\s*from\s*'@tinnox\/db';/g)]
        .map((match) => match[1] ?? '')
        .join(',');
      return CROSS_ORG.some((name) => new RegExp(`\\b${name}\\b`).test(imports));
    });
    expect(importers.length).toBeGreaterThan(0);
    for (const file of importers) {
      expect(
        listed.has(file),
        `${file} imports a cross-organisation wrapper but is not in UNSCOPED_HELPER_FILES`,
      ).toBe(true);
    }
  });

  it('leaves the scoped openers and the rest of the entry alone', async () => {
    // changePreOrg is held to PRE_ORG_CHANGE_FILES, and the legacy names to no file at all
    // (scripts/lib/legacy-transaction-lint.test.ts).
    const code = "import { auditStandalone, changeOrg, readOrg, type Tx } from '@tinnox/db';";
    expect(await flagged('apps/api/src/routes/fixture.ts', code, IMPORTS)).toEqual([]);
  });

  it.each([...ALLOW_LIST, ...TESTS.filter((path) => !path.startsWith('packages/'))])(
    'may be imported in %s',
    async (path) => {
      expect(await flagged(path, BOTH, IMPORTS)).toEqual([]);
    },
  );

  it('lists eleven files, each with its reason', async () => {
    const list = await exported('UNSCOPED_HELPER_FILES');
    expect(Object.keys(list).sort()).toEqual(ALLOW_LIST);
    for (const [file, reason] of Object.entries(list)) {
      expect(typeof reason === 'string' && reason.length >= 60, `${file} needs its reason`).toBe(
        true,
      );
    }
    // AG-2.2: six of the eleven are not "before the organisation is known", and say so.
    const acrossAll = Object.entries(list)
      .filter(([, reason]) => String(reason).startsWith('not before the organisation is known'))
      .map(([file]) => file);
    expect(acrossAll.sort()).toEqual([
      'apps/api/src/alerts.ts',
      'apps/api/src/copy-episodes.ts',
      'apps/api/src/housekeeping.ts',
      'apps/api/src/licence-notices.ts',
      'apps/api/src/media/pipeline.ts',
      'apps/api/src/org-files-delete.ts',
    ]);
  });

  it('keeps no file that no longer imports one of them', async () => {
    for (const file of Object.keys(await exported('UNSCOPED_HELPER_FILES'))) {
      expect(existsSync(join(repoRoot, file)), `${file} is gone`).toBe(true);
      const imports = /import\s*\{([^}]*)\}\s*from\s*'@tinnox\/db';/.exec(source(file))?.[1] ?? '';
      expect(
        /\bpoolAsTx\b/.test(imports),
        `${file} no longer imports poolAsTx: remove it from UNSCOPED_HELPER_FILES in eslint.config.js`,
      ).toBe(true);
    }
  });
});

// D25 (adoption plan step 18): newOrgId turns any string into an OrgId, for an organisation that
// is being created. Two offline tools create one; every other script is refused the name.
describe('newOrgId (D25)', { timeout: 30_000 }, () => {
  const NEW_ORG_ID =
    /newOrgId names an organisation that is being created: only org-create in scripts\/lib\/provision\.ts and the seed call it \(D25\)\. For an organisation that exists, read the org_id of its member or invite inside asDefiner\(pool, tx, \(definer\) => definer\.query\(\.\.\.\)\) from @tinnox\/db\/migrate.* is added to NEW_ORG_ID_FILES in eslint\.config\.js with its reason\.$/;
  const CODE = "import { asDefiner, connectMigrator, newOrgId } from '@tinnox/db/migrate';";
  const MAKERS = ['scripts/lib/provision.ts', 'scripts/seed.ts'];

  it.each([
    'scripts/provision-member.ts',
    'scripts/migrate.ts',
    'scripts/audit.ts',
    'scripts/lib/idp.ts',
    'scripts/lib/fixture.ts',
    'scripts/fixture.ts',
    'scripts/fixture.mjs',
  ])('is refused in %s, which keeps the rest of the entry', async (path) => {
    const messages = await flagged(path, CODE, IMPORTS);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/^'newOrgId' import from '@tinnox\/db\/migrate' is restricted/);
    expect(messages[0]).toMatch(NEW_ORG_ID);
  });

  it('is refused under another name, as a re-export and as a namespace', async () => {
    const path = 'scripts/lib/fixture.ts';
    for (const code of [
      "import { newOrgId as org } from '@tinnox/db/migrate';",
      "export { newOrgId } from '@tinnox/db/migrate';",
      "import * as migrate from '@tinnox/db/migrate';",
    ]) {
      expect(await flagged(path, code, IMPORTS), code).toEqual([expect.stringMatching(NEW_ORG_ID)]);
    }
  });

  it.each([...MAKERS, 'tests/integration/fixture.test.ts', 'scripts/lib/fixture.test.ts'])(
    'may be imported in %s',
    async (path) => {
      expect(await flagged(path, CODE, IMPORTS)).toEqual([]);
    },
  );

  it('keeps the other import rules of the two tools: neither gets an unscoped helper', async () => {
    const code = `${CODE} import { poolAsTx, readOrg } from '@tinnox/db'; import pg from 'pg';`;
    for (const path of MAKERS) {
      expect(await flagged(path, code, IMPORTS), path).toEqual([
        expect.stringMatching(/poolAsTx runs without an organisation/),
        expect.stringMatching(/^'pg' import is restricted/),
      ]);
    }
  });

  it('the API cannot import the entry it comes from at all', async () => {
    const messages = await flagged('apps/api/src/routes/fixture.ts', CODE, IMPORTS);
    expect(messages).toEqual([
      expect.stringMatching(
        /^'@tinnox\/db\/migrate' import is restricted .* for the offline tools/,
      ),
    ]);
  });

  it('lists two files, each with its reason, and none that no longer imports it', async () => {
    const list = await exported('NEW_ORG_ID_FILES');
    expect(Object.keys(list).sort()).toEqual(MAKERS);
    for (const [file, reason] of Object.entries(list)) {
      expect(typeof reason === 'string' && reason.length >= 60, `${file} needs its reason`).toBe(
        true,
      );
      const imports =
        /import\s*\{([^}]*)\}\s*from\s*'@tinnox\/db\/migrate';/.exec(source(file))?.[1] ?? '';
      expect(
        /\bnewOrgId\b/.test(imports),
        `${file} no longer imports newOrgId: remove it from NEW_ORG_ID_FILES in eslint.config.js`,
      ).toBe(true);
    }
  });
});

describe('the entries of @tinnox/db (AG-1.10)', { timeout: 30_000 }, () => {
  const MIGRATE =
    /^'@tinnox\/db\/migrate' import is restricted from being used by a pattern\. @tinnox\/db\/migrate is for the offline tools that connect as tinnox_migrator: .* The API holds only the tinnox_app connection, as the Database of createDatabase \(AppContext\.db\): use readOrg, changeOrg \(through changeAsOperator in apps\/api\/src\/auth\/permissions\.ts\) and the typed sec\.\* wrappers from @tinnox\/db\./;
  const TESTING =
    /^'@tinnox\/db\/testing' import is restricted from being used by a pattern\. @tinnox\/db\/testing is for test files only\. Outside a test, open the transaction with readOrg or changeOrg from @tinnox\/db \(an operator route calls changeAsOperator\(ctx, request, fn\) from apps\/api\/src\/auth\/permissions\.ts\), or with changePreOrg while a credential is still being resolved to its organisation \(the files of PRE_ORG_CHANGE_FILES in eslint\.config\.js\)\./;
  const importOf = (specifier: string) => `import { x } from '${specifier}';`;

  it('has one row in DB_ENTRIES for every entry of packages/db/package.json beside the root', async () => {
    const manifest: unknown = JSON.parse(source('packages/db/package.json'));
    const exports = isRecord(manifest) && isRecord(manifest['exports']) ? manifest['exports'] : {};
    expect(Object.keys(exports).sort()).toEqual(['.', './migrate', './testing']);
    expect(Object.keys(await exported('DB_ENTRIES')).sort()).toEqual(
      Object.keys(exports)
        .filter((entry) => entry !== '.')
        .map((entry) => entry.slice('./'.length))
        .sort(),
    );
    for (const target of Object.values(exports)) {
      expect(existsSync(join(repoRoot, 'packages/db', String(target)))).toBe(true);
    }
  });

  it.each([
    'apps/api/src/routes/fixture.ts',
    'apps/api/src/fixture.ts',
    'apps/api/src/main.ts',
    'apps/api/src/alerts-once.ts',
    'apps/api/src/config.ts',
    'apps/api/src/mail.ts',
    'apps/api/src/billing/stripe.ts',
    'apps/api/src/alerts.ts',
    'apps/api/src/media/pipeline.ts',
    'apps/api/scripts/fixture.mjs',
  ])('refuses the migrator entry in the API file %s', async (path) => {
    expect(await flagged(path, importOf('@tinnox/db/migrate'), IMPORTS)).toEqual([
      expect.stringMatching(MIGRATE),
    ]);
  });

  it.each([
    'scripts/seed.ts',
    'scripts/migrate.ts',
    'scripts/lib/provision.ts',
    'scripts/lib/migrations-check.ts',
    'scripts/vitest-integration-setup.ts',
    'apps/api/test/global-setup.ts',
    'apps/api/src/fixture.test.ts',
    'tests/integration/fixture.test.ts',
    'tests/e2e/support/database.ts',
  ])('lets the offline tool or test %s import the migrator entry', async (path) => {
    expect(await flagged(path, importOf('@tinnox/db/migrate'), IMPORTS)).toEqual([]);
  });

  it.each([
    'apps/api/src/routes/fixture.ts',
    'apps/api/src/main.ts',
    'apps/api/src/mail.ts',
    'apps/api/src/billing/stripe.ts',
    'apps/api/src/alerts.ts',
    'scripts/seed.ts',
    'scripts/lib/provision.ts',
    'scripts/lib/fixture.ts',
    'scripts/fixture.mjs',
  ])('refuses the testing entry in %s, which is not a test', async (path) => {
    expect(await flagged(path, importOf('@tinnox/db/testing'), IMPORTS)).toEqual([
      expect.stringMatching(TESTING),
    ]);
  });

  it.each([
    'apps/api/src/fixture.test.ts',
    'apps/api/test/support.ts',
    'tests/integration/fixture.test.ts',
    'tests/e2e/support/database.ts',
    'scripts/lib/fixture.test.ts',
    'scripts/vitest-integration-setup.ts',
    'scripts/vitest-integration-file-setup.ts',
  ])('lets the test file %s import the testing entry', async (path) => {
    expect(await flagged(path, importOf('@tinnox/db/testing'), IMPORTS)).toEqual([]);
  });

  it('gives a workspace that may not import @tinnox/db its layer message, once', async () => {
    for (const entry of ['@tinnox/db/migrate', '@tinnox/db/testing']) {
      expect(await flagged('apps/portal/src/fixture.tsx', importOf(entry), IMPORTS)).toEqual([
        expect.stringMatching(/apps\/portal may import only @tinnox\/contracts/),
      ]);
      expect(await flagged('packages/delivery/src/fixture.ts', importOf(entry), IMPORTS)).toEqual([
        expect.stringMatching(/packages\/delivery may import only @tinnox\/contracts/),
      ]);
    }
  });
});
