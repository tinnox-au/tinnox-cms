/**
 * Migration 0030: maps on screens (CMS-117; docs/wayfinding-plan.md section 6.5, step 3.1). It
 * widens app_type_known with 'wayfinding' and publication_manifest_shape with version 7, and adds
 * publication_map_asset: the row that ties a published map version to its publication, with
 * publication_asset's rules (added only with its publication and as the manifest lists it,
 * immutable, the tenant policy) and the map's size and hash held to the stored document's.
 *
 * Builds a database at the level before 0030 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), shows that the level before refuses a Wayfinding app and a version 7
 * manifest, applies 0030 with the real runner, checks that no app, publication or asset row
 * changed, and then, as the runtime role, every row the new table takes and every row it refuses.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { BEFORE_ALERTS_A as A, BEFORE_ALERTS_B as B } from './levels/seed-0013.ts';
import { MAPS, VERSIONS } from './levels/seed-0027.ts';
import { PG, appPool, pgViolation, testOrgId } from './support.ts';

const TARGET = '0030_wayfinding_on_screens.sql';
const TABLE = 'publication_map_asset';

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let rowsBefore: Record<string, unknown[]>;
let appBefore: Awaited<ReturnType<typeof pgViolation>>;
let version7Before: Awaited<ReturnType<typeof pgViolation>>;
/** A playlist of A, planted by this test: a publication names one. */
let playlist: string;
/** What the database holds of each seeded version's public document. */
let stored: Map<string, { bytes: number; sha256: string }>;

const orgA = testOrgId(A.org);
const refused = { code: PG.restrict, constraint: null };
const check = (constraint: string) => ({ code: PG.check, constraint });

function clients(): { level: LevelDatabase; admin: pg.Client; pool: Pool } {
  if (level === undefined || admin === undefined || pool === undefined) {
    throw new Error('beforeAll did not finish');
  }
  return { level, admin, pool };
}

async function rows(client: pg.Client): Promise<Record<string, unknown[]>> {
  return {
    app: (await client.query('SELECT * FROM app ORDER BY id')).rows,
    publication: (await client.query('SELECT * FROM publication ORDER BY id')).rows,
    publication_asset: (
      await client.query('SELECT * FROM publication_asset ORDER BY publication_id, position')
    ).rows,
  };
}

const SETTINGS = {
  mapId: MAPS.campus.id,
  hereRef: 'gate-3',
  facingDegrees: 90,
  categories: [],
  linkId: null,
};

/** Inserts an app of `type` as the runtime role in A. */
const app = (type: string) =>
  pgViolation(
    withOrg(clients().pool, orgA, (tx) =>
      tx.query(`INSERT INTO app (org_id, type, name, settings) VALUES ($1, $2, $3, $4)`, [
        A.org,
        type,
        `Level 0030 ${type}`,
        JSON.stringify(SETTINGS),
      ]),
    ),
  );

/** The wayfinding item of `version`, with the size and hash the database stores for it. */
function wayfinding(version: string, map: Record<string, unknown> = {}): Record<string, unknown> {
  const facts = stored.get(version) ?? { bytes: 2, sha256: 'ab'.repeat(32) };
  return {
    kind: 'wayfinding',
    appId: randomUUID(),
    durationMs: 60000,
    map: { assetId: version, bytes: facts.bytes, sha256: facts.sha256, ...map },
    hereRef: 'gate-3',
    facingDegrees: 90,
    categories: [],
    code: null,
  };
}

const clock = {
  kind: 'app',
  appId: randomUUID(),
  durationMs: 5000,
  content: { type: 'clock', settings: {} },
};

function manifest(id: string, assets: readonly unknown[], schemaVersion = 7): string {
  return JSON.stringify({
    schemaVersion,
    publicationId: id,
    displayId: A.display,
    createdAt: '2026-12-21T00:00:00.000Z',
    canvas: { width: 1920, height: 1080 },
    contentRect: null,
    muted: true,
    timeZone: 'Australia/Melbourne',
    transition: 'cut',
    shuffle: false,
    rotation: 0,
    workingHours: null,
    assets,
  });
}

/**
 * A publication of A's display holding `assets` and, in the same transaction as the runtime role,
 * the map rows `mapRows` ([position, version id, the row's org_id when not A's]); the violation,
 * or null when stored, and the publication's id.
 */
async function publish(
  assets: readonly unknown[],
  mapRows: readonly (readonly [number, string, string?])[],
  schemaVersion = 7,
): Promise<{ id: string; violation: Awaited<ReturnType<typeof pgViolation>> }> {
  const id = randomUUID();
  const violation = await pgViolation(
    withOrg(clients().pool, orgA, async (tx) => {
      await tx.query(
        `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          A.org,
          A.display,
          playlist,
          manifest(id, assets, schemaVersion),
          `l0030-${id}`,
          A.owner,
        ],
      );
      for (const [position, version, rowOrg] of mapRows) {
        await tx.query(
          `INSERT INTO ${TABLE} (publication_id, position, org_id, map_version_id) VALUES ($1, $2, $3, $4)`,
          [id, position, rowOrg ?? A.org, version],
        );
      }
    }),
  );
  return { id, violation };
}

const asApp = (org: string, sql: string, values: unknown[]) =>
  pgViolation(withOrg(clients().pool, testOrgId(org), (tx) => tx.query(sql, values)));

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });
  admin = await level.administrator();
  pool = appPool('writes maps on screens as the runtime role around 0030', 2, level.appUrl);

  playlist = randomUUID();
  await withOrg(pool, orgA, (tx) =>
    tx.query(`INSERT INTO playlist (id, org_id, name) VALUES ($1, $2, 'Level 0030 test')`, [
      playlist,
      A.org,
    ]),
  );
  const versions = await admin.query<{ id: string; bytes: number; sha256: string }>(
    `SELECT id, public_bytes AS bytes, encode(public_sha256, 'hex') AS sha256
     FROM wayfinding_map_version WHERE published`,
  );
  stored = new Map(versions.rows.map((v) => [v.id, { bytes: v.bytes, sha256: v.sha256 }]));

  // Refused at the level before, each in a transaction that rolls back.
  appBefore = await app('wayfinding');
  version7Before = (await publish([wayfinding(VERSIONS.current.id)], [])).violation;

  rowsBefore = await rows(admin);
  upgrade = await level.upgrade();
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

describe('migration 0030 on a database that already holds maps and publications', () => {
  it('is applied on top of the level before it, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    const again = await clients().level.upgrade();
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toContain(TARGET);
  });

  it('was needed: the level before refused a Wayfinding app and a version 7 manifest', () => {
    expect(appBefore).toEqual(check('app_type_known'));
    expect(version7Before).toEqual(check('publication_manifest_shape'));
  });

  it('changes no app, no publication and no asset row, and starts with no map row', async () => {
    expect(rowsBefore.app?.length).toBeGreaterThanOrEqual(1);
    expect(rowsBefore.publication?.length).toBeGreaterThanOrEqual(3);
    expect(await rows(clients().admin)).toEqual(rowsBefore);
    const count = await clients().admin.query(`SELECT count(*)::int AS n FROM ${TABLE}`);
    expect(count.rows).toEqual([{ n: 0 }]);
  });

  it('leaves the two widened checks validated, and the new table closed as its twin is', async () => {
    const { admin: a } = clients();
    const checks = await a.query<{ conname: string; convalidated: boolean }>(
      `SELECT conname, convalidated FROM pg_constraint
       WHERE conname IN ('app_type_known', 'publication_manifest_shape') ORDER BY conname`,
    );
    expect(checks.rows).toEqual([
      { conname: 'app_type_known', convalidated: true },
      { conname: 'publication_manifest_shape', convalidated: true },
    ]);
    const table = await a.query(
      `SELECT c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
              pg_get_userbyid(c.relowner)::text AS owner,
              ARRAY(SELECT polname::text FROM pg_policy WHERE polrelid = c.oid) AS policies,
              ARRAY(SELECT tgname::text FROM pg_trigger
                    WHERE tgrelid = c.oid AND NOT tgisinternal ORDER BY tgname) AS triggers
       FROM pg_class c WHERE c.oid = 'public.${TABLE}'::regclass`,
    );
    expect(table.rows).toEqual([
      {
        enabled: true,
        forced: true,
        owner: 'tinnox_migrator',
        policies: ['tenant_isolation'],
        triggers: [
          'publication_map_asset_immutable',
          'publication_map_asset_insert_guard',
          'publication_map_asset_no_truncate',
        ],
      },
    ]);
    const guard = await a.query(
      `SELECT pg_get_userbyid(proowner)::text AS owner, prosecdef AS definer, proconfig AS config,
              proacl::text[] AS acl
       FROM pg_proc WHERE oid = 'public.publication_map_asset_guard()'::regprocedure`,
    );
    const facts = guard.rows[0] as { acl: string[] | null } | undefined;
    expect(guard.rows[0]).toMatchObject({
      owner: 'tinnox_migrator',
      definer: false,
      config: ['search_path=pg_catalog, pg_temp'],
    });
    // No grant to PUBLIC (an entry that starts with '=').
    expect((facts?.acl ?? []).some((entry) => entry.startsWith('='))).toBe(false);
    const grants = await a.query<{ grantee: string; privilege_type: string }>(
      `SELECT grantee::text, privilege_type::text FROM information_schema.role_table_grants
       WHERE table_schema = 'public' AND table_name = $1 AND grantee <> 'tinnox_migrator'
       ORDER BY grantee, privilege_type`,
      [TABLE],
    );
    expect(grants.rows).toEqual([
      { grantee: 'tinnox_app', privilege_type: 'INSERT' },
      { grantee: 'tinnox_app', privilege_type: 'SELECT' },
    ]);
  });
});

describe('the widened checks after 0030, as the runtime role', () => {
  it('take a Wayfinding app and still refuse an unknown type', async () => {
    expect(await app('wayfinding')).toBeNull();
    expect(await app('kiosk')).toEqual(check('app_type_known'));
  });

  it('take a version 7 manifest and still refuse a version no migration allows', async () => {
    expect((await publish([wayfinding(VERSIONS.current.id)], [])).violation).toBeNull();
    // 8 and 9 are versions since 0036 and 0038, which this database is upgraded through.
    expect((await publish([clock], [], 10)).violation).toEqual(check('publication_manifest_shape'));
    expect((await publish([clock], [], 0)).violation).toEqual(check('publication_manifest_shape'));
  });
});

describe('publication_map_asset after 0030, as the runtime role', () => {
  const current = VERSIONS.current.id;

  it('takes the version a wayfinding item names, at the item’s position', async () => {
    const { id, violation } = await publish(
      [clock, wayfinding(current), wayfinding(VERSIONS.first.id)],
      [
        [1, current],
        [2, VERSIONS.first.id],
      ],
    );
    expect(violation).toBeNull();
    const kept = await clients().admin.query(
      `SELECT position, org_id, map_version_id FROM ${TABLE} WHERE publication_id = $1 ORDER BY position`,
      [id],
    );
    expect(kept.rows).toEqual([
      { position: 1, org_id: A.org, map_version_id: current },
      { position: 2, org_id: A.org, map_version_id: VERSIONS.first.id },
    ]);
  });

  it('[B28.1] refuses another version at the item’s position, and a position the manifest lacks', async () => {
    expect((await publish([wayfinding(current)], [[0, VERSIONS.first.id]])).violation).toEqual(
      refused,
    );
    expect((await publish([wayfinding(current)], [[1, current]])).violation).toEqual(refused);
    // The last item is what a negative index reads, so the guard alone would take it.
    expect((await publish([wayfinding(current)], [[-1, current]])).violation).toEqual(
      check('publication_map_asset_position_range'),
    );
  });

  it('refuses a row at the position of an item that is not a wayfinding item', async () => {
    // An app item that carries a map object, and a kind spelled otherwise.
    const withMap = { ...clock, map: wayfinding(current).map };
    expect((await publish([withMap], [[0, current]])).violation).toEqual(refused);
    expect(
      (await publish([{ ...wayfinding(current), kind: 'Wayfinding' }], [[0, current]])).violation,
    ).toEqual(refused);
    // An item with no map at all: the test is NULL, which refuses.
    const { map: _map, ...noMap } = wayfinding(current);
    expect((await publish([noMap], [[0, current]])).violation).toEqual(refused);
    // An item with no kind and the right map: only the kind test stands in its way, and it is
    // NULL there, not false.
    const { kind: _kind, ...noKind } = wayfinding(current);
    expect((await publish([noKind], [[0, current]])).violation).toEqual(refused);
  });

  it('[B28.1] refuses a manifest that promises other bytes than the stored document’s', async () => {
    const facts = stored.get(current);
    if (facts === undefined) throw new Error('the current version is not seeded');
    expect(
      (await publish([wayfinding(current, { bytes: facts.bytes + 1 })], [[0, current]])).violation,
    ).toEqual(refused);
    expect(
      (await publish([wayfinding(current, { sha256: 'ab'.repeat(32) })], [[0, current]])).violation,
    ).toEqual(refused);
    expect(
      (await publish([wayfinding(current, { bytes: String(facts.bytes) })], [[0, current]]))
        .violation,
    ).toEqual(refused);
  });

  it('refuses a draft, which has no public document', async () => {
    expect(
      (await publish([wayfinding(VERSIONS.draft.id)], [[0, VERSIONS.draft.id]])).violation,
    ).toEqual(refused);
  });

  it('refuses a row added after its publication’s transaction', async () => {
    const { id, violation } = await publish([wayfinding(current)], []);
    expect(violation).toBeNull();
    expect(
      await asApp(
        A.org,
        `INSERT INTO ${TABLE} (publication_id, position, org_id, map_version_id) VALUES ($1, 0, $2, $3)`,
        [id, A.org, current],
      ),
    ).toEqual(refused);
  });

  it('refuses another organisation’s version, and a row in another organisation’s name', async () => {
    const theirs = VERSIONS.ofSwitchedOff.id;
    // B's version as A's row: A's guard does not see it, so it matches nothing.
    const asOurs = (await publish([wayfinding(theirs)], [[0, theirs]])).violation;
    expect(asOurs).not.toBeNull();
    expect([PG.restrict, PG.foreignKey]).toContain(asOurs?.code);
    // A row in B's name for A's publication.
    const inB = (await publish([wayfinding(theirs)], [[0, theirs, B.org]])).violation;
    expect(inB).not.toBeNull();
    expect([PG.rlsViolation, PG.restrict, PG.foreignKey]).toContain(inB?.code);
    // And a later transaction under B finds no publication of its own to add to.
    const { id, violation } = await publish([wayfinding(current)], []);
    expect(violation).toBeNull();
    expect(
      await asApp(
        B.org,
        `INSERT INTO ${TABLE} (publication_id, position, org_id, map_version_id) VALUES ($1, 0, $2, $3)`,
        [id, B.org, theirs],
      ),
    ).not.toBeNull();
  });

  it('shows an organisation its own rows only', async () => {
    const { id, violation } = await publish([wayfinding(current)], [[0, current]]);
    expect(violation).toBeNull();
    const seen = (org: string) =>
      withOrg(clients().pool, testOrgId(org), (tx) =>
        tx.query(`SELECT 1 FROM ${TABLE} WHERE publication_id = $1`, [id]),
      );
    expect((await seen(A.org)).rowCount).toBe(1);
    expect((await seen(B.org)).rowCount).toBe(0);
  });

  it('keeps a row as written: no role changes or removes one', async () => {
    const { id, violation } = await publish([wayfinding(current)], [[0, current]]);
    expect(violation).toBeNull();
    const denied = { code: PG.insufficientPrivilege, constraint: null };
    expect(
      await asApp(A.org, `UPDATE ${TABLE} SET position = 3 WHERE publication_id = $1`, [id]),
    ).toEqual(denied);
    expect(await asApp(A.org, `DELETE FROM ${TABLE} WHERE publication_id = $1`, [id])).toEqual(
      denied,
    );
    // The owner too, inside the organisation, where it sees the row.
    const migrator = await clients().level.migrator();
    try {
      for (const sql of [
        `UPDATE ${TABLE} SET position = 3 WHERE publication_id = $1`,
        `DELETE FROM ${TABLE} WHERE publication_id = $1`,
      ]) {
        await migrator.query('BEGIN');
        await migrator.query("SELECT set_config('app.org_id', $1, true)", [A.org]);
        expect(await pgViolation(migrator.query(sql, [id]))).toEqual(refused);
        await migrator.query('ROLLBACK');
      }
      expect(await pgViolation(migrator.query(`TRUNCATE ${TABLE}`))).toEqual(refused);
    } finally {
      await migrator.end();
    }
  });

  it('keeps a version that a publication names from being removed', async () => {
    const { violation } = await publish([wayfinding(current)], [[0, current]]);
    expect(violation).toBeNull();
    const migrator = await clients().level.migrator();
    try {
      await migrator.query('BEGIN');
      await migrator.query("SELECT set_config('app.org_id', $1, true)", [A.org]);
      // 0027's guard refuses a change of a version; lifted here as a later removal tool would.
      await migrator.query('ALTER TABLE wayfinding_map_version DISABLE TRIGGER USER');
      const removal = await pgViolation(
        migrator.query('DELETE FROM wayfinding_map_version WHERE id = $1', [current]),
      );
      await migrator.query('ROLLBACK');
      expect(removal?.code).toBe(PG.foreignKey);
    } finally {
      await migrator.end();
    }
  });
});
