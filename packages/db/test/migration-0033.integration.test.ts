/**
 * Migration 0033: a layout's zone may have a name (CMS-172; question 7 of
 * docs/portal-v2/layout-canvas-editor-plan.md). It adds one nullable column, layout_zone.name,
 * with two CHECKs, and changes nothing else.
 *
 * Builds a database at the level before 0033 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), whose level 0011 leaves a layout of two zones. It applies 0033 with the
 * real runner and checks that every layout and zone is as it was, with no name; that the grants,
 * the policies and every other constraint of the table did not change; that the statement of an
 * API from before 0033 still stores a zone; and, as the runtime role, which names are taken and
 * which are refused, and that no other organisation reads one.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrgTx } from '../src/tx.ts';
import { withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { A, B } from './levels/seed-0004.ts';
import { LAYOUT } from './levels/seed-0011.ts';
import { PG, appPool, pgViolation, testOrgId } from './support.ts';

const TARGET = '0033_layout_zone_names.sql';

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let before: TableFacts;
let after: TableFacts;

const orgA = testOrgId(A.org);

function clients(): { level: LevelDatabase; admin: pg.Client; pool: Pool } {
  if (level === undefined || admin === undefined || pool === undefined) {
    throw new Error('beforeAll did not finish');
  }
  return { level, admin, pool };
}

interface TableFacts {
  readonly layouts: Record<string, unknown>[];
  readonly zones: Record<string, unknown>[];
  readonly constraints: Record<string, unknown>[];
  readonly policies: Record<string, unknown>[];
  readonly grants: Record<string, unknown>[];
}

/** The rows of both tables, and what guards layout_zone, read as the administrator. */
async function facts(client: pg.Client): Promise<TableFacts> {
  const rows = async (sql: string) => (await client.query<Record<string, unknown>>(sql)).rows;
  return {
    layouts: await rows('SELECT * FROM layout ORDER BY id'),
    zones: await rows('SELECT * FROM layout_zone ORDER BY layout_id, position'),
    constraints: await rows(
      `SELECT conname AS name, pg_get_constraintdef(oid) AS definition
       FROM pg_constraint WHERE conrelid = 'public.layout_zone'::regclass ORDER BY conname`,
    ),
    policies: await rows("SELECT * FROM pg_policies WHERE tablename = 'layout_zone'"),
    grants: await rows(
      `SELECT grantee::text, privilege_type::text FROM information_schema.table_privileges
       WHERE table_schema = 'public' AND table_name = 'layout_zone' ORDER BY 1, 2`,
    ),
  };
}

const NEW_CHECKS = ['layout_zone_name_length', 'layout_zone_name_trimmed'];

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });
  admin = await level.administrator();
  pool = appPool('names zones as the runtime role after 0033', 2, level.appUrl);
  before = await facts(admin);
  upgrade = await level.upgrade();
  after = await facts(admin);
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

/** A zone at position 3 of 0011's layout, as the runtime role; null when stored, else the violation. */
const store = (name: string | null) =>
  pgViolation(
    withOrg(clients().pool, orgA, async (tx) => {
      await clearZone(tx);
      await tx.query(
        `INSERT INTO layout_zone (layout_id, position, org_id, playlist_id, name, x_bp, y_bp, width_bp, height_bp)
         VALUES ($1, 3, app_org_id(), $2, $3, 0, 0, 1, 1)`,
        [LAYOUT, A.playlist1, name],
      );
    }),
  );

const clearZone = (tx: OrgTx) =>
  tx.query('DELETE FROM layout_zone WHERE layout_id = $1 AND position = 3', [LAYOUT]);

describe('migration 0033 on a database that already holds a layout', () => {
  it('is applied on top of the level before it, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    const again = await clients().level.upgrade();
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toContain(TARGET);
  });

  it('keeps every layout and zone to the value, each zone with no name', () => {
    expect(before.zones.map((zone) => zone.layout_id)).toEqual([LAYOUT, LAYOUT]);
    expect(after.layouts).toEqual(before.layouts);
    expect(after.zones).toEqual(before.zones.map((zone) => ({ ...zone, name: null })));
  });

  it('adds two checks and changes no other constraint, no policy and no grant', () => {
    expect(after.constraints.filter(({ name }) => !NEW_CHECKS.includes(String(name)))).toEqual(
      before.constraints,
    );
    expect(after.constraints).toHaveLength(before.constraints.length + NEW_CHECKS.length);
    expect(before.policies.length).toBeGreaterThan(0);
    expect(after.policies).toEqual(before.policies);
    expect(after.grants).toEqual(before.grants);
    expect(
      after.grants
        .filter(({ grantee }) => grantee === 'tinnox_app')
        .map(({ privilege_type }) => privilege_type),
    ).toEqual(['DELETE', 'INSERT', 'SELECT']);
  });
});

describe('zone names after 0033, as the runtime role', () => {
  it('takes no name, and a name of 1 to 40 characters', async () => {
    for (const name of [null, 'M', 'Menu board', 'é'.repeat(40)]) {
      expect(await store(name), String(name)).toBeNull();
    }
  });

  it('refuses an empty name, a long one and one with a space at either end', async () => {
    for (const [name, constraint] of [
      ['', 'layout_zone_name_length'],
      ['x'.repeat(41), 'layout_zone_name_length'],
      [' Menu', 'layout_zone_name_trimmed'],
      ['Menu ', 'layout_zone_name_trimmed'],
    ] as const) {
      expect(await store(name), JSON.stringify(name)).toEqual({ code: PG.check, constraint });
    }
  });

  it('still stores a zone from an API that does not know the column', async () => {
    const names = await withOrg(clients().pool, orgA, async (tx) => {
      await clearZone(tx);
      const { rows } = await tx.query<{ name: string | null }>(
        `INSERT INTO layout_zone (layout_id, position, org_id, playlist_id, x_bp, y_bp, width_bp, height_bp)
         VALUES ($1, 3, app_org_id(), $2, 0, 0, 1, 1) RETURNING name`,
        [LAYOUT, A.playlist1],
      );
      return rows;
    });
    expect(names).toEqual([{ name: null }]);
  });

  it('shows a name to its own organisation only, and lets nobody update one', async () => {
    expect(await store('Menu board')).toBeNull();
    const read = (org: string) =>
      withOrg(clients().pool, testOrgId(org), async (tx) => {
        const { rows } = await tx.query("SELECT 1 FROM layout_zone WHERE name = 'Menu board'");
        return rows.length;
      });
    expect(await read(A.org)).toBe(1);
    expect(await read(B.org)).toBe(0);
    expect(
      await pgViolation(
        withOrg(clients().pool, orgA, (tx) => tx.query("UPDATE layout_zone SET name = 'Other'")),
      ),
    ).toMatchObject({ code: PG.insufficientPrivilege });
  });
});
