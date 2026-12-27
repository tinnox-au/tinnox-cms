/**
 * Migration 0020: emergency messages (CMS-14, DEC-40; docs/portal-v2/stage-c-emergency.md
 * sections 2, 4, 6 and 7). Three tenant tables, emergency_message, emergency_target and
 * emergency_delivery, and two columns on display_delivery. No route writes them yet, so this
 * file is where their rules are held until steps 3 and 4 of the build plan.
 *
 * Builds a database at migration 0019 with the seeders of the migrate-forward chain (levels.ts,
 * atLevel), whose level 0013 leaves two organisations with an Owner and a display each
 * (levels/seed-0013.ts). Then it applies 0020 with the real migration runner and checks that no
 * delivery row changed, the exact grants, what each role can do, that an organisation reaches
 * only its own rows, and every constraint.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { poolAsTx } from '../src/index.ts';
import { databaseOn, twoTransactions, withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, type LevelDatabase } from './levels.ts';
import { BEFORE_ALERTS_A, BEFORE_ALERTS_B } from './levels/seed-0013.ts';
import { PG, appPool, asDefiner, pgCode, pgViolation, testOrgId } from './support.ts';

const TARGET = '0020_emergency_messages.sql';

// The limits of packages/contracts/src/emergency.ts, restated: packages/db takes only types from
// @tinnox/contracts (D19). packages/contracts/src/emergency.test.ts pins the same values there.
const EMERGENCY_SEVERITIES = ['emergency', 'warning', 'notice'] as const;
const EMERGENCY_SCOPES = ['all', 'screens'] as const;
const EMERGENCY_HEADING_MAX_LENGTH = 60;
const EMERGENCY_BODY_MAX_LENGTH = 280;
const EMERGENCY_BODY_MAX_LINE_BREAKS = 2;
const EMERGENCY_DURATIONS_MINUTES = [15, 60, 240, 1440] as const;

const TABLES = ['emergency_message', 'emergency_target', 'emergency_delivery'] as const;

let level: LevelDatabase | undefined;
let migrator: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
/** Every delivery row of the levels before 0020, read as the administrator before the upgrade. */
let deliveryBefore: unknown[];

interface Org {
  readonly orgId: ReturnType<typeof testOrgId>;
  readonly displayId: string;
  readonly ownerId: string;
}
const a: Org = {
  orgId: testOrgId(BEFORE_ALERTS_A.org),
  displayId: BEFORE_ALERTS_A.display,
  ownerId: BEFORE_ALERTS_A.owner,
};
const b: Org = {
  orgId: testOrgId(BEFORE_ALERTS_B.org),
  displayId: BEFORE_ALERTS_B.display,
  ownerId: BEFORE_ALERTS_B.owner,
};
/** A second member of the first organisation, who clears what the Owner sent. */
const otherMemberOfA = BEFORE_ALERTS_A.editor;

const DELIVERY = 'SELECT to_jsonb(d) AS row FROM display_delivery d ORDER BY d.display_id';

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  expect(names.filter((n) => n < TARGET)).toHaveLength(19);
  level = await atLevel('0019', { seed: true });
  deliveryBefore = await asAdministrator(DELIVERY);
  migrator = await level.migrator();
  upgrade = await level.upgrade();
  pool = appPool('tries the emergency tables of 0020 as the runtime role', 2, level.appUrl);
  // The heartbeat's row for each display, as the API makes it.
  for (const org of [a, b]) {
    await asApp(
      org,
      `INSERT INTO display_delivery (display_id, org_id) VALUES ($1, app_org_id())
       ON CONFLICT (display_id) DO NOTHING`,
      [org.displayId],
    );
  }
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

/** One statement as the migrator (the tables' owner) inside an organisation. */
async function asOwnerIn(org: Org, sql: string, values: unknown[] = []): Promise<pg.QueryResult> {
  const { migrator: client } = clients();
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
    const result = await client.query(sql, values);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

const key = (): string => `test-0020-${randomUUID()}`;

interface Message {
  severity?: string;
  heading?: string;
  body?: string | null;
  scope?: string;
  createdBy?: string | null;
  /** SQL for expires_at. */
  expires?: string;
  idempotencyKey?: string | null;
  orgId?: string;
}

/** The trigger's INSERT as step 3 will write it: only the granted columns. */
function send(org: Org, m: Message = {}): Promise<{ rows: { id: string }[] }> {
  return asApp<{ id: string }>(
    org,
    `INSERT INTO emergency_message
       (org_id, severity, heading, body, scope, created_by, expires_at, idempotency_key)
     VALUES ($1, $2, $3, $4, $5, $6, ${m.expires ?? "now() + interval '1 hour'"}, $7)
     RETURNING id`,
    [
      m.orgId ?? org.orgId,
      m.severity ?? 'emergency',
      m.heading ?? 'Evacuate the building',
      m.body === undefined ? 'Leave by the nearest exit.' : m.body,
      m.scope ?? 'all',
      m.createdBy === undefined ? org.ownerId : m.createdBy,
      m.idempotencyKey === undefined ? key() : m.idempotencyKey,
    ],
  );
}

async function sent(org: Org, m: Message = {}): Promise<string> {
  const id = (await send(org, m)).rows[0]?.id;
  if (id === undefined) throw new Error('the message was not inserted');
  return id;
}

const refused = (constraint: string, code: string = PG.check) => ({ code, constraint });

describe('migration 0020 on a database that already holds displays and their reports', () => {
  it('is applied on top of 0019, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied).toHaveLength(19);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    expect((await clients().level.upgrade()).applied).toEqual([]);
  });

  it('keeps every delivery row as it was, with no message and no version reported', async () => {
    expect(deliveryBefore.length).toBeGreaterThan(0);
    const after = await asAdministrator<{ row: Record<string, unknown> }>(
      `SELECT to_jsonb(d) AS row FROM display_delivery d
       WHERE d.display_id <> ALL ($1::uuid[]) ORDER BY d.display_id`,
      [[a.displayId, b.displayId]],
    );
    expect(
      after.map(({ row }) => {
        const { reported_emergency_id, reported_schema_version, ...rest } = row;
        expect([reported_emergency_id, reported_schema_version]).toEqual([null, null]);
        return { row: rest };
      }),
      // Every column of 0019, to the value: the upgrade also applies later files, which add their own.
    ).toMatchObject(deliveryBefore);
  });

  it('starts with no message, target or acknowledgement', async () => {
    // Read before any test below writes: vitest runs the tests of a file in order.
    for (const table of TABLES) {
      expect(await asAdministrator(`SELECT 1 FROM ${table}`), table).toEqual([]);
    }
  });
});

describe('grants', () => {
  const tablePrivileges = async (table: string, grantee: string) => {
    const { rows } = await clients().migrator.query<{ privilege_type: string }>(
      `SELECT privilege_type FROM information_schema.table_privileges
       WHERE table_schema = 'public' AND table_name = $1 AND grantee = $2 ORDER BY 1`,
      [table, grantee],
    );
    return rows.map((r) => r.privilege_type);
  };
  /** Column privileges that are not implied by a table-wide one. */
  const columns = async (table: string, grantee: string, privilege: string) => {
    const { rows } = await clients().migrator.query<{ column_name: string }>(
      `SELECT a.attname AS column_name
       FROM pg_attribute a, aclexplode(a.attacl) x
       WHERE a.attrelid = ('public.' || $1)::regclass AND x.grantee = $2::regrole
         AND x.privilege_type = $3
       ORDER BY 1`,
      [table, grantee, privilege],
    );
    return rows.map((r) => r.column_name);
  };

  it('let tinnox_app read a message, insert its eight sender columns and write only the clear', async () => {
    expect(await tablePrivileges('emergency_message', 'tinnox_app')).toEqual(['SELECT']);
    expect(await columns('emergency_message', 'tinnox_app', 'INSERT')).toEqual([
      'body',
      'created_by',
      'expires_at',
      'heading',
      'idempotency_key',
      'org_id',
      'scope',
      'severity',
    ]);
    expect(await columns('emergency_message', 'tinnox_app', 'UPDATE')).toEqual([
      'cleared_at',
      'cleared_by',
    ]);
  });

  it('let tinnox_app read and insert targets and acknowledgements, never change or delete one', async () => {
    expect(await tablePrivileges('emergency_target', 'tinnox_app')).toEqual(['INSERT', 'SELECT']);
    expect(await tablePrivileges('emergency_delivery', 'tinnox_app')).toEqual(['SELECT']);
    expect(await columns('emergency_delivery', 'tinnox_app', 'INSERT')).toEqual([
      'display_id',
      'emergency_id',
      'org_id',
    ]);
    for (const table of ['emergency_target', 'emergency_delivery']) {
      expect(await columns(table, 'tinnox_app', 'UPDATE'), table).toEqual([]);
    }
  });

  it('give tinnox_definer and PUBLIC nothing on the three tables', async () => {
    for (const table of TABLES) {
      expect(await tablePrivileges(table, 'tinnox_definer'), table).toEqual([]);
      expect(await tablePrivileges(table, 'PUBLIC'), table).toEqual([]);
      for (const privilege of ['SELECT', 'INSERT', 'UPDATE']) {
        expect(await columns(table, 'tinnox_definer', privilege), table).toEqual([]);
      }
      expect(
        await pgCode(asDefiner(clients().migrator, `SELECT 1 FROM ${table}`)),
        `${table} as tinnox_definer`,
      ).toBe(PG.insufficientPrivilege);
    }
  });

  it('give nobody the guard function to call', async () => {
    const { rows } = await clients().migrator.query<{ app: boolean; everyone: boolean }>(
      `SELECT has_function_privilege('tinnox_app', 'public.emergency_message_guard()', 'EXECUTE') AS app,
              has_function_privilege('public', 'public.emergency_message_guard()', 'EXECUTE') AS everyone`,
    );
    expect(rows[0]).toEqual({ app: false, everyone: false });
  });
});

describe('what the runtime role can do with a message', () => {
  it('sends one with the start, the id and no clear given by the database', async () => {
    const id = await sent(a);
    const rows = await asAdministrator<{ started: boolean; cleared_at: unknown }>(
      `SELECT created_at BETWEEN now() - interval '1 minute' AND now() AS started, cleared_at
       FROM emergency_message WHERE id = $1`,
      [id],
    );
    expect(rows).toEqual([{ started: true, cleared_at: null }]);
  });

  it('cannot choose the id or the start, or send a message already cleared', async () => {
    for (const [column, value] of [
      ['id', 'gen_random_uuid()'],
      ['created_at', "now() - interval '2 days'"],
      ['cleared_at', 'now()'],
      ['cleared_by', `'${a.ownerId}'`],
    ] as const) {
      expect(
        await pgCode(
          asApp(
            a,
            `INSERT INTO emergency_message
               (org_id, severity, heading, body, scope, created_by, expires_at, idempotency_key,
                ${column})
             VALUES (app_org_id(), 'notice', 'h', '', 'all', $1, now() + interval '1 hour', $2,
                     ${value})`,
            [a.ownerId, key()],
          ),
        ),
        column,
      ).toBe(PG.insufficientPrivilege);
    }
  });

  it('cannot edit or delete what was sent: the row is the record of what was shown', async () => {
    const id = await sent(a);
    for (const change of [
      "heading = 'All clear'",
      "body = ''",
      "severity = 'notice'",
      "scope = 'screens'",
      "expires_at = now() + interval '2 hours'",
      "created_at = now() - interval '1 hour'",
      `created_by = '${otherMemberOfA}'`,
      "idempotency_key = 'another-key-0123456789'",
    ]) {
      expect(
        await pgCode(asApp(a, `UPDATE emergency_message SET ${change} WHERE id = $1`, [id])),
        change,
      ).toBe(PG.insufficientPrivilege);
    }
    expect(await pgCode(asApp(a, 'DELETE FROM emergency_message WHERE id = $1', [id]))).toBe(
      PG.insufficientPrivilege,
    );
    expect(await pgCode(asApp(a, 'TRUNCATE emergency_message'))).toBe(PG.insufficientPrivilege);
  });

  it('clears it once, as any member, and a cleared message never changes again', async () => {
    const id = await sent(a);
    const clear = (by: string | null, at = 'now()') =>
      pgViolation(
        asApp(a, `UPDATE emergency_message SET cleared_at = ${at}, cleared_by = $2 WHERE id = $1`, [
          id,
          by,
        ]),
      );
    expect(await clear(otherMemberOfA)).toBeNull();
    const guard = refused('emergency_message_guard', PG.restrict);
    expect(await clear(a.ownerId)).toEqual(guard);
    expect(await clear(null, 'NULL')).toEqual(guard);
    // Not the owner of the table either.
    expect(
      await pgViolation(
        asOwnerIn(a, 'UPDATE emergency_message SET cleared_at = NULL, cleared_by = NULL'),
      ),
    ).toEqual(guard);
    expect(
      await asAdministrator('SELECT cleared_by FROM emergency_message WHERE id = $1', [id]),
    ).toEqual([{ cleared_by: otherMemberOfA }]);
  });

  it('names targets at the trigger and never changes or removes one', async () => {
    const id = await sent(a, { scope: 'screens' });
    const target = () =>
      pgViolation(
        asApp(
          a,
          'INSERT INTO emergency_target (emergency_id, display_id, org_id) VALUES ($1, $2, app_org_id())',
          [id, a.displayId],
        ),
      );
    expect(await target()).toBeNull();
    expect(await target()).toEqual(refused('emergency_target_pkey', PG.unique));
    expect(await pgCode(asApp(a, 'UPDATE emergency_target SET display_id = display_id'))).toBe(
      PG.insufficientPrivilege,
    );
    expect(await pgCode(asApp(a, 'DELETE FROM emergency_target'))).toBe(PG.insufficientPrivilege);
  });

  it('records one acknowledgement per screen and message, stamped by the database, and keeps the first', async () => {
    const id = await sent(a);
    const acknowledge = (tail = '') =>
      pgViolation(
        asApp(
          a,
          `INSERT INTO emergency_delivery (emergency_id, display_id, org_id)
           VALUES ($1, $2, app_org_id()) ${tail}`,
          [id, a.displayId],
        ),
      );
    expect(await acknowledge()).toBeNull();
    const first = await asAdministrator(
      'SELECT first_reported_at FROM emergency_delivery WHERE emergency_id = $1',
      [id],
    );
    expect(first).toHaveLength(1);
    expect(await acknowledge()).toEqual(refused('emergency_delivery_pkey', PG.unique));
    // As the heartbeat writes it: a repeat is absorbed and the first time stays.
    expect(await acknowledge('ON CONFLICT (emergency_id, display_id) DO NOTHING')).toBeNull();
    expect(
      await asAdministrator(
        'SELECT first_reported_at FROM emergency_delivery WHERE emergency_id = $1',
        [id],
      ),
    ).toEqual(first);

    expect(
      await pgCode(
        asApp(
          a,
          `INSERT INTO emergency_delivery (emergency_id, display_id, org_id, first_reported_at)
           VALUES ($1, $2, app_org_id(), now() - interval '1 hour')`,
          [await sent(a), a.displayId],
        ),
      ),
    ).toBe(PG.insufficientPrivilege);
    expect(await pgCode(asApp(a, 'UPDATE emergency_delivery SET first_reported_at = now()'))).toBe(
      PG.insufficientPrivilege,
    );
    expect(await pgCode(asApp(a, 'DELETE FROM emergency_delivery'))).toBe(PG.insufficientPrivilege);
  });

  it('accepts a last report and a first acknowledgement of a message that has been cleared', async () => {
    // Section 6: a player legitimately names a message one last time after it ended.
    const id = await sent(a);
    await asApp(
      a,
      'UPDATE emergency_message SET cleared_at = now(), cleared_by = $2 WHERE id = $1',
      [id, a.ownerId],
    );
    expect(
      await pgViolation(
        asApp(
          a,
          `INSERT INTO emergency_delivery (emergency_id, display_id, org_id)
           VALUES ($1, $2, app_org_id())`,
          [id, a.displayId],
        ),
      ),
    ).toBeNull();
    expect(
      await pgViolation(
        asApp(
          a,
          `UPDATE display_delivery SET reported_emergency_id = $1, reported_schema_version = 2
           WHERE display_id = $2`,
          [id, a.displayId],
        ),
      ),
    ).toBeNull();
  });

  it('lets a clear through while a heartbeat that names the message is still open', async () => {
    // The heartbeat's two writes take FOR KEY SHARE on the message row through their foreign
    // keys; the clear changes no key column, so it does not wait for them.
    const id = await sent(a);
    await twoTransactions(clients().pool, a.orgId, async (heartbeat, clear) => {
      await heartbeat.query(
        `UPDATE display_delivery SET reported_emergency_id = $1, reported_schema_version = 2
         WHERE display_id = $2`,
        [id, a.displayId],
      );
      await heartbeat.query(
        `INSERT INTO emergency_delivery (emergency_id, display_id, org_id)
         VALUES ($1, $2, app_org_id())`,
        [id, a.displayId],
      );
      await clear.query("SET LOCAL lock_timeout = '2s'");
      const cleared = await clear.query(
        `UPDATE emergency_message SET cleared_at = now(), cleared_by = $2
         WHERE id = $1 AND cleared_at IS NULL AND expires_at > now()`,
        [id, a.ownerId],
      );
      expect(cleared.rowCount).toBe(1);
      await clear.query('COMMIT');
      // And the open heartbeat still commits after the clear.
      await heartbeat.query('COMMIT');
    });
    expect(
      await asAdministrator(
        `SELECT m.cleared_at IS NOT NULL AS cleared, d.reported_emergency_id
         FROM emergency_message m JOIN display_delivery d ON d.reported_emergency_id = m.id
         WHERE m.id = $1`,
        [id],
      ),
    ).toEqual([{ cleared: true, reported_emergency_id: id }]);
  });

  it("stores what a version 2 heartbeat reports in the display's delivery row", async () => {
    const id = await sent(a);
    const report = (emergencyId: string | null, version: number | null) =>
      pgViolation(
        asApp(
          a,
          `UPDATE display_delivery SET reported_emergency_id = $2, reported_schema_version = $3
           WHERE display_id = $1`,
          [a.displayId, emergencyId, version],
        ),
      );
    expect(await report(id, 2)).toBeNull();
    expect(await report(null, 1)).toBeNull();
    expect(await report(null, 3)).toBeNull();
    // A version 1 report, or one with no version, cannot name a message.
    const needsV2 = refused('display_delivery_reported_emergency_needs_v2');
    expect(await report(id, 1)).toEqual(needsV2);
    expect(await report(id, null)).toEqual(needsV2);
    expect(await report(null, 0)).toEqual(
      refused('display_delivery_reported_schema_version_range'),
    );
    expect(await report(randomUUID(), 2)).toEqual(
      refused('display_delivery_reported_emergency_fk', PG.foreignKey),
    );
    expect(await report(null, null)).toBeNull();
  });
});

describe('an organisation reaches only its own messages', () => {
  let mine: string;
  let theirs: string;

  beforeAll(async () => {
    mine = await sent(a, { scope: 'screens', heading: 'Message of A' });
    theirs = await sent(b, { scope: 'screens', heading: 'Message of B' });
    for (const [org, id] of [
      [a, mine],
      [b, theirs],
    ] as const) {
      for (const table of ['emergency_target', 'emergency_delivery']) {
        await asApp(
          org,
          `INSERT INTO ${table} (emergency_id, display_id, org_id) VALUES ($1, $2, app_org_id())`,
          [id, org.displayId],
        );
      }
    }
  });

  it('nothing without an organisation: no row read, none written, as the runtime role and as the owner', async () => {
    const { pool: app, migrator: owner } = clients();
    const noOrg = poolAsTx(databaseOn(app));
    for (const table of TABLES) {
      expect((await noOrg.query(`SELECT 1 FROM ${table}`)).rowCount, table).toBe(0);
      expect((await owner.query(`SELECT 1 FROM ${table}`)).rowCount, `${table} as owner`).toBe(0);
    }
    expect(
      await pgCode(
        noOrg.query(
          `INSERT INTO emergency_message
             (org_id, severity, heading, body, scope, created_by, expires_at, idempotency_key)
           VALUES ($1, 'notice', 'h', '', 'all', $2, now() + interval '1 hour', $3)`,
          [a.orgId, a.ownerId, key()],
        ),
      ),
    ).toBe(PG.rlsViolation);
    expect(
      (
        await noOrg.query(
          'UPDATE emergency_message SET cleared_at = now(), cleared_by = $1 WHERE id = $2',
          [a.ownerId, mine],
        )
      ).rowCount,
    ).toBe(0);
  });

  it('reads its own rows in all three tables, and none of the other organisation', async () => {
    for (const [org, id, other] of [
      [a, mine, theirs],
      [b, theirs, mine],
    ] as const) {
      const messages = await asApp<{ id: string; org_id: string }>(
        org,
        'SELECT id, org_id FROM emergency_message',
      );
      expect(messages.rows.map((r) => r.id)).toContain(id);
      expect(messages.rows.map((r) => r.id)).not.toContain(other);
      expect(messages.rows.every((r) => r.org_id === org.orgId)).toBe(true);
      for (const table of ['emergency_target', 'emergency_delivery']) {
        const rows = await asApp<{ emergency_id: string; org_id: string }>(
          org,
          `SELECT emergency_id, org_id FROM ${table}`,
        );
        expect(rows.rows.length, table).toBeGreaterThan(0);
        expect(
          rows.rows.every((r) => r.org_id === org.orgId),
          table,
        ).toBe(true);
        expect(
          rows.rows.map((r) => r.emergency_id),
          table,
        ).not.toContain(other);
      }
      expect(
        (await asApp(org, 'SELECT 1 FROM emergency_message WHERE id = $1', [other])).rowCount,
      ).toBe(0);
    }
  });

  it("cannot clear the other organisation's message", async () => {
    const cleared = await asApp(
      a,
      'UPDATE emergency_message SET cleared_at = now(), cleared_by = $1 WHERE id = $2',
      [a.ownerId, theirs],
    );
    expect(cleared.rowCount).toBe(0);
    // With no WHERE clause, only the policy decides: every row cleared is its own.
    await asApp(
      a,
      'UPDATE emergency_message SET cleared_at = now(), cleared_by = $1 WHERE cleared_at IS NULL',
      [a.ownerId],
    );
    expect(
      await asAdministrator('SELECT cleared_at, cleared_by FROM emergency_message WHERE id = $1', [
        theirs,
      ]),
    ).toEqual([{ cleared_at: null, cleared_by: null }]);
  });

  it('cannot write a row into the other organisation', async () => {
    expect(await pgCode(send(a, { orgId: b.orgId, createdBy: b.ownerId }))).toBe(PG.rlsViolation);
    for (const table of ['emergency_target', 'emergency_delivery']) {
      expect(
        await pgCode(
          asApp(a, `INSERT INTO ${table} (emergency_id, display_id, org_id) VALUES ($1, $2, $3)`, [
            theirs,
            b.displayId,
            b.orgId,
          ]),
        ),
        table,
      ).toBe(PG.rlsViolation);
    }
  });

  it('cannot tie its own rows to a member, display or message of the other organisation', async () => {
    expect(await pgViolation(send(a, { createdBy: b.ownerId }))).toEqual(
      refused('emergency_message_created_by_fk', PG.foreignKey),
    );
    const own = await sent(a);
    expect(
      await pgViolation(
        asApp(a, 'UPDATE emergency_message SET cleared_at = now(), cleared_by = $1 WHERE id = $2', [
          b.ownerId,
          own,
        ]),
      ),
    ).toEqual(refused('emergency_message_cleared_by_fk', PG.foreignKey));
    for (const table of ['emergency_target', 'emergency_delivery'] as const) {
      const insert = (emergencyId: string, displayId: string) =>
        pgViolation(
          asApp(
            a,
            `INSERT INTO ${table} (emergency_id, display_id, org_id) VALUES ($1, $2, app_org_id())`,
            [emergencyId, displayId],
          ),
        );
      // Its own message on the other organisation's display.
      expect(await insert(own, b.displayId), table).toEqual(
        refused(`${table}_display_fk`, PG.foreignKey),
      );
      // The other organisation's message on its own display.
      expect(await insert(theirs, a.displayId), table).toEqual(
        refused(`${table}_message_fk`, PG.foreignKey),
      );
    }
    // A player of A cannot report the message of B as the one it shows.
    expect(
      await pgViolation(
        asApp(
          a,
          `UPDATE display_delivery SET reported_emergency_id = $1, reported_schema_version = 2
           WHERE display_id = $2`,
          [theirs, a.displayId],
        ),
      ),
    ).toEqual(refused('display_delivery_reported_emergency_fk', PG.foreignKey));
  });

  it('may reuse an Idempotency-Key another organisation used, and not its own', async () => {
    const shared = key();
    expect(await pgViolation(send(a, { idempotencyKey: shared }))).toBeNull();
    expect(await pgViolation(send(b, { idempotencyKey: shared }))).toBeNull();
    expect(await pgViolation(send(a, { idempotencyKey: shared }))).toEqual(
      refused('emergency_message_idempotency', PG.unique),
    );
  });
});

describe('the rules of a message', () => {
  const violation = (m: Message) => pgViolation(send(a, m));

  it('requires an expiry after the start and at most 24 hours later (decision C)', async () => {
    expect(await pgCode(send(a, { expires: 'NULL' }))).toBe(PG.notNull);
    const window = refused('emergency_message_expiry_window');
    for (const expires of [
      'now()',
      "now() - interval '1 minute'",
      "now() + interval '24 hours 1 microsecond'",
      "now() + interval '25 hours'",
      "now() + interval '2 days'",
      "'infinity'",
    ]) {
      expect(await violation({ expires }), expires).toEqual(window);
    }
    // Every duration the contract offers, the longest included.
    for (const minutes of EMERGENCY_DURATIONS_MINUTES) {
      expect(
        await violation({ expires: `now() + make_interval(mins => ${String(minutes)})` }),
        String(minutes),
      ).toBeNull();
    }
    expect(await violation({ expires: "now() + interval '1 microsecond'" })).toBeNull();
  });

  it('holds 24 hours as elapsed time across a daylight-saving change', async () => {
    // Melbourne leaves daylight saving on 4 April 2027: that local day has 25 hours.
    const { migrator: client } = clients();
    const insert = (expires: string) =>
      pgViolation(
        asOwnerIn(
          a,
          `INSERT INTO emergency_message
             (org_id, severity, heading, body, scope, created_at, created_by, expires_at,
              idempotency_key)
           VALUES ($1, 'notice', 'h', '', 'all', '2027-04-03 12:00 Australia/Melbourne', $2,
                   ${expires}, $3)`,
          [a.orgId, a.ownerId, key()],
        ),
      );
    await client.query("SET timezone = 'Australia/Melbourne'");
    try {
      // The same wall-clock time a day later is 25 hours on.
      expect(await insert("'2027-04-04 12:00 Australia/Melbourne'")).toEqual(
        refused('emergency_message_expiry_window'),
      );
      expect(await insert("'2027-04-04 11:00 Australia/Melbourne'")).toBeNull();
    } finally {
      await client.query('RESET timezone');
    }
  });

  it("holds the heading and the body to the contract's lengths", async () => {
    expect(await violation({ heading: '' })).toEqual(refused('emergency_message_heading_length'));
    expect(await violation({ heading: 'x'.repeat(EMERGENCY_HEADING_MAX_LENGTH + 1) })).toEqual(
      refused('emergency_message_heading_length'),
    );
    expect(await violation({ heading: 'x'.repeat(EMERGENCY_HEADING_MAX_LENGTH) })).toBeNull();
    for (const heading of ['two\nlines', 'carriage\rreturn']) {
      expect(await violation({ heading }), JSON.stringify(heading)).toEqual(
        refused('emergency_message_heading_one_line'),
      );
    }

    expect(await violation({ body: '' })).toBeNull();
    expect(await violation({ body: 'x'.repeat(EMERGENCY_BODY_MAX_LENGTH) })).toBeNull();
    expect(await violation({ body: 'x'.repeat(EMERGENCY_BODY_MAX_LENGTH + 1) })).toEqual(
      refused('emergency_message_body_length'),
    );
    const lines = (breaks: number) => Array.from({ length: breaks + 1 }, () => 'line').join('\n');
    expect(await violation({ body: lines(EMERGENCY_BODY_MAX_LINE_BREAKS) })).toBeNull();
    expect(await violation({ body: lines(EMERGENCY_BODY_MAX_LINE_BREAKS + 1) })).toEqual(
      refused('emergency_message_body_line_breaks'),
    );
    expect(await pgCode(send(a, { body: null }))).toBe(PG.notNull);
  });

  it('is never stricter than the contract on text it counts in UTF-16 code units', async () => {
    // 30 emoji are 60 code units for the contract and 30 characters here.
    expect(await violation({ heading: '🚨'.repeat(EMERGENCY_HEADING_MAX_LENGTH / 2) })).toBeNull();
    expect(await violation({ body: '🚨'.repeat(EMERGENCY_BODY_MAX_LENGTH / 2) })).toBeNull();
  });

  it("knows the contract's severities and scopes, and no other", async () => {
    for (const severity of EMERGENCY_SEVERITIES) {
      expect(await violation({ severity }), severity).toBeNull();
    }
    for (const scope of EMERGENCY_SCOPES) {
      expect(await violation({ scope }), scope).toBeNull();
    }
    for (const severity of ['info', 'Emergency', '']) {
      expect(await violation({ severity }), severity).toEqual(
        refused('emergency_message_severity_known'),
      );
    }
    for (const scope of ['group', 'tag', 'ALL', '']) {
      expect(await violation({ scope }), scope).toEqual(refused('emergency_message_scope_known'));
    }
  });

  it('requires an Idempotency-Key of the shape the header parser accepts', async () => {
    expect(await pgCode(send(a, { idempotencyKey: null }))).toBe(PG.notNull);
    for (const idempotencyKey of ['short', 'x'.repeat(65), 'has spaces in the key']) {
      expect(await violation({ idempotencyKey }), idempotencyKey).toEqual(
        refused('emergency_message_idempotency_key_shape'),
      );
    }
    expect(await violation({ idempotencyKey: 'x'.repeat(64) })).toBeNull();
  });

  it('requires a sender', async () => {
    expect(await pgCode(send(a, { createdBy: null }))).toBe(PG.notNull);
    expect(await violation({ createdBy: randomUUID() })).toEqual(
      refused('emergency_message_created_by_fk', PG.foreignKey),
    );
  });

  it('is cleared with its member and its time together', async () => {
    const id = await sent(a);
    const clear = (at: string, by: string | null) =>
      pgViolation(
        asApp(a, `UPDATE emergency_message SET cleared_at = ${at}, cleared_by = $2 WHERE id = $1`, [
          id,
          by,
        ]),
      );
    const pair = refused('emergency_message_clear_pair');
    expect(await clear('now()', null)).toEqual(pair);
    expect(await clear('NULL', a.ownerId)).toEqual(pair);
    expect(await clear('now()', a.ownerId)).toBeNull();
  });

  it('cannot be cleared once it has expired: it is expired, not cleared', async () => {
    const expired = randomUUID();
    await asOwnerIn(
      a,
      `INSERT INTO emergency_message
         (id, org_id, severity, heading, body, scope, created_at, created_by, expires_at,
          idempotency_key)
       VALUES ($1, $2, 'notice', 'Expired', '', 'all', now() - interval '2 hours', $3,
               now() - interval '1 hour', $4)`,
      [expired, a.orgId, a.ownerId, key()],
    );
    expect(
      await pgViolation(
        asApp(a, 'UPDATE emergency_message SET cleared_at = now(), cleared_by = $2 WHERE id = $1', [
          expired,
          a.ownerId,
        ]),
      ),
    ).toEqual(refused('emergency_message_clear_before_expiry'));
  });
});

describe('what the heartbeat and the trigger will ask', () => {
  it('has the two indexes those reads are written for', async () => {
    const { rows } = await clients().migrator.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'emergency_message' ORDER BY indexname`,
    );
    const defs = rows.map((r) => r.indexdef).join('\n');
    expect(defs).toMatch(
      /emergency_message_active_idx .*\(org_id, expires_at\) WHERE \(cleared_at IS NULL\)/,
    );
    expect(defs).toMatch(/emergency_message_org_created_idx .*\(org_id, created_at DESC\)/);
  });

  it("names a display the message for it: all screens or its own target, never another screen's", async () => {
    // A second display in A, which the targeted message does not name.
    const second = randomUUID();
    await asOwnerIn(
      a,
      `INSERT INTO display (id, org_id, site_id, name, canvas_width, canvas_height)
       VALUES ($1, $2, $3, 'Second display of 0020', 1920, 1080)`,
      [second, a.orgId, BEFORE_ALERTS_A.site],
    );
    // Start from no active message in A.
    await asApp(
      a,
      'UPDATE emergency_message SET cleared_at = now(), cleared_by = $1 WHERE cleared_at IS NULL AND expires_at > now()',
      [a.ownerId],
    );
    const targeted = await sent(a, { scope: 'screens', severity: 'warning' });
    await asApp(
      a,
      'INSERT INTO emergency_target (emergency_id, display_id, org_id) VALUES ($1, $2, app_org_id())',
      [targeted, a.displayId],
    );
    // The read of design section 1.2 and 7: active, targets this display, one row.
    const forDisplay = async (org: Org, displayId: string) =>
      (
        await asApp<{ id: string }>(
          org,
          `SELECT m.id FROM emergency_message m
           WHERE m.cleared_at IS NULL AND m.expires_at > now()
             AND (m.scope = 'all' OR EXISTS (
               SELECT 1 FROM emergency_target t
               WHERE t.emergency_id = m.id AND t.display_id = $1))
           ORDER BY array_position(ARRAY['emergency', 'warning', 'notice'], m.severity),
                    m.created_at DESC
           LIMIT 1`,
          [displayId],
        )
      ).rows.map((r) => r.id);
    expect(await forDisplay(a, a.displayId)).toEqual([targeted]);
    expect(await forDisplay(a, second)).toEqual([]);
    // Asked from B with A's display id: nothing, whatever the id.
    expect(await forDisplay(b, a.displayId)).not.toContain(targeted);

    const everywhere = await sent(a, { scope: 'all', severity: 'emergency' });
    expect(await forDisplay(a, a.displayId)).toEqual([everywhere]);
    expect(await forDisplay(a, second)).toEqual([everywhere]);
    expect(await forDisplay(b, b.displayId)).not.toContain(everywhere);
  });
});
