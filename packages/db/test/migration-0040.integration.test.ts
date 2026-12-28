/**
 * Migration 0040: what the server remembers about the runs of a display's player
 * (docs/licence-copied-players-design.md section 6.3). It adds eight columns to display_delivery,
 * two CHECKs and one partial index, and changes nothing else.
 *
 * Builds a database at the level before 0040 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), whose levels leave delivery rows of several displays. It applies 0040 with
 * the real runner and checks that every row is as it was, with the defaults; that the grants, the
 * policies, the triggers and every other constraint and index of the table did not change; that
 * the statements of an API from before 0040 still work; and, as the runtime role, which lists of
 * runs are taken and which are refused, and that no other organisation reads them.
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
import { B as B4 } from './levels/seed-0004.ts';
import { BEFORE_ALERTS_A } from './levels/seed-0013.ts';
import { PG, appPool, pgViolation, testOrgId } from './support.ts';

const TARGET = '0040_copied_players.sql';
const DISPLAY = BEFORE_ALERTS_A.display;
const orgA = testOrgId(BEFORE_ALERTS_A.org);

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let before: TableFacts;
let after: TableFacts;

function clients(): { level: LevelDatabase; admin: pg.Client; pool: Pool } {
  if (level === undefined || admin === undefined || pool === undefined) {
    throw new Error('beforeAll did not finish');
  }
  return { level, admin, pool };
}

type Facts = Record<string, unknown>[];
interface TableFacts {
  readonly rows: Facts;
  readonly constraints: Facts;
  readonly indexes: Facts;
  readonly triggers: Facts;
  readonly policies: Facts;
  readonly grants: Facts;
}

/** The rows of the table and what guards it, read as the administrator. */
async function facts(client: pg.Client): Promise<TableFacts> {
  const rows = async (sql: string) => (await client.query<Record<string, unknown>>(sql)).rows;
  return {
    rows: await rows('SELECT * FROM display_delivery ORDER BY display_id'),
    constraints: await rows(
      `SELECT conname AS name, pg_get_constraintdef(oid) AS definition, convalidated
       FROM pg_constraint WHERE conrelid = 'public.display_delivery'::regclass ORDER BY conname`,
    ),
    indexes: await rows(
      `SELECT indexname AS name, indexdef AS definition FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'display_delivery' ORDER BY indexname`,
    ),
    triggers: await rows(
      `SELECT tgname AS name, pg_get_triggerdef(oid) AS definition FROM pg_trigger
       WHERE tgrelid = 'public.display_delivery'::regclass AND NOT tgisinternal ORDER BY tgname`,
    ),
    policies: await rows("SELECT * FROM pg_policies WHERE tablename = 'display_delivery'"),
    grants: await rows(
      `SELECT grantee::text, privilege_type::text FROM information_schema.table_privileges
       WHERE table_schema = 'public' AND table_name = 'display_delivery' ORDER BY 1, 2`,
    ),
  };
}

const NEW_CHECKS = ['display_delivery_recent_runs_shape', 'display_delivery_run_returns_range'];
const NEW_INDEX = 'display_delivery_copies_idx';
const DEFAULTS = {
  recent_runs: null,
  recent_runs_at: null,
  run_returns: 0,
  run_returns_since: null,
  copies_first_seen_at: null,
  copies_last_seen_at: null,
  copies_recorded_for: null,
  copies_alerted_for: null,
};
/** What later files add to this table, which this test's upgrade applies too. */
const LATER_CHECKS = ['display_delivery_reported_sound_known'];
const without = (list: Facts, names: readonly string[]): Facts =>
  list.filter(({ name }) => !names.includes(String(name)));

beforeAll(async () => {
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });
  admin = await level.administrator();
  pool = appPool('stores runs as the runtime role after 0040', 2, level.appUrl);
  before = await facts(admin);
  upgrade = await level.upgrade();
  after = await facts(admin);
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

describe('migration 0040 on a database that already holds delivery rows', () => {
  it('is applied on top of the level before it, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    const again = await clients().level.upgrade();
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toContain(TARGET);
  });

  it('keeps every row to the value, each with no run, no return and no episode', () => {
    expect(before.rows.length).toBeGreaterThan(1);
    expect(before.rows.some((row) => row['last_heartbeat_at'] !== null)).toBe(true);
    // The upgrade also applies any later file, which may add columns of its own.
    expect(after.rows).toMatchObject(before.rows.map((row) => ({ ...row, ...DEFAULTS })));
  });

  it('adds two checks and one partial index, and no grant, policy, trigger or other constraint', () => {
    expect(without(after.constraints, [...NEW_CHECKS, ...LATER_CHECKS])).toEqual(
      before.constraints,
    );
    const added = after.constraints.filter(({ name }) => NEW_CHECKS.includes(String(name)));
    expect(added.map(({ name, convalidated }) => ({ name, convalidated }))).toEqual(
      NEW_CHECKS.map((name) => ({ name, convalidated: true })),
    );
    expect(without(after.indexes, [NEW_INDEX])).toEqual(before.indexes);
    expect(after.indexes.filter(({ name }) => name === NEW_INDEX)).toEqual([
      {
        name: NEW_INDEX,
        definition:
          'CREATE INDEX display_delivery_copies_idx ON public.display_delivery USING btree (org_id) WHERE (copies_first_seen_at IS NOT NULL)',
      },
    ]);
    expect(after.triggers).toEqual(before.triggers);
    expect(before.policies.length).toBeGreaterThan(0);
    expect(after.policies).toEqual(before.policies);
    expect(after.grants).toEqual(before.grants);
  });
});

/** The refusal of a statement on the seeded display, as the runtime role; null when it was taken. */
const write = (sql: string, values: unknown[] = []) =>
  pgViolation(
    withOrg(clients().pool, orgA, (tx) =>
      tx.query(`UPDATE display_delivery SET ${sql} WHERE display_id = '${DISPLAY}'`, values),
    ),
  );
const refused = (constraint: string) => ({ code: PG.check, constraint });

describe('the run columns after 0040, as the runtime role', () => {
  it('lets an API from before 0040 write a report as it did', async () => {
    expect(await write("last_seq = 7, player_state = 'idle', last_heartbeat_at = now()")).toBe(
      null,
    );
    const stored = await withOrg(clients().pool, orgA, async (tx) => {
      const { rows } = await tx.query(
        'SELECT last_seq, recent_runs, run_returns FROM display_delivery WHERE display_id = $1',
        [DISPLAY],
      );
      return rows;
    });
    expect(stored).toEqual([{ last_seq: '7', recent_runs: null, run_returns: 0 }]);
  });

  it('takes no list, empty lists, a report without a run, and up to sixteen runs', async () => {
    const runs = (n: number) => Array.from({ length: n }, () => randomUUID());
    const times = (n: number) => Array.from({ length: n }, () => new Date());
    const lists = (a: unknown, b: unknown) =>
      write('recent_runs = $1::uuid[], recent_runs_at = $2::timestamptz[]', [a, b]);
    for (const [a, b] of [
      [null, null],
      [[], []],
      [[null], times(1)],
      [[randomUUID(), null, randomUUID()], times(3)],
      [runs(16), times(16)],
    ]) {
      expect(await lists(a, b), JSON.stringify(a)).toBeNull();
    }
    const shape = refused('display_delivery_recent_runs_shape');
    for (const [a, b] of [
      [runs(17), times(17)],
      [runs(2), times(1)],
      [runs(1), times(2)],
      [[], times(1)],
      [runs(1), null],
      [null, times(1)],
      [[], null],
      [null, []],
    ]) {
      expect(await lists(a, b), JSON.stringify(a)).toMatchObject(shape);
    }
  });

  it('counts returns from none up, and never holds an unknown count', async () => {
    expect(await write('run_returns = 0')).toBeNull();
    expect(await write('run_returns = 32767')).toBeNull();
    expect(await write('run_returns = -1')).toMatchObject(
      refused('display_delivery_run_returns_range'),
    );
    expect(await write('run_returns = NULL')).toMatchObject({ code: PG.notNull });
  });

  it('shows and gives no other organisation the runs of a screen', async () => {
    const orgB = testOrgId(B4.org);
    const seen = await withOrg(clients().pool, orgB, async (tx) => {
      const read = await tx.query(
        'SELECT recent_runs FROM display_delivery WHERE display_id = $1',
        [DISPLAY],
      );
      const written = await tx.query(
        'UPDATE display_delivery SET run_returns = 5 WHERE display_id = $1',
        [DISPLAY],
      );
      return [read.rowCount, written.rowCount];
    });
    expect(seen).toEqual([0, 0]);
  });
});
