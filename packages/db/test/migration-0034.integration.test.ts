/**
 * Migration 0034: the grants a closure's two writes need (step 5.2 of docs/wayfinding-plan.md).
 *
 * Builds a database at the level before 0034 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), which leaves a closure in force and a cleared one (seed-0027), shows that
 * the level refuses both writes, applies 0034 with the real runner, and checks that no closure
 * changed, that the grants are exactly the ten, and what the runtime role can write with them
 * and still cannot. The table's checks, guard and policy are migration-0027.integration.test.ts's.
 *
 * The database is this file's own, dropped in `afterAll`.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MigrationResult } from '../src/migrate.ts';
import { withOrg, type Pool } from '../src/testing.ts';
import { atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { BEFORE_ALERTS_A as A, BEFORE_ALERTS_B as B } from './levels/seed-0013.ts';
import { CLOSURES, MAPS } from './levels/seed-0027.ts';
import { PG, appPool, pgCode, pgViolation, testOrgId } from './support.ts';

const TARGET = '0034_wayfinding_closures.sql';
const DATABASE = 'tinnox_closure_grants_test';
const orgA = testOrgId(A.org);
const orgB = testOrgId(B.org);

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let closuresBefore: unknown[];
let addBefore: string;
let clearBefore: string;

const run = (sql: string, values: unknown[] = [], org = orgA) => {
  if (pool === undefined) throw new Error('beforeAll did not finish');
  return withOrg(pool, org, (tx) => tx.query<{ id: string }>(sql, values));
};

const ADD = `INSERT INTO wayfinding_closure
    (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
  VALUES ($1, $2, '{p-1}', '{lift-a}', 'works', now(), now() + interval '1 hour', $3)
  RETURNING id`;
const add = async (): Promise<string> => {
  const { rows } = await run(ADD, [A.org, MAPS.campus.id, A.editor]);
  return rows[0]?.id ?? '';
};
const CLEAR = 'UPDATE wayfinding_closure SET cleared_at = now(), cleared_by = $2 WHERE id = $1';

async function closures(): Promise<unknown[]> {
  if (admin === undefined) throw new Error('beforeAll did not finish');
  const { rows } = await admin.query<{ row: unknown }>(
    'SELECT to_jsonb(c) AS row FROM wayfinding_closure c ORDER BY id',
  );
  return rows;
}

beforeAll(async () => {
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true, database: DATABASE });
  admin = await level.administrator();
  pool = appPool('writes closures as the runtime role around 0034', 2, level.appUrl);
  addBefore = await pgCode(add());
  clearBefore = await pgCode(run(CLEAR, [CLOSURES.inForce, A.editor]));
  closuresBefore = await closures();
  upgrade = await level.upgrade();
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

describe('migration 0034 on a database that already holds closures', () => {
  it('is applied on top of the level before it, which refused both writes', async () => {
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied[0]).toBe(TARGET);
    expect([addBefore, clearBefore]).toEqual([PG.insufficientPrivilege, PG.insufficientPrivilege]);
    expect(closuresBefore).toHaveLength(2);
    expect(await closures()).toEqual(closuresBefore);
  });

  it('grants the runtime role eight columns to add with and the clearing pair, no more', async () => {
    const { rows } = await (admin as pg.Client).query<{ held: string }>(
      `SELECT x.privilege_type || ' ' || a.attname AS held
       FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) x
       WHERE a.attrelid = 'public.wayfinding_closure'::regclass
         AND x.grantee = 'tinnox_app'::regrole ORDER BY 1`,
    );
    expect(rows.map((row) => row.held)).toEqual([
      'INSERT connector_refs',
      'INSERT created_by',
      'INSERT ends_at',
      'INSERT map_id',
      'INSERT org_id',
      'INSERT path_refs',
      'INSERT reason',
      'INSERT starts_at',
      'UPDATE cleared_at',
      'UPDATE cleared_by',
    ]);
  });
});

describe('a closure written by the runtime role', () => {
  it('is added, cleared once, and never again', async () => {
    const id = await add();
    expect((await run(CLEAR, [id, A.owner])).rowCount).toBe(1);
    expect(await pgViolation(run(CLEAR, [id, A.owner]))).toEqual({
      code: PG.restrict,
      constraint: 'wayfinding_closure_guard',
    });
    // The one an earlier level left in force is cleared the same way.
    expect((await run(CLEAR, [CLOSURES.inForce, A.owner])).rowCount).toBe(1);
  });

  it('cannot be born cleared or with an id or a time of its own choosing', async () => {
    for (const [column, value] of [
      ['id', 'gen_random_uuid()'],
      ['created_at', "now() - interval '1 day'"],
      ['cleared_at', 'now()'],
    ] as const) {
      const sql = ADD.replace('created_by)', `created_by, ${column})`).replace(
        '$3)',
        `$3, ${value})`,
      );
      expect(await pgCode(run(sql, [A.org, MAPS.campus.id, A.editor])), column).toBe(
        PG.insufficientPrivilege,
      );
    }
  });

  it('cannot be widened, lengthened, moved, given another maker or deleted', async () => {
    const id = await add();
    for (const change of [
      "path_refs = '{p-9}'",
      "connector_refs = '{}'",
      "reason = 'event'",
      'starts_at = now()',
      "ends_at = now() + interval '1 year'",
      `map_id = '${MAPS.deleted.id}'`,
      `org_id = '${B.org}'`,
      'created_by = created_by',
    ]) {
      expect(
        await pgCode(run(`UPDATE wayfinding_closure SET ${change} WHERE id = $1`, [id])),
        change,
      ).toBe(PG.insufficientPrivilege);
    }
    expect(await pgCode(run('DELETE FROM wayfinding_closure WHERE id = $1', [id]))).toBe(
      PG.insufficientPrivilege,
    );
  });

  it("is never another organisation's, to add or to clear", async () => {
    const id = await add();
    expect((await run(CLEAR, [id, B.owner], orgB)).rowCount).toBe(0);
    // Into A's organisation from B's context: the tenant policy refuses the row.
    expect(await pgCode(run(ADD, [A.org, MAPS.campus.id, A.editor], orgB))).toBe(
      PG.insufficientPrivilege,
    );
    // On A's map in B's own organisation: the key of the map carries the organisation.
    expect(await pgViolation(run(ADD, [B.org, MAPS.campus.id, B.owner], orgB))).toEqual({
      code: PG.foreignKey,
      constraint: 'wayfinding_closure_map_fk',
    });
  });
});
