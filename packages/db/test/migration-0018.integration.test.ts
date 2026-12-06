/**
 * Migration 0018: which release a Linux player runs (CMS-67; docs/linux-player-update-design.md
 * section 14). player_release and player_channel are TINNOX's own, with no organisation and no
 * policy; display_update is a tenant table; sec.player_update_target reads the first two.
 *
 * Builds a database at migration 0017 with the seeders of the migrate-forward chain (levels.ts,
 * atLevel), whose level 0013 leaves two organisations with an Owner and a display each
 * (levels/seed-0013.ts). Then it applies 0018 with the real migration runner and checks that no
 * display changed and none is offered an update, the exact grants, who reaches which table, the
 * answers of the function through the wrapper the API calls, and the constraints.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { playerUpdateTarget, poolAsTx } from '../src/index.ts';
import { databaseOn, withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, type LevelDatabase } from './levels.ts';
import { BEFORE_ALERTS_A, BEFORE_ALERTS_B } from './levels/seed-0013.ts';
import { PG, appPool, asDefiner, pgCode, pgViolation, testOrgId } from './support.ts';

const TARGET = '0018_player_updates.sql';
const PRODUCT = 'player-device-linux';
const SHA_12 = 'a'.repeat(64);
const SHA_13 = 'b'.repeat(64);

let level: LevelDatabase | undefined;
let migrator: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
/** Every display of the levels before 0018, read as the administrator before the upgrade. */
let displaysBefore: unknown[];

const a = { orgId: testOrgId(BEFORE_ALERTS_A.org), displayId: BEFORE_ALERTS_A.display };
const b = { orgId: testOrgId(BEFORE_ALERTS_B.org), displayId: BEFORE_ALERTS_B.display };

const DISPLAYS = 'SELECT id, name, deleted_at, updated_at FROM display ORDER BY id';

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  expect(names.filter((n) => n < TARGET)).toHaveLength(17);
  level = await atLevel('0017', { seed: true });
  displaysBefore = await asAdministrator(DISPLAYS);
  const client = await level.migrator();
  migrator = client;
  upgrade = await level.upgrade();
  pool = appPool('tries the tables and the function of 0018 as the runtime role', 2, level.appUrl);

  // What the staff tool will write: two releases and three channels as tinnox_definer, and one
  // assignment in each organisation as the migrator.
  const definer = (text: string, values: readonly unknown[]) => asDefiner(client, text, values);
  await definer(
    `INSERT INTO player_release (product, sequence, manifest_sha256, keyset_version)
     VALUES ($1, 12, $2, 1), ($1, 13, $3, 3)`,
    [PRODUCT, SHA_12, SHA_13],
  );
  await definer(
    `INSERT INTO player_channel (product, name, sequence, keyset_version)
     VALUES ($1, 'pilot', 13, 1), ($1, 'stable', 12, 2), ($1, 'held', NULL, 4)`,
    [PRODUCT],
  );
  await assign(a, 'pilot', null);
  await assign(b, 'stable', 12);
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

async function asAdministrator(sql: string): Promise<unknown[]> {
  if (level === undefined) throw new Error('no level database');
  const admin = await level.administrator();
  try {
    return (await admin.query<Record<string, unknown>>(sql)).rows;
  } finally {
    await admin.end();
  }
}

/** One statement as the migrator inside an organisation, in a transaction of its own. */
async function inOrg(org: typeof a, sql: string, values: unknown[]): Promise<void> {
  if (migrator === undefined) throw new Error('no migrator client');
  await migrator.query('BEGIN');
  try {
    await migrator.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
    await migrator.query(sql, values);
    await migrator.query('COMMIT');
  } catch (error) {
    await migrator.query('ROLLBACK');
    throw error;
  }
}

const assign = (org: typeof a, channel: string, pin: number | null, product = PRODUCT) =>
  inOrg(
    org,
    `INSERT INTO display_update (display_id, org_id, product, channel, pinned_sequence)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (display_id) DO UPDATE
       SET product = EXCLUDED.product, channel = EXCLUDED.channel,
           pinned_sequence = EXCLUDED.pinned_sequence`,
    [org.displayId, org.orgId, product, channel, pin],
  );

describe('migration 0018 on a database that already holds displays', () => {
  it('is applied on top of 0017, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied).toHaveLength(17);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    expect((await clients().level.upgrade()).applied).toEqual([]);
  });

  it('changes no display, and offers none an update until staff assign it', async () => {
    expect(await asAdministrator(DISPLAYS)).toEqual(displaysBefore);
    // Only the two rows this file assigned: the upgrade itself made none.
    expect(await asAdministrator('SELECT display_id FROM display_update ORDER BY 1')).toEqual(
      [a.displayId, b.displayId].sort().map((display_id) => ({ display_id })),
    );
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
  const columns = async (table: string, grantee: string, privilege: string) => {
    const { rows } = await clients().migrator.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.column_privileges
       WHERE table_schema = 'public' AND table_name = $1 AND grantee = $2 AND privilege_type = $3
       ORDER BY 1`,
      [table, grantee, privilege],
    );
    return rows.map((r) => r.column_name);
  };

  it('let tinnox_app read an assignment and write only the two alert columns', async () => {
    expect(await tablePrivileges('display_update', 'tinnox_app')).toEqual(['SELECT']);
    expect(await columns('display_update', 'tinnox_app', 'UPDATE')).toEqual([
      'alerted_at',
      'alerted_result',
    ]);
    expect(await columns('display_update', 'tinnox_app', 'INSERT')).toEqual([]);
    expect(await tablePrivileges('display_update', 'tinnox_definer')).toEqual([]);
  });

  it('give tinnox_app nothing on the releases and the channels', async () => {
    for (const table of ['player_release', 'player_channel']) {
      expect(await tablePrivileges(table, 'tinnox_app'), table).toEqual([]);
      for (const privilege of ['SELECT', 'INSERT', 'UPDATE']) {
        expect(await columns(table, 'tinnox_app', privilege), table).toEqual([]);
      }
    }
  });

  it('let tinnox_definer publish a release once, and create and move a channel', async () => {
    expect(await tablePrivileges('player_release', 'tinnox_definer')).toEqual(['INSERT', 'SELECT']);
    expect(await columns('player_release', 'tinnox_definer', 'UPDATE')).toEqual([]);
    expect(await tablePrivileges('player_channel', 'tinnox_definer')).toEqual(['INSERT', 'SELECT']);
    expect(await columns('player_channel', 'tinnox_definer', 'UPDATE')).toEqual([
      'keyset_version',
      'sequence',
    ]);
  });
});

describe('who reaches the releases and the channels', () => {
  it('not the runtime role, with or without an organisation', async () => {
    const { pool: app } = clients();
    for (const table of ['player_release', 'player_channel']) {
      expect(await pgCode(poolAsTx(databaseOn(app)).query(`SELECT 1 FROM ${table}`)), table).toBe(
        PG.insufficientPrivilege,
      );
      expect(
        await pgCode(withOrg(app, a.orgId, (tx) => tx.query(`SELECT 1 FROM ${table}`))),
        table,
      ).toBe(PG.insufficientPrivilege);
    }
  });

  it('not their owner either: with no policy, tinnox_migrator reads no row and writes none', async () => {
    const { migrator: client } = clients();
    expect((await client.query('SELECT 1 FROM player_release')).rowCount).toBe(0);
    expect((await client.query('SELECT 1 FROM player_channel')).rowCount).toBe(0);
    expect(
      await pgCode(
        client.query(
          `INSERT INTO player_release (product, sequence, manifest_sha256, keyset_version)
           VALUES ($1, 14, $2, 1)`,
          [PRODUCT, SHA_13],
        ),
      ),
    ).toBe(PG.rlsViolation);
    expect(
      (await client.query("UPDATE player_channel SET sequence = 12 WHERE name = 'pilot'")).rowCount,
    ).toBe(0);
  });

  it('tinnox_definer cannot change or remove a published release', async () => {
    const { migrator: client } = clients();
    expect(
      await pgCode(asDefiner(client, 'UPDATE player_release SET keyset_version = 9', [])),
    ).toBe(PG.insufficientPrivilege);
    expect(await pgCode(asDefiner(client, 'DELETE FROM player_release', []))).toBe(
      PG.insufficientPrivilege,
    );
    expect(await pgCode(asDefiner(client, 'DELETE FROM player_channel', []))).toBe(
      PG.insufficientPrivilege,
    );
  });
});

describe('sec.player_update_target, through playerUpdateTarget', () => {
  const target = (channel: string, pinnedSequence: number | null, product = PRODUCT) =>
    playerUpdateTarget(poolAsTx(databaseOn(clients().pool)), { product, channel, pinnedSequence });

  it('offers the release of the channel, with the higher of the two key set versions', async () => {
    // The release needs key set 3, the channel asks for 1.
    expect(await target('pilot', null)).toEqual({
      target: { sequence: 13, manifestSha256: SHA_13 },
      keysetVersion: 3,
    });
    // The release needs key set 1, the channel asks for 2.
    expect(await target('stable', null)).toEqual({
      target: { sequence: 12, manifestSha256: SHA_12 },
      keysetVersion: 2,
    });
  });

  it('offers the pinned release whatever the channel offers (UPD-05)', async () => {
    expect(await target('pilot', 12)).toEqual({
      target: { sequence: 12, manifestSha256: SHA_12 },
      keysetVersion: 1,
    });
    await asDefiner(
      clients().migrator,
      "UPDATE player_channel SET sequence = 12 WHERE name = 'held'",
    );
    try {
      expect((await target('held', 13))?.target?.sequence).toBe(13);
    } finally {
      await asDefiner(
        clients().migrator,
        "UPDATE player_channel SET sequence = NULL WHERE name = 'held'",
      );
    }
  });

  it('offers nothing, and still the key set version, for a channel with no release', async () => {
    expect(await target('held', null)).toEqual({ target: null, keysetVersion: 4 });
    // A pin that names no release offers nothing either.
    expect(await target('held', 99)).toEqual({ target: null, keysetVersion: 4 });
  });

  it('answers no row for a channel that does not exist, of this or another product', async () => {
    expect(await target('nightly', null)).toBeNull();
    expect(await target('pilot', null, 'player-device-other')).toBeNull();
    expect(await target('pilot', 13, 'player-device-other')).toBeNull();
  });

  it('runs inside the transaction that read the assignment, as the route calls it', async () => {
    await assign(b, 'stable', 12);
    const offered = await withOrg(clients().pool, b.orgId, async (tx) => {
      const { rows } = await tx.query<{
        product: string;
        channel: string;
        pinned_sequence: string | null;
      }>('SELECT product, channel, pinned_sequence FROM display_update WHERE display_id = $1', [
        b.displayId,
      ]);
      const row = rows[0];
      if (row === undefined) return 'no assignment';
      return playerUpdateTarget(tx, {
        product: row.product,
        channel: row.channel,
        pinnedSequence: row.pinned_sequence === null ? null : Number(row.pinned_sequence),
      });
    });
    expect(offered).toEqual({ target: { sequence: 12, manifestSha256: SHA_12 }, keysetVersion: 2 });
  });
});

describe('display_update', () => {
  // Each test starts from the two assignments as staff made them, with no alert claimed.
  beforeEach(async () => {
    for (const [org, channel, pin] of [
      [a, 'pilot', null],
      [b, 'stable', 12],
    ] as const) {
      await assign(org, channel, pin);
      await inOrg(
        org,
        'UPDATE display_update SET alerted_result = NULL, alerted_at = NULL WHERE display_id = $1',
        [org.displayId],
      );
    }
  });

  it('is read only inside its own organisation', async () => {
    const { pool: app } = clients();
    expect((await poolAsTx(databaseOn(app)).query('SELECT 1 FROM display_update')).rowCount).toBe(
      0,
    );
    for (const [mine, theirs] of [
      [a, b],
      [b, a],
    ] as const) {
      await withOrg(app, mine.orgId, async (tx) => {
        expect((await tx.query('SELECT display_id FROM display_update')).rows).toEqual([
          { display_id: mine.displayId },
        ]);
        const claimed = await tx.query(
          `UPDATE display_update SET alerted_result = 'f13', alerted_at = now()
           WHERE display_id = $1`,
          [theirs.displayId],
        );
        expect(claimed.rowCount).toBe(0);
      });
    }
    expect(
      await asAdministrator('SELECT 1 FROM display_update WHERE alerted_result IS NOT NULL'),
    ).toEqual([]);
  });

  it('lets the runtime role claim an alert, and change nothing else', async () => {
    const { pool: app } = clients();
    const inA = (sql: string) => pgCode(withOrg(app, a.orgId, (tx) => tx.query(sql)));
    expect(await inA("UPDATE display_update SET alerted_result = 'x13', alerted_at = now()")).toBe(
      'no error',
    );
    expect(await inA("UPDATE display_update SET channel = 'stable'")).toBe(
      PG.insufficientPrivilege,
    );
    expect(await inA('UPDATE display_update SET pinned_sequence = 13')).toBe(
      PG.insufficientPrivilege,
    );
    expect(await inA('DELETE FROM display_update')).toBe(PG.insufficientPrivilege);
    expect(
      await pgCode(
        withOrg(app, a.orgId, (tx) =>
          tx.query(
            `INSERT INTO display_update (display_id, org_id, product, channel)
             VALUES ($1, app_org_id(), $2, 'pilot')`,
            [a.displayId, PRODUCT],
          ),
        ),
      ),
    ).toBe(PG.insufficientPrivilege);
  });

  it('holds an alert to a result that raises one, with its time', async () => {
    const { pool: app } = clients();
    const claim = (result: string | null, at: string) =>
      pgViolation(
        withOrg(app, a.orgId, (tx) =>
          tx.query(`UPDATE display_update SET alerted_result = $1, alerted_at = ${at}`, [result]),
        ),
      );
    for (const result of ['i13', 'f', 'f0', 'f013', 'F13', 'f13 ', `f${'1'.repeat(16)}`]) {
      expect(await claim(result, 'now()'), result).toEqual({
        code: PG.check,
        constraint: 'display_update_alerted_shape',
      });
    }
    expect(await claim('d13', 'NULL')).toEqual({
      code: PG.check,
      constraint: 'display_update_alerted_pair',
    });
    expect(await claim(null, 'now()')).toEqual({
      code: PG.check,
      constraint: 'display_update_alerted_pair',
    });
    for (const result of ['f13', 'd1', 'e13', `x${'9'.repeat(15)}`]) {
      expect(await claim(result, 'now()'), result).toBeNull();
    }
  });

  it('points only at a channel and a release of its own product that exist', async () => {
    const violation = (channel: string, pin: number | null, product = PRODUCT) =>
      pgViolation(assign(a, channel, pin, product));
    expect(await violation('nightly', null)).toEqual({
      code: PG.foreignKey,
      constraint: 'display_update_channel_fk',
    });
    expect(await violation('pilot', 99)).toEqual({
      code: PG.foreignKey,
      constraint: 'display_update_pin_fk',
    });
    expect(await violation('pilot', null, 'player-device-other')).toEqual({
      code: PG.foreignKey,
      constraint: 'display_update_channel_fk',
    });
    // Another organisation's display is refused by the policy, not found by the foreign key.
    expect(
      await pgCode(
        inOrg(
          a,
          `INSERT INTO display_update (display_id, org_id, product, channel)
           VALUES ($1, $2, $3, 'pilot')`,
          [b.displayId, b.orgId, PRODUCT],
        ),
      ),
    ).toBe(PG.rlsViolation);
  });
});

describe('the shapes of a release and a channel', () => {
  const release = (product: string, sequence: number, sha: string, keyset: number) =>
    pgViolation(
      asDefiner(
        clients().migrator,
        `INSERT INTO player_release (product, sequence, manifest_sha256, keyset_version)
         VALUES ($1, $2, $3, $4)`,
        [product, sequence, sha, keyset],
      ),
    );
  const channel = (product: string, name: string, keyset: number, sequence: number | null = null) =>
    pgViolation(
      asDefiner(
        clients().migrator,
        `INSERT INTO player_channel (product, name, sequence, keyset_version)
         VALUES ($1, $2, $3, $4)`,
        [product, name, sequence, keyset],
      ),
    );
  const refused = (constraint: string) => ({ code: PG.check, constraint });

  it('refuse a release the pointer could not name', async () => {
    expect(await release('Player', 14, SHA_13, 1)).toEqual(refused('player_release_product_shape'));
    expect(await release(PRODUCT, 0, SHA_13, 1)).toEqual(refused('player_release_sequence_range'));
    expect(await release(PRODUCT, 1_000_000_000_000_000, SHA_13, 1)).toEqual(
      refused('player_release_sequence_range'),
    );
    expect(await release(PRODUCT, 14, SHA_13.toUpperCase(), 1)).toEqual(
      refused('player_release_manifest_shape'),
    );
    expect(await release(PRODUCT, 14, SHA_13.slice(1), 1)).toEqual(
      refused('player_release_manifest_shape'),
    );
    expect(await release(PRODUCT, 14, SHA_13, 0)).toEqual(refused('player_release_keyset_range'));
    // The same sequence is published once.
    expect(await release(PRODUCT, 13, SHA_12, 1)).toEqual({
      code: PG.unique,
      constraint: 'player_release_pkey',
    });
  });

  it('refuse a channel with a bad name, no key set version, or a release that does not exist', async () => {
    expect(await channel('Player', 'beta', 1)).toEqual(refused('player_channel_product_shape'));
    expect(await channel(PRODUCT, 'Beta', 1)).toEqual(refused('player_channel_name_shape'));
    expect(await channel(PRODUCT, 'b'.repeat(32), 1)).toEqual(refused('player_channel_name_shape'));
    expect(await channel(PRODUCT, 'beta', 0)).toEqual(refused('player_channel_keyset_range'));
    expect(await channel(PRODUCT, 'beta', 1, 99)).toEqual({
      code: PG.foreignKey,
      constraint: 'player_channel_release_fk',
    });
  });
});
