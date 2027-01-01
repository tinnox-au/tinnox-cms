// The '@tinnox/db/migrate' entry: what only an offline tool that connects as tinnox_migrator may
// use (the migration runner and the test reset, the development seed, provisioning, and tests).
// It is not part of the runtime entry (./index.ts), and lint refuses it in the API's source
// (AG-1.10; the db entries of eslint.config.js).
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import {
  changeOrg,
  issueAuditStatement,
  issueWritePermit,
  termsOfStatement,
  type AuditStatement,
  type Change,
} from './change.ts';
import { commitMigration, isCommitOutcomeUnknown } from './commit-outcome.ts';
import { registerOwnHandle, type Database } from './database.ts';
import { mintOrgId } from './org-id.ts';
import { classifyDbError, isLockTimeout } from './outcome.ts';
import type { Pool } from './pool.ts';
import {
  SchemaInvariantError,
  assertSchemaInvariants,
  schemaProblemsInTransaction,
} from './schema-invariants.ts';
import type { OrgId, OrgTx } from './tx.ts';

// The definer switch belongs to this entry too: it needs the MigratorPool (D25). So does
// auditedInSql, for the one statement that writes its own audit rows (provisioning's `pending`):
// it is exported here and nowhere else, so the API cannot give it (AG-1.10).
export { asDefiner, auditedInSql, type DefinerTx } from './definer.ts';

/**
 * The id of an organisation that is being created: a fresh one for provisioning's org-create,
 * or the fixed one the development seed gives its synthetic organisations. For those two only
 * (D25): lint refuses the name in every other script (NEW_ORG_ID_FILES in eslint.config.js),
 * and this entry in the API. An organisation that already exists is never named this way: its
 * id comes from a lookup of '@tinnox/db', or from a row asDefiner read.
 */
export function newOrgId(id: string = randomUUID()): OrgId {
  return mintOrgId(id);
}

const MIGRATOR_ROLE = 'tinnox_migrator';

declare const migratorBrand: unique symbol;
/**
 * A pool that connectMigrator has checked: its session acts as tinnox_migrator. The brand
 * stops a mistake at compile time, since tsc refuses the runtime pool or a plain superuser
 * pool where a MigratorPool is wanted. It does not stop a deliberate cast by itself: lint
 * refuses a cast to MigratorPool outside this file (NO_MIGRATOR_POOL_CAST in eslint.config.js),
 * and what that rule cannot see is left to review.
 *
 * It is its own `Database` (adoption plan step 21), so a tool passes it to changePreOrg as the
 * API passes AppContext.db, and the tool keeps the pool itself, which it ends and which asDefiner
 * compares with the pool of its transaction. A runtime pool is not one.
 */
export type MigratorPool = Pool & Database & { readonly [migratorBrand]: true };

/** The pools connectMigrator returned, for what must not run on any other. */
const checked = new WeakSet<Pool>();

/**
 * The one way the offline tools connect as tinnox_migrator: the runner, the test reset, the
 * seed and provisioning all come through here (poteto adoption plan, decision D4). Test
 * helpers that arrange data, and the administrator's psql session for the incident scripts,
 * connect without it. Refuses unless current_user and session_user are both tinnox_migrator:
 * the session then acts with the migrator's rights and under its identity, which the 0013
 * exemptions test. So neither the runtime role nor the superuser (even after SET ROLE
 * tinnox_migrator, whose writes the 0013 exemptions would not cover) can run them. A superuser
 * cannot pass by setting session_authorization at startup either: PostgreSQL 17 keeps
 * session_user as the login (checked on 2026-11-22). The check runs once, at connect, on the
 * pool's one connection, which is kept while idle. If that connection drops, the pool opens
 * another with the same connection string on the next use and does not check it again.
 */
export async function connectMigrator(
  connectionString: string,
  options: { readonly applicationName: string },
): Promise<MigratorPool> {
  const pool = new pg.Pool({
    connectionString,
    application_name: options.applicationName,
    max: 1,
    idleTimeoutMillis: 0,
  });
  // As createPool: a lost idle connection must not crash the tool.
  pool.on('error', () => undefined);
  try {
    const { rows } = await pool.query<{ current_user: string; session_user: string }>(
      'SELECT current_user, session_user',
    );
    const who = rows[0];
    if (who?.current_user !== MIGRATOR_ROLE || who.session_user !== MIGRATOR_ROLE) {
      throw new Error(
        `this tool must log in and act as role ${MIGRATOR_ROLE}, but the connection logs in as ` +
          `${who?.session_user ?? 'unknown'} and acts as ${who?.current_user ?? 'unknown'}; ` +
          `use the ${MIGRATOR_ROLE} connection string without a role setting`,
      );
    }
  } catch (error) {
    await pool.end().catch(() => undefined);
    throw error;
  }
  checked.add(pool);
  registerOwnHandle(pool);
  return pool as MigratorPool;
}

/**
 * The statement of the development seed (scripts/seed.ts): it names no audit action, because the
 * seed writes no audit row, as today (kept as built at step 20). It is the one statement
 * changeOrgAsMigrator grants unaudited('development_seed') to, and it grants nothing else. No
 * table can grant that reason (issueAuditStatement refuses it), so a route, a job or a
 * provisioning command, whose statements come from their tables, never can; and this entry,
 * which the API cannot import (AG-1.10), hands it to the seed alone (only scripts/seed.ts names
 * seedStatement, scripts/lib/legacy-transaction-lint.test.ts).
 */
const SEED_STATEMENT: AuditStatement = issueAuditStatement({
  stated: { actions: [] },
  statedIn: 'the statement of the development seed (seedStatement of @tinnox/db/migrate)',
});

/** The statement the development seed passes to changeOrgAsMigrator (see SEED_STATEMENT). */
export function seedStatement(): AuditStatement {
  return SEED_STATEMENT;
}

/**
 * A change for an organisation by an offline tool, with its audit rows (adoption plan step 20;
 * SCR-34): `changeOrg` of the runtime entry, with the permit this entry issues to the
 * migrator's connection. A tool has no operator whose role could be read again, so what stands
 * behind the change is the connection itself: `pool` is the one `connectMigrator` returned,
 * which only a person on TINNOX's controlled host can open, and lint keeps this entry out of
 * the API (AG-1.10). `orgId` is an organisation the tool is creating (`newOrgId`) or one whose
 * row `asDefiner` read (D25).
 *
 * `statement` is what the tool says the change audits (for provisioning, `provisionStatement`
 * of scripts/lib/provision.ts, the `audits` of the command's row in PROVISION_COMMANDS; for the
 * seed, `seedStatement()`: a tool cannot write a statement in place), and the change is refused before COMMIT when it
 * recorded an action the statement does not name. `fn` returns `{ value, audit }` and writes no
 * audit row itself. A change under the seed's statement (`seedStatement`), and no other, may
 * give `unaudited('development_seed')`.
 */
export async function changeOrgAsMigrator<T>(
  pool: MigratorPool,
  orgId: OrgId,
  statement: AuditStatement,
  fn: (tx: OrgTx) => Promise<Change<T>>,
): Promise<T> {
  // A pool that was cast to the type was never checked: say so before anything is sent.
  if (!checked.has(pool)) {
    throw new Error(
      'changeOrgAsMigrator requires the pool that connectMigrator returned: call connectMigrator(connectionString, { applicationName }) from @tinnox/db/migrate and pass that pool. The API has no migrator connection: an operator route calls changeAsOperator(ctx, request, fn) (apps/api/src/auth/permissions.ts)',
    );
  }
  const permit = issueWritePermit({
    ...termsOfStatement('changeOrgAsMigrator', statement),
    // Step 20 kept as built the seed's synthetic data unaudited, as today, and
    // names it development_seed. Only this permit grants it, and only to the seed's own
    // statement, told by identity: a statement that merely looks like it gets nothing.
    ...(statement === SEED_STATEMENT ? { grants: ['development_seed' as const] } : {}),
    // Nothing to read again: the connection was checked when it was opened.
    recheck: () => Promise.resolve(),
  });
  return changeOrg(pool, orgId, permit, (tx) => fn(tx));
}

export interface MigrationOptions {
  /** Connection string for role tinnox_migrator; connectMigrator refuses any other. */
  readonly connectionString: string;
  /** Directory holding NNNN_name.sql files. */
  readonly directory: string;
  readonly log?: (message: string) => void;
}

export interface MigrationResult {
  readonly applied: readonly string[];
  readonly alreadyApplied: readonly string[];
}

/** A migration file name; the first group is its four-digit number. */
export const MIGRATION_FILE_PATTERN = /^([0-9]{4})_[a-z0-9_]+\.sql$/;
/** Arbitrary constant; serialises concurrent migration runs on one database. */
const ADVISORY_LOCK_KEY = 7_411_660_001;
/**
 * How long a migration statement (or the wait for the advisory lock) may wait for a lock. The
 * runner sends it on its own session, so it holds on a database whatever its role defaults say
 * (AGENTS.md section 4, Locks). infra/postgres/init/01-roles.sh sets the same value as a default
 * for ad-hoc sessions as tinnox_migrator.
 */
export const MIGRATION_LOCK_TIMEOUT = '30s';

/** What checkMigrations found in a database it accepts. */
export interface MigrationCheck {
  /** The files a run would apply, in order. None was tried. */
  readonly pending: readonly string[];
  readonly alreadyApplied: readonly string[];
  /**
   * Invariants the schema breaks now, with files pending (with none pending the check refuses).
   * A run fails on them unless its first pending file repairs them, which only the run can tell.
   */
  readonly schemaProblems: readonly string[];
}

export type MigrationNameProblem =
  | { readonly kind: 'pattern'; readonly name: string }
  | { readonly kind: 'duplicate'; readonly name: string; readonly number: string };

/**
 * Checks migration file names in the order given (the runner passes them sorted): each looks
 * like 0001_description.sql and no number repeats. Shared by the runner, which refuses the
 * first problem before it connects, and by `npm run check:migrations`, which reports them all.
 */
export function validateMigrationNames(names: readonly string[]): MigrationNameProblem[] {
  const problems: MigrationNameProblem[] = [];
  const versions = new Set<string>();
  for (const name of names) {
    const match = MIGRATION_FILE_PATTERN.exec(name);
    if (match === null || match[1] === undefined) {
      problems.push({ kind: 'pattern', name });
      continue;
    }
    if (versions.has(match[1])) problems.push({ kind: 'duplicate', name, number: match[1] });
    versions.add(match[1]);
  }
  return problems;
}

/** The runner's error text for a name problem. */
export function migrationNameMessage(problem: MigrationNameProblem): string {
  return problem.kind === 'pattern'
    ? `migration file name must look like 0001_description.sql: ${problem.name}`
    : `duplicate migration number ${problem.number}`;
}

/**
 * Applies pending SQL migrations in file-name order. Each file runs in its own
 * transaction together with its schema_migrations row, so a failure leaves no
 * partial migration. The directory is checked against the recorded history first:
 * an applied file that is missing or changed, or a new file numbered before an
 * applied one, is an error and nothing is applied.
 *
 * The runner owns the schema invariants (./schema-invariants.ts; plan section 3.3, EAX-12), so
 * no migration pastes a guard for them. It checks them after each file and before that file's
 * COMMIT: a file that leaves the schema outside them is rolled back with its history row, the
 * files before it in the same run stay applied (each passed the check), and the run fails
 * naming every object and what to do. The next run starts at the same file. A run with nothing
 * pending checks once, so a database changed by hand is refused too, with nothing altered.
 * Either way the run ends in the `finally` below, which gives the advisory lock back.
 *
 * A problem that was there before the run refuses the first pending file as well, unless that
 * file repairs it: no file is committed on a schema outside the invariants, as the guards pasted
 * into 0001 to 0014 never let one. So a repair is a migration that is the first one pending, or
 * is made by hand; a repair that sorts after another pending file is never reached.
 */
export async function runMigrations(options: MigrationOptions): Promise<MigrationResult> {
  const { applied, alreadyApplied } = await runOrCheck(options, 'run');
  return { applied, alreadyApplied };
}

/**
 * Everything runMigrations checks before it would apply its first file, and nothing after: the
 * file names, the login, the runner's advisory lock, the recorded history (a missing or changed
 * file, a new one numbered before an applied one) and, with nothing pending, the schema
 * invariants. It refuses with the runner's own error and changes nothing: it is the same code,
 * in a session PostgreSQL holds to read-only transactions. A release asks this while the API
 * still runs (infra/deploy/release.sh, CMS-325).
 *
 * It does not try a pending file. SQL that fails on this database's rows, a lock that is not
 * free in time, a schema the file would leave outside the invariants, a refusal at COMMIT: those
 * show only in the run, with the API stopped.
 */
export async function checkMigrations(options: MigrationOptions): Promise<MigrationCheck> {
  const { pending, alreadyApplied, schemaProblems } = await runOrCheck(options, 'check');
  return { pending, alreadyApplied, schemaProblems };
}

/** The runner. 'check' stops where 'run' would apply the first pending file. */
async function runOrCheck(
  options: MigrationOptions,
  mode: 'run' | 'check',
): Promise<MigrationResult & MigrationCheck> {
  const log = options.log ?? (() => undefined);
  const names = (await readdir(options.directory)).filter((n) => n.endsWith('.sql')).sort();
  const [problem] = validateMigrationNames(names);
  if (problem !== undefined) throw new Error(migrationNameMessage(problem));

  const pool = await connectMigrator(options.connectionString, {
    applicationName: 'tinnox-migrate',
  });
  // One session for the whole run: the advisory lock below is held by it.
  const client = await pool.connect().catch(async (error: unknown) => {
    await pool.end().catch(() => undefined);
    throw error;
  });
  const applied: string[] = [];
  const alreadyApplied: string[] = [];
  let toApply: readonly string[];
  let schemaProblems: readonly string[];
  // A connection whose COMMIT went unanswered is not given back to the pool but destroyed. A
  // connection lost while checked out also emits 'error', which would end the process unheard,
  // as run() of ./tx.ts notes; the statement in flight rejects by itself.
  let lost: Error | undefined;
  const onLost = (error: Error): void => {
    lost = error;
  };
  client.on('error', onLost);
  try {
    // Session level, so it holds for every transaction below; the connection ends with this call.
    if (mode === 'check') await client.query('SET default_transaction_read_only = on');
    // Before the advisory lock, which a lock_timeout also bounds. Session level (is_local false):
    // each migration's BEGIN and ROLLBACK leave it alone.
    await client.query("SELECT set_config('lock_timeout', $1, false)", [MIGRATION_LOCK_TIMEOUT]);
    await client
      .query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY])
      .catch((error: unknown) => {
        // PostgreSQL's own text does not say whose lock it waited for (review finding BEH-2).
        if (!isLockTimeout(classifyDbError(error))) throw error;
        throw new Error(
          `another migration run holds the runner's advisory lock and did not finish within ` +
            `${MIGRATION_LOCK_TIMEOUT}: wait for it to finish and run db:migrate again`,
          { cause: error },
        );
      });
    if (mode === 'run') {
      await client.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        name       text PRIMARY KEY,
        sha256     text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    }
    // A check of a database no run has touched finds no table: nothing is applied there.
    const table = await client.query<{ found: boolean }>(
      "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS found",
    );
    const done =
      table.rows[0]?.found === true
        ? await client.query<{ name: string; sha256: string }>(
            'SELECT name, sha256 FROM public.schema_migrations',
          )
        : { rows: [] };
    const doneByName = new Map(done.rows.map((r) => [r.name, r.sha256]));

    // Check the whole bundle against the recorded history before anything is applied, so a
    // bundle that does not fit this database is refused with the schema exactly as it was.
    for (const name of doneByName.keys()) {
      if (!names.includes(name))
        throw new Error(`database has migration ${name} that is missing from ${options.directory}`);
    }
    const lastApplied = [...doneByName.keys()].sort().at(-1);
    const pending: { name: string; sql: string; digest: string }[] = [];
    for (const name of names) {
      const sql = await readFile(join(options.directory, name), 'utf8');
      const digest = createHash('sha256').update(sql).digest('hex');
      const previous = doneByName.get(name);
      if (previous === undefined) {
        if (lastApplied !== undefined && name < lastApplied) {
          throw new Error(
            `migration ${name} is new but sorts before ${lastApplied}, which is already applied; give it the next number`,
          );
        }
        pending.push({ name, sql, digest });
      } else if (previous !== digest) {
        throw new Error(
          `migration ${name} was changed after it was applied; add a new migration instead`,
        );
      } else {
        alreadyApplied.push(name);
      }
    }

    // What is already wrong before this run touches anything. With files pending this read
    // refuses nothing by itself, because the first of them may be the repair. Only the first:
    // the check after each file refuses every problem, the older ones included. The list lets
    // that failure say which problems the file did not make, and how to get past them.
    await client.query('BEGIN');
    let knownBefore: string[];
    try {
      knownBefore = await schemaProblemsInTransaction(client);
    } finally {
      await client.query('ROLLBACK');
    }

    toApply = pending.map(({ name }) => name);
    schemaProblems = knownBefore;
    for (const { name, sql, digest } of mode === 'run' ? pending : []) {
      log(`applying ${name}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO public.schema_migrations (name, sha256) VALUES ($1, $2)', [
          name,
          digest,
        ]);
        await assertSchemaInvariants(client, knownBefore);
      } catch (error) {
        await client.query('ROLLBACK');
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`migration ${name} failed and was rolled back: ${message}`, {
          cause: error,
        });
      }
      // A refusal at COMMIT is a rollback; any other failure there leaves the outcome unknown,
      // as for the transactions of ./tx.ts (SCX-03, adoption plan step 24). Either ends the
      // transaction, so no ROLLBACK follows.
      await commitMigration(client, name).catch((error: unknown) => {
        if (isCommitOutcomeUnknown(error) && error instanceof Error) lost = error;
        throw error;
      });
      applied.push(name);
    }
    if (pending.length === 0 && knownBefore.length > 0) {
      throw new SchemaInvariantError(
        knownBefore,
        'No migration was pending and this run changed nothing: the database was changed ' +
          'outside the migrations, or these rules are newer than it. Put it right in a new ' +
          'migration, or by hand as the database administrator. An object an extension or the ' +
          'administrator created is removed from this database by the administrator instead ' +
          "(DROP EXTENSION for an extension's object). Then run again.",
      );
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]).catch(() => undefined);
    client.removeListener('error', onLost);
    client.release(lost);
    await pool.end();
  }
  return { applied, alreadyApplied, pending: toApply, schemaProblems };
}

/**
 * TEST DATABASES ONLY. Drops everything the migrator owns in schemas public and
 * sec so migrations can run from scratch. Refuses any database whose name does
 * not end in `_test`.
 */
export async function resetTestDatabase(connectionString: string): Promise<void> {
  const pool = await connectMigrator(connectionString, { applicationName: 'tinnox-test-reset' });
  try {
    const db = await pool.query<{ name: string }>('SELECT current_database() AS name');
    const name = db.rows[0]?.name ?? '';
    if (!name.endsWith('_test')) {
      throw new Error(`refusing to reset database "${name}": only *_test databases may be reset`);
    }
    await pool.query('DROP SCHEMA IF EXISTS sec CASCADE');
    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
  } finally {
    await pool.end();
  }
}
