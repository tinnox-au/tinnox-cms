/**
 * Migration 0026: staff-approved licences (CMS-20, CMS-105; docs/licence-phase-1-build-spec.md
 * sections 3.5, 4.1 and 6.2). One tenant table, licence_grant, which 0026 let only TINNOX's staff
 * tool write and the API read, and sec.screens_in_use. This file holds the table's own rules,
 * whatever the code that writes and reads it does.
 *
 * Builds a database at migration 0025 with the seeders of the migrate-forward chain (levels.ts,
 * atLevel): organisations with paired players and pairing sessions in every state. Then it
 * applies 0026 with the real migration runner and checks that nothing that existed changed and
 * no organisation gained a licence, the exact grants, what each role can do, that an
 * organisation reaches only its own licences, and every constraint. What sec.screens_in_use
 * counts, case by case, is in sec.integration.test.ts; here it reads the rows of the levels.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import type { LicencePlan, LicenceReason } from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from 'vitest';
import { poolAsTx, screensInUse } from '../src/index.ts';
import { databaseOn, withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, type LevelDatabase } from './levels.ts';
import { A as A4, B as B4 } from './levels/seed-0004.ts';
import { UPGRADE_A, UPGRADE_B, UPGRADE_C } from './levels/seed-0011.ts';
import { BEFORE_ALERTS_A, BEFORE_ALERTS_B } from './levels/seed-0013.ts';
import {
  PG,
  appPool,
  asDefiner,
  licenceNumber,
  pgCode,
  pgViolation,
  testOrgId,
  WITHOUT_DELETION,
} from './support.ts';

const TARGET = '0026_licence_grant.sql';

// The lists and limits of packages/contracts/src/licence.ts, restated: packages/db takes only
// types from @tinnox/contracts (D19). packages/contracts/src/licence.test.ts pins the same
// values there, the number pattern included. The two lists are held to the contract's types
// (below, at compile time) and the CHECKs to the two lists ('prints the two lists whole').
const LICENCE_PLANS = ['essential', 'professional', 'custom'] as const;
const LICENCE_REASONS = [
  'contract',
  'pilot',
  'demo',
  'hardware_included',
  'staff_exception',
] as const;
expectTypeOf<(typeof LICENCE_PLANS)[number]>().toEqualTypeOf<LicencePlan>();
// 0029 adds 'trial' to the list and 0043 'payment'; their own upgrade tests pin the new lists.
expectTypeOf<(typeof LICENCE_REASONS)[number]>().toEqualTypeOf<
  Exclude<LicenceReason, 'trial' | 'payment'>
>();
const LICENCE_SCREENS_MAX = 10000;
const LICENCE_TERM_MAX_DAYS = 3660;
// The lengths --request-ref and --executed-by take (the staff tool's REFERENCE and STAFF_ID),
// restated: this package does not import the scripts.
const REQUEST_REF_MAX_LENGTH = 64;
const STAFF_ID_MIN_LENGTH = 2;
const STAFF_ID_MAX_LENGTH = 40;

/**
 * What tinnox_app may read of a licence, and what it may not. The upgrade applies every later
 * file too: 0029 grants SELECT (reason), so the live grant has it (migration-0029.integration.test.ts
 * holds that grant), and the staff-only list of B26.5 is without it. The payment phase adds the offer
 * of a paid licence, which tinnox_app may read, and its Stripe invoice, which it may not.
 */
const READABLE = [
  'created_at',
  'ends_at',
  'id',
  'licence_number',
  'offer_id',
  'org_id',
  'plan',
  'reason',
  'screens',
  'starts_at',
] as const;
const STAFF_ONLY = ['created_by', 'request_ref', 'stripe_invoice_id'] as const;

let level: LevelDatabase | undefined;
let migrator: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
/** The rows the new function reads, and the organisations, as they were before the upgrade. */
let before: Record<string, unknown[]>;

interface Org {
  readonly orgId: ReturnType<typeof testOrgId>;
}
const a: Org = { orgId: testOrgId(BEFORE_ALERTS_A.org) };
const b: Org = { orgId: testOrgId(BEFORE_ALERTS_B.org) };

const UNTOUCHED = {
  // The upgrade also applies the later files: 0027 adds wayfinding_enabled, which is left out
  // (migration-0027.integration.test.ts holds it), so the rest of the row compares whole.
  organization: `SELECT to_jsonb(t) - 'wayfinding_enabled' - ${WITHOUT_DELETION} AS row FROM organization t ORDER BY t.id`,
  player_registration: 'SELECT to_jsonb(t) AS row FROM player_registration t ORDER BY t.id',
  pairing_session: 'SELECT to_jsonb(t) AS row FROM pairing_session t ORDER BY t.id',
} as const;

async function untouched(): Promise<Record<string, unknown[]>> {
  const found: Record<string, unknown[]> = {};
  for (const [table, sql] of Object.entries(UNTOUCHED)) found[table] = await asAdministrator(sql);
  return found;
}

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  expect(names.filter((n) => n < TARGET)).toHaveLength(25);
  level = await atLevel('0025', { seed: true });
  before = await untouched();
  migrator = await level.migrator();
  upgrade = await level.upgrade();
  pool = appPool(
    'tries the licence table and the count of 0026 as the runtime role',
    2,
    level.appUrl,
  );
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

async function asAdministrator<R = unknown>(sql: string, values: unknown[] = []): Promise<R[]> {
  if (level === undefined) throw new Error('no level database');
  const admin = await level.administrator();
  try {
    return (await admin.query<Record<string, unknown>>(sql, values)).rows as R[];
  } finally {
    await admin.end();
  }
}

/** One statement as the runtime role inside an organisation, in a transaction of its own. */
function asApp<R extends pg.QueryResultRow = pg.QueryResultRow>(
  org: Org,
  sql: string,
  values: unknown[] = [],
): Promise<{ rows: R[]; rowCount: number | null }> {
  return withOrg(clients().pool, org.orgId, (tx) => tx.query<R>(sql, values));
}

/**
 * One statement as the staff tool sends it: as the migrator (the table's owner) inside an
 * organisation, in a transaction of its own.
 */
async function asStaffIn<R extends pg.QueryResultRow = pg.QueryResultRow>(
  orgId: string,
  sql: string,
  values: unknown[] = [],
): Promise<pg.QueryResult<R>> {
  const { migrator: client } = clients();
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
    const result = await client.query<R>(sql, values);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

const reference = (): string => `TEST-0026/${randomUUID()}`;

interface Licence {
  number?: string | null;
  plan?: string | null;
  screens?: number | null;
  /** SQL for starts_at and ends_at. */
  starts?: string;
  ends?: string;
  reason?: string | null;
  requestRef?: string | null;
  createdBy?: string | null;
  /** The org_id of the row, when it is not the organisation the statement runs in. */
  orgId?: string | null;
}

/** The grant as the staff tool writes it: the database gives the id and created_at. */
function grant(org: Org, l: Licence = {}): Promise<pg.QueryResult<{ id: string }>> {
  return asStaffIn<{ id: string }>(
    org.orgId,
    `INSERT INTO licence_grant
       (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
     VALUES ($1, $2, $3, $4, ${l.starts ?? 'now()'}, ${l.ends ?? "now() + interval '1 year'"},
             $5, $6, $7)
     RETURNING id`,
    [
      l.orgId === undefined ? org.orgId : l.orgId,
      l.number === undefined ? licenceNumber() : l.number,
      l.plan === undefined ? 'professional' : l.plan,
      l.screens === undefined ? 5 : l.screens,
      l.reason === undefined ? 'contract' : l.reason,
      l.requestRef === undefined ? reference() : l.requestRef,
      l.createdBy === undefined ? 'test.staff' : l.createdBy,
    ],
  );
}

async function granted(org: Org, l: Licence = {}): Promise<string> {
  const id = (await grant(org, l)).rows[0]?.id;
  if (id === undefined) throw new Error('the licence was not inserted');
  return id;
}

const violation = (l: Licence, org: Org = a) => pgViolation(grant(org, l));

/** Four random Crockford characters, so each number of a run is new. */
const suffix = (): string => licenceNumber().slice(-4);

/** A request reference of exactly `length` characters, new each time. */
const longReference = (length: number): string => reference().padEnd(length, 'x').slice(0, length);
const refused = (constraint: string, code: string = PG.check) => ({ code, constraint });

describe('migration 0026 on a database that already holds organisations, players and pairings', () => {
  it('is applied on top of 0025, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied).toHaveLength(25);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    expect((await clients().level.upgrade()).applied).toEqual([]);
  });

  it('changes no organisation, player registration or pairing session', async () => {
    expect(before['organization']?.length).toBeGreaterThan(0);
    expect(before['player_registration']?.length).toBeGreaterThan(0);
    expect(before['pairing_session']?.length).toBeGreaterThan(0);
    expect(await untouched()).toEqual(before);
  });

  it('gives no organisation a licence: every one starts in try-out', async () => {
    // Read before any test below writes: vitest runs the tests of a file in order.
    expect(await asAdministrator('SELECT 1 FROM licence_grant')).toEqual([]);
  });

  it('counts the live players, and none of the cancelled and lapsed claims, the levels before it left', async () => {
    const inUse = (org: string) =>
      withOrg(clients().pool, testOrgId(org), (tx) => screensInUse(tx, null));
    // 0004's first organisation has three displays, one with a paired player.
    expect(await inUse(A4.org)).toBe(1);
    expect(await inUse(B4.org)).toBe(0);
    // 0011: two claims that 0012 cancelled; a claim that lapsed uncollected (its status is
    // still 'claimed'); a display with a paired player and its completed session.
    expect(await inUse(UPGRADE_A.org)).toBe(0);
    expect(await inUse(UPGRADE_B.org)).toBe(0);
    expect(await inUse(UPGRADE_C.org)).toBe(1);
    expect(await inUse(BEFORE_ALERTS_A.org)).toBe(0);
    // The display it is asked to leave out is the one with the player.
    expect(
      await withOrg(clients().pool, testOrgId(A4.org), (tx) => screensInUse(tx, A4.published)),
    ).toBe(0);
    expect(
      await withOrg(clients().pool, testOrgId(A4.org), (tx) => screensInUse(tx, A4.republished)),
    ).toBe(1);
  });
});

describe('grants', () => {
  const tablePrivileges = async (grantee: string) => {
    const { rows } = await clients().migrator.query<{ privilege_type: string }>(
      `SELECT privilege_type FROM information_schema.table_privileges
       WHERE table_schema = 'public' AND table_name = 'licence_grant' AND grantee = $1 ORDER BY 1`,
      [grantee],
    );
    return rows.map((r) => r.privilege_type);
  };
  /** Every column privilege on the table, of anyone but its owner, as `grantee PRIVILEGE (column)`. */
  const columnPrivileges = async () => {
    const { rows } = await clients().migrator.query<{ held: string }>(
      `SELECT CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee)::text END
                || ' ' || x.privilege_type || ' (' || a.attname || ')' AS held
       FROM pg_attribute a, aclexplode(a.attacl) x
       WHERE a.attrelid = 'public.licence_grant'::regclass AND NOT a.attisdropped
       ORDER BY 1`,
    );
    return rows.map((r) => r.held);
  };

  it('let tinnox_app read eight columns of a licence, 0029 its reason and the payment phase its offer, and give it nothing else', async () => {
    expect(await tablePrivileges('tinnox_app')).toEqual([]);
    // 0043 gives tinnox_definer the columns that sec.licence_grant_paid reads and writes
    // (migration-0043.integration.test.ts holds them), and no one else any.
    expect(
      (await columnPrivileges()).filter((held) => !held.startsWith('tinnox_definer ')),
    ).toEqual(READABLE.map((c) => `tinnox_app SELECT (${c})`));
  });

  it('give tinnox_definer and PUBLIC nothing on the whole table, and tinnox_definer no change and no deletion', async () => {
    expect(await tablePrivileges('tinnox_definer')).toEqual([]);
    expect(await tablePrivileges('PUBLIC')).toEqual([]);
    // The whole ACL of the table: its owner's own rights and no other entry.
    const { rows } = await clients().migrator.query<{ grantees: string[] }>(
      `SELECT ARRAY(SELECT DISTINCT pg_get_userbyid(x.grantee)::text
                    FROM aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
                    ORDER BY 1) AS grantees
       FROM pg_class c WHERE c.oid = 'public.licence_grant'::regclass`,
    );
    expect(rows[0]?.grantees).toEqual(['tinnox_migrator']);
    for (const statement of [
      'SELECT id FROM licence_grant',
      "UPDATE licence_grant SET ends_at = now() + interval '10 years'",
      'DELETE FROM licence_grant',
    ]) {
      expect(await pgCode(asDefiner(clients().migrator, statement)), statement).toBe(
        PG.insufficientPrivilege,
      );
    }
  });

  it('create sec.screens_in_use as a read-only definer function that tinnox_app alone may call', async () => {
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
       WHERE n.nspname = 'sec' AND p.proname = 'screens_in_use'`,
    );
    expect(rows).toEqual([
      {
        name: 'sec.screens_in_use(uuid)',
        returns: 'integer',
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
});

describe('what the runtime role can do with a licence', () => {
  let id: string;

  beforeAll(async () => {
    id = await granted(a, { plan: 'essential', screens: 12, reason: 'pilot' });
  });

  it('reads the ten columns of its own licences', async () => {
    const { rows } = await asApp<Record<string, unknown>>(
      a,
      `SELECT ${READABLE.join(', ')}, ends_at = starts_at + interval '1 year' AS a_year
       FROM licence_grant WHERE id = $1`,
      [id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id,
      org_id: a.orgId,
      plan: 'essential',
      screens: 12,
      a_year: true,
    });
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual([...READABLE, 'a_year'].sort());
    expect(String(rows[0]?.['licence_number'])).toMatch(/^TNX-/);
  });

  it('[B26.5] cannot read against which request or by whom it was written, in any clause', async () => {
    // 0029 gave tinnox_app the reason, so the list is without it (migration-0029.integration.test.ts
    // holds the grant).
    for (const column of STAFF_ONLY) {
      for (const statement of [
        `SELECT ${column} FROM licence_grant`,
        `SELECT id FROM licence_grant WHERE ${column} = 'x'`,
        `SELECT id FROM licence_grant ORDER BY ${column}`,
        `SELECT count(${column}) FROM licence_grant`,
        `SELECT 1 FROM licence_grant GROUP BY ${column}`,
        `SELECT id FROM licence_grant l WHERE EXISTS (SELECT 1 FROM licence_grant m WHERE m.${column} = l.plan)`,
      ]) {
        expect(await pgCode(asApp(a, statement)), statement).toBe(PG.insufficientPrivilege);
      }
    }
    for (const statement of [
      'SELECT * FROM licence_grant',
      'SELECT l FROM licence_grant l',
      'SELECT to_jsonb(l) FROM licence_grant l',
      'SELECT l.* FROM licence_grant l',
    ]) {
      expect(await pgCode(asApp(a, statement)), statement).toBe(PG.insufficientPrivilege);
    }
  });

  it('[B26.4] cannot write one: no insert, no change of any column, no delete, no row lock', async () => {
    const insert = (columns: string, values: string) =>
      pgCode(asApp(a, `INSERT INTO licence_grant (${columns}) VALUES (${values})`));
    // Not even with the columns it may read alone, nor a row of defaults.
    expect(
      await insert(
        'org_id, licence_number, plan, screens, starts_at, ends_at',
        `app_org_id(), '${licenceNumber()}', 'custom', 10000, now(), now() + interval '10 years'`,
      ),
    ).toBe(PG.insufficientPrivilege);
    expect(
      await insert(
        'org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by',
        `app_org_id(), '${licenceNumber()}', 'custom', 10000, now(), now() + interval '10 years', 'contract', 'X-1', 'api'`,
      ),
    ).toBe(PG.insufficientPrivilege);
    expect(await pgCode(asApp(a, 'INSERT INTO licence_grant DEFAULT VALUES'))).toBe(
      PG.insufficientPrivilege,
    );
    for (const change of [
      "ends_at = now() + interval '10 years'",
      "starts_at = now() - interval '1 year'",
      'screens = 10000',
      "plan = 'custom'",
      `licence_number = '${licenceNumber()}'`,
      "reason = 'contract'",
      "request_ref = 'X-2'",
      "created_by = 'api'",
      'created_at = now()',
      'org_id = org_id',
      'id = gen_random_uuid()',
    ]) {
      expect(
        await pgCode(asApp(a, `UPDATE licence_grant SET ${change} WHERE id = $1`, [id])),
        change,
      ).toBe(PG.insufficientPrivilege);
    }
    for (const statement of [
      'DELETE FROM licence_grant',
      'TRUNCATE licence_grant',
      // A row lock needs UPDATE, so the runtime role cannot hold a licence row either.
      'SELECT id FROM licence_grant FOR UPDATE',
      'SELECT id FROM licence_grant FOR SHARE',
    ]) {
      expect(await pgCode(asApp(a, statement)), statement).toBe(PG.insufficientPrivilege);
    }
    // The licence is as staff wrote it.
    expect(
      await asAdministrator(
        'SELECT plan, screens, reason, created_by FROM licence_grant WHERE id = $1',
        [id],
      ),
    ).toEqual([{ plan: 'essential', screens: 12, reason: 'pilot', created_by: 'test.staff' }]);
  });
});

describe('who writes a licence: the staff tool, as the migrator inside the organisation', () => {
  it('inserts one with the id and the creation time given by the database', async () => {
    const id = await granted(a);
    expect(
      await asAdministrator(
        `SELECT org_id, created_at BETWEEN now() - interval '1 minute' AND now() AS stamped
         FROM licence_grant WHERE id = $1`,
        [id],
      ),
    ).toEqual([{ org_id: a.orgId, stamped: true }]);
  });

  it('ends one, extends one and voids one by its end alone', async () => {
    const id = await granted(a, { starts: "now() - interval '1 day'" });
    const setEnd = (ends: string) =>
      pgViolation(
        asStaffIn(a.orgId, `UPDATE licence_grant SET ends_at = ${ends} WHERE id = $1`, [id]),
      );
    expect(await setEnd('now()')).toBeNull();
    expect(await setEnd("now() + interval '2 years'")).toBeNull();
    // Void: the end is the start, so the licence never counted.
    expect(await setEnd('starts_at')).toBeNull();
    expect(
      await asAdministrator('SELECT ends_at = starts_at AS void FROM licence_grant WHERE id = $1', [
        id,
      ]),
    ).toEqual([{ void: true }]);
    // And the rules of a licence judge an end as they judge a new row.
    expect(await setEnd("starts_at - interval '1 microsecond'")).toEqual(
      refused('licence_grant_period_order'),
    );
    expect(await setEnd("starts_at + interval '3660 days 1 microsecond'")).toEqual(
      refused('licence_grant_term_max'),
    );
  });

  it('writes nothing without an organisation, and nothing into another organisation', async () => {
    const { migrator: owner } = clients();
    // Row-level security is forced: the table's owner reads and writes no row without a context.
    expect((await owner.query('SELECT 1 FROM licence_grant')).rowCount).toBe(0);
    expect(
      await pgCode(
        owner.query(
          `INSERT INTO licence_grant
             (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
           VALUES ($1, $2, 'essential', 1, now(), now() + interval '1 year', 'pilot', $3, 'test.staff')`,
          [a.orgId, licenceNumber(), reference()],
        ),
      ),
    ).toBe(PG.rlsViolation);
    expect((await owner.query("UPDATE licence_grant SET ends_at = 'infinity'")).rowCount).toBe(0);
    // Inside organisation A, a row for organisation B is refused by the policy.
    expect(await pgCode(grant(a, { orgId: b.orgId }))).toBe(PG.rlsViolation);
    const theirs = await granted(b);
    expect(
      (
        await asStaffIn(a.orgId, 'UPDATE licence_grant SET ends_at = starts_at WHERE id = $1', [
          theirs,
        ])
      ).rowCount,
    ).toBe(0);
    expect(
      (await asStaffIn(a.orgId, 'DELETE FROM licence_grant WHERE id = $1', [theirs])).rowCount,
    ).toBe(0);
  });

  it('cannot give a licence to an organisation that does not exist', async () => {
    const nobody = randomUUID();
    expect(
      await pgViolation(
        asStaffIn(
          nobody,
          `INSERT INTO licence_grant
             (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
           VALUES ($1, $2, 'essential', 1, now(), now() + interval '1 year', 'pilot', $3, 'test.staff')`,
          [nobody, licenceNumber(), reference()],
        ),
      ),
    ).toEqual(refused('licence_grant_org_id_fkey', PG.foreignKey));
  });
});

describe('an organisation reaches only its own licences', () => {
  let mine: string;
  let theirs: string;

  beforeAll(async () => {
    mine = await granted(a);
    theirs = await granted(b);
  });

  it('nothing without an organisation, as the runtime role', async () => {
    const noOrg = poolAsTx(databaseOn(clients().pool));
    expect((await noOrg.query('SELECT id FROM licence_grant')).rowCount).toBe(0);
    expect((await noOrg.query('SELECT count(*) FROM licence_grant')).rows).toEqual([
      { count: '0' },
    ]);
  });

  it('reads its own licences and none of the other organisation, also by id', async () => {
    for (const [org, id, other] of [
      [a, mine, theirs],
      [b, theirs, mine],
    ] as const) {
      // No WHERE clause: only the policy decides what comes back.
      const licences = await asApp<{ id: string; org_id: string }>(
        org,
        'SELECT id, org_id FROM licence_grant',
      );
      expect(licences.rows.map((r) => r.id)).toContain(id);
      expect(licences.rows.map((r) => r.id)).not.toContain(other);
      expect(licences.rows.every((r) => r.org_id === org.orgId)).toBe(true);
      expect(
        (await asApp(org, 'SELECT 1 FROM licence_grant WHERE id = $1', [other])).rowCount,
      ).toBe(0);
    }
  });

  it("cannot tell whether a licence number is another organisation's or was never issued", async () => {
    const found = await asAdministrator<{ licence_number: string }>(
      'SELECT licence_number FROM licence_grant WHERE id = $1',
      [theirs],
    );
    const number = found[0]?.licence_number;
    expect(number).toMatch(/^TNX-/);
    const lookup = 'SELECT id FROM licence_grant WHERE licence_number = $1';
    expect((await asApp(a, lookup, [number])).rows).toEqual([]);
    expect((await asApp(a, lookup, [licenceNumber()])).rows).toEqual([]);
    expect((await asApp(b, lookup, [number])).rows).toEqual([{ id: theirs }]);
  });
});

describe('the rules of a licence', () => {
  it('takes a licence number in the shape TNX-XXXX-XXXX of Crockford Base32, and no other', async () => {
    // Every character of the alphabet: digits, and capital letters without I, L, O and U.
    for (const number of [
      `TNX-0123-${suffix()}`,
      `TNX-4567-${suffix()}`,
      `TNX-89AB-${suffix()}`,
      `TNX-CDEF-${suffix()}`,
      `TNX-GHJK-${suffix()}`,
      `TNX-MNPQ-${suffix()}`,
      `TNX-RSTV-${suffix()}`,
      `TNX-WXYZ-${suffix()}`,
    ]) {
      expect(await violation({ number }), number).toBeNull();
    }
    const shape = refused('licence_grant_number_shape');
    for (const number of [
      'tnx-7K3M-9QWZ',
      'TNX-7k3m-9qwz',
      'TNX-7K3M-9QWz',
      'TNX-7K3I-9QWZ',
      'TNX-7K3L-9QWZ',
      'TNX-7K3O-9QWZ',
      'TNX-7K3U-9QWZ',
      'TNX-7K3M9QWZ',
      'TNX-7K3-M9QWZ',
      'TNX-7K3M-9QW',
      'TNX-7K3M-9QWZ-',
      'TNX-7K3M-9QWZ0',
      'TNX_7K3M_9QWZ',
      'TNX 7K3M 9QWZ',
      ' TNX-7K3M-9QWZ',
      'TNX-7K3M-9QWZ\n',
      'TNX-7K3M-9QWZ\nTNX-7K3M-9QWZ',
      '7K3M-9QWZ',
      'TNY-7K3M-9QWZ',
      'TNX-7K3M-9QWÉ',
      `TNX-7K3M-${'9'.repeat(40)}`,
      '',
    ]) {
      expect(await violation({ number }), JSON.stringify(number)).toEqual(shape);
    }
    expect((await violation({ number: null }))?.code).toBe(PG.notNull);
  });

  it('takes the three plans and the five reasons, and no other', async () => {
    for (const plan of LICENCE_PLANS) expect(await violation({ plan }), plan).toBeNull();
    for (const plan of ['enterprise', 'Essential', 'essential ', '']) {
      expect(await violation({ plan }), JSON.stringify(plan)).toEqual(
        refused('licence_grant_plan_known'),
      );
    }
    for (const reason of LICENCE_REASONS) expect(await violation({ reason }), reason).toBeNull();
    for (const reason of ['gift', 'Contract', 'staff_exceptions', '']) {
      expect(await violation({ reason }), JSON.stringify(reason)).toEqual(
        refused('licence_grant_reason_known'),
      );
    }
    expect((await violation({ plan: null }))?.code).toBe(PG.notNull);
    expect((await violation({ reason: null }))?.code).toBe(PG.notNull);
  });

  it('prints the two lists whole: a plan or reason added on one side only is caught', async () => {
    // The upgrade applies 0029 and 0043 too, which add 'trial' and 'payment' to the reason list
    // (their own tests pin it).
    const reasons = [...LICENCE_REASONS, 'trial', 'payment'];
    const list = (column: string, values: readonly string[]) =>
      `CHECK ((${column} = ANY (ARRAY[${values.map((v) => `'${v}'::text`).join(', ')}])))`;
    expect(
      await asAdministrator(
        `SELECT conname AS name, pg_get_constraintdef(oid) AS definition FROM pg_constraint
         WHERE conrelid = 'public.licence_grant'::regclass
           AND conname IN ('licence_grant_plan_known', 'licence_grant_reason_known')
         ORDER BY conname`,
      ),
    ).toEqual([
      { name: 'licence_grant_plan_known', definition: list('plan', LICENCE_PLANS) },
      { name: 'licence_grant_reason_known', definition: list('reason', reasons) },
    ]);
  });

  it(`gives 1 to ${String(LICENCE_SCREENS_MAX)} screens`, async () => {
    const range = refused('licence_grant_screens_range');
    expect(await violation({ screens: 1 })).toBeNull();
    expect(await violation({ screens: LICENCE_SCREENS_MAX })).toBeNull();
    for (const screens of [0, -1, LICENCE_SCREENS_MAX + 1, 2147483647]) {
      expect(await violation({ screens }), String(screens)).toEqual(range);
    }
    expect((await violation({ screens: null }))?.code).toBe(PG.notNull);
  });

  it('ends on or after its start: an end at the start is a void licence, an end before it is refused', async () => {
    const order = refused('licence_grant_period_order');
    expect(await violation({ starts: 'now()', ends: 'now()' })).toBeNull();
    expect(
      await violation({ starts: 'now()', ends: "now() + interval '1 microsecond'" }),
    ).toBeNull();
    for (const ends of ["now() - interval '1 microsecond'", "now() - interval '1 day'"]) {
      expect(await violation({ starts: 'now()', ends }), ends).toEqual(order);
    }
    expect(await violation({ starts: "'infinity'", ends: 'now()' })).toEqual(order);
    expect((await violation({ starts: 'NULL' }))?.code).toBe(PG.notNull);
    expect((await violation({ ends: 'NULL' }))?.code).toBe(PG.notNull);
  });

  it(`lasts at most ${String(LICENCE_TERM_MAX_DAYS)} days`, async () => {
    const term = refused('licence_grant_term_max');
    const days = String(LICENCE_TERM_MAX_DAYS);
    expect(
      await violation({ starts: 'now()', ends: `now() + make_interval(days => ${days})` }),
    ).toBeNull();
    // Ten years from any day fit: they hold two or three leap days.
    expect(
      await violation({ starts: "'2028-02-29 00:00+00'", ends: "'2038-03-01 00:00+00'" }),
    ).toBeNull();
    for (const ends of [
      `now() + make_interval(days => ${days}) + interval '1 microsecond'`,
      `now() + make_interval(days => ${days}, hours => 1)`,
      "now() + interval '11 years'",
      "'infinity'",
    ]) {
      expect(await violation({ starts: 'now()', ends }), ends).toEqual(term);
    }
    expect(await violation({ starts: "'-infinity'", ends: 'now()' })).toEqual(term);
  });

  it('holds the longest term as elapsed time across daylight-saving changes', async () => {
    // Sydney leaves daylight saving on 4 April 2027 and has left it again by 10 April 2037: the
    // same wall-clock time 3660 calendar days later is 3660 days and one hour on.
    const { migrator: client } = clients();
    const from = "'2027-04-03 12:00 Australia/Sydney'";
    await client.query("SET timezone = 'Australia/Sydney'");
    try {
      expect(
        await violation({ starts: from, ends: "'2037-04-10 12:00 Australia/Sydney'" }),
      ).toEqual(refused('licence_grant_term_max'));
      expect(
        await violation({ starts: from, ends: "'2037-04-10 11:00 Australia/Sydney'" }),
      ).toBeNull();
    } finally {
      await client.query('RESET timezone');
    }
  });

  it('holds the request reference and the staff id to the lengths the staff tool takes', async () => {
    const ref = refused('licence_grant_request_ref_length');
    expect(await violation({ requestRef: 'Q' })).toBeNull();
    expect(await violation({ requestRef: longReference(REQUEST_REF_MAX_LENGTH) })).toBeNull();
    expect(await violation({ requestRef: '' })).toEqual(ref);
    expect(await violation({ requestRef: longReference(REQUEST_REF_MAX_LENGTH + 1) })).toEqual(ref);
    expect((await violation({ requestRef: null }))?.code).toBe(PG.notNull);

    const by = refused('licence_grant_created_by_length');
    expect(await violation({ createdBy: 'x'.repeat(STAFF_ID_MIN_LENGTH) })).toBeNull();
    expect(await violation({ createdBy: 'x'.repeat(STAFF_ID_MAX_LENGTH) })).toBeNull();
    expect(await violation({ createdBy: '' })).toEqual(by);
    expect(await violation({ createdBy: 'x'.repeat(STAFF_ID_MIN_LENGTH - 1) })).toEqual(by);
    expect(await violation({ createdBy: 'x'.repeat(STAFF_ID_MAX_LENGTH + 1) })).toEqual(by);
    expect((await violation({ createdBy: null }))?.code).toBe(PG.notNull);
  });

  it('gives a licence number to one licence only, across all organisations', async () => {
    const number = licenceNumber();
    expect(await violation({ number }, a)).toBeNull();
    const taken = refused('licence_grant_number_key', PG.unique);
    // The other organisation cannot see the row, and the key still refuses its number.
    expect(await violation({ number }, b)).toEqual(taken);
    expect(await violation({ number }, a)).toEqual(taken);
  });

  it('takes a request reference once in an organisation, and again in another', async () => {
    const requestRef = reference();
    expect(await violation({ requestRef }, a)).toBeNull();
    expect(await violation({ requestRef }, a)).toEqual(
      refused('licence_grant_org_request_ref_key', PG.unique),
    );
    expect(await violation({ requestRef }, b)).toBeNull();
    // References differ by case: Q-1 and q-1 are two requests.
    expect(await violation({ requestRef: requestRef.toLowerCase() }, a)).toBeNull();
  });

  it('adds licences up: several rows of one organisation may count at once', async () => {
    const period = { starts: "'2030-01-01 00:00+00'", ends: "'2031-01-01 00:00+00'" };
    const first = await granted(b, { ...period, screens: 100 });
    const second = await granted(b, { ...period, screens: 20 });
    expect(
      await asApp(
        b,
        'SELECT sum(screens)::int AS screens FROM licence_grant WHERE id = ANY($1::uuid[])',
        [[first, second]],
      ).then((r) => r.rows),
    ).toEqual([{ screens: 120 }]);
  });
});
