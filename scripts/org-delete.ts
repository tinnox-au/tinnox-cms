// TINNOX's staff tool that deletes a departed customer's data (CMS-195;
// docs/customer-deletion-design.md). It cannot be undone: follow the runbook in infra/aws/README.md.
// Staff run it from a controlled host through infra/aws/provision.sh, never from the API's host or
// container (AGENTS.md section 1, "Hosts"):
//   npm run org-delete -- <mode> --org <id> ...      (npm run org-delete -- --help for the modes)
// Environment (controlled host only): DATABASE_MIGRATOR_URL, and ORG_DELETE_ENVIRONMENT, the name
// provision.sh was started with, which the tool only shows. Exit 0 done, or stopped at a step that
// a person does next; 1 refused, failed or outcome unknown; 2 usage error.
import { createInterface } from 'node:readline/promises';
import { settle } from '@tinnox/db';
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import { loadEnv, requireEnv } from './lib/env.ts';
import { USAGE, UsageError, parseInvocation, type Invocation } from './lib/org-delete-args.ts';
import { RefusedError, reportEnd, runInvocation } from './lib/org-delete.ts';

/** Returns the exit code (no process.exit, so nothing written to a pipe is lost). */
async function main(argv: readonly string[]): Promise<number> {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === 'help')) {
    console.log(USAGE);
    return 0;
  }
  let invocation: Invocation;
  try {
    invocation = parseInvocation(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`${error.message}\n\n${USAGE}`);
    return 2;
  }

  loadEnv();
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  // An input that ends while a question waits would leave it waiting for ever.
  const gone = new AbortController();
  terminal.on('close', () => {
    gone.abort();
  });
  let pool: MigratorPool | undefined;
  try {
    const url = requireEnv('DATABASE_MIGRATOR_URL');
    // One connection, not createPool: the steps run one after another, as the migrator.
    // connectMigrator refuses any other login before the command asks or reads anything.
    pool = await connectMigrator(url, { applicationName: 'tinnox-org-delete' });
    const work = runInvocation(pool, invocation, {
      ask: (question) =>
        terminal.question(question, { signal: gone.signal }).catch(() => {
          throw new RefusedError('the terminal was closed before the question was answered');
        }),
      log: (line) => {
        console.log(line);
      },
      environment: process.env['ORG_DELETE_ENVIRONMENT'] || 'not named',
      databaseHost: new URL(url).hostname,
    });
    return reportEnd(await settle(work), (line) => {
      console.error(line);
    });
  } catch (error) {
    // Before the command ran: a missing setting, or a login that connectMigrator refused.
    console.error(error instanceof Error ? error.message : error);
    return 1;
  } finally {
    terminal.close();
    await pool?.end().catch(() => undefined);
  }
}

process.exitCode = await main(process.argv.slice(2));
