/**
 * Migration 0036: a publication may be manifest version 8 (CMS-199;
 * docs/portal-v2/schedule-event-dates.md section 5). It widens publication_manifest_shape by that
 * one version and changes nothing else.
 *
 * Builds a database at the level before 0036 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), whose levels leave publications of versions 1 and 7 with their asset and
 * map rows, and shows that this level refuses version 8. It applies 0036 with the real runner and
 * checks that no row changed and that the table was not rewritten, that the check differs by the
 * version only, and then, as the runtime role, which versions are taken and which are refused.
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
import { A, manifestOf } from './levels/seed-0004.ts';
import { PG, appPool, pgViolation, testOrgId } from './support.ts';

const TARGET = '0036_manifest_version_8.sql';
const SHAPE = 'publication_manifest_shape';

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let version8Before: Awaited<ReturnType<typeof pgViolation>>;
let before: Facts;
let after: Facts;

const refused = { code: PG.check, constraint: SHAPE };

function clients(): { level: LevelDatabase; admin: pg.Client; pool: Pool } {
  if (level === undefined || admin === undefined || pool === undefined) {
    throw new Error('beforeAll did not finish');
  }
  return { level, admin, pool };
}

type Rows = Record<string, unknown>[];

interface Facts {
  readonly rows: Rows[];
  /** Everything that guards publication: its constraints, policies, triggers and grants. */
  readonly constraints: Map<unknown, unknown>;
  readonly guards: Rows[];
  /** The table's file: a rewrite gives it another. */
  readonly file: Rows;
}

/** The publications with their asset and map rows, and what guards them, as the administrator. */
async function facts(client: pg.Client): Promise<Facts> {
  const rows = async (sql: string) => (await client.query<Record<string, unknown>>(sql)).rows;
  const constraints = await rows(
    `SELECT conname AS name, pg_get_constraintdef(oid) AS definition, convalidated AS validated
     FROM pg_constraint WHERE conrelid = 'public.publication'::regclass ORDER BY conname`,
  );
  return {
    rows: [
      await rows('SELECT * FROM publication ORDER BY id'),
      await rows('SELECT * FROM publication_asset ORDER BY publication_id, position'),
      await rows('SELECT * FROM publication_map_asset ORDER BY publication_id, position'),
    ],
    constraints: new Map(constraints.map(({ name, ...rest }) => [name, rest])),
    guards: [
      await rows("SELECT * FROM pg_policies WHERE tablename = 'publication'"),
      await rows(
        // 0044, which the upgrade applies too, gives one trigger a function of its own.
        `SELECT tgname, replace(pg_get_triggerdef(oid), 'publication_reject_change', 'reject_change')
                  AS definition, tgenabled FROM pg_trigger
         WHERE tgrelid = 'public.publication'::regclass AND NOT tgisinternal ORDER BY tgname`,
      ),
      await rows(
        `SELECT grantee::text, privilege_type::text FROM information_schema.table_privileges
         WHERE table_schema = 'public' AND table_name = 'publication' ORDER BY 1, 2`,
      ),
    ],
    file: await rows("SELECT pg_relation_filenode('public.publication') AS file"),
  };
}

/** A publication of 0004's published display whose manifest has `changes`, as the runtime role. */
const publish = (changes: Record<string, unknown>) => {
  const id = randomUUID();
  const manifest = { ...(JSON.parse(manifestOf(id, A.published)) as object), ...changes };
  return pgViolation(
    withOrg(clients().pool, testOrgId(A.org), (tx) =>
      tx.query(
        `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
         VALUES ($1, app_org_id(), $2, $3, $4, $5, $6)`,
        [id, A.published, A.playlist1, JSON.stringify(manifest), `l0036-${id}`, A.owner],
      ),
    ),
  );
};

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });
  admin = await level.administrator();
  pool = appPool('publishes as the runtime role around 0036', 2, level.appUrl);
  // Refused at the level before, in a transaction that rolls back.
  version8Before = await publish({ schemaVersion: 8 });
  before = await facts(admin);
  upgrade = await level.upgrade();
  after = await facts(admin);
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

describe('migration 0036 on a database that already holds publications', () => {
  it('is applied on top of the level before it, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    const again = await clients().level.upgrade();
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toContain(TARGET);
  });

  it('was needed: the level before refused a version 8 manifest', () => {
    expect(version8Before).toEqual(refused);
  });

  it('changes no publication and no asset or map row, and does not rewrite the table', () => {
    const versions = before.rows[0]?.map(
      (p) => (p.manifest as Record<string, unknown>).schemaVersion,
    );
    expect(new Set(versions)).toEqual(new Set([1, 7]));
    for (const table of before.rows) expect(table.length).toBeGreaterThan(0);
    expect(after.rows).toEqual(before.rows);
    expect(after.file).toEqual(before.file);
  });

  it('adds version 8 to the one check, and changes no other constraint, policy, trigger or grant', () => {
    const old = before.constraints.get(SHAPE) as { definition: string };
    expect(old.definition).toContain("'7'::text]");
    // 9 is 0038's, which this database is upgraded through.
    expect(after.constraints).toEqual(
      new Map(before.constraints).set(SHAPE, {
        definition: old.definition.replace("'7'::text]", "'7'::text, '8'::text, '9'::text]"),
        validated: true,
      }),
    );
    for (const guard of before.guards) expect(guard.length).toBeGreaterThan(0);
    expect(after.guards).toEqual(before.guards);
  });
});

describe('manifest versions after 0036, as the runtime role', () => {
  it('are 1 to 8', async () => {
    for (const schemaVersion of [1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(await publish({ schemaVersion }), String(schemaVersion)).toBeNull();
    }
  });

  it('are no other value, and version 8 is held to the rest of the check', async () => {
    for (const changes of [
      // 9 is a version since 0038.
      { schemaVersion: 10 },
      { schemaVersion: 0 },
      { schemaVersion: 80 },
      { schemaVersion: null },
      { schemaVersion: 8, assets: [] },
      { schemaVersion: 8, assets: null },
      { schemaVersion: 8, displayId: A.republished },
      { schemaVersion: 8, publicationId: randomUUID() },
    ]) {
      expect(await publish(changes), JSON.stringify(changes)).toEqual(refused);
    }
  });
});
