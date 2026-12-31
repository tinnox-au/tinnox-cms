/**
 * The deletion repeated after a restore (docs/customer-deletion-design.md section 9): the copy may
 * hold a customer that was deleted, with an old licence, no notice and media in processing; it may
 * hold it half deleted or finished; or only the disk was put back. The start time comes from the
 * register, and the ordinary file command removes the files.
 */
import { randomUUID } from 'node:crypto';
import { readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IdpDirectory } from '../../scripts/lib/idp.ts';
import { parseInvocation } from '../../scripts/lib/provision-args.ts';
import { runInvocation } from '../../scripts/lib/provision.ts';
import {
  administrator,
  caseOf,
  DAY,
  deletionRows,
  filesCommand,
  fullOrg,
  lineFrom,
  newDisk,
  orgDelete,
  person,
  putFiles,
  REF,
  runToTheEnd,
  snapshot,
  STAFF,
  type Disk,
  type FullOrg,
} from './org-delete.test-support.ts';
import { fixtureLicenceNumber, migratorUrl } from './support.ts';

let pool: MigratorPool;
let admin: pg.Client;
let other: FullOrg;
const disks: Disk[] = [];

beforeAll(async () => {
  pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-org-delete' });
  admin = await administrator();
  other = await fullOrg(admin, 'Restore: another');
});
afterAll(async () => {
  await admin.end();
  await pool.end();
  for (const { mediaRoot } of disks) await rm(join(mediaRoot, '..'), { recursive: true });
});

async function diskOf(...orgs: readonly FullOrg[]): Promise<Disk> {
  const disk = await newDisk(...orgs);
  disks.push(disk);
  return disk;
}

/** The database's time now: what the register says of the first start of a copy made before. */
const databaseNow = async (): Promise<string> =>
  (
    (await admin.query<{ now: Date }>('SELECT clock_timestamp() AS now')).rows[0]?.now ??
    new Date(0)
  ).toISOString();

const again = (org: FullOrg, startedOn: string): Promise<readonly string[]> =>
  orgDelete(
    pool,
    person(org),
    'start',
    ...caseOf(org),
    '--basis',
    'restore',
    '--started-on',
    startedOn,
    '--approved-by',
    'kim',
  );

const noDirectory: IdpDirectory = { findByUsername: () => Promise.resolve(null) };
const provision = (org: FullOrg, command: string, ref: string, ...more: string[]) =>
  runInvocation(
    pool,
    noDirectory,
    parseInvocation([
      command,
      '--org',
      org.orgId,
      '--org-name',
      org.name,
      '--request-ref',
      ref,
      '--executed-by',
      STAFF,
      ...more,
    ]),
  );

/** A copy from before the customer left: a running licence, an open offer, a file being checked. */
async function oldCopy(name: string): Promise<{ org: FullOrg; licence: string; offer: string }> {
  const org = await fullOrg(admin, name, { lockedDays: null });
  const licence = fixtureLicenceNumber();
  const offer = randomUUID();
  await admin.query(
    `INSERT INTO licence_grant
       (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
     VALUES ($1, $2, 'custom', 5, now() - interval '100 days', now() + interval '100 days',
             'staff_exception', 'Q-old', 'sam.staff')`,
    [org.orgId, licence],
  );
  await admin.query(
    `INSERT INTO licence_offer
       (id, org_id, plan, screens, interval, amount_cents, currency, bank_transfer, request_ref, created_by)
     VALUES ($1, $2, 'custom', 5, 'year', 1000, 'aud', false, 'Q-old', 'sam.staff')`,
    [offer, org.orgId],
  );
  await admin.query(
    `INSERT INTO media (org_id, kind, status, original_name) VALUES ($1, 'image', 'processing', 'x.png')`,
    [org.orgId],
  );
  return { org, licence, offer };
}

describe('a copy from before the start', () => {
  it('is closed again without a notice, once its old licence and offer are ended under the case', async () => {
    const { org, licence, offer } = await oldCopy('Restore: old licence');
    const disk = await diskOf(org, other);
    const upload = join(disk.mediaRoot, '.tmp', randomUUID());
    await writeFile(upload, 'an upload cut off by the restore');
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(upload, twoHoursAgo, twoHoursAgo);
    const beside = await snapshot(admin, other.orgId);
    const startedOn = await databaseNow();

    // What the copy says is refused, and nothing of it changes.
    const before = await snapshot(admin, org.orgId);
    await expect(again(org, startedOn)).rejects.toThrow(/licence/);
    expect(await snapshot(admin, org.orgId)).toEqual(before);

    await provision(org, 'licence-end', REF, '--licence', licence, '--now');
    await expect(again(org, startedOn)).rejects.toThrow(/offer/);
    await provision(org, 'licence-offer-withdraw', REF, '--offer', offer);

    const lines = await again(org, startedOn);
    expect(lines.join('\n')).toContain('media_failed: 1');
    const rows = await deletionRows(admin, org.orgId);
    expect(rows[0]).toMatchObject({
      action: 'org.deletion_started',
      detail: { basis: 'restore', firstStartedAt: startedOn, requestRef: REF },
    });
    const { rows: media } = await admin.query(
      "SELECT DISTINCT status, error_code FROM media WHERE org_id = $1 AND original_name = 'x.png'",
      [org.orgId],
    );
    expect(media).toEqual([{ status: 'failed', error_code: 'inspection_failed' }]);

    await runToTheEnd(admin, pool, org, disk);
    // The old upload is counted and left: only a running API cleans that folder.
    expect(await readdir(join(disk.mediaRoot, '.tmp'))).toHaveLength(1);
    const look = await filesCommand(disk, org, 'look');
    expect(look.line).toMatchObject({ absent: true, oldSharedEntries: 1 });
    expect(await snapshot(admin, other.orgId)).toEqual(beside);
    expect(await readdir(join(disk.mediaRoot, 'objects'))).toEqual([other.orgId]);
  });

  it('[B31.2] is refused when its licence was ended under another case: this may be no copy', async () => {
    const { org, licence, offer } = await oldCopy('Restore: another case');
    const startedOn = await databaseNow();
    await provision(org, 'licence-end', 'DEL-999', '--licence', licence, '--now');
    await provision(org, 'licence-offer-withdraw', REF, '--offer', offer);
    const before = await snapshot(admin, org.orgId);
    await expect(again(org, startedOn)).rejects.toThrow(/may not be the copy/);
    expect(await snapshot(admin, org.orgId)).toEqual(before);
  });

  it('[B31.2] still needs a second person', async () => {
    const org = await fullOrg(admin, 'Restore: one person');
    await expect(
      orgDelete(
        pool,
        person(org),
        'start',
        ...caseOf(org),
        '--basis',
        'restore',
        '--started-on',
        await databaseNow(),
        '--approved-by',
        STAFF,
      ),
    ).rejects.toThrow(/two different people/);
    expect(await deletionRows(admin, org.orgId)).toEqual([]);
  });
});

describe('a copy from after the start', () => {
  it('half deleted, goes on with run, and removes the files the older disk brought back', async () => {
    const org = await fullOrg(admin, 'Restore: half');
    const disk = await diskOf(org);
    await again(org, await databaseNow());
    await orgDelete(
      pool,
      person(org),
      'run',
      ...caseOf(org),
      '--files-result',
      await lineFrom(disk, org),
    );
    // The disk of the night before has the folder again.
    await putFiles(disk, org);
    await runToTheEnd(admin, pool, org, disk);
  });

  it('finished, needs only the file command, also when only the disk was put back', async () => {
    const org = await fullOrg(admin, 'Restore: finished');
    const disk = await diskOf(org);
    await again(org, await databaseNow());
    await runToTheEnd(admin, pool, org, disk);
    const done = await snapshot(admin, org.orgId);

    await putFiles(disk, org);
    const { code, line } = await filesCommand(disk, org);
    expect(code).toBe(0);
    expect(line).toMatchObject({ removed: 2, absent: true });
    expect(await readdir(join(disk.mediaRoot, 'objects'))).toEqual([]);
    // A new start is refused, and run prints the result again without a row.
    await expect(again(org, new Date(Date.now() + DAY).toISOString())).rejects.toThrow();
    expect((await orgDelete(pool, person(org), 'run', ...caseOf(org)))[0]).toMatch(
      /^DATABASE DONE/,
    );
    expect(await snapshot(admin, org.orgId)).toEqual(done);
  });

  it('older than the customer, has no row, so the file command refuses and leaves its files', async () => {
    const org = await fullOrg(admin, 'Restore: gone');
    const disk = await diskOf(org);
    const unknown = { ...org, orgId: randomUUID() };
    const { code, line } = await filesCommand(disk, unknown);
    expect(code).not.toBe(0);
    expect(line).toBeNull();
    expect(await readdir(join(disk.mediaRoot, 'objects', org.orgId))).toHaveLength(2);
  });
});
