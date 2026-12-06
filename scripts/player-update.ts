// TINNOX's staff tool for Linux player updates: releases, channels, and which channel or release
// a display follows (docs/linux-player-update-design.md section 14.2). Only TINNOX staff choose a
// release (DEC-39). They run it from a controlled host, never from the API's host or container
// (AGENTS.md section 1, "Hosts"):
//   npm run player-update -- <command> [options]      (npm run player-update -- --help for the list)
// Environment (controlled host only): DATABASE_MIGRATOR_URL. Exit 0 done, 1 refused or failed,
// 2 usage error.
import { settle } from '@tinnox/db';
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import { loadEnv, requireEnv } from './lib/env.ts';
import {
  USAGE,
  UsageError,
  parseInvocation,
  reportEnd,
  runInvocation,
  type Invocation,
} from './lib/player-update.ts';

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
  let pool: MigratorPool | undefined;
  try {
    // One connection, not createPool: each command is one transaction, as the migrator.
    pool = await connectMigrator(requireEnv('DATABASE_MIGRATOR_URL'), {
      applicationName: 'tinnox-player-update',
    });
    return reportEnd(await settle(runInvocation(pool, invocation)), console);
  } catch (error) {
    // Before any command ran: a missing setting, or a login that connectMigrator refused.
    console.error(error instanceof Error ? error.message : error);
    return 1;
  } finally {
    await pool?.end().catch(() => undefined);
  }
}

process.exitCode = await main(process.argv.slice(2));
