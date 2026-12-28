/**
 * The databases an integration test builds for itself, beside the integration-test database.
 *
 * Several sessions test on one PostgreSQL server at a time, each run on an integration database
 * of its own (TEST_DATABASE_MIGRATOR_URL; never two runs on one). A test's scratch database is
 * named after it, so no run drops another's: beside tinnox_wf51_test, `tinnox_migrate_test` is
 * tinnox_wf51__migrate_test. The double underscore marks a scratch database, which its test
 * drops; what a killed run left, the global set-up of a later run drops
 * (scripts/vitest-integration-setup.ts), so nothing piles up.
 */
import pg from 'pg';
import { loadEnv, requireEnv } from '../../scripts/lib/env.ts';

loadEnv();

const INTEGRATION_DATABASE = /^(tinnox(?:_[a-z0-9]+)*)_test$/;
const SCRATCH_DATABASE = /^(tinnox(?:_[a-z0-9]+)*)__[a-z]+(?:_[a-z]+)*_test$/;
const PURPOSE = /^tinnox_([a-z]+(?:_[a-z]+)*)_test$/;

/** The integration-test database of this run. */
const integrationDatabase = (): string =>
  new URL(requireEnv('TEST_DATABASE_MIGRATOR_URL')).pathname.slice(1);

/**
 * This run's name for the scratch database `name` (tinnox_<purpose>_test): the name to create,
 * use and drop. PostgreSQL would cut a name over 63 bytes, onto another database perhaps.
 */
export function scratchDatabase(name: string, integration = integrationDatabase()): string {
  const purpose = PURPOSE.exec(name)?.[1];
  if (purpose === undefined) {
    throw new Error(`a scratch database is named tinnox_<purpose>_test, not ${name}`);
  }
  const run = INTEGRATION_DATABASE.exec(integration)?.[1];
  if (run === undefined) {
    throw new Error(
      `an integration-test database is named tinnox_test or tinnox_<run>_test, in a-z, 0-9 and single underscores, not ${integration}`,
    );
  }
  const own = `${run}__${purpose}_test`;
  if (own.length > 63) {
    throw new Error(`${own} is over 63 characters: give ${integration} a shorter name`);
  }
  return own;
}

/**
 * The scratch databases among `databases` that no run uses, seen by a run that starts on
 * `integration`: its own, and those whose integration database is gone.
 */
export function leftScratchDatabases(databases: readonly string[], integration: string): string[] {
  return databases.filter((name) => {
    const run = SCRATCH_DATABASE.exec(name)?.[1];
    if (run === undefined) return false;
    return `${run}_test` === integration || !databases.includes(`${run}_test`);
  });
}

/** Drops them; for the start of a run, before its first test. */
export async function dropLeftScratchDatabases(): Promise<void> {
  const url = new URL(requireEnv('TEST_DATABASE_MIGRATOR_URL'));
  url.username = 'postgres';
  url.password = encodeURIComponent(requireEnv('POSTGRES_SUPERUSER_PASSWORD'));
  url.pathname = '/postgres';
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    const { rows } = await client.query<{ datname: string }>('SELECT datname FROM pg_database');
    const names = rows.map((row) => row.datname);
    for (const name of leftScratchDatabases(names, integrationDatabase())) {
      await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    }
  } finally {
    await client.end();
  }
}
