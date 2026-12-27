/**
 * Migration 0038: the sound setting of a screen (CMS-242; section 1 of
 * docs/sound-on-screens-design.md). It adds display.sound_muted and display.sound_volume with
 * constant defaults, one CHECK and the UPDATE of both for tinnox_app, and changes nothing else.
 *
 * Builds a database at the level before 0038 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), which leave screens of several organisations, paired, never paired and
 * deleted. It applies 0038 with the real runner and checks that every screen is as it was, muted
 * at the first volume; that the table was not rewritten; that the grants, the policies, the
 * triggers and every other constraint did not change; and, as the runtime role, which volumes are
 * stored and which are refused, and that no other organisation changes one.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MigrationResult } from '../src/migrate.ts';
import { withOrg, type Pool } from '../src/testing.ts';
import { atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { A, B } from './levels/seed-0004.ts';
import { PG, appPool, pgCode, pgViolation, testOrgId } from './support.ts';

const TARGET = '0038_display_sound.sql';
const CHECK = 'display_sound_volume_range';
const orgA = testOrgId(A.org);
const orgB = testOrgId(B.org);

interface TableFacts {
  readonly screens: Record<string, unknown>[];
  readonly file: Record<string, unknown>[];
  readonly constraints: Record<string, unknown>[];
  readonly policies: Record<string, unknown>[];
  readonly triggers: Record<string, unknown>[];
  readonly grants: string[];
}

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let before: TableFacts;
let after: TableFacts;

/** Every screen, and what guards the table, read as the administrator. */
async function facts(client: pg.Client): Promise<TableFacts> {
  const rows = async (sql: string) => (await client.query<Record<string, unknown>>(sql)).rows;
  return {
    screens: await rows('SELECT * FROM display ORDER BY id'),
    // A rewrite gives the table another file.
    file: await rows("SELECT pg_relation_filenode('public.display') AS node"),
    constraints: await rows(
      `SELECT conname AS name, pg_get_constraintdef(oid) AS definition, convalidated
       FROM pg_constraint WHERE conrelid = 'public.display'::regclass ORDER BY conname`,
    ),
    policies: await rows("SELECT * FROM pg_policies WHERE tablename = 'display'"),
    triggers: await rows(
      `SELECT tgname AS name, pg_get_triggerdef(oid) AS definition
       FROM pg_trigger WHERE tgrelid = 'public.display'::regclass AND NOT tgisinternal
       ORDER BY tgname`,
    ),
    grants: (
      await rows(
        `SELECT x.grantee::regrole::text || ' ' || x.privilege_type AS held
         FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) x
         WHERE c.oid = 'public.display'::regclass
         UNION ALL
         SELECT x.grantee::regrole::text || ' ' || x.privilege_type || ' ' || a.attname
         FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) x
         WHERE a.attrelid = 'public.display'::regclass
         ORDER BY 1`,
      )
    ).map((row) => String(row.held)),
  };
}

/** Sets a screen's sound as the runtime role, in the context of `org`. */
const setSound = (volume: number, org = orgA) => {
  if (pool === undefined) throw new Error('beforeAll did not finish');
  return withOrg(pool, org, (tx) =>
    tx.query('UPDATE display SET sound_muted = false, sound_volume = $2 WHERE id = $1', [
      A.published,
      volume,
    ]),
  );
};

beforeAll(async () => {
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });
  admin = await level.administrator();
  pool = appPool('sets the sound of screens as the runtime role after 0038', 2, level.appUrl);
  before = await facts(admin);
  upgrade = await level.upgrade();
  after = await facts(admin);
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

describe('migration 0038 on a database that already holds screens', () => {
  it('is applied on top of the level before it', () => {
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied[0]).toBe(TARGET);
  });

  it('keeps every screen to the value, muted at a volume of 50, and does not rewrite the table', () => {
    expect(before.screens.length).toBeGreaterThan(2);
    expect(before.screens.some((row) => row.deleted_at !== null)).toBe(true);
    expect(after.screens).toEqual(
      before.screens.map((row) => ({ ...row, sound_muted: true, sound_volume: 50 })),
    );
    expect(after.file).toEqual(before.file);
  });

  it('adds one check and the UPDATE of the two columns, and changes no other rule', () => {
    expect(after.constraints.filter(({ name }) => name !== CHECK)).toEqual(before.constraints);
    expect(after.constraints).toContainEqual(
      expect.objectContaining({ name: CHECK, convalidated: true }),
    );
    expect(before.policies.length).toBeGreaterThan(0);
    expect(after.policies).toEqual(before.policies);
    expect(after.triggers).toEqual(before.triggers);
    expect(after.grants.filter((held) => !before.grants.includes(held))).toEqual([
      'tinnox_app UPDATE sound_muted',
      'tinnox_app UPDATE sound_volume',
    ]);
    expect(before.grants.filter((held) => !after.grants.includes(held))).toEqual([]);
  });
});

describe('a screen’s sound after 0038, as the runtime role', () => {
  it('takes 0 to 100 and refuses one past each end and no value', async () => {
    for (const volume of [0, 1, 100]) {
      expect((await setSound(volume)).rowCount, String(volume)).toBe(1);
    }
    for (const volume of [-1, 101]) {
      expect(await pgViolation(setSound(volume)), String(volume)).toEqual({
        code: PG.check,
        constraint: CHECK,
      });
    }
    expect(await pgCode(setSound(null as unknown as number))).toBe(PG.notNull);
  });

  it('is never another organisation’s to change', async () => {
    expect((await setSound(10, orgB)).rowCount).toBe(0);
  });
});
