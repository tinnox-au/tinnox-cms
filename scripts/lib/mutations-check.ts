// The mutation that must fail each test that proves a control (adoption plan section 4.8, step
// 46). docs/security/mutations.json names, for every test or describe title that carries a
// control id ([B2.2]) and runs in a Vitest project, a change to the product code under which
// that test fails, and the day a run saw it fail. A test that still passes with its safeguard
// taken out proves nothing (UTX-02, RCX-03, RCU-03, EAX-11): each fix of rounds 5 to 8 was
// proved by such a run, done by hand. This file holds the record's rules, which check:controls
// runs on every push without a database, and the pure parts of the runner, `npm run mutations`
// (scripts/mutations.ts), which applies a mutation, runs its tests and puts the code back. The
// runs themselves need the integration database, so they are a recorded proof, run by hand.
import { createHash } from 'node:crypto';
import { BROWSER_SUITE_DIR, type TaggedTitle, parseDay } from './controls-check.ts';
import { projectOf } from './vitest-projects.ts';

export const MUTATIONS_PATH = 'docs/security/mutations.json';
export const MIGRATIONS_DIR = 'db/migrations/';
const DAY_MS = 24 * 60 * 60 * 1000;

/** A test or describe title of a test file. */
export interface TestRef {
  readonly file: string;
  readonly title: string;
}

/** A change to one file: `find` occurs once in it and becomes `replace`. */
export interface FileEdit {
  readonly file: string;
  readonly find: string;
  readonly replace: string;
}

/**
 * Changes to files, applied together: a safeguard can have two halves (a check and the lookup
 * behind it), and taking out one leaves the other to refuse.
 */
export interface FileChange {
  readonly kind: 'files';
  readonly edits: readonly FileEdit[];
}

/**
 * A change to the schema: SQL the runner writes as the next migration of a test database for
 * the run alone. A merged migration is never edited, not even for one run (AGENTS.md section 4).
 */
export interface MigrationChange {
  readonly kind: 'migration';
  readonly sql: string;
}

/**
 * A change to one database function as the migrations leave it: its definition in the last
 * migration that creates it, with `find` (which occurs once in it) replaced, applied as the next
 * migration under the role lines of that file, so the owner and grants stay. A security function
 * is a page of SQL; this names the one line that matters.
 */
export interface FunctionChange {
  readonly kind: 'function';
  /** With its schema and argument types, as its migration names it. */
  readonly name: string;
  readonly find: string;
  readonly replace: string;
}

export interface Mutation {
  readonly id: string;
  /** What the change takes out, in a sentence: the safeguard the tests must miss. */
  readonly change: string;
  readonly edit: FileChange | MigrationChange | FunctionChange;
  readonly tests: readonly TestRef[];
  /** The day `npm run mutations` last saw every one of its tests fail under it. */
  readonly failedOn: string;
  /**
   * The fingerprint (proofDigest) of the change and tests that run saw fail, written with
   * failedOn: an entry edited since no longer matches it, so its date proves nothing.
   */
  readonly digest?: string;
}

/**
 * The fingerprint of what a run proves: the change and the tests named, not the sentence that
 * describes them. `npm run mutations -- --record` writes it beside failedOn, and check:controls
 * fails an entry whose change or tests were edited after that run.
 */
export function proofDigest(mutation: Mutation): string {
  const tests = mutation.tests.map(({ file, title }) => ({ file, title }));
  const { edit } = mutation;
  const change =
    edit.kind === 'files'
      ? {
          kind: edit.kind,
          edits: edit.edits.map(({ file, find, replace }) => ({ file, find, replace })),
        }
      : edit.kind === 'migration'
        ? { kind: edit.kind, sql: edit.sql }
        : { kind: edit.kind, name: edit.name, find: edit.find, replace: edit.replace };
  return createHash('sha256').update(JSON.stringify({ change, tests })).digest('hex');
}

const MUTATION_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function field(entry: unknown, name: string): unknown {
  return typeof entry === 'object' && entry !== null ? Reflect.get(entry, name) : undefined;
}

function text(entry: unknown, name: string): string | undefined {
  const value = field(entry, name);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * The record as the rules read it, and what is wrong with its shape. A mutation with a field
 * missing is left out after its finding, so one run names every problem.
 */
export function readMutations(json: unknown): { mutations: Mutation[]; findings: string[] } {
  const findings: string[] = [];
  const list = field(json, 'mutations');
  if (!Array.isArray(list)) {
    return {
      mutations: [],
      findings: [
        `${MUTATIONS_PATH} must be an object with a "mutations" array: one entry per change to the product code that must fail the tests that prove a control (adoption plan section 4.8)`,
      ],
    };
  }
  const mutations: Mutation[] = [];
  const seen = new Set<string>();
  list.forEach((entry: unknown, index) => {
    const id = text(entry, 'id');
    const label = `${MUTATIONS_PATH}: mutation ${id ?? `#${index + 1}`}`;
    const problems: string[] = [];
    if (id === undefined || !MUTATION_ID.test(id)) {
      problems.push(
        'needs an "id" in lower case words joined by hyphens, such as "csrf-any-token": npm run mutations takes it',
      );
    } else if (seen.has(id)) {
      problems.push('is listed twice: give each mutation its own id');
    }
    if (id !== undefined) seen.add(id);
    const change = text(entry, 'change');
    if (change === undefined)
      problems.push('needs a "change": what it takes out, the safeguard its tests must miss');
    const editsField = field(entry, 'edits');
    const sql = text(entry, 'migration');
    const fn = text(entry, 'function');
    const edits: FileEdit[] = Array.isArray(editsField)
      ? editsField.flatMap((e: unknown) => {
          const file = text(e, 'file');
          const find = text(e, 'find');
          const replace = field(e, 'replace');
          return file === undefined || find === undefined || typeof replace !== 'string'
            ? []
            : [{ file, find, replace }];
        })
      : [];
    const kinds = [editsField !== undefined, sql !== undefined, fn !== undefined];
    let edit: FileChange | MigrationChange | FunctionChange | undefined;
    if (kinds.filter(Boolean).length !== 1) {
      problems.push(
        'needs one of "edits" (each a "file", a "find" that occurs once in that file and a "replace"), "migration" (SQL the runner applies to the test database as the next migration) or "function" with "find" and "replace" (a database function as the migrations leave it)',
      );
    } else if (sql !== undefined) {
      edit = { kind: 'migration', sql };
    } else if (fn !== undefined) {
      const find = text(entry, 'find');
      const replace = field(entry, 'replace');
      if (
        !/^[a-z_]+\.[a-z_]+\(.*\)$/.test(fn) ||
        find === undefined ||
        typeof replace !== 'string'
      ) {
        problems.push(
          'has a "function" that needs its name with its schema and argument types, as the migration that creates it writes them, a "find" that occurs once in its definition and a "replace"',
        );
      } else if (find === replace) {
        problems.push('has a "replace" equal to its "find": it changes nothing');
      } else {
        edit = { kind: 'function', name: fn, find, replace };
      }
    } else if (
      Array.isArray(editsField) &&
      edits.length > 0 &&
      edits.length === editsField.length
    ) {
      if (edits.some((e) => e.replace === e.find))
        problems.push('has an edit whose "replace" equals its "find": it changes nothing');
      edit = { kind: 'files', edits };
    } else {
      problems.push(
        'has "edits" that needs each a "file", a "find" that occurs once in that file and a "replace" (what it becomes)',
      );
    }
    const testsField = field(entry, 'tests');
    const tests: TestRef[] = Array.isArray(testsField)
      ? testsField.flatMap((test: unknown) => {
          const testFile = text(test, 'file');
          const title = text(test, 'title');
          return testFile === undefined || title === undefined ? [] : [{ file: testFile, title }];
        })
      : [];
    if (!Array.isArray(testsField) || tests.length === 0 || tests.length !== testsField.length) {
      problems.push(
        'needs "tests": each a "file" and the exact "title" of a test or describe block that carries a control id and fails under the change',
      );
    }
    const failedOn = text(entry, 'failedOn');
    const digest = text(entry, 'digest');
    if (failedOn === undefined) {
      problems.push(
        'needs "failedOn": the day npm run mutations saw each of its tests fail (npm run mutations -- --record <id> writes it)',
      );
    }
    for (const problem of problems) findings.push(`${label} ${problem}`);
    if (
      problems.length === 0 &&
      id !== undefined &&
      change !== undefined &&
      edit !== undefined &&
      failedOn !== undefined
    ) {
      mutations.push({
        id,
        change,
        edit,
        tests,
        failedOn,
        ...(digest === undefined ? {} : { digest }),
      });
    }
  });
  return { mutations, findings };
}

/** How often `find` occurs in `text`, overlapping occurrences counted once each start. */
export function occurrences(text: string, find: string): number {
  let count = 0;
  for (let at = text.indexOf(find); at >= 0; at = text.indexOf(find, at + 1)) count += 1;
  return count;
}

/** What a repository read gives the rules. */
export interface Files {
  readonly files: ReadonlySet<string>;
  read(path: string): string | undefined;
}

/**
 * The record holds: each change still applies to today's code (its text occurs once, in a file
 * that is not a merged migration), each of its tests is a Vitest test or describe that carries
 * a control id, the day it failed is a real day not ahead of today, and every title that carries
 * a control id in a Vitest file is named by a mutation (section 4.8).
 * @param tagged the titles of the repository's test files that carry control ids
 * @param today YYYY-MM-DD in UTC
 */
export function checkMutations(
  mutations: readonly Mutation[],
  tagged: readonly TaggedTitle[],
  repo: Files,
  today: string,
): string[] {
  const now = parseDay(today);
  if (now === undefined) throw new Error(`today must be YYYY-MM-DD, got "${today}"`);
  const findings: string[] = [];
  const key = (file: string, title: string) => `${file}\n${title}`;
  const taggedByKey = new Map(tagged.map((t) => [key(t.path, t.title), t]));
  const named = new Set<string>();
  for (const mutation of mutations) {
    const label = `${MUTATIONS_PATH}: mutation ${mutation.id}`;
    const rerun = `record it again against today's code and run it: npm run mutations -- --record ${mutation.id}`;
    if (mutation.digest === undefined) {
      findings.push(
        `${label} has no "digest", the fingerprint of the change and tests its run saw fail: run it, and npm run mutations -- --record ${mutation.id} writes the digest with failedOn`,
      );
    } else if (mutation.digest !== proofDigest(mutation)) {
      findings.push(
        `${label}: its change or its tests are not the ones the run of ${mutation.failedOn} saw fail (its "digest" differs), so that date proves nothing: run it again: npm run mutations -- --record ${mutation.id}`,
      );
    }
    for (const edit of mutation.edit.kind === 'files' ? mutation.edit.edits : []) {
      const content = repo.files.has(edit.file) ? repo.read(edit.file) : undefined;
      if (edit.file.startsWith(MIGRATIONS_DIR)) {
        findings.push(
          `${label} changes ${edit.file}: a merged migration is never edited, not even for one run; give the mutation "migration" instead, SQL the runner applies to the test database as the next migration`,
        );
      } else if (content === undefined) {
        findings.push(`${label} changes ${edit.file}, which is not a repository file: ${rerun}`);
      } else {
        const count = occurrences(content, edit.find);
        if (count === 0) {
          findings.push(`${label}: its "find" text no longer occurs in ${edit.file}: ${rerun}`);
        } else if (count > 1) {
          findings.push(
            `${label}: its "find" text occurs ${String(count)} times in ${edit.file}: lengthen it until it names one place`,
          );
        }
      }
    }
    if (mutation.edit.kind === 'function') {
      findings.push(...checkFunctionChange(label, mutation.edit, repo, rerun));
    }
    const failed = parseDay(mutation.failedOn);
    if (failed === undefined) {
      findings.push(`${label}: failedOn must be a date as YYYY-MM-DD, got "${mutation.failedOn}"`);
    } else if (failed > now + DAY_MS) {
      findings.push(
        `${label}: failedOn ${mutation.failedOn} is in the future: give the day the run saw its tests fail`,
      );
    }
    for (const test of mutation.tests) {
      const at = `${label} names "${test.title}" in ${test.file}`;
      if (test.file.startsWith(BROWSER_SUITE_DIR)) {
        findings.push(
          `${at}, a spec of the browser suite, which npm run mutations does not run: name a Vitest test, and hold a control only the browser suite proves as "e2e-only"`,
        );
        continue;
      }
      if (!repo.files.has(test.file) || projectOf(test.file) === undefined) {
        findings.push(`${at}, which is not a Vitest test file of the repository: name one`);
        continue;
      }
      if (!taggedByKey.has(key(test.file, test.title))) {
        findings.push(
          `${at}, but no test or describe of that file has that title with a control id at its start: copy the title exactly as written, tag and all`,
        );
        continue;
      }
      named.add(key(test.file, test.title));
    }
  }
  for (const title of tagged) {
    if (projectOf(title.path) === undefined) continue;
    if (!named.has(key(title.path, title.title))) {
      findings.push(
        `${title.path}:${String(title.line)} carries ${title.ids.map((id) => `[${id}]`).join('')} but no mutation in ${MUTATIONS_PATH} names it: record the change to the product code that makes it fail (adoption plan section 4.8), run it with npm run mutations -- --record <id>, and see it fail`,
      );
    }
  }
  return findings;
}

/** The pattern of the statement that creates (or replaces) a function, by its qualified name. */
function definitionOf(name: string): RegExp {
  return new RegExp(
    `CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+${name.replace('.', '\\.')}\\s*\\(`,
    'gi',
  );
}

/** The name of a function change without its argument types. */
function bareName(change: FunctionChange): string {
  return change.name.slice(0, change.name.indexOf('('));
}

/** The migration whose definition of the function is in force: the last file that creates it. */
export function lastDefinition(repo: Files, change: FunctionChange): string | undefined {
  return [...repo.files]
    .filter((path) => path.startsWith(MIGRATIONS_DIR) && path.endsWith('.sql'))
    .sort()
    .filter((path) => definitionOf(bareName(change)).test(repo.read(path) ?? ''))
    .at(-1);
}

// A line of a migration that switches the role its statements run as, or switches it back.
const ROLE_LINE = /^[ \t]*(?:SET[ \t]+LOCAL[ \t]+ROLE[ \t]+\w+|RESET[ \t]+ROLE)[ \t]*;[ \t]*$/gim;

/**
 * The SQL of a function change: the last definition of the function in `source` (a migration
 * file), as CREATE OR REPLACE with `find` replaced, run as the role the migration ran it as (its
 * own role lines, copied), so owner and grants stay. Read from the file, not from a database: the
 * runner needs none to build it, and check:controls holds the same text on every push.
 */
export function functionMigration(
  source: string,
  change: FunctionChange,
): { readonly sql: string } | { readonly problem: string } {
  const name = bareName(change);
  const match = [...source.matchAll(definitionOf(name))].at(-1);
  if (match === undefined) return { problem: `it does not define ${name}` };
  const begin = match.index;
  const open = source.indexOf('$$', begin);
  const close = open < 0 ? -1 : source.indexOf('$$', open + 2);
  const end = close < 0 ? -1 : source.indexOf(';', close + 2);
  if (end < 0) return { problem: `its definition of ${name} has no body between $$ and $$` };
  const statement = source.slice(begin, end + 1);
  const count = occurrences(statement, change.find);
  if (count !== 1) {
    return {
      problem: `its definition of ${name} holds the "find" text ${String(count)} times, not once`,
    };
  }
  const changed = statement
    .replace(change.find, () => change.replace)
    .replace(/^CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION/i, 'CREATE OR REPLACE FUNCTION');
  const roles = [...source.matchAll(ROLE_LINE)];
  const before = roles
    .filter((line) => line.index < begin)
    .at(-1)?.[0]
    .trim();
  const after = roles.find((line) => line.index > end)?.[0].trim();
  const switched = before !== undefined && !/^RESET/i.test(before);
  if (switched && after === undefined) {
    return { problem: `it switches the role before ${name} and never switches it back` };
  }
  return { sql: switched ? `${before}\n${changed}\n${after ?? ''}` : changed };
}

/**
 * The function change still applies: the last migration that defines the function (by file
 * order, the definition in force) holds its `find` text once, in that definition.
 */
function checkFunctionChange(
  label: string,
  change: FunctionChange,
  repo: Files,
  rerun: string,
): string[] {
  const last = lastDefinition(repo, change);
  if (last === undefined) {
    return [
      `${label} changes function ${change.name}, which no migration of ${MIGRATIONS_DIR} defines: name a function the migrations create`,
    ];
  }
  const built = functionMigration(repo.read(last) ?? '', change);
  return 'problem' in built
    ? [
        `${label}: ${last}, the last migration that defines ${bareName(change)}: ${built.problem}: ${rerun}`,
      ]
    : [];
}

/**
 * Vitest's JSON report as the runner reads it: each file, and for each test the titles of the
 * describe blocks around it, its own title and its status. The titles stay apart, not joined into
 * Vitest's full name, so a named title matches a whole title and never part of a longer one.
 */
export function readReport(json: unknown): ReportedFile[] {
  const files = field(json, 'testResults');
  if (!Array.isArray(files)) return [];
  return files.flatMap((file: unknown) => {
    const name = text(file, 'name');
    const results = field(file, 'assertionResults');
    if (name === undefined || !Array.isArray(results)) return [];
    const assertionResults = results.flatMap((result: unknown) => {
      const ancestors = field(result, 'ancestorTitles');
      const title = text(result, 'title');
      const status = text(result, 'status');
      if (
        !Array.isArray(ancestors) ||
        !ancestors.every((a): a is string => typeof a === 'string') ||
        title === undefined ||
        status === undefined
      ) {
        return [];
      }
      return [{ titles: [...ancestors, title], status }];
    });
    return [{ name, assertionResults }];
  });
}

/**
 * The record with `failedOn` set to `day` and `digest` to the fingerprint of what ran, on the
 * mutations that failed every test they name, the rest as it was.
 * @param runs the id and proofDigest of each mutation as the run applied it
 */
export function withFailedOn(
  json: unknown,
  runs: readonly { readonly id: string; readonly digest: string }[],
  day: string,
): unknown {
  const list = field(json, 'mutations');
  if (typeof json !== 'object' || json === null || !Array.isArray(list)) return json;
  return {
    ...json,
    mutations: list.map((entry: unknown) => {
      const run = runs.find((r) => r.id === text(entry, 'id'));
      return typeof entry === 'object' && entry !== null && run !== undefined
        ? { ...entry, failedOn: day, digest: run.digest }
        : entry;
    }),
  };
}

/**
 * A Vitest title as a pattern over one whole title: its `%s`-style placeholders (it.each) match
 * anything, and the rest matches only itself, from the start of the title to its end.
 */
export function titlePattern(title: string): RegExp {
  const parts = title
    .split(/%[sdifjoOc#%]|\$\w+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('.*')}$`);
}

/** One assertion of Vitest's JSON report. */
export interface ReportedTest {
  /** The titles of the describe blocks around it, outermost first, then its own. */
  readonly titles: readonly string[];
  readonly status: string;
}

/** One file of Vitest's JSON report. */
export interface ReportedFile {
  readonly name: string;
  readonly assertionResults: readonly ReportedTest[];
}

export type Outcome = 'failed' | 'passed' | 'not run';

/**
 * What became of each test of a mutation in Vitest's JSON report: "failed" when at least one
 * test under its title failed (the title of a describe block names all its tests; a title names
 * a describe or test whose whole title it is, never one whose title only contains it), "passed"
 * when they ran and none failed, "not run" when none ran: a file that failed to load, or a
 * title that names nothing. Only "failed" proves the mutation.
 * @param root the repository root, which the report's absolute file names start with
 */
export function outcomes(
  tests: readonly TestRef[],
  report: readonly ReportedFile[],
  root: string,
): Outcome[] {
  return tests.map((test) => {
    const file = report.find((f) => f.name === `${root}/${test.file}`);
    const pattern = titlePattern(test.title);
    const under = (file?.assertionResults ?? []).filter(
      (a) =>
        a.titles.some((title) => pattern.test(title)) &&
        a.status !== 'skipped' &&
        a.status !== 'pending',
    );
    if (under.length === 0) return 'not run';
    return under.some((a) => a.status === 'failed') ? 'failed' : 'passed';
  });
}

/** Where the migrate-forward chain (D13) looks for the seeder of each migration level. */
export const SEEDERS_DIR = 'packages/db/test/levels/';

/**
 * The seeder the migrate-forward chain asks of every level (D13, packages/db/test/levels.ts),
 * for the migration a mutation adds for one run: it plants nothing, and says so.
 */
export function mutationSeeder(migration: string): {
  readonly path: string;
  readonly text: string;
} {
  const level = migration.slice(0, 4);
  return {
    path: `${SEEDERS_DIR}seed-${level}.ts`,
    text: [
      "import type { Seeder } from './sql.ts';",
      '',
      'export const seeder: Seeder = {',
      `  level: '${level}',`,
      `  reason: 'written by npm run mutations for one run of ${migration}; removed after it',`,
      '};',
      '',
    ].join('\n'),
  };
}

/** The next migration file name after the given ones, for a migration mutation's run. */
export function nextMigrationName(names: readonly string[], id: string): string {
  const numbers = names.flatMap((name) => {
    const match = /^(\d{4})_/.exec(name);
    return match?.[1] === undefined ? [] : [Number(match[1])];
  });
  const next = String(Math.max(0, ...numbers) + 1).padStart(4, '0');
  return `${next}_mutation_${id.replace(/-/g, '_')}.sql`;
}
