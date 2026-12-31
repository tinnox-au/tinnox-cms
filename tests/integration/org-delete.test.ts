/**
 * The staff tool org-delete against the real schema, as tinnox_migrator, with invented
 * organisations (CMS-195; docs/customer-deletion-design.md section 13, "What the tests must
 * prove"). The refusals and dates are in ./org-delete-refusals.test.ts, crashes and races in
 * ./org-delete-interrupted.test.ts, what is left of a closed customer in ./org-closed.test.ts.
 */
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DELETED, KEPT, NOT_TOUCHED } from '../../scripts/lib/org-delete-tables.ts';
import {
  administrator,
  caseOf,
  countsOf,
  deletionRows,
  fullOrg,
  noticedDaysAgo,
  orgDelete,
  person,
  REF,
  serverLine,
  snapshot,
  STAFF,
  tablesOf,
  type FullOrg,
} from './org-delete.test-support.ts';
import { migratorUrl } from './support.ts';

let pool: MigratorPool;
let admin: pg.Client;

beforeAll(async () => {
  pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-org-delete' });
  admin = await administrator();
});
afterAll(async () => {
  await admin.end();
  await pool.end();
});

describe('deleting one of two organisations with a row in every table', () => {
  let target: FullOrg;
  let other: FullOrg;
  let rowsBefore: Record<string, number>;

  beforeAll(async () => {
    target = await fullOrg(admin, 'Departed');
    other = await fullOrg(admin, 'Staying');
  });

  it('has decided about every table of the database, and each holds a row of both', async () => {
    const decided: string[] = [...DELETED, ...KEPT, ...NOT_TOUCHED];
    expect(await tablesOf(admin)).toEqual(decided.sort());
    for (const org of [target, other]) {
      const counts = countsOf(await snapshot(admin, org.orgId));
      const empty = [...DELETED, ...KEPT].filter((table) => (counts[table] ?? 0) === 0);
      expect(empty, 'fullOrg plants a row in every table that can hold one').toEqual([]);
    }
  });

  it('has decided about every column of the two rows that stay for good', async () => {
    const { rows } = await admin.query<{ columns: string }>(
      `SELECT attrelid::regclass || '.' || attname AS columns FROM pg_attribute
       WHERE attrelid IN ('public.organization'::regclass, 'public.audit_event'::regclass)
         AND attnum > 0 AND NOT attisdropped ORDER BY attrelid::regclass::text, attnum`,
    );
    // A new column is a decision: may it stay on a deleted customer for good (section 7)?
    expect(rows.map(({ columns }) => columns)).toEqual([
      'audit_event.id',
      'audit_event.occurred_at',
      'audit_event.org_id',
      'audit_event.actor_type',
      'audit_event.actor_id',
      'audit_event.action',
      'audit_event.object_type',
      'audit_event.object_id',
      'audit_event.result',
      'audit_event.detail',
      'audit_event.category',
      'organization.id',
      'organization.name',
      'organization.created_at',
      'organization.web_pages_enabled',
      'organization.wayfinding_enabled',
      'organization.deletion_notice_ref',
      'organization.deletion_notice_at',
      'organization.deletion_notice_lock_at',
      'organization.deletion_ref',
      'organization.deletion_basis',
      'organization.deletion_started_at',
      'organization.deletion_files_at',
      'organization.deletion_done_at',
    ]);
  });

  it('[B31.4] leaves the kept rows of the one, and every row of the other as it was', async () => {
    await noticedDaysAgo(admin, target, 91);
    const before = await snapshot(admin, target.orgId);
    const untouched = await snapshot(admin, other.orgId);
    rowsBefore = countsOf(before);

    const started = await orgDelete(
      pool,
      person(target),
      'start',
      ...caseOf(target),
      '--basis',
      'notice',
      '--approved-by',
      'kim',
    );
    expect(started.join('\n')).toMatch(/Environment: invented\nDatabase host: invented-database/);
    expect(started.join('\n')).toMatch(
      /This cannot be undone\.\nDeletion started \S+Z under DEL-195/,
    );

    const first = await orgDelete(pool, person(target), 'run', ...caseOf(target));
    expect(first).toEqual([
      'access: 2 rows deleted',
      `Next, on the server: org-files-delete ${target.orgId} ${REF} delete. Then: run --files-result '<its line>'`,
    ]);

    const second = await orgDelete(
      pool,
      person(target),
      'run',
      ...caseOf(target),
      '--files-result',
      await serverLine(admin, target),
    );
    expect(second.at(-1)).toMatch(/^Next: accounts/);

    const subjects = await orgDelete(pool, person(target), 'accounts', ...caseOf(target));
    expect(subjects).toHaveLength(3);
    expect(subjects).toContain(target.oidcSub);

    const third = await orgDelete(
      pool,
      person(target),
      'run',
      ...caseOf(target),
      '--accounts-handled',
      '2',
    );
    expect(third[0]).toBe('members: 2 rows deleted');
    expect(third.at(-1)).toMatch(/^Next, on the server/);

    const last = await serverLine(admin, target, { oldSharedEntries: 2 });
    const done = await orgDelete(
      pool,
      person(target),
      'run',
      ...caseOf(target),
      '--files-result',
      last,
    );
    expect(done[0]).toBe(`DATABASE DONE for ${target.orgId}. The whole deletion is not finished.`);
    expect(done[1]).toBe(`The media folder was last found absent: ${last.split('at=')[1] ?? ''}`);
    expect(done.join('\n')).toMatch(/2 old entries in the folders all customers share/);

    const after = await snapshot(admin, target.orgId);
    const left = Object.entries(after).filter(([, rows]) => rows.length > 0);
    expect(left.map(([table]) => table)).toEqual([...KEPT].sort());
    // Kept as they were, but for the audit rows of the deletion itself and the closed record.
    expect(after['licence_grant']).toEqual(before['licence_grant']);
    expect(after['licence_offer']).toEqual(before['licence_offer']);
    for (const row of before['audit_event'] ?? []) expect(after['audit_event']).toContain(row);
    const { rows } = await admin.query(
      `SELECT name, web_pages_enabled, wayfinding_enabled, deletion_ref, deletion_basis,
              deletion_done_at IS NOT NULL AS done
       FROM organization WHERE id = $1`,
      [target.orgId],
    );
    expect(rows).toEqual([
      {
        name: 'Deleted organisation',
        web_pages_enabled: false,
        wayfinding_enabled: false,
        deletion_ref: REF,
        deletion_basis: 'notice',
        done: true,
      },
    ]);

    expect(await snapshot(admin, other.orgId)).toEqual(untouched);
  });

  it('left one audit row for each change, with counts and codes only', async () => {
    const rows = await deletionRows(admin, target.orgId);
    const run = { requestRef: REF, executedBy: STAFF };
    expect(rows[0]).toEqual({
      action: 'org.deletion_started',
      detail: {
        ...run,
        approvedBy: 'kim',
        basis: 'notice',
        noDispute: true,
        noLegalHold: true,
        noOpenPayment: true,
      },
    });
    const steps = rows.filter(({ action }) => action === 'org.deletion_step');
    expect(steps.map(({ detail }) => [detail['step'], detail['count']])).toEqual([
      ['features_off', 2],
      ['members_removed', 1],
      ['screens_revoked', 1],
      ['sessions', 1],
      ['pairing_claim_failures', 1],
      ['invites', 1],
      ['licence_contacts', 1],
      ['billing_account', 1],
      ['access', 2],
      ['plays', 5],
      ['screens_and_messages', 8],
      ['publications', 4],
      ['screens', 3],
      ['content', 16],
      ['maps_and_sites', 6],
      ['members', 2],
    ]);
    // The counts of the deletes are the rows that were there, no more and no fewer.
    const updates = ['features_off', 'members_removed', 'screens_revoked'];
    const deleted = steps.filter(({ detail }) => !updates.includes(String(detail['step'])));
    expect(deleted.reduce((sum, { detail }) => sum + Number(detail['count']), 0)).toBe(
      DELETED.reduce((sum, table) => sum + (rowsBefore[table] ?? 0), 0),
    );
    expect(steps.at(-1)?.detail).toEqual({ ...run, step: 'members', count: 2, accounts: 2 });
    expect(rows.map(({ action }) => action).filter((a) => a !== 'org.deletion_step')).toEqual([
      'org.deletion_started',
      'org.deletion_files',
      'org.deleted',
    ]);
    expect(rows.at(-1)?.detail).toMatchObject({ ...run, filesRemoved: 1, oldSharedEntries: 2 });
    expect(JSON.stringify(rows)).not.toContain(target.name);
  });

  it('prints the result again to whoever has the id and the case, and writes nothing', async () => {
    const before = await snapshot(admin, target.orgId);
    const nameless = person({ orgId: target.orgId, name: '' });
    const again = await orgDelete(pool, nameless, 'run', ...caseOf(target));
    expect(again[0]).toBe(`DATABASE DONE for ${target.orgId}. The whole deletion is not finished.`);
    expect(await snapshot(admin, target.orgId)).toEqual(before);
    await expect(
      orgDelete(pool, person(target), 'run', ...caseOf(target, 'DEL-8')),
    ).rejects.toThrow('no organisation has this id and this exact name');
  });
});
