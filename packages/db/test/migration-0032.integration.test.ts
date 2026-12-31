/**
 * Migration 0032: running totals of the play records, for the playback report (CMS-78;
 * docs/portal-v2/stage-c-playback-report.md section 5.7). Two tenant tables, play_quarter and
 * play_day, written by a trigger on play_record, filled once from the stored records, and
 * emptied by sec.play_total_purge.
 *
 * Builds a database at the level before 0032 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), plants play records of two organisations either side of the edges of a
 * block, applies 0032 with the real runner, and compares the totals with sums this file works
 * out from the records in TypeScript. Then, as the runtime role: what the trigger adds, two
 * transactions at once, the rights, the purge and every constraint. The last tests are the fact
 * the design rests on: in every zone the server knows, a local day starts on a quarter hour of
 * UTC.
 *
 * The database is this file's own, dropped in `afterAll`: neither the shared integration-test
 * database nor the migrate-forward chain's is touched.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { poolAsTx } from '../src/index.ts';
import { databaseOn, heldOrgTx, withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import {
  PG,
  appPool,
  asDefiner,
  createOrg,
  pgCode,
  pgViolation,
  twoTransactions,
  waitForLockWaiters,
  type TestOrg,
  WITHOUT_DELETION,
} from './support.ts';

const TARGET = '0032_play_totals.sql';
/** This file's own level database, so a run elsewhere of the migrate-forward chain is not hit. */
const DATABASE = 'tinnox_play_totals_test';

const TABLES = ['play_quarter', 'play_day'] as const;
type Table = (typeof TABLES)[number];
const MINUTE_US = 60_000_000n;
/** How long a block of each table is, in microseconds. */
const BLOCK_US: Readonly<Record<Table, bigint>> = {
  play_quarter: 15n * MINUTE_US,
  play_day: 24n * 60n * MINUTE_US,
};
const TRIGGER_FUNCTION = 'sec.play_totals_add()';
const PURGE = 'sec.play_total_purge(integer, integer)';
const OBSCURED = ['none', 'emergency', 'slate', 'hidden'] as const;
/** PLAY_RECORD_MAX_DURATION_MS and PLAY_RECORD_MAX_PLAYS (migration-0021 says where from). */
const RECORD_MAX = 300_000;
const MIN_RETENTION_SECONDS = 9 * 86_400;
const MAX_ROWS = 100_000;
const INVALID_PARAMETER = '22023';
const FEATURE_NOT_SUPPORTED = '0A000';

/** A complete organisation with a paired player on its display. */
interface Org extends TestOrg {
  readonly registrationId: string;
}
/** A display with its paired player and a publication: what a batch names. */
type Screen = Pick<Org, 'displayId' | 'registrationId' | 'publicationId'>;

/** What a test says of a record; the totals depend on nothing else of it. */
interface Play {
  mediaId?: string;
  appId?: string;
  /** To the microsecond, as the database keeps it. */
  endedAt: string;
  durationMs?: number;
  plays?: number;
  obscured?: (typeof OBSCURED)[number];
  uncertain?: boolean;
}

/** A row of either table, with its times in microseconds since 1970 and every number as text. */
interface Total {
  org_id: string;
  display_id: string;
  starts_us: string;
  media_id: string | null;
  app_id: string | null;
  plays: string;
  on_screen_ms: string;
  emergency_ms: string;
  slate_ms: string;
  hidden_ms: string;
  first_us: string | null;
  last_us: string | null;
  uncertain_records: string;
}

let level: LevelDatabase | undefined;
let migrator: pg.Client | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let a: Org;
let b: Org;
/** A second display of the first organisation. */
let second: Screen;

function clients(): {
  level: LevelDatabase;
  migrator: pg.Client;
  admin: pg.Client;
  pool: Pool;
} {
  if (level === undefined || migrator === undefined || admin === undefined || pool === undefined)
    throw new Error('beforeAll did not finish');
  return { level, migrator, admin, pool };
}

/** As the administrator, whom row-level security does not hold. */
async function asAdministrator<R extends pg.QueryResultRow>(
  sql: string,
  values: unknown[] = [],
): Promise<R[]> {
  return (await clients().admin.query<R>(sql, values)).rows;
}

/** One statement as the runtime role inside an organisation, in a transaction of its own. */
const asApp = (org: Pick<Org, 'orgId'>, sql: string, values: unknown[] = []) =>
  withOrg(clients().pool, org.orgId, (tx) => tx.query(sql, values));

/** One statement as the migrator (the tables' owner) inside an organisation. */
async function asOwnerIn(
  org: Pick<Org, 'orgId'>,
  sql: string,
  values: unknown[] = [],
): Promise<pg.QueryResult> {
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

/**
 * The statement POST /player/plays stores a batch with (PLAY_STORE_SQL of
 * apps/api/src/player-plays.ts), without its check of the registration: the batch and its records
 * in one statement, and nothing at all for a batch id the display has sent before.
 */
const STORE = `WITH b AS (
  INSERT INTO play_batch
    (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost, over_limit)
  VALUES (app_org_id(), $1, $2, $3, now(), $4, 0, 0, false)
  ON CONFLICT (display_id, batch_id) DO NOTHING
  RETURNING id
), r AS (
  INSERT INTO play_record
    (org_id, display_id, batch, publication_id, item_index, zone, media_id, app_id, ended_at,
     duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type)
  SELECT app_org_id(), $1, b.id, $5, 0, 0, n.media_id, n.app_id, n.ended_at, n.duration_ms,
         n.plays, 'completed', n.obscured, 'server', n.uncertain, 'logged'
  FROM b
  CROSS JOIN unnest($6::uuid[], $7::uuid[], $8::timestamptz[], $9::int[], $10::int[], $11::text[],
                    $12::boolean[])
    AS n(media_id, app_id, ended_at, duration_ms, plays, obscured, uncertain)
  RETURNING 1
)
SELECT count(*)::int AS records FROM r`;

const storeValues = (screen: Screen, plays: readonly Play[], batchId: string): unknown[] => [
  screen.displayId,
  screen.registrationId,
  batchId,
  // The contract's 100 a batch. One test stores more in one statement, to reach a large sum.
  Math.min(plays.length, 100),
  screen.publicationId,
  plays.map((p) => p.mediaId ?? null),
  plays.map((p) => p.appId ?? null),
  plays.map((p) => p.endedAt),
  plays.map((p) => p.durationMs ?? 10_000),
  plays.map((p) => p.plays ?? 1),
  plays.map((p) => p.obscured ?? 'none'),
  plays.map((p) => p.uncertain ?? false),
];

/** Sends a batch as the runtime role; how many records it stored. */
async function send(
  org: Org,
  plays: readonly Play[],
  batchId: string = randomUUID(),
  screen: Screen = org,
): Promise<number> {
  const { rows } = await asApp(org, STORE, storeValues(screen, plays, batchId));
  return (rows[0] as { records: number }).records;
}

/** The same as the owner of the tables. */
const plant = (org: Org, plays: readonly Play[], screen: Screen = org) =>
  asOwnerIn(org, STORE, storeValues(screen, plays, randomUUID()));

/** A time in microseconds since 1970, as text. */
const micros = (column: string) => `(extract(epoch FROM ${column}) * 1000000)::bigint::text`;

const TOTAL_COLUMNS = `org_id, display_id, ${micros('starts_at')} AS starts_us, media_id, app_id,
  plays::text, on_screen_ms::text, emergency_ms::text, slate_ms::text, hidden_ms::text,
  ${micros('first_ended_at')} AS first_us, ${micros('last_ended_at')} AS last_us,
  uncertain_records::text`;

const byKey = (x: Total, y: Total): number => {
  const key = (t: Total) =>
    [t.org_id, t.display_id, t.starts_us, t.media_id ?? '', t.app_id ?? ''].join('|');
  return key(x) < key(y) ? -1 : 1;
};

/** Every row of a table, or those of the items named. */
async function totals(table: Table, items?: readonly string[]): Promise<Total[]> {
  const rows = await asAdministrator<Total & pg.QueryResultRow>(
    `SELECT ${TOTAL_COLUMNS} FROM ${table}
     WHERE $1::uuid[] IS NULL OR media_id = ANY ($1) OR app_id = ANY ($1)`,
    [items ?? null],
  );
  return rows.sort(byKey);
}

/** A stored record, as the sums below read it. */
interface StoredRecord extends pg.QueryResultRow {
  org_id: string;
  display_id: string;
  media_id: string | null;
  app_id: string | null;
  ended_us: string;
  duration_ms: number;
  plays: number;
  obscured: (typeof OBSCURED)[number];
  time_uncertain: boolean;
}

const records = (items?: readonly string[]) =>
  asAdministrator<StoredRecord>(
    `SELECT org_id, display_id, media_id, app_id, ${micros('ended_at')} AS ended_us, duration_ms,
            plays, obscured, time_uncertain
     FROM play_record WHERE $1::uuid[] IS NULL OR media_id = ANY ($1) OR app_id = ANY ($1)`,
    [items ?? null],
  );

/** What a table must hold for these records: added up here, one record at a time. */
function addedUp(table: Table, stored: readonly StoredRecord[]): Total[] {
  const blocks = new Map<string, { of: StoredRecord; starts: bigint; records: StoredRecord[] }>();
  for (const record of stored) {
    const ended = BigInt(record.ended_us);
    const starts = ended - (ended % BLOCK_US[table]);
    const key = [record.org_id, record.display_id, record.media_id, record.app_id, starts].join();
    const block = blocks.get(key) ?? { of: record, starts, records: [] };
    block.records.push(record);
    blocks.set(key, block);
  }
  return [...blocks.values()]
    .map(({ of, starts, records: inBlock }): Total => {
      const time = (obscured: string) =>
        String(inBlock.reduce((sum, r) => sum + (r.obscured === obscured ? r.duration_ms : 0), 0));
      const counted = inBlock.filter((r) => r.obscured === 'none');
      // Sixteen digits each, so the order of the text is the order of the times.
      const ends = counted.map((r) => r.ended_us).sort();
      return {
        org_id: of.org_id,
        display_id: of.display_id,
        starts_us: String(starts),
        media_id: of.media_id,
        app_id: of.app_id,
        plays: String(counted.reduce((sum, r) => sum + r.plays, 0)),
        on_screen_ms: time('none'),
        emergency_ms: time('emergency'),
        slate_ms: time('slate'),
        hidden_ms: time('hidden'),
        first_us: ends[0] ?? null,
        last_us: ends.at(-1) ?? null,
        uncertain_records: String(counted.filter((r) => r.time_uncertain).length),
      };
    })
    .sort(byKey);
}

/** Both tables hold exactly what the stored records of these items add up to. */
async function expectAddedUp(items?: readonly string[]): Promise<void> {
  const stored = await records(items);
  expect(stored.length).toBeGreaterThan(0);
  for (const table of TABLES) {
    expect(await totals(table, items), table).toEqual(addedUp(table, stored));
  }
}

const us = (iso: string): string => String(BigInt(Date.parse(iso)) * 1000n);

/** The rows a table holds of one item, without its keys: what most tests below ask. */
async function figures(table: Table, item: string): Promise<Partial<Total>[]> {
  return (await totals(table, [item])).map(
    ({ org_id: _org, display_id: _display, media_id: _media, app_id: _app, ...rest }) => rest,
  );
}

/** A row of `figures` with nothing in it but what is given. */
const row = (startsAt: string, given: Partial<Total>): Partial<Total> => ({
  starts_us: us(startsAt),
  plays: '0',
  on_screen_ms: '0',
  emergency_ms: '0',
  slate_ms: '0',
  hidden_ms: '0',
  first_us: null,
  last_us: null,
  uncertain_records: '0',
  ...given,
});

/** An item with few records, so that its totals are written out by hand below. */
const BY_HAND = randomUUID();
const DAY = '2026-11-10';
const NEXT_DAY = '2026-11-11';
/** Ends of records on and beside the edges of a quarter hour and of UTC midnight. */
const EDGES = [
  `${DAY}T10:14:59.999999Z`,
  `${DAY}T10:15:00.000000Z`,
  `${DAY}T10:15:00.000001Z`,
  `${DAY}T10:29:59.999999Z`,
  `${DAY}T10:30:00.000000Z`,
  `${DAY}T23:45:00.000000Z`,
  `${DAY}T23:59:59.999999Z`,
  `${NEXT_DAY}T00:00:00.000000Z`,
  `${NEXT_DAY}T00:00:00.000001Z`,
  `${NEXT_DAY}T00:14:59.999000Z`,
] as const;

/**
 * Records of three items at every edge, of every obscured value, certain and not, with a
 * duration and a number of plays of their own, so a record in the wrong block or column shows.
 */
function planted(items: readonly Pick<Play, 'mediaId' | 'appId'>[], from: number): Play[] {
  let n = from;
  return EDGES.flatMap((endedAt, edge) =>
    items.flatMap((item, i) =>
      // The third item of each block is never uncovered on the first edges: a total with no
      // counted record.
      Array.from({ length: 3 }, (): Play => {
        n += 1;
        return {
          ...item,
          endedAt,
          durationMs: 1000 + n * 37,
          plays: n % 5,
          obscured:
            i === 2 && edge < 5
              ? (OBSCURED[1 + (n % 3)] ?? 'hidden')
              : (OBSCURED[(n + edge) % 4] ?? 'none'),
          uncertain: n % 3 === 0,
        };
      }),
    ),
  );
}

let plantedCount = 0;
let before: Record<string, unknown[]>;

/** Every row the migration reads or points at, whole. */
async function untouched(): Promise<Record<string, unknown[]>> {
  const found: Record<string, unknown[]> = {};
  for (const table of ['play_batch', 'play_record']) {
    found[table] = await asAdministrator(`SELECT * FROM ${table} ORDER BY id`);
  }
  // Without the columns 0044 and 0039 add, which this test's upgrade applies too.
  found['organization'] = await asAdministrator(
    `SELECT to_jsonb(t) - ${WITHOUT_DELETION} AS row FROM organization t ORDER BY t.id`,
  );
  found['display'] = await asAdministrator(
    "SELECT to_jsonb(t) - '{sound_muted,sound_volume}'::text[] AS row FROM display t ORDER BY t.id",
  );
  return found;
}

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true, database: DATABASE });
  migrator = await level.migrator();
  admin = await level.administrator();
  pool = appPool('stores play records and tries their totals (0032)', 4, level.appUrl);

  const paired = async (org: Pick<Org, 'orgId'>, displayId: string): Promise<string> => {
    const registrationId = randomUUID();
    await asOwnerIn(
      org,
      'INSERT INTO player_registration (id, org_id, display_id, token_hash) VALUES ($1, $2, $3, $4)',
      [registrationId, org.orgId, displayId, randomBytes(32)],
    );
    return registrationId;
  };
  const made = async (name: string): Promise<Org> => {
    const org = await createOrg(clients().migrator, name);
    return { ...org, registrationId: await paired(org, org.displayId) };
  };
  a = await made('Play totals A');
  b = await made('Play totals B');
  // The second display of A, with the first one's publication as its own.
  const displayId = randomUUID();
  const publicationId = randomUUID();
  await asOwnerIn(
    a,
    `INSERT INTO display (id, org_id, site_id, name, canvas_width, canvas_height)
     VALUES ($1, $2, $3, 'Second display of 0032', 640, 1344)`,
    [displayId, a.orgId, a.siteId],
  );
  await asOwnerIn(
    a,
    `INSERT INTO publication
       (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
     SELECT $1::uuid, org_id, $2::uuid, playlist_id,
            manifest || jsonb_build_object('publicationId', $1::uuid, 'displayId', $2::uuid),
            'second-display-of-0032', created_by
     FROM publication WHERE id = $3`,
    [publicationId, displayId, a.publicationId],
  );
  second = { displayId, publicationId, registrationId: await paired(a, displayId) };

  // One item on two displays and in two organisations, and an app: all three kinds of key.
  const shared = randomUUID();
  let n = 0;
  for (const [org, screen] of [
    [a, a],
    [a, second],
    [b, b],
  ] as const) {
    const plays = planted([{ mediaId: org.mediaId }, { appId: org.appId }, { mediaId: shared }], n);
    n += plays.length;
    await plant(org, plays, screen);
  }
  await plant(a, [
    { mediaId: BY_HAND, endedAt: `${DAY}T23:44:59.999999Z`, durationMs: 1, obscured: 'hidden' },
    { mediaId: BY_HAND, endedAt: `${DAY}T23:45:00Z`, durationMs: 20, plays: 2, uncertain: true },
    { mediaId: BY_HAND, endedAt: `${DAY}T23:59:59Z`, durationMs: 300, plays: 3 },
    { mediaId: BY_HAND, endedAt: `${DAY}T23:59:59.5Z`, durationMs: 7, obscured: 'slate' },
    { mediaId: BY_HAND, endedAt: `${NEXT_DAY}T00:00:00Z`, durationMs: 4000, plays: 0 },
  ]);
  plantedCount = n + 5;

  before = await untouched();
  upgrade = await level.upgrade();
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await migrator?.end();
  await level?.drop();
});

describe('migration 0032 on a database that already holds play records', () => {
  it('is applied on top of the level before it, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    // A second run adds nothing to the totals either: the next test compares them.
    expect((await clients().level.upgrade()).applied).toEqual([]);
  });

  it('adds the stored records up, row for row what the records themselves say', async () => {
    const stored = await records();
    // This file's, and the two of seed-0021.
    expect(stored).toHaveLength(plantedCount + 2);
    const quarters = addedUp('play_quarter', stored);
    const days = addedUp('play_day', stored);
    // The records reach every case: more than one organisation and display, both kinds of item,
    // a total with no counted record, one of both kinds of time, and uncertain records.
    expect(new Set(quarters.map((t) => t.display_id)).size).toBeGreaterThanOrEqual(4);
    expect(quarters.filter((t) => t.app_id !== null)).not.toEqual([]);
    expect(quarters.filter((t) => t.first_us === null)).not.toEqual([]);
    expect(quarters.filter((t) => t.plays !== '0' && t.emergency_ms !== '0')).not.toEqual([]);
    for (const column of ['slate_ms', 'hidden_ms', 'uncertain_records'] as const) {
      expect(
        quarters.filter((t) => t[column] !== '0'),
        column,
      ).not.toEqual([]);
    }
    expect(days.length).toBeLessThan(quarters.length);

    expect(await totals('play_quarter')).toEqual(quarters);
    expect(await totals('play_day')).toEqual(days);
  });

  it('puts a record on the edge of a block in the block that starts there', async () => {
    // Written out by hand, so that the sums of this file are held to something too.
    expect(await figures('play_quarter', BY_HAND)).toEqual([
      row(`${DAY}T23:30:00Z`, { hidden_ms: '1' }),
      row(`${DAY}T23:45:00Z`, {
        plays: '5',
        on_screen_ms: '320',
        slate_ms: '7',
        first_us: us(`${DAY}T23:45:00Z`),
        last_us: us(`${DAY}T23:59:59Z`),
        uncertain_records: '1',
      }),
      row(`${NEXT_DAY}T00:00:00Z`, {
        on_screen_ms: '4000',
        first_us: us(`${NEXT_DAY}T00:00:00Z`),
        last_us: us(`${NEXT_DAY}T00:00:00Z`),
      }),
    ]);
    expect(await figures('play_day', BY_HAND)).toEqual([
      row(`${DAY}T00:00:00Z`, {
        plays: '5',
        on_screen_ms: '320',
        slate_ms: '7',
        hidden_ms: '1',
        first_us: us(`${DAY}T23:45:00Z`),
        last_us: us(`${DAY}T23:59:59Z`),
        uncertain_records: '1',
      }),
      row(`${NEXT_DAY}T00:00:00Z`, {
        on_screen_ms: '4000',
        first_us: us(`${NEXT_DAY}T00:00:00Z`),
        last_us: us(`${NEXT_DAY}T00:00:00Z`),
      }),
    ]);
  });

  it('changes no batch, no record, no display and no organisation', async () => {
    // Read before any test below writes: vitest runs the tests of a file in order.
    expect(before['play_record']).toHaveLength(plantedCount + 2);
    expect(await untouched()).toEqual(before);
  });

  it('forces row-level security on both tables, with the tenant policy', async () => {
    expect(
      await asAdministrator(
        `SELECT c.relname::text AS table, c.relrowsecurity AS enabled,
                c.relforcerowsecurity AS forced, p.polname::text AS policy,
                pg_get_expr(p.polqual, p.polrelid) AS using,
                pg_get_expr(p.polwithcheck, p.polrelid) AS check
         FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid = c.oid
         WHERE c.oid IN ('public.play_quarter'::regclass, 'public.play_day'::regclass)
         ORDER BY 1 DESC`,
      ),
    ).toEqual(
      TABLES.map((table) => ({
        table,
        enabled: true,
        forced: true,
        policy: 'tenant_isolation',
        using: '(org_id = app_org_id())',
        check: '(org_id = app_org_id())',
      })),
    );
  });
});

describe('what the migration leaves granted', () => {
  const tablePrivileges = async (table: string, grantee: string) =>
    (
      await asAdministrator<{ privilege_type: string }>(
        `SELECT privilege_type::text FROM information_schema.table_privileges
         WHERE table_schema = 'public' AND table_name = $1 AND grantee = $2 ORDER BY 1`,
        [table, grantee],
      )
    ).map((r) => r.privilege_type);
  /** Column privileges that are not implied by a table-wide one. */
  const columns = async (table: string, grantee: string) =>
    (
      await asAdministrator<{ granted: string }>(
        `SELECT x.privilege_type || ' ' || a.attname AS granted
         FROM pg_attribute a, aclexplode(a.attacl) x
         WHERE a.attrelid = ('public.' || $1)::regclass AND x.grantee = $2::regrole ORDER BY 1`,
        [table, grantee],
      )
    ).map((r) => r.granted);

  it("takes the backfill's read of the records back: tinnox_definer reads what 0021 gave it", async () => {
    expect(await columns('play_record', 'tinnox_definer')).toEqual(['SELECT batch']);
    expect(await tablePrivileges('play_record', 'tinnox_definer')).toEqual(['DELETE']);
    for (const column of ['org_id', 'ended_at', 'duration_ms', 'plays', 'obscured']) {
      expect(
        await pgCode(asDefiner(clients().migrator, `SELECT ${column} FROM play_record`)),
        column,
      ).toBe(PG.insufficientPrivilege);
    }
  });

  it('gives tinnox_app a read of the totals, and tinnox_definer no change of their keys', async () => {
    for (const table of TABLES) {
      expect(await tablePrivileges(table, 'tinnox_app'), table).toEqual(['SELECT']);
      expect(await columns(table, 'tinnox_app'), table).toEqual([]);
      expect(await tablePrivileges(table, 'tinnox_definer'), table).toEqual([
        'DELETE',
        'INSERT',
        'SELECT',
      ]);
      expect(await columns(table, 'tinnox_definer'), table).toEqual([
        'UPDATE emergency_ms',
        'UPDATE first_ended_at',
        'UPDATE hidden_ms',
        'UPDATE last_ended_at',
        'UPDATE on_screen_ms',
        'UPDATE plays',
        'UPDATE slate_ms',
        'UPDATE uncertain_records',
      ]);
      expect(await tablePrivileges(table, 'PUBLIC'), table).toEqual([]);
    }
  });

  it('leaves both functions to tinnox_app alone: the migrator held the trigger function only to make the trigger', async () => {
    for (const fn of [TRIGGER_FUNCTION, PURGE]) {
      expect(
        await asAdministrator(
          `SELECT has_function_privilege('tinnox_app', $1, 'EXECUTE') AS app,
                  has_function_privilege('tinnox_migrator', $1, 'EXECUTE') AS migrator,
                  has_function_privilege('public', $1, 'EXECUTE') AS everyone,
                  pg_get_userbyid(p.proowner)::text AS owner, p.prosecdef AS definer,
                  p.proconfig AS config
           FROM pg_proc p WHERE p.oid = $1::regprocedure`,
          [fn],
        ),
        fn,
      ).toEqual([
        {
          app: true,
          migrator: false,
          everyone: false,
          owner: 'tinnox_definer',
          definer: true,
          config: ['search_path=pg_catalog, pg_temp'],
        },
      ]);
    }
  });
});

describe('storing records adds them to their totals', () => {
  const at = (time: string) => `2026-11-20T${time}Z`;

  it('in the same transaction: seen inside it, and rolled back with it', async () => {
    const mediaId = randomUUID();
    const plays = [{ mediaId, endedAt: at('10:00:00') }];
    let inside: unknown[] = [];
    await expect(
      withOrg(clients().pool, a.orgId, async (tx) => {
        await tx.query(STORE, storeValues(a, plays, randomUUID()));
        for (const table of TABLES) {
          const found = await tx.query<{ plays: number; ms: number }>(
            `SELECT plays::int, on_screen_ms::int AS ms FROM ${table} WHERE media_id = $1`,
            [mediaId],
          );
          inside = [...inside, ...found.rows];
        }
        throw new Error('rolled back by the test');
      }),
    ).rejects.toThrow('rolled back by the test');
    expect(inside).toEqual([
      { plays: 1, ms: 10_000 },
      { plays: 1, ms: 10_000 },
    ]);
    expect(await records([mediaId])).toEqual([]);
    for (const table of TABLES) expect(await totals(table, [mediaId]), table).toEqual([]);

    expect(await send(a, plays)).toBe(1);
    await expectAddedUp([mediaId]);
  });

  it('for a whole batch: several blocks, both kinds of item, each display and organisation apart', async () => {
    const mediaId = randomUUID();
    const appId = randomUUID();
    const plays = planted([{ mediaId }, { appId }, { mediaId: randomUUID() }], 0);
    const items = [...new Set(plays.flatMap((p) => p.mediaId ?? p.appId ?? []))];
    expect(items).toHaveLength(3);
    expect(await send(a, plays)).toBe(plays.length);
    expect(await send(a, plays.slice(0, 40), randomUUID(), second)).toBe(40);
    expect(await send(b, plays.slice(20, 70))).toBe(50);
    await expectAddedUp(items);
    expect(new Set((await totals('play_day', items)).map((t) => t.display_id))).toEqual(
      new Set([a.displayId, second.displayId, b.displayId]),
    );
  });

  it('once: the same batch sent again stores nothing and adds nothing', async () => {
    const mediaId = randomUUID();
    const batchId = randomUUID();
    const plays = [
      { mediaId, endedAt: at('11:00:00'), plays: 2 },
      { mediaId, endedAt: at('11:20:00'), obscured: 'slate' as const },
    ];
    expect(await send(a, plays, batchId)).toBe(2);
    const once = [await totals('play_quarter', [mediaId]), await totals('play_day', [mediaId])];
    expect(once.map((t) => t.length)).toEqual([2, 1]);
    expect(await send(a, plays, batchId)).toBe(0);
    expect([await totals('play_quarter', [mediaId]), await totals('play_day', [mediaId])]).toEqual(
      once,
    );
    await expectAddedUp([mediaId]);
  });

  it('to the row that is there, for a second batch', async () => {
    const mediaId = randomUUID();
    await send(a, [
      { mediaId, endedAt: at('12:05:00'), durationMs: 1000, plays: 2, uncertain: true },
      { mediaId, endedAt: at('12:06:00'), durationMs: 20, obscured: 'emergency' },
    ]);
    // Sent later, and ended both before and after what is there.
    await send(a, [
      { mediaId, endedAt: at('12:01:00'), durationMs: 300, plays: 1, uncertain: true },
      { mediaId, endedAt: at('12:09:00'), durationMs: 4000, plays: 0 },
      { mediaId, endedAt: at('12:10:00'), durationMs: 5, obscured: 'emergency' },
      { mediaId, endedAt: at('12:11:00'), durationMs: 6, obscured: 'slate' },
      { mediaId, endedAt: at('12:12:00'), durationMs: 7, obscured: 'hidden', uncertain: true },
    ]);
    const both = {
      plays: '3',
      on_screen_ms: '5300',
      emergency_ms: '25',
      slate_ms: '6',
      hidden_ms: '7',
      first_us: us(at('12:01:00')),
      last_us: us(at('12:09:00')),
      // The uncertain record under nothing visible does not count.
      uncertain_records: '2',
    };
    expect(await figures('play_quarter', mediaId)).toEqual([row(at('12:00:00'), both)]);
    expect(await figures('play_day', mediaId)).toEqual([row(at('00:00:00'), both)]);
  });

  it('with no first and no last until a record counts, and keeps both when a later one does not', async () => {
    const mediaId = randomUUID();
    const expected: Partial<Total> = { emergency_ms: '100' };
    const holds = async () => {
      expect(await figures('play_quarter', mediaId)).toEqual([row(at('13:00:00'), expected)]);
      expect(await figures('play_day', mediaId)).toEqual([row(at('00:00:00'), expected)]);
    };
    await send(a, [
      { mediaId, endedAt: at('13:01:00'), durationMs: 100, obscured: 'emergency', uncertain: true },
    ]);
    await holds();
    // The total there has no first and no last: the counted record gives both.
    await send(a, [{ mediaId, endedAt: at('13:05:00'), durationMs: 50, plays: 4 }]);
    Object.assign(expected, {
      plays: '4',
      on_screen_ms: '50',
      first_us: us(at('13:05:00')),
      last_us: us(at('13:05:00')),
    });
    await holds();
    // The added side has neither: those that are there stay.
    await send(a, [{ mediaId, endedAt: at('13:14:00'), durationMs: 9, obscured: 'hidden' }]);
    Object.assign(expected, { hidden_ms: '9' });
    await holds();
  });

  it('past the largest 32-bit integer, in one statement and across two', async () => {
    const mediaId = randomUUID();
    // The fewest largest records whose sum an integer cannot hold.
    const enough = Math.floor(2_147_483_647 / RECORD_MAX) + 1;
    const largest = Array.from({ length: enough }, (_, i): Play => ({
      mediaId,
      endedAt: new Date(Date.parse(at('14:00:00')) + i).toISOString(),
      durationMs: RECORD_MAX,
      plays: RECORD_MAX,
    }));
    for (const times of [1, 2]) {
      expect(await send(a, largest)).toBe(enough);
      const sum = enough * RECORD_MAX * times;
      expect(sum).toBeGreaterThan(2_147_483_647);
      for (const table of TABLES) {
        expect(await figures(table, mediaId), table).toMatchObject([
          { plays: String(sum), on_screen_ms: String(sum) },
        ]);
      }
    }
  });
});

describe('two transactions of one display that add to the same totals', () => {
  const at = (time: string) => `2026-11-21T${time}Z`;
  const NO_ERROR = 'no error';

  it('do not deadlock when each names the items in the other order, and both count', async () => {
    // Three items in the order of the key. A third transaction holds the middle one, so the
    // first side stops there with the lowest item locked. The second side names the highest
    // first: were the totals locked in the order of the batch, it would hold that one and stop
    // at the middle too, and letting go would leave each side waiting for the other.
    const items = [randomUUID(), randomUUID(), randomUUID()].sort();
    const batch = (ids: readonly string[]) =>
      ids.flatMap((mediaId): Play[] => [
        { mediaId, endedAt: at('09:59:00') },
        { mediaId, endedAt: at('10:01:00') },
      ]);
    // The totals are there already, as they are for all but the first batch of a block.
    await send(a, batch(items));

    const { pool: app, admin: reader } = clients();
    const held = await heldOrgTx(app, a.orgId);
    try {
      await twoTransactions(app, a.orgId, async (one, two) => {
        await held.tx.query(STORE, storeValues(a, batch(items.slice(1, 2)), randomUUID()));
        const first = pgCode(one.query(STORE, storeValues(a, batch(items), randomUUID())));
        await waitForLockWaiters(reader, held.pid, 1, 'the first batch', { waiter: first });
        const opposite = batch([...items].reverse());
        const other = pgCode(two.query(STORE, storeValues(a, opposite, randomUUID())));
        await waitForLockWaiters(reader, held.pid, 2, 'the second batch', { waiter: other });
        await held.commit();
        expect(await first).toBe(NO_ERROR);
        await one.query('COMMIT');
        expect(await other).toBe(NO_ERROR);
        await two.query('COMMIT');
      });
    } finally {
      await held.rollback();
    }
    // The first batch and the two sides, and the holder's of the middle item. In the key's order.
    expect((await totals('play_day', items)).map((t) => t.plays)).toEqual(['6', '8', '6']);
    await expectAddedUp(items);
  });

  it('lock in one order whatever plan adds the batch up: the quarters, then the days, each by key', async () => {
    // For a small batch PostgreSQL groups by sorting, which gives this order by itself. With
    // enable_sort off it groups by hashing, as it may for a large one, and only the ORDER BY of
    // the trigger function is left. A trigger of this test's own, rolled back with the batch,
    // notes each row as it is reached.
    const items = Array.from({ length: 50 }, () => randomUUID());
    const { admin: client } = clients();
    await client.query('BEGIN');
    try {
      await client.query('CREATE TEMPORARY TABLE reached (n serial, of text, item uuid)');
      await client.query(
        `CREATE FUNCTION pg_temp.note() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
         BEGIN
           INSERT INTO pg_temp.reached (of, item) VALUES (TG_TABLE_NAME, NEW.media_id);
           RETURN NEW;
         END $$`,
      );
      for (const table of TABLES) {
        await client.query(
          `CREATE TRIGGER note BEFORE INSERT ON ${table}
           FOR EACH ROW EXECUTE FUNCTION pg_temp.note()`,
        );
      }
      await client.query('SET LOCAL enable_sort = off');
      await client.query("SELECT set_config('app.org_id', $1, true)", [a.orgId]);
      const plays = items.map((mediaId): Play => ({ mediaId, endedAt: at('12:00:00') }));
      await client.query(STORE, storeValues(a, plays, randomUUID()));
      const { rows } = await client.query<{ of: string; item: string }>(
        'SELECT of, item FROM reached ORDER BY n',
      );
      const inOrder = [...items].sort();
      expect(rows).toEqual(TABLES.flatMap((of) => inOrder.map((item) => ({ of, item }))));
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('lose nothing when many are sent side by side', async () => {
    const items = Array.from({ length: 50 }, () => randomUUID());
    const batch = (ids: readonly string[]) =>
      ids.map((mediaId): Play => ({ mediaId, endedAt: at('11:00:00') }));
    const orders = [items, [...items].reverse(), [...items].sort(), [...items].sort().reverse()];
    const rounds = 5;
    for (let round = 0; round < rounds; round++) {
      // Four connections of the pool at once; the first round makes the rows, too.
      expect(await Promise.all(orders.map((ids) => pgCode(send(a, batch(ids)))))).toEqual(
        orders.map(() => NO_ERROR),
      );
    }
    const found = await totals('play_quarter', items);
    expect(found.map((t) => t.plays)).toEqual(items.map(() => String(rounds * orders.length)));
    await expectAddedUp(items);
  });
});

describe('who may read and write a total', () => {
  const mediaId = randomUUID();
  const GOOD = `(org_id, display_id, starts_at, media_id, plays, on_screen_ms, emergency_ms, slate_ms,
     hidden_ms, first_ended_at, last_ended_at, uncertain_records)
     VALUES ($1, $2, '2026-11-22T00:00:00Z', $3, 1, 1, 0, 0, 0, '2026-11-22T00:00:01Z',
             '2026-11-22T00:00:01Z', 0)`;

  beforeAll(async () => {
    for (const org of [a, b]) await send(org, [{ mediaId, endedAt: '2026-11-22T10:00:00Z' }]);
  });

  it('the runtime role cannot add, change or remove one', async () => {
    const found = [await totals('play_quarter'), await totals('play_day')];
    for (const table of TABLES) {
      expect(
        await pgCode(
          asApp(a, `INSERT INTO ${table} ${GOOD}`, [a.orgId, a.displayId, randomUUID()]),
        ),
        table,
      ).toBe(PG.insufficientPrivilege);
      for (const change of [
        `UPDATE ${table} SET plays = plays + 1`,
        `UPDATE ${table} SET first_ended_at = last_ended_at`,
        `UPDATE ${table} SET starts_at = starts_at`,
        `DELETE FROM ${table}`,
        `TRUNCATE ${table}`,
        // A row lock needs UPDATE too, so it cannot hold a player's batch up.
        `SELECT 1 FROM ${table} FOR UPDATE`,
      ]) {
        expect(await pgCode(asApp(a, change)), change).toBe(PG.insufficientPrivilege);
      }
    }
    expect([await totals('play_quarter'), await totals('play_day')]).toEqual(found);
  });

  it('nor call the trigger function, hang it on a table, or stop it', async () => {
    // It holds EXECUTE, as on every sec.* function, and PostgreSQL still refuses the call.
    expect(await pgCode(asApp(a, `SELECT ${TRIGGER_FUNCTION}`))).toBe(FEATURE_NOT_SUPPORTED);
    for (const change of [
      'CREATE TEMPORARY TABLE stored (org_id uuid)',
      `CREATE TRIGGER again AFTER INSERT ON play_record REFERENCING NEW TABLE AS stored
       FOR EACH STATEMENT EXECUTE FUNCTION ${TRIGGER_FUNCTION}`,
      'ALTER TABLE play_record DISABLE TRIGGER play_record_totals',
      'DROP TRIGGER play_record_totals ON play_record',
      "SET LOCAL session_replication_role = 'replica'",
    ]) {
      expect(await pgCode(asApp(a, change)), change).toBe(PG.insufficientPrivilege);
    }
  });

  it('an organisation reads its own totals and none of the other', async () => {
    for (const table of TABLES) {
      for (const [org, other] of [
        [a, b],
        [b, a],
      ] as const) {
        const own = await asApp(org, `SELECT DISTINCT org_id FROM ${table}`);
        expect(own.rows, table).toEqual([{ org_id: org.orgId }]);
        const item = await asApp(org, `SELECT display_id FROM ${table} WHERE media_id = $1`, [
          mediaId,
        ]);
        expect(item.rows, table).toEqual([{ display_id: org.displayId }]);
        const theirs = await asApp(org, `SELECT 1 FROM ${table} WHERE display_id = $1`, [
          other.displayId,
        ]);
        expect(theirs.rows, table).toEqual([]);
      }
    }
  });

  it('nothing without an organisation, as the runtime role and as the owner', async () => {
    const { pool: app, migrator: owner } = clients();
    const noOrg = poolAsTx(databaseOn(app));
    for (const table of TABLES) {
      expect((await noOrg.query(`SELECT 1 FROM ${table}`)).rowCount, table).toBe(0);
      expect((await owner.query(`SELECT 1 FROM ${table}`)).rowCount, `${table} as owner`).toBe(0);
      // The owner may write, and the forced policy holds what it writes.
      const values = [b.orgId, b.displayId, randomUUID()];
      expect(await pgCode(owner.query(`INSERT INTO ${table} ${GOOD}`, values)), table).toBe(
        PG.rlsViolation,
      );
      expect(await pgCode(asOwnerIn(a, `INSERT INTO ${table} ${GOOD}`, values)), table).toBe(
        PG.rlsViolation,
      );
      expect((await owner.query(`DELETE FROM ${table}`)).rowCount, `${table} as owner`).toBe(0);
      expect(
        (await asOwnerIn(a, `SELECT 1 FROM ${table} WHERE org_id <> $1`, [a.orgId])).rowCount,
        `${table} as owner`,
      ).toBe(0);
    }
  });
});

describe('the rules of a total', () => {
  /** A row that passes every rule, in both tables. */
  const good = () => ({
    org_id: a.orgId as string,
    display_id: a.displayId,
    starts_at: '2026-11-23T00:00:00Z' as string | null,
    media_id: randomUUID() as string | null,
    app_id: null as string | null,
    plays: 1 as number | null,
    on_screen_ms: 10 as number | null,
    emergency_ms: 10 as number | null,
    slate_ms: 0 as number | null,
    hidden_ms: 0 as number | null,
    first_ended_at: '2026-11-23T00:00:01Z' as string | null,
    last_ended_at: '2026-11-23T00:00:02Z' as string | null,
    uncertain_records: 1 as number | null,
  });
  type Row = ReturnType<typeof good>;

  /**
   * Inserts the rows as tinnox_definer, the only role that may, in one transaction that is
   * always rolled back; the violation, or null.
   */
  async function violation(table: Table, ...rows: Partial<Row>[]) {
    const { migrator: client } = clients();
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL ROLE tinnox_definer');
      for (const given of rows) {
        const all = { ...good(), ...given };
        const names = Object.keys(all);
        const refused = await pgViolation(
          client.query(
            `INSERT INTO ${table} (${names.join(', ')})
             VALUES (${names.map((_, i) => `$${String(i + 1)}`).join(', ')})`,
            Object.values(all),
          ),
        );
        if (refused !== null) return refused;
      }
      return null;
    } finally {
      await client.query('ROLLBACK');
    }
  }
  /** What a total with no counted record has. */
  const uncounted = {
    plays: 0,
    on_screen_ms: 0,
    first_ended_at: null,
    last_ended_at: null,
    uncertain_records: 0,
  } as const;

  it('takes a counted total, an uncounted one and an app', async () => {
    for (const table of TABLES) {
      expect(await violation(table, {}), table).toBeNull();
      expect(await violation(table, uncounted), table).toBeNull();
      expect(await violation(table, { media_id: null, app_id: randomUUID() }), table).toBeNull();
      // A record that ended running counts time and no completed pass.
      expect(await violation(table, { plays: 0, uncertain_records: 0 }), table).toBeNull();
    }
  });

  it('refuses a total of no item, or of two', async () => {
    for (const table of TABLES) {
      const refused = { code: PG.check, constraint: `${table}_one_item` };
      expect(await violation(table, { media_id: null }), table).toEqual(refused);
      expect(await violation(table, { app_id: randomUUID() }), table).toEqual(refused);
    }
  });

  it('refuses a block that does not start on its own edge', async () => {
    const quarter = { code: PG.check, constraint: 'play_quarter_aligned' };
    const day = { code: PG.check, constraint: 'play_day_aligned' };
    for (const starts_at of [
      '2026-11-23T00:00:00.000001Z',
      '2026-11-23T00:07:30Z',
      '2026-11-22T23:59:59.999999Z',
    ]) {
      expect(await violation('play_quarter', { starts_at }), starts_at).toEqual(quarter);
      expect(await violation('play_day', { starts_at }), starts_at).toEqual(day);
    }
    // A quarter hour, and local midnight in Melbourne: a block of play_quarter, not a day of UTC.
    for (const starts_at of ['2026-11-23T00:15:00Z', '2026-11-22T13:00:00Z']) {
      expect(await violation('play_quarter', { starts_at }), starts_at).toBeNull();
      expect(await violation('play_day', { starts_at }), starts_at).toEqual(day);
    }
  });

  it('refuses a figure below zero, and a total of no time at all', async () => {
    for (const table of TABLES) {
      const refused = { code: PG.check, constraint: `${table}_figures` };
      // Each leaves the other rules kept and the sum of the times above zero.
      for (const bad of [
        { plays: -1 },
        { ...uncounted, on_screen_ms: -1 },
        { emergency_ms: -1 },
        { slate_ms: -1 },
        { hidden_ms: -1 },
        { uncertain_records: -1 },
        { ...uncounted, emergency_ms: 0 },
      ]) {
        expect(await violation(table, bad), `${table} ${JSON.stringify(bad)}`).toEqual(refused);
      }
    }
  });

  it('refuses a first or a last without a counted record, and a counted record without both', async () => {
    const time = '2026-11-23T00:00:01Z';
    for (const table of TABLES) {
      const refused = { code: PG.check, constraint: `${table}_counted` };
      for (const bad of [
        { first_ended_at: null },
        { last_ended_at: null },
        { first_ended_at: null, last_ended_at: null },
        { ...uncounted, first_ended_at: time },
        { ...uncounted, last_ended_at: time },
        { ...uncounted, first_ended_at: time, last_ended_at: time },
        { ...uncounted, plays: 1 },
        { ...uncounted, uncertain_records: 1 },
      ]) {
        expect(await violation(table, bad), `${table} ${JSON.stringify(bad)}`).toEqual(refused);
      }
    }
  });

  it('requires every key and figure, and a display of the organisation', async () => {
    for (const table of TABLES) {
      for (const column of [
        'starts_at',
        'plays',
        'on_screen_ms',
        'emergency_ms',
        'slate_ms',
        'hidden_ms',
        'uncertain_records',
      ]) {
        expect((await violation(table, { [column]: null }))?.code, `${table}.${column}`).toBe(
          PG.notNull,
        );
      }
      for (const display_id of [b.displayId, randomUUID()]) {
        expect(await violation(table, { display_id }), table).toEqual({
          code: PG.foreignKey,
          constraint: `${table}_display_fk`,
        });
      }
    }
  });

  it('keeps one total for a display, block and item, though one item column is always NULL', async () => {
    const id = randomUUID();
    for (const table of TABLES) {
      const refused = { code: PG.unique, constraint: `${table}_key` };
      for (const item of [
        { media_id: id, app_id: null },
        { media_id: null, app_id: id },
      ]) {
        expect(await violation(table, item, item), table).toEqual(refused);
        // The same item on another display, or in another block, is another total.
        expect(
          await violation(
            table,
            item,
            { ...item, display_id: second.displayId },
            { ...item, starts_at: '2026-11-24T00:00:00Z' },
          ),
          table,
        ).toBeNull();
      }
      // The same id as a media item and as an app: two items.
      expect(
        await violation(table, { media_id: id }, { media_id: null, app_id: id }),
        table,
      ).toBeNull();
    }
  });
});

describe('the index the report reads', () => {
  it('holds every figure of a total, so no table row is read', async () => {
    for (const table of TABLES) {
      // On a table this small the planner would read it whole: the SETs leave it the index.
      // Without a range of time, for which it could take the purge's index here.
      const { rows } = await withOrg(clients().pool, a.orgId, async (tx) => {
        await tx.query('SET LOCAL enable_seqscan = off');
        await tx.query('SET LOCAL enable_bitmapscan = off');
        return tx.query<{ 'QUERY PLAN': string }>(
          `EXPLAIN (COSTS OFF)
           SELECT t.display_id, t.media_id, t.app_id, sum(t.plays), sum(t.on_screen_ms),
                  sum(t.emergency_ms), sum(t.slate_ms), sum(t.hidden_ms), min(t.first_ended_at),
                  max(t.last_ended_at), sum(t.uncertain_records)
           FROM ${table} t
           WHERE t.org_id = app_org_id() AND t.display_id = $1
           GROUP BY t.display_id, t.media_id, t.app_id`,
          [a.displayId],
        );
      });
      expect(rows.map((r) => r['QUERY PLAN']).join('\n')).toContain(
        `Index Only Scan using ${table}_key`,
      );
    }
  });
});

describe('sec.play_total_purge', () => {
  /** The call as housekeeping makes it: the runtime role, with no organisation. */
  async function purge(
    olderThanSeconds: number | null,
    maxRows: number | null,
  ): Promise<{ quarters: number; days: number }> {
    const noOrg = poolAsTx(databaseOn(clients().pool));
    const { rows } = await noOrg.query<{ quarters: number; days: number }>(
      'SELECT quarters, days FROM sec.play_total_purge($1, $2)',
      [olderThanSeconds, maxRows],
    );
    if (rows.length !== 1 || rows[0] === undefined) throw new Error('the purge returns one row');
    return rows[0];
  }

  const DAY_MS = 86_400_000;
  /** Read once, so a run across midnight counts from one day. */
  const TODAY = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  /** UTC midnight `n` days before today, and a time after it. */
  const daysAgo = (n: number, afterMs = 0) => new Date(TODAY - n * DAY_MS + afterMs);
  /** The starts of the blocks left, of every organisation, oldest first. */
  const left = async (table: Table): Promise<string[]> =>
    (
      await asAdministrator<{ starts_at: Date }>(
        `SELECT starts_at FROM ${table} ORDER BY starts_at, org_id`,
      )
    ).map((r) => r.starts_at.toISOString());
  const iso = (...times: Date[]) => times.map((t) => t.toISOString());

  it('refuses an age under nine days, and a call for no row or for more than 100 000', async () => {
    const found = [await left('play_quarter'), await left('play_day')];
    for (const [seconds, rows] of [
      [MIN_RETENTION_SECONDS - 1, 100],
      [3600, 100],
      [0, 100],
      [-1, 100],
      [null, 100],
      [MIN_RETENTION_SECONDS, 0],
      [MIN_RETENTION_SECONDS, -1],
      [MIN_RETENTION_SECONDS, MAX_ROWS + 1],
      [MIN_RETENTION_SECONDS, null],
      [null, null],
    ] as const) {
      expect(await pgCode(purge(seconds, rows)), `${String(seconds)}, ${String(rows)}`).toBe(
        INVALID_PARAMETER,
      );
    }
    expect([await left('play_quarter'), await left('play_day')]).toEqual(found);
  });

  it('takes nine days and 100 000 rows, and leaves only what is newer', async () => {
    // Every record the tests above stored ended on a fixed day: this also clears them away.
    const newer = randomUUID();
    await plant(a, [{ mediaId: newer, endedAt: daysAgo(3).toISOString() }]);
    const oldest = (await left('play_day'))[0];
    if (oldest === undefined) throw new Error('no total');
    const quarters = (await left('play_quarter')).filter((t) => t < iso(daysAgo(10))[0]!);
    expect(quarters.length).toBeGreaterThan(0);
    const removed = await purge(MIN_RETENTION_SECONDS, MAX_ROWS);
    expect(removed.quarters).toBeGreaterThanOrEqual(quarters.length);
    expect(removed.days).toBeGreaterThan(0);
    for (const table of TABLES) {
      expect(
        (await left(table)).filter((t) => t < iso(daysAgo(10))[0]!),
        table,
      ).toEqual([]);
      expect(await totals(table, [newer]), table).toHaveLength(1);
    }
    expect(await purge(MIN_RETENTION_SECONDS, MAX_ROWS)).toEqual({ quarters: 0, days: 0 });
  });

  it('removes the blocks that started before the age, and keeps the one that started after it', async () => {
    const kept = [await left('play_quarter'), await left('play_day')] as const;
    const quarter = 15 * 60_000;
    const mediaId = randomUUID();
    // Records of the last block of one day, of the first two of the next, and of the day after.
    await plant(a, [
      { mediaId, endedAt: daysAgo(20, -1).toISOString() },
      { mediaId, endedAt: daysAgo(20, 14 * 60_000).toISOString() },
      { mediaId, endedAt: daysAgo(20, quarter).toISOString() },
      { mediaId, endedAt: daysAgo(19).toISOString() },
    ]);
    // An age that ends seven minutes into the first block of the day: that block started before
    // it, though its record ended after, and the next starts eight minutes later.
    const age = Math.round((Date.now() - daysAgo(20, 7 * 60_000).getTime()) / 1000);
    expect(await purge(age, 10)).toEqual({ quarters: 2, days: 2 });
    expect(await left('play_quarter')).toEqual(
      [...iso(daysAgo(20, quarter), daysAgo(19)), ...kept[0]].sort(),
    );
    expect(await left('play_day')).toEqual([...iso(daysAgo(19)), ...kept[1]].sort());
    // The records are not its to remove.
    expect(await records([mediaId])).toHaveLength(4);
    expect(await purge(MIN_RETENTION_SECONDS, 10)).toEqual({ quarters: 2, days: 1 });
    expect([await left('play_quarter'), await left('play_day')]).toEqual(kept);
  });

  it('removes the oldest of every organisation first, at most as many of each table as asked, and counts them', async () => {
    const kept = [await left('play_quarter'), await left('play_day')] as const;
    const noon = 12 * 3_600_000;
    const mediaId = randomUUID();
    // Newest first, so the order they are stored in is not the order they go in.
    await plant(b, [{ mediaId, endedAt: daysAgo(30, noon).toISOString() }]);
    await plant(a, [{ mediaId, endedAt: daysAgo(31, noon).toISOString() }]);
    await plant(b, [{ mediaId, endedAt: daysAgo(32, noon).toISOString() }]);
    // Two quarters of one day.
    await plant(a, [
      { mediaId, endedAt: daysAgo(33, noon).toISOString() },
      { mediaId, endedAt: daysAgo(33, 0).toISOString() },
    ]);
    expect(await purge(MIN_RETENTION_SECONDS, 2)).toEqual({ quarters: 2, days: 2 });
    expect(await left('play_quarter')).toEqual([
      ...iso(daysAgo(32, noon), daysAgo(31, noon), daysAgo(30, noon)),
      ...kept[0],
    ]);
    expect(await left('play_day')).toEqual([...iso(daysAgo(31), daysAgo(30)), ...kept[1]]);
    // Called from inside an organisation, it still goes by age alone.
    const inB = await asApp(b, 'SELECT quarters, days FROM sec.play_total_purge($1, $2)', [
      MIN_RETENTION_SECONDS,
      2,
    ]);
    expect(inB.rows).toEqual([{ quarters: 2, days: 2 }]);
    expect(await left('play_quarter')).toEqual([...iso(daysAgo(30, noon)), ...kept[0]]);
    // Fewer than asked for of both: nothing that old is left.
    expect(await purge(MIN_RETENTION_SECONDS, 2)).toEqual({ quarters: 1, days: 0 });
    expect([await left('play_quarter'), await left('play_day')]).toEqual(kept);
  });
});

describe('a local day starts on a quarter hour of UTC, in every zone the server knows', () => {
  /** Each zone with each local midnight from two years back to two years ahead, as an instant. */
  const MIDNIGHTS = `midnights AS MATERIALIZED (
    SELECT z.name, d.midnight::date AS day, d.midnight AT TIME ZONE z.name AS at
    FROM pg_timezone_names z
    CROSS JOIN generate_series(current_date - interval '2 years', current_date + interval '2 years',
                               interval '1 day') AS d(midnight)
  )`;
  const OFF_THE_QUARTER = `at <> date_bin('15 minutes', at, timestamptz '1970-01-01 00:00:00+00')`;

  it('for every midnight of four years', async () => {
    const [checked] = await asAdministrator<{ zones: number; named: number; midnights: number }>(
      `WITH ${MIDNIGHTS}
       SELECT count(DISTINCT name)::int AS zones, count(*)::int AS midnights,
              (SELECT count(*)::int FROM pg_timezone_names) AS named
       FROM midnights`,
    );
    // No zone is left out, and those with a part of an hour are among them.
    expect(checked?.zones).toBe(checked?.named);
    expect(checked?.zones).toBeGreaterThan(400);
    expect(checked?.midnights).toBeGreaterThan((checked?.zones ?? 0) * 1460);
    expect(
      await asAdministrator(
        `WITH ${MIDNIGHTS}
         SELECT DISTINCT name::text FROM midnights
         WHERE name IN ('Asia/Kathmandu', 'Australia/Eucla', 'Pacific/Chatham') AND NOT ${OFF_THE_QUARTER}
           AND at <> date_bin('1 hour', at, timestamptz '1970-01-01 00:00:00+00')
         ORDER BY 1`,
      ),
    ).toEqual([
      { name: 'Asia/Kathmandu' },
      { name: 'Australia/Eucla' },
      { name: 'Pacific/Chatham' },
    ]);
    // A zone that breaks the design is named here, with the days it does.
    expect(
      await asAdministrator(
        `WITH ${MIDNIGHTS}
         SELECT name::text, count(*)::int AS days, min(day)::text AS first, max(day)::text AS last
         FROM midnights WHERE ${OFF_THE_QUARTER} GROUP BY name ORDER BY name`,
      ),
    ).toEqual([]);
  });

  it('also where the clocks change near midnight: no quarter hour holds two local days', async () => {
    // A midnight that is skipped or comes twice is one instant to AT TIME ZONE, so the blocks
    // around every change of the clocks within three hours of midnight are looked at themselves.
    const offset = (at: string) => `((${at}) AT TIME ZONE name) - ((${at}) AT TIME ZONE 'UTC')`;
    const BLOCKS = `${MIDNIGHTS}, blocks AS (
      SELECT m.name, m.day, s.starts_at
      FROM midnights m
      CROSS JOIN LATERAL generate_series(
        date_bin('15 minutes', m.at, timestamptz '1970-01-01 00:00:00+00') - interval '4 hours',
        m.at + interval '4 hours', interval '15 minutes') AS s(starts_at)
      WHERE ${offset("m.at - interval '3 hours'")} <> ${offset("m.at + interval '3 hours'")}
    )`;
    const [looked] = await asAdministrator<{ changes: number }>(
      `WITH ${BLOCKS} SELECT count(DISTINCT (name, day))::int AS changes FROM blocks`,
    );
    expect(looked?.changes).toBeGreaterThan(100);
    expect(
      await asAdministrator(
        `WITH ${BLOCKS}
         SELECT name::text, starts_at FROM blocks
         WHERE (starts_at AT TIME ZONE name)::date
           <> ((starts_at + interval '15 minutes' - interval '1 microsecond') AT TIME ZONE name)::date
         ORDER BY 1, 2`,
      ),
    ).toEqual([]);
  });
});
