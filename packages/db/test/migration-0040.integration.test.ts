/**
 * Migration 0040: an event of a schedule shows a playlist or a layout (CMS-203;
 * docs/portal-v2/schedule-layouts.md sections 4.2 and 4.4). It lets schedule_event.playlist_id be
 * NULL and adds layout_id with a check, a foreign key and an index.
 *
 * Builds a database at the level before 0040 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), whose levels 0009 and 0037 leave a schedule with two events, applies 0040
 * with the real runner, and checks that each event keeps its playlist and that nothing else of the
 * table changed. Then, as the runtime role in two organisations: that an event has exactly one of
 * the two, that another organisation's layout is refused as one that never existed (row S1 of the
 * design's section 7), and what stops a layout or a playlist from being deleted.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrgTx } from '../src/index.ts';
import { withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { WEEKDAYS } from './levels/seed-0009.ts';
import { PG, appPool, createOrg, pgViolation, type TestOrg } from './support.ts';

const TARGET = '0040_schedule_event_layouts.sql';
const ONE_CONTENT = 'schedule_event_one_content';
const LAYOUT_FK = 'schedule_event_layout_fk';
const LAYOUT_INDEX = 'schedule_event_layout_idx';

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let before: Facts;
let after: Facts;
/** Two organisations, each with a schedule, a playlist and a layout of its own. */
let a: TestOrg;
let b: TestOrg;

function clients(): { level: LevelDatabase; admin: pg.Client; pool: Pool } {
  if (level === undefined || admin === undefined || pool === undefined) {
    throw new Error('beforeAll did not finish');
  }
  return { level, admin, pool };
}

type Rows = Record<string, unknown>[];

interface Facts {
  readonly events: Rows;
  readonly columns: Rows;
  readonly constraints: Rows;
  readonly indexes: Rows;
  /** The policies, triggers and grants of schedule_event. */
  readonly guards: Rows[];
  /** The table's file: a rewrite gives it another. */
  readonly file: Rows;
}

async function facts(client: pg.Client): Promise<Facts> {
  const rows = async (sql: string) => (await client.query<Record<string, unknown>>(sql)).rows;
  return {
    events: await rows('SELECT * FROM schedule_event ORDER BY schedule_id, position'),
    columns: await rows(
      `SELECT column_name::text AS name, data_type::text AS type, is_nullable::text AS nullable,
              column_default::text AS "default"
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'schedule_event' ORDER BY ordinal_position`,
    ),
    constraints: await rows(
      `SELECT conname AS name, pg_get_constraintdef(oid) AS definition, convalidated AS validated
       FROM pg_constraint WHERE conrelid = 'public.schedule_event'::regclass ORDER BY conname`,
    ),
    indexes: await rows(
      `SELECT indexname AS name, indexdef AS definition FROM pg_indexes
       WHERE tablename = 'schedule_event' ORDER BY 1`,
    ),
    guards: [
      await rows("SELECT * FROM pg_policies WHERE tablename = 'schedule_event'"),
      await rows(
        `SELECT tgname, pg_get_triggerdef(oid) AS definition, tgenabled FROM pg_trigger
         WHERE tgrelid = 'public.schedule_event'::regclass AND NOT tgisinternal ORDER BY tgname`,
      ),
      await rows(
        `SELECT grantee::text, privilege_type::text FROM information_schema.table_privileges
         WHERE table_schema = 'public' AND table_name = 'schedule_event' ORDER BY 1, 2`,
      ),
    ],
    file: await rows("SELECT pg_relation_filenode('public.schedule_event') AS file"),
  };
}

/** `work` as the runtime role of `org`: what refused it, or null. */
const violation = (org: TestOrg, work: (tx: OrgTx) => Promise<unknown>) =>
  pgViolation(withOrg(clients().pool, org.orgId, work));

interface Content {
  readonly playlistId?: string;
  readonly layoutId?: string;
}

/** One more event of the organisation's schedule, showing `content`. */
let position = 0;
const insertEvent = (tx: OrgTx, org: TestOrg, { playlistId, layoutId }: Content, at?: number) =>
  tx.query(
    `INSERT INTO schedule_event
       (schedule_id, position, org_id, playlist_id, layout_id, days, start_time, end_time)
     VALUES ($1, $2, app_org_id(), $3, $4, $5, '09:00', '17:00')`,
    [org.scheduleId, at ?? (position += 1), playlistId ?? null, layoutId ?? null, WEEKDAYS],
  );
const add = (org: TestOrg, content: Content) =>
  violation(org, (tx) => insertEvent(tx, org, content));

async function insertId(org: TestOrg, sql: string): Promise<string> {
  const { rows } = await withOrg(clients().pool, org.orgId, (tx) =>
    tx.query<{ id: string }>(`${sql} RETURNING id`, [`0040 ${randomUUID()}`]),
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('insert returned no row');
  return id;
}
const newLayout = (org: TestOrg) =>
  insertId(org, 'INSERT INTO layout (org_id, name) VALUES (app_org_id(), $1)');
const newPlaylist = (org: TestOrg) =>
  insertId(org, 'INSERT INTO playlist (org_id, name) VALUES (app_org_id(), $1)');

beforeAll(async () => {
  const levels = await currentLevels();
  const at = levels.findIndex((l) => l.file === TARGET);
  const [prior, target] = [levels[at - 1], levels[at]];
  if (prior === undefined || target === undefined) throw new Error(`${TARGET} is not a level`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });
  admin = await level.administrator();
  before = await facts(admin);
  upgrade = await level.applyThrough(target);
  after = await facts(admin);
  await level.upgrade();
  pool = appPool('writes events with layouts as the runtime role after 0040', 2, level.appUrl);
  const migrator = await level.migrator();
  try {
    a = await createOrg(migrator, 'Event layouts one');
    b = await createOrg(migrator, 'Event layouts two');
  } finally {
    await migrator.end();
  }
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

describe('migration 0040 on a database that already holds schedules', () => {
  it('is applied on top of the level before it, once', async () => {
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied).toEqual([TARGET]);
    const again = await clients().level.upgrade();
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toContain(TARGET);
  });

  it('leaves every event with its playlist and no layout, and does not rewrite the table', () => {
    expect(before.events).toHaveLength(2);
    for (const event of before.events) expect(event.playlist_id).toEqual(expect.any(String));
    expect(after.events).toEqual(before.events.map((event) => ({ ...event, layout_id: null })));
    expect(after.file).toEqual(before.file);
  });

  it('changes the one column and adds the column, the check, the key and the index, and nothing else', () => {
    expect(after.columns).toEqual([
      ...before.columns.map((c) => (c.name === 'playlist_id' ? { ...c, nullable: 'YES' } : c)),
      { name: 'layout_id', type: 'uuid', nullable: 'YES', default: null },
    ]);
    expect(before.columns).toContainEqual(
      expect.objectContaining({ name: 'playlist_id', nullable: 'NO' }),
    );
    const added = after.constraints.filter((c) => c.name === ONE_CONTENT || c.name === LAYOUT_FK);
    expect(added).toEqual([
      {
        name: LAYOUT_FK,
        definition: 'FOREIGN KEY (layout_id, org_id) REFERENCES layout(id, org_id)',
        validated: true,
      },
      {
        name: ONE_CONTENT,
        definition: 'CHECK ((num_nonnulls(playlist_id, layout_id) = 1))',
        validated: true,
      },
    ]);
    expect(after.constraints.filter((c) => !added.includes(c))).toEqual(before.constraints);
    const index = after.indexes.filter((i) => i.name === LAYOUT_INDEX);
    expect(index).toEqual([
      {
        name: LAYOUT_INDEX,
        definition: `CREATE INDEX ${LAYOUT_INDEX} ON public.schedule_event USING btree (layout_id) WHERE (layout_id IS NOT NULL)`,
      },
    ]);
    expect(after.indexes.filter((i) => !index.includes(i))).toEqual(before.indexes);
    for (const guard of before.guards) expect(guard.length).toBeGreaterThan(0);
    expect(after.guards).toEqual(before.guards);
  });
});

describe('what an event shows after 0040, as the runtime role', () => {
  it('is a playlist or a layout, never both and never neither', async () => {
    expect(await add(a, { playlistId: a.playlistId })).toBeNull();
    // It also passes schedule_event_playlist_guard, which finds no playlist to judge.
    expect(await add(a, { layoutId: a.layoutId })).toBeNull();
    const refused = { code: PG.check, constraint: ONE_CONTENT };
    expect(await add(a, { playlistId: a.playlistId, layoutId: a.layoutId })).toEqual(refused);
    expect(await add(a, {})).toEqual(refused);
  });
});

describe("another organisation's layout (S1)", () => {
  /** Every field of the error PostgreSQL sent, with the id that was asked for blanked. */
  async function refusal(org: TestOrg, layoutId: string): Promise<Record<string, unknown>> {
    try {
      // The same position each time: a refused event leaves it free.
      await withOrg(clients().pool, org.orgId, (tx) => insertEvent(tx, org, { layoutId }, 49));
    } catch (error) {
      const { message, stack: _stack, ...fields } = error as pg.DatabaseError;
      return Object.fromEntries(
        Object.entries({ ...fields, message }).map(([name, value]) => [
          name,
          typeof value === 'string' ? value.replaceAll(layoutId, '<the id>') : value,
        ]),
      );
    }
    throw new Error(`organisation ${org.orgId} stored an event with layout ${layoutId}`);
  }

  it('is refused by the foreign key exactly as an id that was never issued, from either side', async () => {
    for (const [org, other] of [
      [a, b],
      [b, a],
    ] as const) {
      const foreign = await refusal(org, other.layoutId);
      const unknown = await refusal(org, randomUUID());
      expect(foreign).toMatchObject({
        code: PG.foreignKey,
        constraint: LAYOUT_FK,
        table: 'schedule_event',
      });
      expect(foreign).toEqual(unknown);
      // The id is the only difference: the organisation's own layout is stored.
      expect(await add(org, { layoutId: org.layoutId })).toBeNull();
    }
  });
});

describe('deleting what an event shows', () => {
  it('a layout is refused while an event names it, and goes once the event is gone', async () => {
    const layoutId = await newLayout(a);
    const remove = () =>
      violation(a, (tx) => tx.query('DELETE FROM layout WHERE id = $1', [layoutId]));
    expect(await add(a, { layoutId })).toBeNull();
    expect(await remove()).toEqual({ code: PG.foreignKey, constraint: LAYOUT_FK });
    await withOrg(clients().pool, a.orgId, (tx) =>
      tx.query('DELETE FROM schedule_event WHERE layout_id = $1', [layoutId]),
    );
    expect(await remove()).toBeNull();
    const left = await clients().admin.query('SELECT 1 FROM layout WHERE id = $1', [layoutId]);
    expect(left.rows).toEqual([]);
  });

  it('a playlist is judged as before: refused while an event names it, whatever events with a layout there are', async () => {
    const used = await newPlaylist(a);
    const unused = await newPlaylist(a);
    const softDelete = (id: string) =>
      violation(a, (tx) => tx.query('UPDATE playlist SET deleted_at = now() WHERE id = $1', [id]));
    expect(await add(a, { layoutId: a.layoutId })).toBeNull();
    expect(await add(a, { playlistId: used })).toBeNull();
    expect(await softDelete(used)).toEqual({
      code: PG.restrict,
      constraint: 'playlist_delete_guard',
    });
    expect(await softDelete(unused)).toBeNull();
    expect(await add(a, { playlistId: unused })).toEqual({
      code: PG.restrict,
      constraint: 'schedule_event_playlist_guard',
    });
  });
});

describe('the schedules that name a layout', () => {
  it('are found through the index on layout_id, under row-level security', async () => {
    // On a table this small the planner would read it whole: the SET leaves it the indexes.
    const { rows } = await withOrg(clients().pool, a.orgId, async (tx) => {
      await tx.query('SET LOCAL enable_seqscan = off');
      return tx.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN (COSTS OFF)
         SELECT DISTINCT e.schedule_id FROM schedule_event e
         WHERE e.layout_id = $1 AND e.org_id = app_org_id()`,
        [a.layoutId],
      );
    });
    const plan = rows.map((r) => r['QUERY PLAN']).join('\n');
    expect(plan).toContain(LAYOUT_INDEX);
    expect(plan).toMatch(/Index Cond: \(layout_id = /);
  });
});
