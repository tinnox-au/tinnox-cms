/**
 * Migration 0037: an event of a schedule may have a first and a last day (CMS-199;
 * docs/portal-v2/schedule-event-dates.md section 5). It adds two nullable columns and two checks to
 * schedule_event and changes nothing else.
 *
 * Builds a database at the level before 0037 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), whose level 0009 leaves a schedule with a weekly event, applies 0037 with
 * the real runner, and checks that the event has no dates, that nothing else of the table changed
 * and that it was not rewritten. Then, as the runtime role, which dates are stored and which are
 * refused, and that an event's row still cannot be updated.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { A as A4, B as B4 } from './levels/seed-0004.ts';
import { A as A9, WEEKDAYS } from './levels/seed-0009.ts';
import { PG, appPool, pgViolation, testOrgId } from './support.ts';

const TARGET = '0037_schedule_event_dates.sql';
const ORDER = 'schedule_event_dates_order';
const YEAR = 'schedule_event_dates_year';

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let before: Facts;
let after: Facts;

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
  /** The policies, triggers, indexes and grants of schedule_event. */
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
    guards: [
      await rows("SELECT * FROM pg_policies WHERE tablename = 'schedule_event'"),
      await rows(
        `SELECT tgname, pg_get_triggerdef(oid) AS definition, tgenabled FROM pg_trigger
         WHERE tgrelid = 'public.schedule_event'::regclass AND NOT tgisinternal ORDER BY tgname`,
      ),
      await rows("SELECT indexdef FROM pg_indexes WHERE tablename = 'schedule_event' ORDER BY 1"),
      await rows(
        `SELECT grantee::text, privilege_type::text FROM information_schema.table_privileges
         WHERE table_schema = 'public' AND table_name = 'schedule_event' ORDER BY 1, 2`,
      ),
    ],
    file: await rows("SELECT pg_relation_filenode('public.schedule_event') AS file"),
  };
}

/** One more event of 0009's schedule with these dates, as the runtime role of organisation A. */
let position = 10;
const add = (startDate: string | null, endDate: string | null) =>
  pgViolation(
    withOrg(clients().pool, testOrgId(A4.org), (tx) =>
      tx.query(
        `INSERT INTO schedule_event
           (schedule_id, position, org_id, playlist_id, days, start_time, end_time, start_date, end_date)
         VALUES ($1, $2, app_org_id(), $3, $4, '09:00', '17:00', $5, $6)`,
        [A9.schedule, (position += 1), A4.playlist2, WEEKDAYS, startDate, endDate],
      ),
    ),
  );

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });
  admin = await level.administrator();
  pool = appPool('writes events as the runtime role after 0037', 2, level.appUrl);
  before = await facts(admin);
  upgrade = await level.upgrade();
  after = await facts(admin);
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

describe('migration 0037 on a database that already holds schedules', () => {
  it('is applied on top of the level before it, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    const again = await clients().level.upgrade();
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toContain(TARGET);
  });

  it('leaves every event as it was, without dates, and does not rewrite the table', () => {
    expect(before.events.length).toBeGreaterThan(0);
    expect(after.events).toEqual(
      before.events.map((event) => ({ ...event, start_date: null, end_date: null })),
    );
    expect(after.file).toEqual(before.file);
  });

  it('adds the two columns and the two checks, and no other column, constraint, policy, trigger, index or grant', () => {
    expect(after.columns).toEqual([
      ...before.columns,
      { name: 'start_date', type: 'date', nullable: 'YES', default: null },
      { name: 'end_date', type: 'date', nullable: 'YES', default: null },
    ]);
    const added = after.constraints.filter((c) => c.name === ORDER || c.name === YEAR);
    expect(added).toEqual([
      { name: ORDER, definition: 'CHECK ((start_date <= end_date))', validated: true },
      {
        name: YEAR,
        definition:
          "CHECK ((((start_date >= '1000-01-01'::date) AND (start_date <= '9999-12-31'::date)) AND ((end_date >= '1000-01-01'::date) AND (end_date <= '9999-12-31'::date))))",
        validated: true,
      },
    ]);
    expect(after.constraints.filter((c) => !added.includes(c))).toEqual(before.constraints);
    for (const guard of before.guards) expect(guard.length).toBeGreaterThan(0);
    expect(after.guards).toEqual(before.guards);
  });
});

describe('the dates of an event after 0037, as the runtime role', () => {
  it('are both, either or none, one day included, in the years 1000 to 9999', async () => {
    for (const [from, to] of [
      [null, null],
      ['2026-12-01', null],
      [null, '2026-12-24'],
      ['2026-12-01', '2026-12-24'],
      ['2026-12-24', '2026-12-24'],
      ['1000-01-01', '9999-12-31'],
    ] as const) {
      expect(await add(from, to), `${String(from)} to ${String(to)}`).toBeNull();
    }
  });

  it('are refused when the last day is before the first', async () => {
    expect(await add('2026-12-24', '2026-12-23')).toEqual({ code: PG.check, constraint: ORDER });
  });

  it('are refused outside those years, on either side, also beside a missing date', async () => {
    for (const [from, to] of [
      ['0999-12-31', null],
      ['10000-01-01', null],
      [null, '0999-12-31'],
      [null, '10000-01-01'],
      ['-infinity', null],
      [null, 'infinity'],
      ['0999-12-31', '2026-12-24'],
      ['2026-12-01', 'infinity'],
    ] as const) {
      expect(await add(from, to), `${String(from)} to ${String(to)}`).toEqual({
        code: PG.check,
        constraint: YEAR,
      });
    }
  });

  it('cannot be updated, and another organisation sees none of them', async () => {
    const update = withOrg(clients().pool, testOrgId(A4.org), (tx) =>
      tx.query('UPDATE schedule_event SET end_date = NULL WHERE schedule_id = $1', [A9.schedule]),
    );
    expect(await pgViolation(update)).toMatchObject({ code: PG.insufficientPrivilege });
    const seen = await withOrg(clients().pool, testOrgId(B4.org), (tx) =>
      tx.query('SELECT start_date, end_date FROM schedule_event WHERE schedule_id = $1', [
        A9.schedule,
      ]),
    );
    expect(seen.rows).toEqual([]);
  });
});
