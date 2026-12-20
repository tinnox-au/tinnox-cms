// Runs the mutations of docs/security/mutations.json (adoption plan section 4.8): each takes a
// safeguard out of the product code, runs the tests that prove its control, and puts the code
// back. A mutation is proved when every one of its tests passes without it (a baseline run of
// the same files, once per file) and fails with it; a test that still passes, or that already
// failed, proves nothing about that safeguard. The record's rules are in
// scripts/lib/mutations-check.ts and check:controls holds them in full CI; the runs need the
// integration database (as `npm run test:integration` does), so they are a recorded proof, run
// by hand and dated, and re-run each night on main by .github/workflows/mutations.yml, a share
// of the record a night, so a recorded proof that stopped holding shows within a week.
//   npm run mutations -- <id> [<id> ...]   run these mutations
//   npm run mutations -- --all             run every mutation
//   npm run mutations -- --share=k/n       run share k of n (shareOf in mutations-check.ts)
//   npm run mutations -- --record <id>     run, and write today as failedOn of each that was
//                                          proved, with the digest of what that run depended on
// A new entry is committed with no failedOn: only --record reads the record while it holds one,
// and writes its date when every test it names passed without the change and failed with it. One
// that is not proved stays without a date, so check:controls keeps failing it. Without --record
// the run refuses to start on such a record, as check:controls does.
// It changes files of the working tree while it runs, so it refuses to start when a file a
// chosen mutation edits has changes of its own (commit them first: a killed run is put back from
// git), when a migration or seeder of an earlier run is left, or when the lock of an earlier run
// is still there. While it runs it holds a lock in the git directory that names the file it is
// changing and where the original is kept. Ctrl-C, SIGTERM and SIGHUP put the file back, remove
// what it wrote and the lock, and stop the run; an error (the test database down, say) does the
// same before it is reported. When the file cannot be put back, the lock and the copy of the
// original stay, for the next run and check:controls to name (pendingUndo). kill -9 cannot be
// caught: it leaves the mutated file or the migration and its seeder, and the lock; the next run
// refuses to start and check:controls fails, both naming what to put back and delete
// (leftoverFindings).
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import * as prettier from 'prettier';
import { loadEnv, repoRoot } from './lib/env.ts';
import {
  LOCK_NAME,
  MIGRATIONS_DIR,
  MUTATIONS_PATH,
  type Mutation,
  type ReportedFile,
  type RunLock,
  functionMigration,
  holdingLock,
  lastDefinition,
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
  verdicts,
  withFailedOn,
} from './lib/mutations-check.ts';
import { projectOf } from './lib/vitest-projects.ts';
import resetTestDatabase from './vitest-integration-setup.ts';

const args = process.argv.slice(2);
const record = args.includes('--record');
const all = args.includes('--all');
const shareArgs = args.filter((a) => a.startsWith('--share='));
const share =
  shareArgs.length === 1 ? parseShare(shareArgs[0]?.slice('--share='.length) ?? '') : undefined;
const ids = args.filter((a) => !a.startsWith('--'));

const recordPath = join(repoRoot, MUTATIONS_PATH);
const json = JSON.parse(readFileSync(recordPath, 'utf8')) as unknown;
const { mutations, findings } = readMutations(json, { firstRun: record });
if (findings.length > 0) {
  for (const finding of findings) console.error(finding);
  process.exit(1);
}
const unknown = ids.filter((id) => !mutations.some((m) => m.id === id));
const ways = [ids.length > 0, all, shareArgs.length > 0].filter(Boolean).length;
if (unknown.length > 0 || ways !== 1 || (shareArgs.length > 0 && share === undefined)) {
  console.error(
    unknown.length > 0
      ? `no mutation ${unknown.join(', ')} in ${MUTATIONS_PATH}`
      : shareArgs.length > 0 && ways === 1
        ? `${shareArgs.join(' ')}: name one share as --share=k/n, with k from 1 to n`
        : 'name the mutations to run (npm run mutations -- <id> ...), or pass --all or --share=k/n, one of the three',
  );
  process.exit(1);
}
const chosen = all
  ? mutations
  : share !== undefined
    ? mutations.filter((m) => shareOf(m.id, share.of) === share.share)
    : mutations.filter((m) => ids.includes(m.id));
if (share !== undefined) {
  console.log(
    `share ${String(share.share)} of ${String(share.of)}: ${String(chosen.length)} of the ${String(mutations.length)} mutations`,
  );
}

function git(...gitArgs: string[]): string {
  const result = spawnSync('git', ['-C', repoRoot, ...gitArgs], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git ${gitArgs.join(' ')} failed:\n${result.stderr}`);
  return result.stdout;
}

const lockPath = resolve(repoRoot, git('rev-parse', '--git-path', LOCK_NAME).trim());
const readText = (path: string) => {
  const full = join(repoRoot, path);
  return existsSync(full) ? readFileSync(full, 'utf8') : undefined;
};

// What an earlier run left, and a file the run would change that has changes of its own.
const untracked = git('ls-files', '--others', '--exclude-standard', '-z').split('\0');
const leftover = leftoverFindings(
  { files: new Set(untracked.filter((f) => f !== '')), read: readText },
  existsSync(lockPath) ? readFileSync(lockPath, 'utf8') : undefined,
);
const edited = [
  ...new Set(
    chosen.flatMap((m) => (m.edit.kind === 'files' ? m.edit.edits : [])).map((e) => e.file),
  ),
];
const dirty =
  edited.length === 0
    ? []
    : git('status', '--porcelain', '-z', '--', ...edited)
        .split('\0')
        .filter((line) => line !== '')
        .map((line) => line.slice(3));
if (leftover.length > 0 || dirty.length > 0) {
  for (const finding of leftover) console.error(finding);
  for (const file of dirty) {
    console.error(
      `${file} has changes that are not committed, and a mutation would change it: commit them first, so a run that is killed outright can be put back from git`,
    );
  }
  process.exit(1);
}

loadEnv();
const scratch = mkdtempSync(join(tmpdir(), 'tinnox-mutations-'));
const started = new Date().toISOString();
const writeLock = (state: Omit<RunLock, 'pid' | 'started'>) =>
  writeFileSync(lockPath, JSON.stringify({ pid: process.pid, started, ...state }, null, 2));

/** The repository's files, as check:controls lists them, for the migrations a function is in. */
const repo = {
  files: new Set(
    readdirSync(join(repoRoot, MIGRATIONS_DIR)).map((name) => `${MIGRATIONS_DIR}${name}`),
  ),
  read: (path: string) => readFileSync(join(repoRoot, path), 'utf8'),
};

/** Puts the working tree back as it was before the mutation; set while one is applied. */
const undo = pendingUndo();
const putBack = undo.putBack;
/** The Vitest run in progress, stopped with the runner. */
let child: ChildProcess | undefined;
// The tests run as an asynchronous child, so the event loop is free and these handlers run at
// once (tsx, which starts this script, kills a child that does not take a signal within
// moments). Each stops the test run, puts the file back, removes what the run wrote and the lock.
const EXIT_CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    child?.kill('SIGTERM');
    try {
      putBack();
    } catch (error) {
      // The lock stays and names the file and the copy of its original, for the next run and
      // check:controls to report (leftoverFindings).
      console.error(
        `\nstopped by ${signal}, but the working tree could not be put back (${error instanceof Error ? error.message : String(error)}): see ${lockPath}`,
      );
      process.exit(EXIT_CODES[signal]);
    }
    rmSync(lockPath, { force: true });
    console.error(`\nstopped by ${signal}: the working tree is as it was before the run`);
    process.exit(EXIT_CODES[signal]);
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
  writeLock({ mutation: mutation.id, wrote: [`${MIGRATIONS_DIR}${name}`, seeder.path] });
  writeFileSync(path, `${sql}\n`);
  writeFileSync(seederPath, seeder.text);
  console.log(`  wrote ${MIGRATIONS_DIR}${name} and ${seeder.path} for this run`);
  return {
    undo: () => {
      rmSync(path, { force: true });
      rmSync(seederPath, { force: true });
      writeLock({});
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
  const copies: { file: string; copy: string }[] = [];
  for (const [path, original] of originals) {
    const copy = join(scratch, `${mutation.id}-${basename(path)}`);
    writeFileSync(copy, original);
    copies.push({ file: relative(repoRoot, path), copy });
    console.log(`  changing ${relative(repoRoot, path)} (original kept at ${copy})`);
  }
  writeLock({ mutation: mutation.id, changed: copies });
  for (const [path, text] of changed) writeFileSync(path, text);
  return {
    undo: () => {
      for (const [path, original] of originals) writeFileSync(path, original);
      writeLock({});
    },
    migration: false,
  };
}

/**
 * Runs files of one project whole: a test may build on the ones before it in its file (a
 * sign-in, then the forced re-sign-in that follows it), so a run of its title alone could fail
 * for want of them. Vitest's JSON report of the run.
 */
async function run(
  project: string,
  files: readonly string[],
  label: string,
): Promise<ReportedFile[]> {
  const output = join(scratch, `${label}-${project}.json`);
  const started = spawn(
    'npx',
    [
      'vitest',
      'run',
      '--project',
      project,
      ...files,
      // One try per test, in CI too (CI_RETRIES in scripts/lib/vitest-projects.ts): a test that
      // passed only on a retry would prove nothing about the safeguard.
      '--retry=0',
      '--reporter=dot',
      '--reporter=json',
      `--outputFile.json=${output}`,
    ],
    { cwd: repoRoot, stdio: 'inherit', env: process.env },
  );
  child = started;
  await new Promise<void>((done, fail) => {
    started.on('error', fail);
    started.on('close', () => done());
  });
  child = undefined;
  if (!existsSync(output)) return [];
  return readReport(JSON.parse(readFileSync(output, 'utf8')));
}

/** Each test file's report without any mutation, run once per file however many name it. */
const baseline = new Map<string, ReportedFile[]>();
async function baselineOf(mutation: Mutation): Promise<ReportedFile[]> {
  const byProject = new Map<string, string[]>();
  for (const test of mutation.tests) {
    const project = projectOf(test.file);
    if (project === undefined || baseline.has(test.file)) continue;
    const files = byProject.get(project) ?? [];
    if (!files.includes(test.file)) byProject.set(project, [...files, test.file]);
  }
  for (const [project, files] of byProject) {
    console.log(`  baseline: ${files.join(', ')} without any mutation`);
    const report = await run(project, files, `baseline-${String(baseline.size)}`);
    for (const file of files) {
      baseline.set(
        file,
        report.filter((f) => f.name === `${repoRoot}/${file}`),
      );
    }
  }
  return [...new Set(mutation.tests.map((t) => t.file))].flatMap((f) => baseline.get(f) ?? []);
}

const passed: Mutation[] = [];
const failed: string[] = [];
// The lock is removed however the run ends but by a kill it cannot catch (holdingLock).
await holdingLock(
  {
    write: () => writeLock({}),
    putBack,
    remove: () => {
      rmSync(lockPath, { force: true });
      rmSync(scratch, { recursive: true, force: true });
    },
  },
  runAll,
);

async function runAll(): Promise<void> {
  for (const mutation of chosen) {
    console.log(`\nmutation ${mutation.id}: ${mutation.change}`);
    const report: ReportedFile[] = [];
    let before: ReportedFile[] = [];
    let migration = false;
    try {
      // A test no project runs stays "not run", which proves nothing (check:controls names it).
      before = await baselineOf(mutation);
      const projects = [...new Set(mutation.tests.flatMap((t) => projectOf(t.file) ?? []))];
      if (outcomes(mutation.tests, before, repoRoot).every((o) => o === 'passed')) {
        const applied = apply(mutation);
        undo.set(applied.undo);
        migration = applied.migration;
        for (const project of projects) {
          const files = [
            ...new Set(
              mutation.tests.filter((t) => projectOf(t.file) === project).map((t) => t.file),
            ),
          ];
          report.push(...(await run(project, files, mutation.id)));
        }
      }
    } catch (error) {
      // A change that no longer applies proves nothing; the others still run.
      console.error(
        `  could not run it: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      putBack();
    }
    // A migration mutation left its schema in the test database: build it again from the real
    // migrations, as the integration suite's global setup does, so nothing of it outlives the run.
    if (migration) await resetTestDatabase();
    const results = verdicts(
      outcomes(mutation.tests, before, repoRoot),
      outcomes(mutation.tests, report, repoRoot),
    );
    mutation.tests.forEach((test, n) => {
      const verdict = results[n] ?? 'not run with the mutation';
      console.log(
        `  ${verdict === 'proved' ? 'passed without it, failed with it, as it must' : `${verdict}: NOT PROVED`}: ${test.file} "${test.title}"`,
      );
    });
    if (results.every((r) => r === 'proved')) passed.push(mutation);
    else {
      failed.push(mutation.id);
      if (mutation.failedOn === '') {
        console.log('  never run before and not proved now: it stays without a failedOn');
      }
    }
  }

  if (record && passed.length > 0) {
    // The author's local day, as the register's other dates are written (check:controls allows
    // the one day it can be ahead of UTC).
    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((n, i) => String(n).padStart(i === 0 ? 4 : 2, '0'))
      .join('-');
    // The digest of each entry as this run read and applied it, with the day it records; the
    // tests' files are read now, and no mutation may edit one (testOnly).
    const runs = passed.map((m) => ({
      id: m.id,
      digest: proofDigest({ ...m, failedOn: today }, readText),
    }));
    const raw = withFailedOn(JSON.parse(readFileSync(recordPath, 'utf8')), runs, today);
    const options = (await prettier.resolveConfig(recordPath)) ?? {};
    writeFileSync(
      recordPath,
      await prettier.format(JSON.stringify(raw, null, 2), { ...options, filepath: recordPath }),
    );
    console.log(`\nrecorded failedOn ${today} for ${passed.map((m) => m.id).join(', ')}`);
  }
}

console.log(
  `\n${String(passed.length)} mutation(s) proved by every test they name${failed.length > 0 ? `; ${String(failed.length)} not: ${failed.join(', ')}` : ''}`,
);
if (failed.length > 0) {
  console.error(
    'a test that passes with its safeguard taken out, or fails without it, does not prove the control it carries: make the test pass without the mutation and fail with it, or change the claim in docs/security/controls.json and the control matrix',
  );
  process.exit(1);
}
