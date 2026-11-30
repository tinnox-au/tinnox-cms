// Runs the mutations of docs/security/mutations.json (adoption plan section 4.8): each takes a
// safeguard out of the product code, runs the tests that prove its control, and puts the code
// back. A mutation passes when every one of its tests fails under it; a test that still passes
// proves nothing about that safeguard. The record's rules are in scripts/lib/mutations-check.ts
// and check:controls holds them on every push; the runs need the integration database (as
// `npm run test:integration` does), so they are a recorded proof, run by hand and dated.
//   npm run mutations -- <id> [<id> ...]   run these mutations
//   npm run mutations -- --all             run every mutation
//   npm run mutations -- --record <id>     run, and write today as failedOn of each that passed,
//                                          with the digest of the change and tests that ran
// It changes files of the working tree while it runs: start it on a tree whose changes you have
// saved, and let it finish. It puts each file back in a finally block and on Ctrl-C, and prints
// where it kept a copy of the original first, for a run that is killed outright.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import * as prettier from 'prettier';
import { loadEnv, repoRoot } from './lib/env.ts';
import {
  MIGRATIONS_DIR,
  MUTATIONS_PATH,
  type Mutation,
  type ReportedFile,
  functionMigration,
  lastDefinition,
  mutationSeeder,
  nextMigrationName,
  occurrences,
  outcomes,
  proofDigest,
  readMutations,
  readReport,
  withFailedOn,
} from './lib/mutations-check.ts';
import { projectOf } from './lib/vitest-projects.ts';
import resetTestDatabase from './vitest-integration-setup.ts';

const args = process.argv.slice(2);
const record = args.includes('--record');
const all = args.includes('--all');
const ids = args.filter((a) => !a.startsWith('--'));

const recordPath = join(repoRoot, MUTATIONS_PATH);
const json = JSON.parse(readFileSync(recordPath, 'utf8')) as unknown;
const { mutations, findings } = readMutations(json);
if (findings.length > 0) {
  for (const finding of findings) console.error(finding);
  process.exit(1);
}
const unknown = ids.filter((id) => !mutations.some((m) => m.id === id));
if (unknown.length > 0 || (ids.length === 0 && !all)) {
  console.error(
    unknown.length > 0
      ? `no mutation ${unknown.join(', ')} in ${MUTATIONS_PATH}`
      : 'name the mutations to run (npm run mutations -- <id> ...), or pass --all',
  );
  process.exit(1);
}
const chosen = all ? mutations : mutations.filter((m) => ids.includes(m.id));

loadEnv();
const scratch = mkdtempSync(join(tmpdir(), 'tinnox-mutations-'));
/** The repository's files, as check:controls lists them, for the migrations a function is in. */
const repo = {
  files: new Set(
    readdirSync(join(repoRoot, MIGRATIONS_DIR)).map((name) => `${MIGRATIONS_DIR}${name}`),
  ),
  read: (path: string) => readFileSync(join(repoRoot, path), 'utf8'),
};

/** Puts the working tree back as it was before the mutation; set while one is applied. */
let undo: (() => void) | undefined;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    undo?.();
    process.exit(130);
  });
}

/** Writes SQL as the next migration, for the integration suite's global setup to apply. */
function migration(mutation: Mutation, sql: string): { undo: () => void; migration: boolean } {
  const directory = join(repoRoot, MIGRATIONS_DIR);
  const name = nextMigrationName(readdirSync(directory), mutation.id);
  const path = join(directory, name);
  // The migrate-forward chain refuses a level without its seeder (D13): one that plants nothing.
  const seeder = mutationSeeder(name);
  const seederPath = join(repoRoot, seeder.path);
  writeFileSync(path, `${sql}\n`);
  writeFileSync(seederPath, seeder.text);
  console.log(`  wrote ${MIGRATIONS_DIR}${name} and ${seeder.path} for this run`);
  return {
    undo: () => {
      rmSync(path, { force: true });
      rmSync(seederPath, { force: true });
    },
    migration: true,
  };
}

function apply(mutation: Mutation): { undo: () => void; migration: boolean } {
  const { edit } = mutation;
  if (edit.kind === 'migration') return migration(mutation, edit.sql);
  if (edit.kind === 'function') {
    const path = lastDefinition(repo, edit);
    const built =
      path === undefined
        ? { problem: 'no migration defines it' }
        : functionMigration(readFileSync(join(repoRoot, path), 'utf8'), edit);
    if ('problem' in built) throw new Error(`mutation ${mutation.id}: ${built.problem}`);
    return migration(mutation, built.sql);
  }
  // Every edit is checked and every original kept before the first file changes.
  const originals = new Map<string, string>();
  const changed = new Map<string, string>();
  for (const { file, find, replace } of edit.edits) {
    const path = join(repoRoot, file);
    if (!originals.has(path)) originals.set(path, readFileSync(path, 'utf8'));
    const current = changed.get(path) ?? originals.get(path) ?? '';
    const count = occurrences(current, find);
    if (count !== 1) {
      throw new Error(
        `mutation ${mutation.id}: its "find" text occurs ${String(count)} times in ${file}, not once`,
      );
    }
    changed.set(
      path,
      current.replace(find, () => replace),
    );
  }
  for (const [path, original] of originals) {
    const copy = join(scratch, `${mutation.id}-${basename(path)}`);
    writeFileSync(copy, original);
    console.log(`  changing ${relative(repoRoot, path)} (original kept at ${copy})`);
  }
  for (const [path, text] of changed) writeFileSync(path, text);
  return {
    undo: () => {
      for (const [path, original] of originals) writeFileSync(path, original);
    },
    migration: false,
  };
}

/**
 * Runs the files of one project that hold the mutation's tests, whole: a test may build on the
 * ones before it in its file (a sign-in, then the forced re-sign-in that follows it), so a run
 * of its title alone could fail for want of them. Vitest's JSON report of the run.
 */
function run(project: string, mutation: Mutation): ReportedFile[] {
  const tests = mutation.tests.filter((t) => projectOf(t.file) === project);
  const files = [...new Set(tests.map((t) => t.file))];
  const output = join(scratch, `${mutation.id}-${project}.json`);
  const result = spawnSync(
    'npx',
    [
      'vitest',
      'run',
      '--project',
      project,
      ...files,
      '--reporter=dot',
      '--reporter=json',
      `--outputFile.json=${output}`,
    ],
    { cwd: repoRoot, stdio: 'inherit', env: process.env },
  );
  if (result.error) throw result.error;
  if (!existsSync(output)) return [];
  return readReport(JSON.parse(readFileSync(output, 'utf8')));
}

const passed: Mutation[] = [];
const failed: string[] = [];
for (const mutation of chosen) {
  console.log(`\nmutation ${mutation.id}: ${mutation.change}`);
  const report: ReportedFile[] = [];
  let migration = false;
  try {
    const applied = apply(mutation);
    undo = applied.undo;
    migration = applied.migration;
    // A test no project runs stays "not run", which proves nothing (check:controls names it).
    const projects = [...new Set(mutation.tests.flatMap((t) => projectOf(t.file) ?? []))];
    for (const project of projects) report.push(...run(project, mutation));
  } catch (error) {
    // A change that no longer applies proves nothing; the others still run.
    console.error(`  could not run it: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    undo?.();
    undo = undefined;
  }
  // A migration mutation left its schema in the test database: build it again from the real
  // migrations, as the integration suite's global setup does, so nothing of it outlives the run.
  if (migration) await resetTestDatabase();
  const results = outcomes(mutation.tests, report, repoRoot);
  mutation.tests.forEach((test, n) => {
    console.log(
      `  ${results[n] === 'failed' ? 'failed, as it must' : `${results[n] ?? ''}: NOT PROVED`}: ${test.file} "${test.title}"`,
    );
  });
  if (results.every((r) => r === 'failed')) passed.push(mutation);
  else failed.push(mutation.id);
}
rmSync(scratch, { recursive: true, force: true });

if (record && passed.length > 0) {
  // The author's local day, as the register's other dates are written (check:controls allows
  // the one day it can be ahead of UTC).
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((n, i) => String(n).padStart(i === 0 ? 4 : 2, '0'))
    .join('-');
  // The digest of each entry as this run read and applied it, not as the file may read now.
  const runs = passed.map((m) => ({ id: m.id, digest: proofDigest(m) }));
  const raw = withFailedOn(JSON.parse(readFileSync(recordPath, 'utf8')), runs, today);
  const options = (await prettier.resolveConfig(recordPath)) ?? {};
  writeFileSync(
    recordPath,
    await prettier.format(JSON.stringify(raw, null, 2), { ...options, filepath: recordPath }),
  );
  console.log(`\nrecorded failedOn ${today} for ${passed.map((m) => m.id).join(', ')}`);
}

console.log(
  `\n${String(passed.length)} mutation(s) failed every test they name${failed.length > 0 ? `; ${String(failed.length)} did not: ${failed.join(', ')}` : ''}`,
);
if (failed.length > 0) {
  console.error(
    'a test that passes with its safeguard taken out does not prove the control it carries: make the test fail without it, or change the claim in docs/security/controls.json and the control matrix',
  );
  process.exit(1);
}
