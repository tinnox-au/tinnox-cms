/**
 * Deletes the media files of one deleted customer from the server's disk, or only looks
 * (CMS-195; docs/customer-deletion-design.md section 8). The database side is the staff tool
 * scripts/org-delete.ts; this is its one step on the server, run by a person inside the API's
 * container, or in a one-off container of the same image with the API's settings and volumes:
 *
 *   node src/org-files-delete.ts <organisation id> <case, DEL-…> <look|delete>
 *
 * It takes no path: the folder is the media root, `objects` and the id the database returned. It
 * works only for an organisation whose deletion the database says has started under this case,
 * finished ones included, as after a restore of the disk. The whole folder goes, not the keys of
 * the media rows: an interrupted upload can leave a file no row names (RES-46).
 *
 * It prints one line (filesResultLine of @tinnox/contracts), which the person gives to
 * `org-delete run --files-result`. Exit 0 with the line; 1 refused or failed, nothing said about
 * the folder: running it again is safe.
 */
import { lstat, readdir, realpath, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { filesResultLine } from '@tinnox/contracts';
import {
  assertConnectionRole,
  assertRuntimeRole,
  createDatabase,
  displayAlertOrgs,
  poolAsTx,
  readOrg,
  type Database,
} from '@tinnox/db';
import { isValidObjectKey } from '@tinnox/storage';
import { loadConfig, runtimeEnv, type AppConfig } from './config.ts';
import { WORKER_ALIVE_FILE } from './media/pipeline.ts';

const USAGE = 'Usage: org-files-delete <organisation id> <case, DEL- and digits> <look|delete>';
/** The API's hourly clean-up takes younger entries of the shared folders. */
const OLD_MS = 60 * 60 * 1000;

const missing = (error: unknown): boolean =>
  error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT';

/** The database's time, once it has said that this organisation is being deleted under this case. */
async function allowedAt(db: Database, id: string, requestRef: string): Promise<Date> {
  const orgId = (await displayAlertOrgs(poolAsTx(db))).find((known) => known === id);
  if (orgId === undefined) throw new Error('the database has no organisation with this id');
  const row = await readOrg(
    db,
    orgId,
    async (tx) =>
      (
        await tx.query<{ ref: string | null; processing: boolean; now: Date }>(
          `SELECT deletion_ref AS ref, clock_timestamp() AS now,
                  EXISTS (SELECT 1 FROM media
                          WHERE org_id = app_org_id() AND status = 'processing') AS processing
           FROM organization WHERE id = app_org_id()`,
        )
      ).rows[0],
  );
  if (row === undefined || row.ref === null) {
    throw new Error('the deletion of this organisation has not started');
  }
  if (row.ref !== requestRef) {
    throw new Error('the deletion of this organisation has started under another case');
  }
  if (row.processing) throw new Error('a media item of this organisation is still being checked');
  return row.now;
}

/** `path`, when it is a real directory reached by no link. */
async function realDirectory(path: string): Promise<string> {
  const info = await lstat(path).catch((error: unknown) => {
    if (missing(error)) throw new Error(`${path} is missing: is the volume mounted?`);
    throw error;
  });
  if (!info.isDirectory() || (await realpath(path)) !== path) {
    throw new Error(`${path} is not a directory of its own`);
  }
  return path;
}

/** The names in the customer's folder, all plain files with an object's name; null: no folder. */
async function filesOf(folder: string, orgId: string): Promise<string[] | null> {
  try {
    await lstat(folder);
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
  await realDirectory(folder);
  const entries = await readdir(folder, { withFileTypes: true });
  const odd = entries.filter(
    (entry) => !entry.isFile() || !isValidObjectKey(`${orgId}/${entry.name}`),
  );
  if (odd.length > 0) {
    throw new Error(
      `${String(odd.length)} entries of ${folder} are not media files. Nothing was deleted: look at them first`,
    );
  }
  return entries.map((entry) => entry.name);
}

/** Entries of a shared folder that the hourly clean-up should have taken. */
async function oldEntries(folder: string, now: Date): Promise<number> {
  let old = 0;
  for (const name of await readdir(folder)) {
    if (name === WORKER_ALIVE_FILE) continue;
    try {
      if (now.getTime() - (await lstat(join(folder, name))).mtimeMs > OLD_MS) old += 1;
    } catch (error) {
      // Taken by the clean-up since the listing.
      if (!missing(error)) throw error;
    }
  }
  return old;
}

async function run(config: AppConfig, db: Database, argv: readonly string[]): Promise<string> {
  const [orgId = '', requestRef = '', mode = ''] = argv;
  // Before the folder is looked at, so the line never claims a later look than there was.
  const now = await allowedAt(db, orgId, requestRef);

  // Never created here: a volume that is not mounted is a failure, not an absent folder.
  const root = await realpath(config.mediaRoot);
  const jobs = await realpath(config.mediaJobsDir);
  const objects = await realDirectory(join(root, 'objects'));
  const shared = [
    await realDirectory(join(root, '.tmp')),
    await realDirectory(join(jobs, 'inbox')),
    await realDirectory(join(jobs, 'outbox')),
  ];

  const folder = join(objects, orgId);
  const files = await filesOf(folder, orgId);
  let removed = 0;
  if (files !== null && mode === 'delete') {
    // By name, which never follows a link, and without recursion.
    for (const name of files) {
      await unlink(join(folder, name));
      removed += 1;
    }
    await rmdir(folder);
  }
  let oldSharedEntries = 0;
  for (const each of shared) oldSharedEntries += await oldEntries(each, now);
  return filesResultLine({
    host: new URL(config.databaseUrl).hostname,
    orgId,
    requestRef,
    removed,
    absent: (await filesOf(folder, orgId)) === null,
    oldSharedEntries,
    at: now.toISOString(),
  });
}

async function main(argv: readonly string[]): Promise<number> {
  if (argv.length !== 3 || (argv[2] !== 'look' && argv[2] !== 'delete')) {
    console.error(USAGE);
    return 2;
  }
  let db: Database | undefined;
  try {
    const config = loadConfig(runtimeEnv(process.env));
    assertConnectionRole(config.databaseUrl, 'tinnox_app');
    db = createDatabase({
      connectionString: config.databaseUrl,
      applicationName: 'tinnox-org-files-delete',
      max: 1,
    });
    await assertRuntimeRole(db);
    console.log(await run(config, db, argv));
    return 0;
  } catch (error) {
    // Problem texts name variables and roles only, never a value.
    console.error(`refused: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await db?.end();
  }
}

void main(process.argv.slice(2)).then((code) => process.exit(code));
