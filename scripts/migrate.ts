// Applies pending migrations from db/migrations as role tinnox_migrator.
//   npm run db:migrate             development database (DATABASE_MIGRATOR_URL)
//   npm run db:migrate -- --test   integration-test database (TEST_DATABASE_MIGRATOR_URL)
//   npm run db:migrate -- --check  applies nothing: says whether a run would be refused before its
//                                  first file (checkMigrations says what that leaves unseen)
// On a deployed server the connection string arrives as a file instead
// (DATABASE_MIGRATOR_URL_FILE, set by infra/deploy/release.sh): a container's environment
// is kept on disk by Docker, a file in memory is not.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkMigrations, runMigrations } from '@tinnox/db/migrate';
import { loadEnv, repoRoot, requireEnv } from './lib/env.ts';

const args = process.argv.slice(2);
// A mistyped --check must not run the migrations.
const unknown = args.find((arg) => arg !== '--test' && arg !== '--check');
if (unknown !== undefined) {
  console.error(`unknown argument ${unknown}: this command takes --check and --test only`);
  process.exit(64);
}

loadEnv();
const useTest = args.includes('--test');
const file = process.env['DATABASE_MIGRATOR_URL_FILE'];
const connectionString =
  !useTest && file !== undefined && file !== ''
    ? readFileSync(file, 'utf8').trim()
    : requireEnv(useTest ? 'TEST_DATABASE_MIGRATOR_URL' : 'DATABASE_MIGRATOR_URL');
const options = {
  connectionString,
  directory: join(repoRoot, 'db', 'migrations'),
  log: (message: string) => console.log(message),
};

async function check(): Promise<void> {
  const { pending, alreadyApplied, schemaProblems } = await checkMigrations(options);
  console.log(
    `Check only, nothing was changed: ${alreadyApplied.length} migrations already applied, ` +
      (pending.length === 0
        ? 'none pending.'
        : `${pending.length} pending: ${pending.join(', ')}.`),
  );
  if (pending.length > 0) {
    console.log('The pending files were not tried: one can still fail when it is applied.');
  }
  if (schemaProblems.length > 0) {
    console.log(
      `WARNING: the schema breaks ${schemaProblems.length} invariant(s) now, so the run fails ` +
        `unless its first pending file repairs them:\n${schemaProblems.map((p) => `  - ${p}`).join('\n')}`,
    );
  }
}

async function run(): Promise<void> {
  const result = await runMigrations(options);
  console.log(
    result.applied.length === 0
      ? `Database is up to date (${result.alreadyApplied.length} migrations already applied).`
      : `Applied ${result.applied.length} migration(s): ${result.applied.join(', ')}`,
  );
}

try {
  await (args.includes('--check') ? check() : run());
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
