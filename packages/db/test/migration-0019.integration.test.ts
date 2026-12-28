/**
 * Migration 0019: tinnox_definer gives up three grants that nothing uses (CMS-29; adoption plan
 * step 6, SCR-27): SELECT (invited_by) on member_invite, UPDATE on login_state and UPDATE on
 * pairing_claim_failure.
 *
 * Builds a database at the level just before 0019 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), records every privilege tinnox_definer holds, applies 0019 with the real
 * runner and checks that exactly the three are gone. Then it runs, on the upgraded database, the
 * definer work that touches those tables: a sign-in's login state (sec.login_state_put and
 * sec.login_state_take), a pairing from code to credential with a wrong code counted and limited
 * (sec.pairing_create, sec.pairing_claim, sec.pairing_complete), and the statements
 * provision-member runs on the invite queue under SET LOCAL ROLE tinnox_definer. Running the
 * file's statements a second time changes nothing, as on a database where a grant was already
 * removed by hand.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginStatePut, loginStateTake, pairingClaim, poolAsTx, sha256 } from '../src/index.ts';
import { withOrg, type Pool, databaseOn } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { BEFORE_ALERTS_A } from './levels/seed-0013.ts';
import { appPool, asDefiner, hash, pairingCode, PG, pgCode, testOrgId } from './support.ts';

const TARGET = '0019_revoke_unused_definer_grants.sql';

const REVOKED = [
  'member_invite: SELECT (invited_by)',
  'login_state: UPDATE',
  'pairing_claim_failure: UPDATE',
];

let level: LevelDatabase | undefined;
let migrator: pg.Client | undefined;
let app: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let before: string[];
let previous: string;

const org = { orgId: testOrgId(BEFORE_ALERTS_A.org), owner: BEFORE_ALERTS_A.owner };

function clients(): { level: LevelDatabase; migrator: pg.Client; app: pg.Client; pool: Pool } {
  if (level === undefined || migrator === undefined || app === undefined || pool === undefined) {
    throw new Error('beforeAll did not finish');
  }
  return { level, migrator, app, pool };
}

/**
 * Every privilege tinnox_definer holds on a table of public, table-wide and per column, as
 * "table: PRIVILEGE" and "table: PRIVILEGE (column)", read from the ACLs themselves.
 */
async function definerPrivileges(client: pg.Client): Promise<string[]> {
  const { rows } = await client.query<{ line: string }>(
    `SELECT c.relname || ': ' || a.privilege_type AS line
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
          aclexplode(c.relacl) a
     WHERE n.nspname = 'public' AND a.grantee = 'tinnox_definer'::regrole
     UNION ALL
     SELECT c.relname || ': ' || a.privilege_type || ' (' || att.attname || ')'
     FROM pg_attribute att JOIN pg_class c ON c.oid = att.attrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace,
          aclexplode(att.attacl) a
     WHERE n.nspname = 'public' AND a.grantee = 'tinnox_definer'::regrole
     ORDER BY 1`,
  );
  return rows.map((r) => r.line);
}

/** One statement as the owner of the sec.* functions (BYPASSRLS), in its own transaction. */
const asDefinerRows = <R extends pg.QueryResultRow>(
  text: string,
  values: readonly unknown[] = [],
) => asDefiner<R>(clients().migrator, text, values);

/** A display of its own, so no seeded registration or claim stands in the pairing's way. */
async function addDisplay(): Promise<string> {
  const id = randomUUID();
  const { migrator: client } = clients();
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
    await client.query(
      `INSERT INTO display (id, org_id, site_id, name, canvas_width, canvas_height)
       VALUES ($1, $2, $3, 'Level 0019 display', 1920, 1080)`,
      [id, org.orgId, BEFORE_ALERTS_A.site],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  return id;
}

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  // The level before 0019, whatever its number: 0018 once the player update server lands.
  const levels = await currentLevels();
  const at = levels.findIndex((l) => l.file === TARGET);
  const prior = levels[at - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });

  migrator = await level.migrator();
  app = new pg.Client({ connectionString: level.appUrl });
  await app.connect();
  pool = appPool('runs sign-in and pairing as the runtime role after 0019', 4, level.appUrl);

  before = await definerPrivileges(migrator);
  upgrade = await level.upgrade();
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await app?.end();
  await migrator?.end();
  await level?.drop();
});

describe('migration 0019 on a database that already holds organisations, members and invites', () => {
  it('is applied on top of the level before it, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    const again = await clients().level.upgrade();
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toContain(TARGET);
  });

  it('takes exactly the three unused privileges from tinnox_definer and leaves every other', async () => {
    for (const line of REVOKED) expect(before).toContain(line);
    // The upgrade also applies the later files. 0021 gives the definer what sec.play_record_purge
    // reads and removes, on two tables that did not exist at 0019
    // (migration-0021.integration.test.ts holds those). 0027 gives it the columns that
    // sec.wayfinding_link_by_token_hash reads, on two more (migration-0027.integration.test.ts).
    // 0032 gives it what sec.play_totals_add and sec.play_total_purge write and remove, on two
    // more (migration-0032.integration.test.ts). 0035 gives it four columns of licence_contact,
    // which sec.licence_contact_by_token_hash reads (migration-0035.integration.test.ts). 0043
    // gives it the columns of three that sec.licence_grant_paid and sec.billing_org_by_customer
    // read and write (migration-0043.integration.test.ts).
    const grantedLater = [
      'play_batch: ',
      'play_record: ',
      'wayfinding_link: ',
      'wayfinding_map: ',
      'play_day: ',
      'play_quarter: ',
      'licence_contact: ',
      'licence_offer: ',
      'billing_account: ',
      'licence_grant: ',
    ];
    expect(
      (await definerPrivileges(clients().migrator)).filter(
        (line) => !grantedLater.some((table) => line.startsWith(table)),
      ),
    ).toEqual(before.filter((line) => !REVOKED.includes(line)));
  });

  it('leaves the definer the eight other invite columns and UPDATE (status)', async () => {
    const after = await definerPrivileges(clients().migrator);
    expect(after.filter((l) => l.startsWith('member_invite: '))).toEqual([
      'member_invite: SELECT (created_at)',
      'member_invite: SELECT (email)',
      'member_invite: SELECT (expires_at)',
      'member_invite: SELECT (id)',
      'member_invite: SELECT (name)',
      'member_invite: SELECT (org_id)',
      'member_invite: SELECT (role)',
      'member_invite: SELECT (status)',
      'member_invite: UPDATE (status)',
    ]);
    for (const table of ['login_state', 'pairing_claim_failure']) {
      expect(after.filter((l) => l.startsWith(`${table}: `))).toEqual([
        `${table}: DELETE`,
        `${table}: INSERT`,
        `${table}: SELECT`,
      ]);
    }
  });

  it('refuses the definer what it gave up', async () => {
    expect(await pgCode(asDefinerRows('SELECT invited_by FROM public.member_invite LIMIT 1'))).toBe(
      PG.insufficientPrivilege,
    );
    expect(
      await pgCode(asDefinerRows('UPDATE public.login_state SET expires_at = expires_at')),
    ).toBe(PG.insufficientPrivilege);
    expect(
      await pgCode(asDefinerRows('UPDATE public.pairing_claim_failure SET failed_at = failed_at')),
    ).toBe(PG.insufficientPrivilege);
  });

  it('changes nothing when its statements run again', async () => {
    const { migrator: client } = clients();
    const text = await readFile(join(MIGRATIONS, TARGET), 'utf8');
    const settled = await definerPrivileges(client);
    await client.query('BEGIN');
    try {
      await client.query(text);
      expect(await definerPrivileges(client)).toEqual(settled);
    } finally {
      await client.query('ROLLBACK');
    }
  });
});

describe('the definer work on those tables after 0019', () => {
  it('a sign-in stores its login state and takes it back once', async () => {
    const db = poolAsTx(databaseOn(clients().pool));
    const stateHash = sha256(`state-${randomUUID()}`);
    await loginStatePut(db, {
      stateHash,
      codeVerifier: 'v'.repeat(43),
      nonce: 'n'.repeat(22),
      returnTo: '/displays',
      ttlSeconds: 600,
    });
    expect(await loginStateTake(db, stateHash)).toEqual({
      codeVerifier: 'v'.repeat(43),
      nonce: 'n'.repeat(22),
      returnTo: '/displays',
    });
    expect(await loginStateTake(db, stateHash)).toBeNull();
  });

  it('a pairing goes from code to credential, and wrong codes are recorded, counted and limited', async () => {
    const { app: runtime, pool: orgPool } = clients();
    const displayId = await addDisplay();
    const code = pairingCode();
    const pollingTokenHash = hash();
    const created = await runtime.query<{ outcome: string; pairing_id: string }>(
      'SELECT outcome, pairing_id FROM sec.pairing_create($1, $2, $3, 600, 10, 60)',
      [code, pollingTokenHash, `client-${randomUUID()}`],
    );
    expect(created.rows[0]?.outcome).toBe('created');
    const pairingId = created.rows[0]?.pairing_id;

    const claim = (attempt: string, maxFailures: number) =>
      withOrg(orgPool, org.orgId, (tx) =>
        pairingClaim(tx, {
          code: attempt,
          displayId,
          membershipId: org.owner,
          maxFailures,
          windowSeconds: 600,
        }),
      );
    // A wrong code is inserted into pairing_claim_failure; the next attempt counts it.
    expect(await claim('ZZZZ-ZZZZ', 5)).toEqual({ outcome: 'invalid_code' });
    expect(await claim(code, 1)).toEqual({ outcome: 'rate_limited' });
    const claimed = await claim(code, 5);
    expect(claimed).toMatchObject({ outcome: 'claimed', pairingId });

    const completed = await runtime.query<{ outcome: string; display_id: string }>(
      'SELECT outcome, display_id FROM sec.pairing_complete($1, $2, $3)',
      [pairingId, pollingTokenHash, hash()],
    );
    expect(completed.rows).toEqual([{ outcome: 'completed', display_id: displayId }]);
  });

  it("provision-member's definer statements on the invite queue still run", async () => {
    // pending: the expiry (nothing is past its date) and the list of every organisation.
    const expired = await asDefinerRows(
      `UPDATE public.member_invite i SET status = 'expired'
       WHERE i.status = 'pending' AND i.expires_at <= now()
       RETURNING i.id, i.org_id, i.role`,
    );
    expect(expired).toEqual([]);
    const pending = await asDefinerRows<{ id: string }>(
      `SELECT i.id, i.org_id, o.name AS org_name, i.role, i.name, i.email, i.created_at, i.expires_at
       FROM public.member_invite i JOIN public.organization o ON o.id = i.org_id
       WHERE i.status = 'pending'
       ORDER BY i.created_at, i.id`,
    );
    expect(pending.map((r) => r.id)).toContain(BEFORE_ALERTS_A.invite);
    // fulfil: the invite's organisation.
    expect(
      await asDefinerRows('SELECT org_id FROM public.member_invite WHERE id = $1', [
        BEFORE_ALERTS_A.invite,
      ]),
    ).toEqual([{ org_id: BEFORE_ALERTS_A.org }]);
  });
});
