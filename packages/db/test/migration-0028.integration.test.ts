/**
 * Migration 0028: which screens use a licence (licences, slice S10;
 * docs/licence-parked-screens-design.md section 3.6). One read-only function,
 * sec.displays_in_use, which returns the ids sec.screens_in_use (0026) counts, so the API can
 * work out which screens are parked.
 *
 * Builds a database at migration 0027 with the seeders of the migrate-forward chain (levels.ts,
 * atLevel): organisations with paired players, pairing sessions in every state and licences.
 * Then it applies 0028 with the real migration runner and checks that nothing that existed
 * changed, that the function returns exactly the displays the count counts for every
 * organisation those levels left, its definition and grant, and that it refuses to run without
 * an organisation. The levels leave no claim that is still counted (0012 cancelled every claim
 * that could complete, and seed-0011's lapsed claim is past its minute), so here the function
 * returns live players only. What it returns case by case (claims, lapses, replacements,
 * deletes) is in sec.integration.test.ts, where every count of sec.screens_in_use is checked
 * against it.
 *
 * The database is this file's own, dropped in `afterAll`: neither the shared integration-test
 * database nor the migrate-forward chain's is touched.
 */
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { displaysInUse, screensInUse } from '../src/index.ts';
import { withNoOrgSet, withOrg, withoutOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, type LevelDatabase } from './levels.ts';
import { A as A4, B as B4 } from './levels/seed-0004.ts';
import { UPGRADE_C } from './levels/seed-0011.ts';
import { PG, appPool, testOrgId, WITHOUT_DELETION } from './support.ts';

const TARGET = '0028_displays_in_use.sql';
/** This file's own level database, so a run elsewhere of the migrate-forward chain is not hit. */
const DATABASE = 'tinnox_displays_in_use_test';

let level: LevelDatabase | undefined;
let migrator: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
/** The rows the new function reads, and the organisations and displays, before the upgrade. */
let before: Record<string, unknown[]>;

const UNTOUCHED = {
  organization: `SELECT to_jsonb(t) - ${WITHOUT_DELETION} AS row FROM organization t ORDER BY t.id`,
  // Without the two columns 0039 adds, which this test's upgrade applies too.
  display:
    "SELECT to_jsonb(t) - '{sound_muted,sound_volume}'::text[] AS row FROM display t ORDER BY t.id",
  player_registration: 'SELECT to_jsonb(t) AS row FROM player_registration t ORDER BY t.id',
  pairing_session: 'SELECT to_jsonb(t) AS row FROM pairing_session t ORDER BY t.id',
} as const;

async function asAdministrator<R = unknown>(sql: string, values: unknown[] = []): Promise<R[]> {
  if (level === undefined) throw new Error('no level database');
  const admin = await level.administrator();
  try {
    return (await admin.query<Record<string, unknown>>(sql, values)).rows as R[];
  } finally {
    await admin.end();
  }
}

async function untouched(): Promise<Record<string, unknown[]>> {
  const found: Record<string, unknown[]> = {};
  for (const [table, sql] of Object.entries(UNTOUCHED)) found[table] = await asAdministrator(sql);
  return found;
}

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  expect(names.filter((n) => n < TARGET)).toHaveLength(27);
  level = await atLevel('0027', { seed: true, database: DATABASE });
  before = await untouched();
  migrator = await level.migrator();
  upgrade = await level.upgrade();
  pool = appPool('tries sec.displays_in_use of 0028 as the runtime role', 2, level.appUrl);
});

afterAll(async () => {
  await pool?.end();
  await migrator?.end();
  await level?.drop();
});

function clients(): { level: LevelDatabase; migrator: pg.Client; pool: Pool } {
  if (level === undefined || migrator === undefined || pool === undefined)
    throw new Error('beforeAll did not finish');
  return { level, migrator, pool };
}

/** The ids the function returns for an organisation, sorted. */
const inUseIds = (org: string) =>
  withOrg(clients().pool, testOrgId(org), async (tx) => (await displaysInUse(tx)).sort());

describe('migration 0028 on a database that already holds players, pairings, licences and maps', () => {
  it('is applied on top of 0027, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied).toHaveLength(27);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    expect((await clients().level.upgrade()).applied).toEqual([]);
  });

  it('changes no organisation, display, player registration or pairing session', async () => {
    expect(before['display']?.length).toBeGreaterThan(0);
    expect(before['player_registration']?.length).toBeGreaterThan(0);
    expect(before['pairing_session']?.length).toBeGreaterThan(0);
    expect(await untouched()).toEqual(before);
  });

  it('returns the displays the levels before it left in use, organisation by organisation', async () => {
    // 0004's first organisation: three displays, the published one with a paired player.
    expect(await inUseIds(A4.org)).toEqual([A4.published]);
    expect(await inUseIds(B4.org)).toEqual([]);
    // 0011's third organisation: a display with a paired player and its completed session.
    expect(await inUseIds(UPGRADE_C.org)).toHaveLength(1);
  });

  it('returns, for every organisation, exactly the displays sec.screens_in_use counts', async () => {
    const orgs = await asAdministrator<{ id: string }>('SELECT id FROM organization ORDER BY id');
    expect(orgs.length).toBeGreaterThan(1);
    for (const { id } of orgs) {
      const displays = await asAdministrator<{ id: string }>(
        'SELECT id FROM display WHERE org_id = $1 ORDER BY id',
        [id],
      );
      await withOrg(clients().pool, testOrgId(id), async (tx) => {
        const ids = await displaysInUse(tx);
        expect(new Set(ids).size, id).toBe(ids.length);
        expect(ids.length, id).toBe(await screensInUse(tx, null));
        // Leaving one display out lowers the count exactly when the function returns it.
        for (const display of displays) {
          expect(await screensInUse(tx, display.id), `${id} ${display.id}`).toBe(
            ids.length - (ids.includes(display.id) ? 1 : 0),
          );
        }
      });
    }
  });
});

describe('the function', () => {
  it('is a read-only definer function, returning a set of ids, that tinnox_app alone may call', async () => {
    const { rows } = await clients().migrator.query<Record<string, unknown>>(
      `SELECT p.oid::regprocedure::text AS name, pg_get_function_result(p.oid) AS returns,
              l.lanname::text AS language, p.provolatile::text AS volatility,
              p.prosecdef AS definer, pg_get_userbyid(p.proowner)::text AS owner,
              p.proconfig AS settings,
              ARRAY(SELECT CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee)::text END
                           || CASE WHEN x.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END
                    FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                    WHERE x.grantee <> p.proowner ORDER BY 1) AS executors,
              has_function_privilege('public', p.oid, 'EXECUTE') AS everyone,
              has_function_privilege('tinnox_migrator', p.oid, 'EXECUTE') AS migrator
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       JOIN pg_language l ON l.oid = p.prolang
       WHERE n.nspname = 'sec' AND p.proname = 'displays_in_use'`,
    );
    expect(rows).toEqual([
      {
        name: 'sec.displays_in_use()',
        returns: 'SETOF uuid',
        language: 'plpgsql',
        // s is STABLE: it runs in a read-only transaction and cannot write.
        volatility: 's',
        definer: true,
        owner: 'tinnox_definer',
        settings: ['search_path=pg_catalog, pg_temp'],
        executors: ['tinnox_app'],
        everyone: false,
        migrator: false,
      },
    ]);
  });

  it('refuses to run without an organisation context', async () => {
    await expect(
      withoutOrg(clients().pool, (tx) =>
        withNoOrgSet(tx).query('SELECT * FROM sec.displays_in_use()'),
      ),
    ).rejects.toMatchObject({
      code: PG.insufficientPrivilege,
      message: 'displays_in_use requires an organisation context',
    });
  });
});
