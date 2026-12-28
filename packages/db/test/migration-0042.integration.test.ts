/**
 * Migration 0042: what a screen's player says of its sound (CMS-242; section 3 of
 * docs/sound-on-screens-design.md). It adds the nullable display_delivery.reported_sound and one
 * CHECK, and changes nothing else.
 *
 * Builds a database at the level before 0042 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), whose levels leave delivery rows of several displays. It applies 0042 with
 * the real runner and checks that every row is as it was, with no sound; that the table was not
 * rewritten; that the grants, the policies, the triggers, the indexes and every other column and
 * constraint did not change; and, as the runtime role, which values are stored and which are refused, that an
 * API from before 0042 can go on writing beside a value it does not know, and that no other
 * organisation reads or changes one.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MigrationResult } from '../src/migrate.ts';
import { withOrg, type Pool } from '../src/testing.ts';
import { atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { B as B4 } from './levels/seed-0004.ts';
import { BEFORE_ALERTS_A } from './levels/seed-0013.ts';
import { PG, appPool, pgViolation, testOrgId } from './support.ts';

const TARGET = '0042_reported_sound.sql';
const CHECK = 'display_delivery_reported_sound_known';
const DISPLAY = BEFORE_ALERTS_A.display;
const orgA = testOrgId(BEFORE_ALERTS_A.org);

type Facts = Record<string, unknown>[];
interface TableFacts {
  readonly rows: Facts;
  readonly file: Facts;
  readonly columns: Facts;
  readonly constraints: Facts;
  readonly indexes: Facts;
  readonly triggers: Facts;
  readonly policies: Facts;
  readonly grants: Facts;
}

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let before: TableFacts;
let after: TableFacts;

/** The rows of the table and what guards it, read as the administrator. */
async function facts(client: pg.Client): Promise<TableFacts> {
  const rows = async (sql: string) => (await client.query<Record<string, unknown>>(sql)).rows;
  return {
    rows: await rows('SELECT * FROM display_delivery ORDER BY display_id'),
    // A rewrite gives the table another file.
    file: await rows("SELECT pg_relation_filenode('public.display_delivery') AS node"),
    columns: await rows(
      `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS required,
              pg_get_expr(d.adbin, d.adrelid) AS initial
       FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.display_delivery'::regclass AND a.attnum > 0 AND NOT a.attisdropped
       ORDER BY a.attnum`,
    ),
    constraints: await rows(
      `SELECT conname AS name, pg_get_constraintdef(oid) AS definition, convalidated
       FROM pg_constraint WHERE conrelid = 'public.display_delivery'::regclass ORDER BY conname`,
    ),
    indexes: await rows(
      `SELECT indexname AS name, indexdef AS definition FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'display_delivery' ORDER BY indexname`,
    ),
    triggers: await rows(
      `SELECT tgname AS name, pg_get_triggerdef(oid) AS definition FROM pg_trigger
       WHERE tgrelid = 'public.display_delivery'::regclass AND NOT tgisinternal ORDER BY tgname`,
    ),
    policies: await rows("SELECT * FROM pg_policies WHERE tablename = 'display_delivery'"),
    grants: await rows(
      `SELECT x.grantee::regrole::text AS grantee, x.privilege_type, NULL AS attname
       FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) x
       WHERE c.oid = 'public.display_delivery'::regclass
       UNION ALL
       SELECT x.grantee::regrole::text, x.privilege_type, a.attname::text
       FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) x
       WHERE a.attrelid = 'public.display_delivery'::regclass
       ORDER BY 1, 2, 3`,
    ),
  };
}

/** Updates the seeded display's delivery row as the runtime role, in the context of `org`. */
const write = (set: string, values: unknown[] = [], org = orgA) => {
  if (pool === undefined) throw new Error('beforeAll did not finish');
  return withOrg(pool, org, (tx) =>
    tx.query(`UPDATE display_delivery SET ${set} WHERE display_id = '${DISPLAY}'`, values),
  );
};

beforeAll(async () => {
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });
  admin = await level.administrator();
  pool = appPool('stores the reported sound as the runtime role after 0042', 2, level.appUrl);
  before = await facts(admin);
  upgrade = await level.upgrade();
  after = await facts(admin);
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

describe('migration 0042 on a database that already holds delivery rows', () => {
  it('is applied on top of the level before it', () => {
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied[0]).toBe(TARGET);
  });

  it('keeps every row to the value, with no sound reported, and does not rewrite the table', () => {
    expect(before.rows.length).toBeGreaterThan(1);
    expect(before.rows.some((row) => row['reported_schema_version'] !== null)).toBe(true);
    expect(after.rows).toEqual(before.rows.map((row) => ({ ...row, reported_sound: null })));
    expect(after.file).toEqual(before.file);
  });

  it('adds one nullable column and one check, and no grant, policy, trigger, index or other constraint', () => {
    expect(before.columns.length).toBeGreaterThan(1);
    expect(after.columns).toEqual([
      ...before.columns,
      { name: 'reported_sound', type: 'text', required: false, initial: null },
    ]);
    expect(after.constraints.filter(({ name }) => name !== CHECK)).toEqual(before.constraints);
    expect(after.constraints).toContainEqual(
      expect.objectContaining({ name: CHECK, convalidated: true }),
    );
    expect(after.indexes).toEqual(before.indexes);
    expect(after.triggers).toEqual(before.triggers);
    expect(before.policies.length).toBeGreaterThan(0);
    expect(after.policies).toEqual(before.policies);
    expect(before.grants.length).toBeGreaterThan(0);
    expect(after.grants).toEqual(before.grants);
  });
});

describe('the reported sound after 0042, as the runtime role', () => {
  it('takes on, muted, blocked and none, and refuses any other word', async () => {
    for (const sound of ['on', 'muted', 'blocked', null]) {
      expect((await write('reported_sound = $1', [sound])).rowCount, String(sound)).toBe(1);
    }
    for (const sound of ['off', 'ON', '', ' on']) {
      expect(await pgViolation(write('reported_sound = $1', [sound])), sound).toEqual({
        code: PG.check,
        constraint: CHECK,
      });
    }
  });

  it('never refuses the report of an API from before 0042 beside a sound stored earlier', async () => {
    await write("reported_schema_version = 4, reported_sound = 'on'");
    // That API names neither the column nor version 4, so the old value stays beside version 3.
    const old = await write(
      "last_seq = 7, player_state = 'idle', last_heartbeat_at = now(), reported_schema_version = 3",
    );
    expect(old.rowCount).toBe(1);
  });

  it('is never another organisation’s to read or change', async () => {
    const runtime = pool;
    if (runtime === undefined) throw new Error('beforeAll did not finish');
    const read = (org: typeof orgA) =>
      withOrg(runtime, org, (tx) =>
        tx.query(`SELECT reported_sound FROM display_delivery WHERE display_id = '${DISPLAY}'`),
      );
    const orgB = testOrgId(B4.org);
    expect((await read(orgA)).rowCount).toBe(1);
    expect((await read(orgB)).rowCount).toBe(0);
    expect((await write("reported_sound = 'muted'", [], orgB)).rowCount).toBe(0);
  });
});
