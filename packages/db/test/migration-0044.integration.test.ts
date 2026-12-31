/**
 * Migration 0044: the record of a customer's deletion on its organisation row, and the two
 * exceptions the staff tool org-delete needs (docs/customer-deletion-design.md, section 5): the
 * publications of a started organisation may be deleted in their step, and the start may remove
 * its last active Owner.
 *
 * Builds a database at the level before 0044 with the seeders of the migrate-forward chain, applies
 * 0044 with the real runner and checks that nothing already there changed. Then it judges, on that
 * database, what each rule lets through and what it refuses, for whom.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MigrationResult } from '../src/migrate.ts';
import { withOrg, type Pool } from '../src/testing.ts';
import { atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { PG, appPool, createOrg, pgCode, pgViolation, type TestOrg } from './support.ts';

const TARGET = '0044_organisation_deletion.sql';
const PUBLISHED = ['publication', 'publication_asset', 'publication_map_asset'] as const;
const ADDED = [
  ['deletion_notice_ref', 'text'],
  ['deletion_notice_at', 'timestamp with time zone'],
  ['deletion_notice_lock_at', 'timestamp with time zone'],
  ['deletion_ref', 'text'],
  ['deletion_basis', 'text'],
  ['deletion_started_at', 'timestamp with time zone'],
  ['deletion_files_at', 'timestamp with time zone'],
  ['deletion_done_at', 'timestamp with time zone'],
] as const;

type Facts = Record<string, unknown>[];

let level: LevelDatabase | undefined;
let admin: pg.Client;
let migrator: pg.Client;
let pool: Pool;
let upgrade: MigrationResult;
let previous: string;
let before: Awaited<ReturnType<typeof facts>>;
let after: Awaited<ReturnType<typeof facts>>;

async function facts(client: pg.Client) {
  const rows = async (sql: string): Promise<Facts> => (await client.query(sql)).rows as Facts;
  const tables = await rows(
    "SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('schema_migrations', 'organization') ORDER BY 1",
  );
  const sums: Record<string, unknown> = {};
  for (const { name } of tables) {
    sums[String(name)] = (
      await rows(
        `SELECT count(*)::int AS n, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS sum FROM ${String(name)} t`,
      )
    )[0];
  }
  return {
    organisations: await rows('SELECT * FROM organization ORDER BY id'),
    sums,
    files: await rows(
      "SELECT relname, pg_relation_filenode(oid) AS node FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname <> 'schema_migrations' ORDER BY 1",
    ),
    columns: await rows(
      `SELECT table_name AS "table", column_name AS name, data_type AS type, is_nullable AS nullable, column_default AS initial
       FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`,
    ),
    constraints: await rows(
      `SELECT conrelid::regclass::text AS "table", conname AS name, pg_get_constraintdef(oid) AS definition, convalidated
       FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`,
    ),
    triggers: await rows(
      `SELECT tgrelid::regclass::text AS "table", tgname AS name, tgfoid::regproc::text AS fn, tgenabled::text AS enabled, tgtype::int AS type
       FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2`,
    ),
    functions: await rows(
      `SELECT p.oid::regprocedure::text AS name, md5(pg_get_functiondef(p.oid)) AS body, p.proowner::regrole::text AS owner,
              coalesce(array_to_string(p.proacl, ','), 'default') AS acl
       FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'sec'::regnamespace) ORDER BY 1`,
    ),
    policies: await rows('SELECT * FROM pg_policies ORDER BY tablename, policyname'),
    grants: await rows(
      `SELECT c.relname, x.grantee::regrole::text AS grantee, x.privilege_type, NULL AS attname
       FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) x WHERE c.relnamespace = 'public'::regnamespace
       UNION ALL
       SELECT c.relname, x.grantee::regrole::text, x.privilege_type, a.attname::text
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid CROSS JOIN LATERAL aclexplode(a.attacl) x
       WHERE c.relnamespace = 'public'::regnamespace
       ORDER BY 1, 2, 3, 4`,
    ),
  };
}

beforeAll(async () => {
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });
  admin = await level.administrator();
  before = await facts(admin);
  upgrade = await level.upgrade();
  after = await facts(admin);
  migrator = await level.migrator();
  pool = appPool('tries the deletion rules of 0044 as the runtime role', 2, level.appUrl);
}, 120_000);

afterAll(async () => {
  await pool?.end();
  await migrator?.end();
  await admin?.end();
  await level?.drop();
});

/** Statements in one transaction of `client` in the context of `org`, with these settings. */
async function inTx<T>(
  client: pg.Client,
  org: string,
  settings: { readonly ref?: string; readonly step?: string },
  work: () => Promise<T>,
): Promise<T> {
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('app.org_id', $1, true)", [org]);
    if (settings.ref !== undefined)
      await client.query("SELECT set_config('tinnox.deletion_ref', $1, true)", [settings.ref]);
    if (settings.step !== undefined)
      await client.query("SELECT set_config('tinnox.deletion_step', $1, true)", [settings.step]);
    const result = await work();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

const REF = 'DEL-7';
const START = `UPDATE organization SET deletion_ref = '${REF}', deletion_basis = 'written_request',
  deletion_started_at = transaction_timestamp(), wayfinding_enabled = false, web_pages_enabled = false WHERE id = $1`;
const LEAVE = 'UPDATE membership SET removed_at = transaction_timestamp() WHERE org_id = $1';

const newOrg = (): Promise<TestOrg> => createOrg(migrator, `Org ${randomUUID().slice(0, 8)}`);
const start = (o: TestOrg) =>
  inTx(migrator, o.orgId, { ref: REF, step: 'start' }, async () => {
    await migrator.query(START, [o.orgId]);
    await migrator.query(LEAVE, [o.orgId]);
  });
const set = (o: TestOrg, change: string) =>
  inTx(migrator, o.orgId, {}, () =>
    migrator.query(`UPDATE organization SET ${change} WHERE id = $1`, [o.orgId]),
  );
const filesGone = (o: TestOrg) => set(o, 'deletion_files_at = now()');
const GUARD = { code: PG.restrict, constraint: 'organization_deletion_guard' };
const LAST_OWNER = { code: PG.restrict, constraint: 'membership_last_owner' };

describe('migration 0044 on a database that already holds customers', () => {
  it('is applied on top of the level before it', () => {
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied[0]).toBe(TARGET);
  });

  it('keeps every row of every table, with no deletion recorded, and rewrites none', () => {
    expect(before.organisations.length).toBeGreaterThan(2);
    const none = Object.fromEntries(ADDED.map(([name]) => [name, null]));
    expect(after.organisations).toEqual(before.organisations.map((row) => ({ ...row, ...none })));
    expect(after.sums).toEqual(before.sums);
    expect(after.files).toEqual(before.files);
  });

  it('adds eight nullable columns to organization, their checks, and nothing else to any table', () => {
    const added = (row: Record<string, unknown>) =>
      row['table'] === 'organization' && ADDED.some(([name]) => name === row['name']);
    expect(after.columns.filter((row) => !added(row))).toEqual(before.columns);
    expect(after.columns.filter(added)).toEqual(
      ADDED.map(([name, type]) => ({
        table: 'organization',
        name,
        type,
        nullable: 'YES',
        initial: null,
      })),
    );
    const ours = (row: Record<string, unknown>) =>
      String(row['name']).startsWith('organization_deletion_');
    expect(after.constraints.filter((row) => !ours(row))).toEqual(before.constraints);
    expect(after.constraints.filter(ours).map((row) => row['name'])).toEqual([
      'organization_deletion_basis_known',
      'organization_deletion_closed',
      'organization_deletion_notice',
      'organization_deletion_notice_ref_format',
      'organization_deletion_notice_route',
      'organization_deletion_order',
      'organization_deletion_ref_format',
      'organization_deletion_start',
    ]);
    expect(after.constraints.every((row) => row['convalidated'] === true)).toBe(true);
  });

  it('keeps the name and the events of each trigger, and leaves TRUNCATE and audit_event to reject_change', () => {
    const rest = after.triggers.filter((row) => row['name'] !== 'organization_deletion_guard');
    const replaced = PUBLISHED.map((table) => `${table}_immutable`);
    expect(rest).toEqual(
      before.triggers.map((row) =>
        replaced.includes(String(row['name'])) ? { ...row, fn: 'publication_reject_change' } : row,
      ),
    );
    expect(
      rest.filter((row) => row['fn'] === 'reject_change').map((row) => row['table']),
    ).toContain('audit_event');
  });

  it('adds three functions that nobody but their owner may run, and changes the body of one', () => {
    const names = after.functions
      .map((row) => row['name'])
      .filter((name) => !before.functions.some((row) => row['name'] === name));
    expect(names).toEqual([
      'org_deletion_at(uuid,text)',
      'organization_deletion_guard()',
      'publication_reject_change()',
    ]);
    for (const row of after.functions.filter(({ name }) => names.includes(name))) {
      expect(row['owner']).toBe('tinnox_migrator');
      expect(row['acl']).toBe('tinnox_migrator=X/tinnox_migrator');
    }
    const kept = after.functions.filter(({ name }) => !names.includes(name));
    const changed = kept.filter((row, index) => row['body'] !== before.functions[index]?.['body']);
    expect(changed.map((row) => row['name'])).toEqual(['membership_guard()']);
    expect(kept.map(({ name, owner, acl }) => ({ name, owner, acl }))).toEqual(
      before.functions.map(({ name, owner, acl }) => ({ name, owner, acl })),
    );
  });

  it('changes no policy and no grant', () => {
    expect(before.grants.length).toBeGreaterThan(0);
    expect(after.policies).toEqual(before.policies);
    expect(after.grants).toEqual(before.grants);
  });
});

describe('the record of a deletion', () => {
  const NOTICE =
    "deletion_notice_ref = 'DEL-7', deletion_notice_at = now(), deletion_notice_lock_at = now() - interval '90 days'";

  it('refuses a half-filled, malformed or out-of-order record', async () => {
    const o = await newOrg();
    const refused = async (change: string, constraint: string) =>
      expect(await pgViolation(set(o, change)), change).toEqual({ code: PG.check, constraint });
    await refused("deletion_notice_ref = 'DEL-7'", 'organization_deletion_notice');
    await refused(
      NOTICE.replace("now() - interval '90 days'", "now() + interval '1 second'"),
      'organization_deletion_notice',
    );
    await refused(NOTICE.replace('DEL-7', 'DEL-'), 'organization_deletion_notice_ref_format');
    await refused("deletion_ref = 'DEL-7'", 'organization_deletion_start');
    const begin = (basis: string, ref = 'DEL-7') =>
      `deletion_ref = '${ref}', deletion_basis = '${basis}', deletion_started_at = now()`;
    await refused(begin('written_request', 'del-7'), 'organization_deletion_ref_format');
    await refused(begin('other'), 'organization_deletion_basis_known');
    await refused(begin('notice'), 'organization_deletion_notice_route');
    await refused(
      `${begin('written_request')}, wayfinding_enabled = true`,
      'organization_deletion_closed',
    );
    await refused(
      `${begin('written_request')}, web_pages_enabled = true`,
      'organization_deletion_closed',
    );
    await refused('deletion_files_at = now()', 'organization_deletion_order');
  });

  it('starts on a notice only under the case of that notice', async () => {
    const o = await newOrg();
    await set(o, NOTICE);
    const begin = (ref: string) =>
      set(
        o,
        `deletion_ref = '${ref}', deletion_basis = 'notice', deletion_started_at = now() + interval '1 second'`,
      );
    expect(await pgViolation(begin('DEL-8'))).toEqual({
      code: PG.check,
      constraint: 'organization_deletion_notice_route',
    });
    await begin('DEL-7');
  });

  it('withdraws a notice whole, and never rewrites one', async () => {
    const o = await newOrg();
    await set(o, NOTICE);
    for (const change of [
      "deletion_notice_ref = 'DEL-8'",
      "deletion_notice_at = now() + interval '1 day'",
      "deletion_notice_lock_at = now() - interval '1 year'",
    ]) {
      expect(await pgViolation(set(o, change)), change).toEqual(GUARD);
    }
    await set(
      o,
      'deletion_notice_ref = NULL, deletion_notice_at = NULL, deletion_notice_lock_at = NULL',
    );
    await set(o, NOTICE.replace('DEL-7', 'DEL-8'));
  });

  it('[B31.1] goes only forward once started, one step at a time, and stays as it ended', async () => {
    const o = await newOrg();
    await start(o);
    const refused = async (change: string) =>
      expect(await pgViolation(set(o, change)), change).toEqual(GUARD);
    for (const change of [
      'deletion_ref = NULL, deletion_basis = NULL, deletion_started_at = NULL',
      "deletion_ref = 'DEL-8'",
      "deletion_basis = 'restore'",
      "deletion_started_at = now() + interval '1 day'",
      "name = 'Deleted organisation'",
      'wayfinding_enabled = true',
      'deletion_files_at = now(), deletion_done_at = now()',
      NOTICE,
    ])
      await refused(change);
    await filesGone(o);
    for (const change of [
      'deletion_files_at = NULL',
      "deletion_files_at = now() + interval '1 day'",
      "deletion_done_at = now(), name = 'Another name'",
    ])
      await refused(change);
    await set(o, "deletion_done_at = now(), name = 'Deleted organisation'");
    await refused("name = 'Back again'");
    await refused('deletion_done_at = NULL');
  });

  it('cannot start and take a later step, or change the notice, in one update', async () => {
    const o = await newOrg();
    const begin =
      "deletion_ref = 'DEL-7', deletion_basis = 'written_request', deletion_started_at = now()";
    expect(await pgViolation(set(o, `${begin}, deletion_files_at = now()`))).toEqual(GUARD);
    expect(await pgViolation(set(o, `${begin}, ${NOTICE}`))).toEqual(GUARD);
  });

  it('is not the runtime role’s to write', async () => {
    const o = await newOrg();
    expect(
      await pgCode(withOrg(pool, o.orgId, (tx) => tx.query(START.replace('$1', `'${o.orgId}'`)))),
    ).toBe(PG.insufficientPrivilege);
  });
});

describe('published content', () => {
  const REFUSED = (op: string, table: string) => ({
    code: PG.restrict,
    message: `${op} on table ${table} is not allowed: rows are immutable`,
  });
  const failure = async (work: Promise<unknown>) => {
    try {
      await work;
      return null;
    } catch (error) {
      const { code, message } = error as { code?: string; message?: string };
      return { code, message };
    }
  };
  const remove = (
    o: TestOrg,
    settings: { ref?: string; step?: string },
    context: string = o.orgId,
  ) =>
    inTx(migrator, context, settings, async () => {
      const assets = await migrator.query(
        'DELETE FROM publication_asset WHERE publication_id = $1',
        [o.publicationId],
      );
      return assets.rowCount;
    });

  it('[B31.1] goes in its own step once the files are recorded, and not before, after or beside it', async () => {
    const o = await newOrg();
    const step = { ref: REF, step: 'publications' };
    const no = REFUSED('DELETE', 'publication_asset');
    expect(await failure(remove(o, step)), 'not started').toEqual(no);
    await start(o);
    expect(await failure(remove(o, step)), 'files not recorded').toEqual(no);
    await filesGone(o);
    expect(await failure(remove(o, {})), 'no settings').toEqual(no);
    expect(await failure(remove(o, { ref: REF })), 'no step').toEqual(no);
    expect(await failure(remove(o, { step: 'publications' })), 'no case').toEqual(no);
    expect(await failure(remove(o, { ...step, ref: 'DEL-8' })), 'a wrong case').toEqual(no);
    expect(await failure(remove(o, { ...step, step: 'start' })), 'a wrong step').toEqual(no);
    const other = await newOrg();
    expect(await remove(o, step, other.orgId), 'from another organisation').toBe(0);
    expect(await failure(remove(other, step)), 'of another organisation').toEqual(no);

    await inTx(migrator, o.orgId, step, async () => {
      await migrator.query('UPDATE display_delivery SET desired_publication_id = NULL');
      await migrator.query('DELETE FROM publication_asset');
      expect((await migrator.query('DELETE FROM publication')).rowCount).toBe(1);
      await migrator.query('ROLLBACK');
      await migrator.query('BEGIN');
    });
    await set(o, 'deletion_done_at = now()');
    expect(await failure(remove(o, step)), 'after the end').toEqual(no);
  });

  it('is never changed, and never truncated, on this path either', async () => {
    const o = await newOrg();
    await start(o);
    await filesGone(o);
    const step = { ref: REF, step: 'publications' };
    for (const table of PUBLISHED.slice(0, 2)) {
      expect(
        await failure(
          inTx(migrator, o.orgId, step, () =>
            migrator.query(`UPDATE ${table} SET org_id = org_id`),
          ),
        ),
      ).toEqual(REFUSED('UPDATE', table));
    }
    for (const table of PUBLISHED) {
      expect(
        await failure(
          inTx(migrator, o.orgId, step, () => migrator.query(`TRUNCATE ${table} CASCADE`)),
        ),
        table,
      ).toMatchObject({ code: PG.restrict });
    }
  });

  it('[B31.1] is not the runtime role’s to delete, whatever it sets, and a session that became the migrator gets nothing', async () => {
    const o = await newOrg();
    await start(o);
    await filesGone(o);
    const copied = withOrg(pool, o.orgId, async (tx) => {
      await tx.query("SELECT set_config('tinnox.deletion_ref', $1, true)", [REF]);
      await tx.query("SELECT set_config('tinnox.deletion_step', 'publications', true)");
      await tx.query('DELETE FROM publication_asset');
    });
    expect(await pgCode(copied)).toBe(PG.insufficientPrivilege);
    // The administrator, also as the migrator: the login is not the migrator's.
    const asAdmin = inTx(admin, o.orgId, { ref: REF, step: 'publications' }, async () => {
      await admin.query('SET LOCAL ROLE tinnox_migrator');
      await admin.query('DELETE FROM publication_asset');
    });
    expect(await failure(asAdmin)).toEqual(REFUSED('DELETE', 'publication_asset'));
  });
});

describe('the last active Owner', () => {
  it('[B31.1] leaves in the transaction of the start, and in no other', async () => {
    const o = await newOrg();
    const settings = { ref: REF, step: 'start' };
    const leave = (s: { ref?: string; step?: string }, sql = LEAVE) =>
      inTx(migrator, o.orgId, s, () => migrator.query(sql, [o.orgId]));
    expect(await pgViolation(leave({})), 'an ordinary command').toEqual(LAST_OWNER);
    expect(await pgViolation(leave(settings)), 'no start').toEqual(LAST_OWNER);
    const with_ = (s: { ref?: string; step?: string }, sql: string) =>
      inTx(migrator, o.orgId, s, async () => {
        await migrator.query(START, [o.orgId]);
        await migrator.query(sql, [o.orgId]);
      });
    expect(await pgViolation(with_({ ...settings, ref: 'DEL-8' }, LEAVE)), 'case').toEqual(
      LAST_OWNER,
    );
    expect(await pgViolation(with_({ ref: REF }, LEAVE)), 'no step').toEqual(LAST_OWNER);
    expect(
      await pgViolation(with_(settings, "UPDATE membership SET role = 'viewer' WHERE org_id = $1")),
      'a demotion',
    ).toEqual(LAST_OWNER);
    expect(
      await pgViolation(with_(settings, 'DELETE FROM membership WHERE org_id = $1')),
      'a delete',
    ).toEqual(LAST_OWNER);
    // The start without the Owner's removal, then the removal in a later transaction.
    await inTx(migrator, o.orgId, settings, () => migrator.query(START, [o.orgId]));
    expect(await pgViolation(leave(settings)), 'after the start').toEqual(LAST_OWNER);
  });

  it('stays for the runtime role, with the same refusal, whatever it sets', async () => {
    const o = await newOrg();
    const copied = withOrg(pool, o.orgId, async (tx) => {
      await tx.query("SELECT set_config('tinnox.deletion_ref', $1, true)", [REF]);
      await tx.query("SELECT set_config('tinnox.deletion_step', 'start', true)");
      await tx.query('UPDATE membership SET removed_at = transaction_timestamp()');
    });
    expect(await pgViolation(copied)).toEqual(LAST_OWNER);
  });

  it('of another organisation stays', async () => {
    const o = await newOrg();
    const other = await newOrg();
    const work = inTx(migrator, o.orgId, { ref: REF, step: 'start' }, async () => {
      await migrator.query(START, [o.orgId]);
      await migrator.query("SELECT set_config('app.org_id', $1, true)", [other.orgId]);
      await migrator.query(LEAVE, [other.orgId]);
    });
    expect(await pgViolation(work)).toEqual(LAST_OWNER);
  });
});

describe('the audit trail on this path', () => {
  it('cannot be changed, by the migrator or the runtime role', async () => {
    const o = await newOrg();
    await start(o);
    await filesGone(o);
    const change = 'UPDATE audit_event SET result = result';
    expect(
      await pgCode(
        inTx(migrator, o.orgId, { ref: REF, step: 'publications' }, () => migrator.query(change)),
      ),
    ).toBe(PG.restrict);
    for (const sql of [change, 'DELETE FROM audit_event']) {
      expect(await pgCode(withOrg(pool, o.orgId, (tx) => tx.query(sql)))).toBe(
        PG.insufficientPrivilege,
      );
    }
  });
});
