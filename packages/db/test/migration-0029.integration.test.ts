/**
 * Migration 0029: licence trials (licence trials, slice T2; docs/licence-trials-design.md
 * sections 3.1 to 3.5, 4.1 and 5). A trial is a licence_grant row with the reason 'trial': the
 * reason list gains it, a trial gives at most 5 screens and lasts at most 32 days, an
 * organisation has at most one trial that is not void, and tinnox_app reads the reason.
 *
 * Builds a database at migration 0028 with the seeders of the migrate-forward chain (levels.ts,
 * atLevel), which leaves the four licences of seed-0026, and adds two more as the staff tool
 * writes them, so licences of all five earlier reasons exist, the widest the table took among
 * them. Then it applies 0029 with the real migration runner and checks that no licence and no
 * organisation changed, the new constraints and the index as the catalogue holds them and as
 * they judge rows, and what the runtime role can and cannot do with the reason.
 *
 * The database is this file's own, dropped in `afterAll`: neither the shared integration-test
 * database nor the migrate-forward chain's is touched.
 */
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import type { LicenceReason } from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from 'vitest';
import { withOrg, type Pool } from '../src/testing.ts';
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

const TARGET = '0029_licence_trials.sql';
/** This file's own level database, so a run elsewhere of the migrate-forward chain is not hit. */
const DATABASE = 'tinnox_licence_trials_test';

// The list and the limit of packages/contracts/src/licence.ts, restated: packages/db takes only
// types from @tinnox/contracts (D19). The list is held to the contract's type (below, at compile
// time) and the CHECK to the list ('holds the reason list whole').
const EARLIER_REASONS = [
  'contract',
  'pilot',
  'demo',
  'hardware_included',
  'staff_exception',
] as const;
const LICENCE_REASONS = [...EARLIER_REASONS, 'trial'] as const;
// 0043 adds 'payment' to the list; migration-0043.integration.test.ts pins the new list.
expectTypeOf<(typeof LICENCE_REASONS)[number]>().toEqualTypeOf<Exclude<LicenceReason, 'payment'>>();
const LICENCE_TRIAL_SCREENS_MAX = 5;
/** 32 days of 24 hours, as an interval no time zone setting changes. */
const TRIAL_TERM_MAX = "interval '768 hours'";

/**
 * What tinnox_app may read of a licence after 0029, and what it still may not. The upgrade applies
 * the payment phase too: the offer of a paid licence is in the first list, its Stripe invoice in the
 * second.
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
/** Every licence and every organisation, as they were before the upgrade. */
let before: Record<string, unknown[]>;

interface Org {
  readonly orgId: ReturnType<typeof testOrgId>;
}
// Each group of tests below has organisations of its own: an organisation takes one trial.
const reasonsOrg: Org = { orgId: testOrgId(UPGRADE_B.org) };
const screensOrg: Org = { orgId: testOrgId(UPGRADE_C.org) };
const termOrg: Org = { orgId: testOrgId(BEFORE_ALERTS_B.org) };
const a: Org = { orgId: testOrgId(BEFORE_ALERTS_A.org) };
const b: Org = { orgId: testOrgId(B4.org) };

const UNTOUCHED = {
  // The upgrade also applies the later files: 0043 adds two columns, which are left out
  // (migration-0043.integration.test.ts holds them), so the rest of the row compares whole.
  licence_grant:
    "SELECT to_jsonb(t) - 'offer_id' - 'stripe_invoice_id' AS row FROM licence_grant t ORDER BY t.id",
  organization: `SELECT to_jsonb(t) - ${WITHOUT_DELETION} AS row FROM organization t ORDER BY t.id`,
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

function clients(): { level: LevelDatabase; migrator: pg.Client; pool: Pool } {
  if (level === undefined || migrator === undefined || pool === undefined)
    throw new Error('beforeAll did not finish');
  return { level, migrator, pool };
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
  client: pg.Client,
  orgId: string,
  sql: string,
  values: unknown[] = [],
): Promise<pg.QueryResult<R>> {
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

interface Licence {
  reason?: string;
  screens?: number;
  /** SQL for starts_at and ends_at. */
  starts?: string;
  ends?: string;
}

/** The grant as the staff tool writes it; a year unless `ends` says otherwise. */
async function grant(client: pg.Client, org: Org, l: Licence = {}): Promise<string> {
  const { rows } = await asStaffIn<{ id: string }>(
    client,
    org.orgId,
    `INSERT INTO licence_grant
       (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
     VALUES ($1, $2, 'professional', $3, ${l.starts ?? 'now()'},
             ${l.ends ?? "now() + interval '1 year'"}, $4, $5, 'test.staff')
     RETURNING id`,
    [
      org.orgId,
      licenceNumber(),
      l.screens ?? 3,
      l.reason ?? 'contract',
      `TEST-0029/${randomUUID()}`,
    ],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('the licence was not inserted');
  return id;
}

const granted = (org: Org, l: Licence = {}) => grant(clients().migrator, org, l);
/** A trial of a week from now, unless `l` says otherwise. */
const trial = (org: Org, l: Licence = {}) =>
  granted(org, { reason: 'trial', ends: "now() + interval '168 hours'", ...l });
const refused = (constraint: string, code: string = PG.check) => ({ code, constraint });

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  expect(names.filter((n) => n < TARGET)).toHaveLength(28);
  level = await atLevel('0028', { seed: true, database: DATABASE });
  migrator = await level.migrator();
  // seed-0026 left a contract, a pilot, a void staff exception and a demo. These two complete
  // the five reasons, with what the new checks must not judge in a licence that is no trial:
  // far more than 5 screens, and far longer than 32 days (0026's widest: 3660 days).
  await grant(migrator, { orgId: testOrgId(A4.org) }, { reason: 'hardware_included', screens: 6 });
  await grant(
    migrator,
    { orgId: testOrgId(UPGRADE_A.org) },
    { reason: 'contract', screens: 10000, ends: "now() + interval '87840 hours'" },
  );
  before = await untouched();
  upgrade = await level.upgrade();
  pool = appPool('reads the licence reason of 0029 as the runtime role', 2, level.appUrl);
});

afterAll(async () => {
  await pool?.end();
  await migrator?.end();
  await level?.drop();
});

describe('migration 0029 on a database that already holds licences of every earlier reason', () => {
  it('is applied on top of 0028, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied).toHaveLength(28);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    expect((await clients().level.upgrade()).applied).toEqual([]);
  });

  it('changes no licence and no organisation', async () => {
    // Read before any test below writes: vitest runs the tests of a file in order.
    expect(before['licence_grant']).toHaveLength(6);
    expect(before['organization']?.length).toBeGreaterThan(1);
    expect(await untouched()).toEqual(before);
    const reasons = await asAdministrator<{ reason: string }>(
      'SELECT DISTINCT reason FROM licence_grant ORDER BY 1',
    );
    expect(reasons.map((r) => r.reason)).toEqual([...EARLIER_REASONS].sort());
  });
});

describe('the constraints and the index, as the catalogue holds them', () => {
  const checks = async () => {
    const { rows } = await clients().migrator.query<{
      name: string;
      definition: string;
      validated: boolean;
    }>(
      `SELECT conname::text AS name, pg_get_constraintdef(oid) AS definition,
              convalidated AS validated
       FROM pg_constraint
       WHERE conrelid = 'public.licence_grant'::regclass AND contype = 'c' ORDER BY 1`,
    );
    return new Map(rows.map((r) => [r.name, r]));
  };

  it('holds the reason list whole: the five earlier reasons and trial, and the payment of 0043', async () => {
    const reasons = [...LICENCE_REASONS, 'payment'];
    expect((await checks()).get('licence_grant_reason_known')).toEqual({
      name: 'licence_grant_reason_known',
      definition: `CHECK ((reason = ANY (ARRAY[${reasons.map((r) => `'${r}'::text`).join(', ')}])))`,
      validated: true,
    });
  });

  it('[B26.7] holds the two limits of a trial, validated against the rows that existed', async () => {
    const found = await checks();
    expect(found.get('licence_grant_trial_screens')).toEqual({
      name: 'licence_grant_trial_screens',
      definition: `CHECK (((reason <> 'trial'::text) OR (screens <= ${LICENCE_TRIAL_SCREENS_MAX})))`,
      validated: true,
    });
    expect(found.get('licence_grant_trial_term')).toEqual({
      name: 'licence_grant_trial_term',
      definition:
        "CHECK (((reason <> 'trial'::text) OR ((ends_at - starts_at) <= '32 days'::interval)))",
      validated: true,
    });
    // 0026's eight checks, the two new ones and the two of 0043 (licence_grant_payment and
    // licence_grant_invoice_shape): nothing else was added or dropped.
    expect(found.size).toBe(12);
  });

  it('[B26.7] holds one unique index over the trials that are not void, by organisation', async () => {
    const { rows } = await clients().migrator.query<Record<string, unknown>>(
      `SELECT i.indisunique AS "unique", i.indisvalid AS valid, pg_get_indexdef(i.indexrelid) AS definition
       FROM pg_index i WHERE i.indexrelid = 'public.licence_grant_one_trial'::regclass`,
    );
    expect(rows).toEqual([
      {
        unique: true,
        valid: true,
        definition:
          "CREATE UNIQUE INDEX licence_grant_one_trial ON public.licence_grant USING btree (org_id) WHERE ((reason = 'trial'::text) AND (ends_at > starts_at))",
      },
    ]);
  });
});

describe('the reason', () => {
  it('takes every earlier reason and trial', async () => {
    for (const reason of LICENCE_REASONS) {
      expect(
        await pgViolation(granted(reasonsOrg, { reason, ends: "now() + interval '7 days'" })),
        reason,
      ).toBeNull();
    }
  });

  it('refuses one that is not in the list', async () => {
    for (const reason of ['Trial', 'trial ', '']) {
      expect(await pgViolation(granted(reasonsOrg, { reason })), reason).toEqual(
        refused('licence_grant_reason_known'),
      );
    }
  });
});

describe('a trial', () => {
  it('[B26.7] gives at most 5 screens; a licence that is no trial still gives more', async () => {
    // The refusals first: this organisation has no trial yet, so only the check can refuse.
    for (const screens of [LICENCE_TRIAL_SCREENS_MAX + 1, 10000]) {
      expect(await pgViolation(trial(screensOrg, { screens })), String(screens)).toEqual(
        refused('licence_grant_trial_screens'),
      );
    }
    expect(await pgViolation(trial(screensOrg, { screens: LICENCE_TRIAL_SCREENS_MAX }))).toBeNull();
    expect(
      await pgViolation(
        granted(screensOrg, { reason: 'pilot', screens: LICENCE_TRIAL_SCREENS_MAX + 1 }),
      ),
    ).toBeNull();
  });

  it('[B26.7] lasts at most 32 days of 24 hours, to the microsecond; a licence that is no trial still lasts longer', async () => {
    for (const ends of [
      `now() + ${TRIAL_TERM_MAX} + interval '1 microsecond'`,
      "now() + interval '1 year'",
    ]) {
      expect(await pgViolation(trial(termOrg, { ends })), ends).toEqual(
        refused('licence_grant_trial_term'),
      );
    }
    // A trial is judged by its length, wherever it lies: one long past is refused too.
    expect(
      await pgViolation(
        trial(termOrg, { starts: "now() - interval '1 year'", ends: "now() - interval '1 day'" }),
      ),
    ).toEqual(refused('licence_grant_trial_term'));
    expect(await pgViolation(trial(termOrg, { ends: `now() + ${TRIAL_TERM_MAX}` }))).toBeNull();
    expect(
      await pgViolation(
        granted(termOrg, {
          reason: 'demo',
          ends: `now() + ${TRIAL_TERM_MAX} + interval '1 microsecond'`,
        }),
      ),
    ).toBeNull();
  });
});

describe('one trial for an organisation', () => {
  let first: string;
  const second = refused('licence_grant_one_trial', PG.unique);

  beforeAll(async () => {
    first = await trial(a);
  });

  it('[B26.7] refuses a second trial that is not void, whenever it lies', async () => {
    expect(await pgViolation(trial(a))).toEqual(second);
    // One that would have ended already, and one that starts after the first ends.
    expect(
      await pgViolation(
        trial(a, { starts: "now() - interval '60 days'", ends: "now() - interval '53 days'" }),
      ),
    ).toEqual(second);
    expect(
      await pgViolation(
        trial(a, { starts: "now() + interval '30 days'", ends: "now() + interval '37 days'" }),
      ),
    ).toEqual(second);
  });

  it('[B26.7] still refuses a second after the first was ended: an ended trial keeps its place', async () => {
    await asStaffIn(
      clients().migrator,
      a.orgId,
      "UPDATE licence_grant SET ends_at = starts_at + interval '1 microsecond' WHERE id = $1",
      [first],
    );
    expect(await pgViolation(trial(a))).toEqual(second);
  });

  it('takes void trials beside it, and refuses to make one of them count', async () => {
    const voided = await trial(a, { ends: 'now()' });
    expect(await pgViolation(trial(a, { ends: 'now()' }))).toBeNull();
    expect(
      await pgViolation(
        asStaffIn(
          clients().migrator,
          a.orgId,
          "UPDATE licence_grant SET ends_at = starts_at + interval '7 days' WHERE id = $1",
          [voided],
        ),
      ),
    ).toEqual(second);
  });

  it('takes any number of licences that are no trial beside it', async () => {
    expect(await pgViolation(granted(a, { reason: 'pilot' }))).toBeNull();
    expect(await pgViolation(granted(a, { reason: 'pilot' }))).toBeNull();
  });

  it("leaves another organisation's trial alone", async () => {
    expect(await pgViolation(trial(b))).toBeNull();
    expect(await pgViolation(trial(b))).toEqual(second);
    const perOrg = await asAdministrator<{ org_id: string; trials: number }>(
      `SELECT org_id, count(*)::int AS trials FROM licence_grant
       WHERE reason = 'trial' AND ends_at > starts_at AND org_id = ANY ($1) GROUP BY org_id`,
      [[a.orgId, b.orgId]],
    );
    expect(perOrg.sort((x, y) => x.org_id.localeCompare(y.org_id))).toEqual(
      [a, b]
        .map((org) => ({ org_id: org.orgId, trials: 1 }))
        .sort((x, y) => x.org_id.localeCompare(y.org_id)),
    );
  });
});

describe('what the runtime role can do with a licence after 0029', () => {
  // Organisation a holds a trial, two void trials and two pilots by now; b holds one trial.
  const tablePrivileges = async (grantee: string) => {
    const { rows } = await clients().migrator.query<{ privilege_type: string }>(
      `SELECT privilege_type FROM information_schema.table_privileges
       WHERE table_schema = 'public' AND table_name = 'licence_grant' AND grantee = $1 ORDER BY 1`,
      [grantee],
    );
    return rows.map((r) => r.privilege_type);
  };

  it('holds SELECT on ten columns, the reason and the offer of a paid licence among them, and nothing else', async () => {
    const { rows } = await clients().migrator.query<{ held: string }>(
      `SELECT CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee)::text END
                || ' ' || x.privilege_type || ' (' || a.attname || ')' AS held
       FROM pg_attribute a, aclexplode(a.attacl) x
       WHERE a.attrelid = 'public.licence_grant'::regclass AND NOT a.attisdropped
       ORDER BY 1`,
    );
    // 0043 gives tinnox_definer the columns that sec.licence_grant_paid reads and writes
    // (migration-0043.integration.test.ts holds them), and no one else any.
    expect(rows.map((r) => r.held).filter((held) => !held.startsWith('tinnox_definer '))).toEqual(
      READABLE.map((c) => `tinnox_app SELECT (${c})`),
    );
    expect(await tablePrivileges('tinnox_app')).toEqual([]);
  });

  it('gives tinnox_definer and PUBLIC nothing on the whole table, and tinnox_definer no change and no deletion', async () => {
    expect(await tablePrivileges('tinnox_definer')).toEqual([]);
    expect(await tablePrivileges('PUBLIC')).toEqual([]);
    for (const statement of [
      "UPDATE licence_grant SET reason = 'contract'",
      'DELETE FROM licence_grant',
    ]) {
      expect(await pgCode(asDefiner(clients().migrator, statement)), statement).toBe(
        PG.insufficientPrivilege,
      );
    }
  });

  it('reads the reason of its own licences, in any clause', async () => {
    const own = await asAdministrator<{ id: string; reason: string }>(
      'SELECT id, reason FROM licence_grant WHERE org_id = $1 ORDER BY id',
      [a.orgId],
    );
    expect(own.map((r) => r.reason).sort()).toEqual(['pilot', 'pilot', 'trial', 'trial', 'trial']);
    const { rows } = await asApp<{ id: string; reason: string }>(
      a,
      'SELECT id, reason FROM licence_grant ORDER BY id',
    );
    expect(rows).toEqual(own);
    const trials = await asApp<{ trials: number }>(
      a,
      "SELECT count(*)::int AS trials FROM licence_grant WHERE reason = 'trial' AND ends_at > starts_at",
    );
    expect(trials.rows).toEqual([{ trials: 1 }]);
    const whole = await asApp(a, `SELECT ${READABLE.join(', ')} FROM licence_grant`);
    expect(whole.rows).toHaveLength(own.length);
  });

  it("sees no other organisation's licence or reason", async () => {
    const everyone = await asAdministrator<{ org_id: string }>(
      "SELECT DISTINCT org_id FROM licence_grant WHERE reason = 'trial'",
    );
    expect(everyone.length).toBeGreaterThan(2);
    for (const org of [a, b]) {
      const { rows } = await asApp<{ org_id: string }>(
        org,
        "SELECT DISTINCT org_id FROM licence_grant WHERE reason = 'trial'",
      );
      expect(rows).toEqual([{ org_id: org.orgId }]);
    }
    // Asked for by the other organisation's id, there is no row.
    const asked = await asApp(b, 'SELECT reason FROM licence_grant WHERE org_id = $1', [a.orgId]);
    expect(asked.rows).toEqual([]);
  });

  it('still cannot read against which request or by whom it was written, in any clause', async () => {
    for (const column of STAFF_ONLY) {
      for (const statement of [
        `SELECT ${column} FROM licence_grant`,
        `SELECT id FROM licence_grant WHERE ${column} = 'x'`,
        `SELECT id FROM licence_grant ORDER BY ${column}`,
        `SELECT count(${column}) FROM licence_grant`,
        `SELECT reason FROM licence_grant GROUP BY reason, ${column}`,
      ]) {
        expect(await pgCode(asApp(a, statement)), statement).toBe(PG.insufficientPrivilege);
      }
    }
    for (const statement of [
      'SELECT * FROM licence_grant',
      'SELECT l FROM licence_grant l',
      'SELECT to_jsonb(l) FROM licence_grant l',
    ]) {
      expect(await pgCode(asApp(a, statement)), statement).toBe(PG.insufficientPrivilege);
    }
  });

  it('still cannot write one: no insert, no change of the reason or the period, no delete, no row lock', async () => {
    for (const statement of [
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
       VALUES (app_org_id(), '${licenceNumber()}', 'professional', 5, now(),
               now() + interval '7 days', 'trial', 'X-1', 'api')`,
      `INSERT INTO licence_grant (org_id, licence_number, plan, screens, starts_at, ends_at, reason)
       VALUES (app_org_id(), '${licenceNumber()}', 'professional', 5, now(),
               now() + interval '7 days', 'trial')`,
      "UPDATE licence_grant SET reason = 'contract'",
      "UPDATE licence_grant SET reason = 'trial'",
      "UPDATE licence_grant SET ends_at = ends_at + interval '30 days' WHERE reason = 'trial'",
      'UPDATE licence_grant SET ends_at = starts_at',
      'UPDATE licence_grant SET screens = 5',
      "DELETE FROM licence_grant WHERE reason = 'trial'",
      'DELETE FROM licence_grant',
      'SELECT id FROM licence_grant FOR UPDATE',
      'TRUNCATE licence_grant',
    ]) {
      expect(await pgCode(asApp(a, statement)), statement).toBe(PG.insufficientPrivilege);
    }
  });
});
