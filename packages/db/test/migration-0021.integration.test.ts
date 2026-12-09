/**
 * Migration 0021: play records for the playback report (CMS-16, DEC-42;
 * docs/portal-v2/stage-c-playback-report.md sections 5, 6 and 9). Two tenant tables, play_batch
 * and play_record, and the purge sec.play_record_purge. No route writes them yet, so this file
 * is where their rules are held until steps 3 and 4 of the build plan.
 *
 * Builds a database at migration 0020 with the seeders of the migrate-forward chain (levels.ts,
 * atLevel), applies 0021 with the real migration runner, and then makes two complete
 * organisations (createOrg), each with a paired player. It checks the exact grants, what each
 * role can do, that an organisation reaches only its own rows, every constraint, that a batch
 * sent twice is stored once, and the purge.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { poolAsTx } from '../src/index.ts';
import { databaseOn, withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, type LevelDatabase } from './levels.ts';
import { PG, appPool, asDefiner, createOrg, pgCode, pgViolation, type TestOrg } from './support.ts';

const TARGET = '0021_play_records.sql';

// The bounds of packages/contracts/src/playback.ts and limits.ts, restated: packages/db takes
// only types from @tinnox/contracts (D19). packages/contracts/src/playback.test.ts pins the same
// values there.
const PLAY_RECORD_MAX_DURATION_MS = 300_000;
const PLAY_RECORD_MAX_PLAYS = 300_000;
const PLAY_RECORD_ENDS = ['completed', 'running', 'cut', 'failed'] as const;
const PLAY_RECORD_OBSCURED = ['none', 'emergency', 'slate', 'hidden'] as const;
const PLAY_RECORD_CLOCKS = ['server', 'floor', 'device'] as const;
const PLAYBACK_EVIDENCE_TYPES = ['logged', 'sampled'] as const;
const PLAY_BATCH_MAX_RECORDS = 100;
const PLAY_BATCH_MAX_LOST = 2_147_483_647;
/** ABSOLUTE.maxPlaylistItems and ABSOLUTE.maxLayoutZones. */
const MAX_PLAYLIST_ITEMS = 500;
const MAX_LAYOUT_ZONES = 4;
/** LIMIT_PLAY_RECORD_RETENTION_DAYS, and its floor of 9 days. */
const RETENTION_SECONDS = 93 * 86_400;
const MIN_RETENTION_SECONDS = 9 * 86_400;

const TABLES = ['play_batch', 'play_record'] as const;
const PURGE = 'sec.play_record_purge(integer, integer)';
const INVALID_PARAMETER = '22023';

let level: LevelDatabase | undefined;
let migrator: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;

/** A complete organisation with a paired player on its display. */
interface Org extends TestOrg {
  readonly registrationId: string;
}
let a: Org;
let b: Org;
/** A second display of the first organisation, with no publication. */
let secondDisplayOfA: string;

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  expect(names.filter((n) => n < TARGET)).toHaveLength(20);
  level = await atLevel('0020', { seed: true });
  migrator = await level.migrator();
  upgrade = await level.upgrade();
  pool = appPool('tries the play record tables of 0021 as the runtime role', 2, level.appUrl);
  const paired = async (name: string): Promise<Org> => {
    const org = await createOrg(clients().migrator, name);
    const registrationId = randomUUID();
    await asOwnerIn(
      org,
      'INSERT INTO player_registration (id, org_id, display_id, token_hash) VALUES ($1, $2, $3, $4)',
      [registrationId, org.orgId, org.displayId, randomBytes(32)],
    );
    return { ...org, registrationId };
  };
  a = await paired('Play records A');
  b = await paired('Play records B');
  secondDisplayOfA = randomUUID();
  await asOwnerIn(
    a,
    `INSERT INTO display (id, org_id, site_id, name, canvas_width, canvas_height)
     VALUES ($1, $2, $3, 'Second display of 0021', 1920, 1080)`,
    [secondDisplayOfA, a.orgId, a.siteId],
  );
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
  org: Pick<Org, 'orgId'>,
  sql: string,
  values: unknown[] = [],
): Promise<{ rows: R[]; rowCount: number | null }> {
  return withOrg(clients().pool, org.orgId, (tx) => tx.query<R>(sql, values));
}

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

interface Batch {
  orgId?: string;
  displayId?: string;
  registrationId?: string | null;
  batchId?: string | null;
  /** SQL for sent_at. */
  sentAt?: string;
  records?: number | null;
  dropped?: number | null;
  lost?: number | null;
  overLimit?: boolean | null;
}

/** The batch row as step 3 will write it: only the granted columns. Returns play_batch.id. */
function storeBatch(org: Org, m: Batch = {}, tail = ''): Promise<{ rows: { id: string }[] }> {
  return asApp<{ id: string }>(
    org,
    `INSERT INTO play_batch
       (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost, over_limit)
     VALUES ($1, $2, $3, $4, ${m.sentAt ?? 'now()'}, $5, $6, $7, $8) ${tail}
     RETURNING id`,
    [
      m.orgId ?? org.orgId,
      m.displayId ?? org.displayId,
      m.registrationId === undefined ? org.registrationId : m.registrationId,
      m.batchId === undefined ? randomUUID() : m.batchId,
      m.records === undefined ? 1 : m.records,
      m.dropped === undefined ? 0 : m.dropped,
      m.lost === undefined ? 0 : m.lost,
      m.overLimit === undefined ? false : m.overLimit,
    ],
  );
}

async function stored(org: Org, m: Batch = {}): Promise<string> {
  const id = (await storeBatch(org, m)).rows[0]?.id;
  if (id === undefined) throw new Error('the batch was not inserted');
  return id;
}

interface PlayRecord {
  orgId?: string;
  displayId?: string;
  publicationId?: string | null;
  itemIndex?: number | null;
  zone?: number | null;
  mediaId?: string | null;
  appId?: string | null;
  /** SQL for ended_at. */
  endedAt?: string;
  durationMs?: number | null;
  plays?: number | null;
  endReason?: string | null;
  obscured?: string | null;
  clock?: string | null;
  timeUncertain?: boolean | null;
  evidenceType?: string | null;
}

/** One record of a stored batch as step 3 will write it: only the granted columns. */
function storeRecord(
  org: Org,
  batch: string | null,
  r: PlayRecord = {},
): Promise<{ rows: { id: string }[] }> {
  return asApp<{ id: string }>(
    org,
    `INSERT INTO play_record
       (org_id, display_id, batch, publication_id, item_index, zone, media_id, app_id, ended_at,
        duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ${r.endedAt ?? "now() - interval '10 seconds'"},
             $9, $10, $11, $12, $13, $14, $15)
     RETURNING id`,
    [
      r.orgId ?? org.orgId,
      r.displayId ?? org.displayId,
      batch,
      r.publicationId === undefined ? org.publicationId : r.publicationId,
      r.itemIndex === undefined ? 0 : r.itemIndex,
      r.zone === undefined ? 0 : r.zone,
      r.mediaId === undefined
        ? r.appId === undefined || r.appId === null
          ? org.mediaId
          : null
        : r.mediaId,
      r.appId === undefined ? null : r.appId,
      r.durationMs === undefined ? 10_000 : r.durationMs,
      r.plays === undefined ? 1 : r.plays,
      r.endReason === undefined ? 'completed' : r.endReason,
      r.obscured === undefined ? 'none' : r.obscured,
      r.clock === undefined ? 'server' : r.clock,
      // As step 3 will set it for a batch sent on time: uncertain when the clock was not the server's.
      r.timeUncertain === undefined ? (r.clock ?? 'server') !== 'server' : r.timeUncertain,
      r.evidenceType === undefined ? 'logged' : r.evidenceType,
    ],
  );
}

/**
 * A batch and its records in one statement, as section 5.2 describes the write of step 3: the
 * batch row with its counts, the unique key as the idempotency check, and the records with it.
 * Returns how many record rows the statement inserted.
 */
async function sendBatch(org: Org, batchId: string, records: number): Promise<number> {
  const result = await asApp(
    org,
    `WITH batch AS (
       INSERT INTO play_batch
         (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost)
       VALUES (app_org_id(), $1, $2, $3, now(), $4, 0, 0)
       ON CONFLICT (display_id, batch_id) DO NOTHING
       RETURNING id
     )
     INSERT INTO play_record
       (org_id, display_id, batch, publication_id, item_index, zone, media_id, ended_at,
        duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type)
     SELECT app_org_id(), $1, batch.id, $5, 0, 0, $6, now() - make_interval(secs => n), 10000, 1,
            'completed', 'none', 'server', false, 'logged'
     FROM batch, generate_series(1, $4::integer) AS n`,
    [org.displayId, org.registrationId, batchId, records, org.publicationId, org.mediaId],
  );
  return result.rowCount ?? 0;
}

const refused = (constraint: string, code: string = PG.check) => ({ code, constraint });

describe('migration 0021 on a database that already holds displays and their players', () => {
  it('is applied on top of 0020, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied).toHaveLength(20);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    expect((await clients().level.upgrade()).applied).toEqual([]);
  });

  it('starts with no batch and no record', async () => {
    // Read before any test below writes: vitest runs the tests of a file in order.
    for (const table of TABLES) {
      expect(await asAdministrator(`SELECT 1 FROM ${table}`), table).toEqual([]);
    }
  });

  it('forces row-level security on both tables, with the tenant policy', async () => {
    const { rows } = await clients().migrator.query(
      `SELECT c.relname AS table, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
              p.polname AS policy, pg_get_expr(p.polqual, p.polrelid) AS using,
              pg_get_expr(p.polwithcheck, p.polrelid) AS check
       FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid = c.oid
       WHERE c.oid IN ('public.play_batch'::regclass, 'public.play_record'::regclass)
       ORDER BY 1`,
    );
    expect(rows).toEqual(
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

  it('let tinnox_app read both tables and insert every column but the id and the receive time', async () => {
    expect(await tablePrivileges('play_batch', 'tinnox_app')).toEqual(['SELECT']);
    expect(await columns('play_batch', 'tinnox_app', 'INSERT')).toEqual([
      'batch_id',
      'display_id',
      'dropped',
      'lost',
      'org_id',
      'over_limit',
      'records',
      'registration_id',
      'sent_at',
    ]);
    expect(await tablePrivileges('play_record', 'tinnox_app')).toEqual(['SELECT']);
    expect(await columns('play_record', 'tinnox_app', 'INSERT')).toEqual([
      'app_id',
      'batch',
      'clock',
      'display_id',
      'duration_ms',
      'end_reason',
      'ended_at',
      'evidence_type',
      'item_index',
      'media_id',
      'obscured',
      'org_id',
      'plays',
      'publication_id',
      'time_uncertain',
      'zone',
    ]);
    for (const table of TABLES) {
      expect(await columns(table, 'tinnox_app', 'UPDATE'), table).toEqual([]);
    }
  });

  it('give tinnox_definer only what the purge reads and removes, and PUBLIC nothing', async () => {
    expect(await tablePrivileges('play_batch', 'tinnox_definer')).toEqual(['DELETE']);
    expect(await columns('play_batch', 'tinnox_definer', 'SELECT')).toEqual(['id', 'received_at']);
    expect(await tablePrivileges('play_record', 'tinnox_definer')).toEqual(['DELETE']);
    expect(await columns('play_record', 'tinnox_definer', 'SELECT')).toEqual(['batch']);
    for (const table of TABLES) {
      expect(await tablePrivileges(table, 'PUBLIC'), table).toEqual([]);
      for (const privilege of ['INSERT', 'UPDATE']) {
        expect(await columns(table, 'tinnox_definer', privilege), table).toEqual([]);
      }
    }
    // Nothing a player sent, and nothing that says whose a row is.
    for (const read of [
      'SELECT batch_id FROM play_batch',
      'SELECT org_id FROM play_batch',
      'SELECT sent_at FROM play_batch',
      'SELECT * FROM play_batch',
      'SELECT ended_at FROM play_record',
      'SELECT publication_id FROM play_record',
      'SELECT * FROM play_record',
    ]) {
      expect(await pgCode(asDefiner(clients().migrator, read)), read).toBe(
        PG.insufficientPrivilege,
      );
    }
  });

  it('let only tinnox_app call the purge, which tinnox_definer owns', async () => {
    const { rows } = await clients().migrator.query(
      `SELECT has_function_privilege('tinnox_app', $1, 'EXECUTE') AS app,
              has_function_privilege('public', $1, 'EXECUTE') AS everyone,
              pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS definer, p.proconfig AS config
       FROM pg_proc p WHERE p.oid = $1::regprocedure`,
      [PURGE],
    );
    expect(rows).toEqual([
      {
        app: true,
        everyone: false,
        owner: 'tinnox_definer',
        definer: true,
        config: ['search_path=pg_catalog, pg_temp'],
      },
    ]);
  });
});

describe('what the runtime role can do with a batch and its records', () => {
  it('stores a batch and its records in one statement, with the ids and the receive time given by the database', async () => {
    const batchId = randomUUID();
    expect(await sendBatch(a, batchId, 3)).toBe(3);
    const rows = await asAdministrator(
      `SELECT b.records, b.dropped, b.lost, b.over_limit,
              b.received_at BETWEEN now() - interval '1 minute' AND now() AS stamped,
              count(r.id)::integer AS rows, bool_and(r.received_at = b.received_at) AS same_instant,
              bool_and(r.org_id = b.org_id AND r.display_id = b.display_id) AS same_screen
       FROM play_batch b JOIN play_record r ON r.batch = b.id
       WHERE b.batch_id = $1 GROUP BY b.id`,
      [batchId],
    );
    expect(rows).toEqual([
      {
        records: 3,
        dropped: 0,
        lost: 0,
        over_limit: false,
        stamped: true,
        rows: 3,
        same_instant: true,
        same_screen: true,
      },
    ]);
  });

  it('stores a batch sent twice once: the second attempt adds no batch and no record', async () => {
    const batchId = randomUUID();
    expect(await sendBatch(a, batchId, 2)).toBe(2);
    // The same batch again, as a retry after a lost reply sends it.
    expect(await sendBatch(a, batchId, 2)).toBe(0);
    expect(
      await asAdministrator(
        `SELECT count(DISTINCT b.id)::integer AS batches, count(r.id)::integer AS records
         FROM play_batch b LEFT JOIN play_record r ON r.batch = b.id WHERE b.batch_id = $1`,
        [batchId],
      ),
    ).toEqual([{ batches: 1, records: 2 }]);
    // Without ON CONFLICT the key itself refuses it.
    expect(await pgViolation(storeBatch(a, { batchId }))).toEqual(
      refused('play_batch_once', PG.unique),
    );
  });

  it('keeps a batch id per display: another display, of this or another organisation, may use it', async () => {
    const batchId = randomUUID();
    expect(await pgViolation(storeBatch(a, { batchId }))).toBeNull();
    expect(await pgViolation(storeBatch(a, { batchId, displayId: secondDisplayOfA }))).toBeNull();
    expect(await pgViolation(storeBatch(b, { batchId }))).toBeNull();
    for (const [org, displayId] of [
      [a, a.displayId],
      [a, secondDisplayOfA],
      [b, b.displayId],
    ] as const) {
      expect(await pgViolation(storeBatch(org, { batchId, displayId })), displayId).toEqual(
        refused('play_batch_once', PG.unique),
      );
    }
  });

  it('cannot choose an id or the receive time', async () => {
    // received_at is what the daily limit counts by and the purge removes by.
    const batch = `INSERT INTO play_batch
       (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost`;
    const batchValues = 'VALUES (app_org_id(), $1, $2, gen_random_uuid(), now(), 0, 0, 0';
    expect(
      await pgCode(
        asApp(a, `${batch}, received_at) ${batchValues}, now() - interval '100 days')`, [
          a.displayId,
          a.registrationId,
        ]),
      ),
    ).toBe(PG.insufficientPrivilege);
    expect(
      await pgCode(
        asApp(a, `${batch}, id) OVERRIDING SYSTEM VALUE ${batchValues}, 1)`, [
          a.displayId,
          a.registrationId,
        ]),
      ),
    ).toBe(PG.insufficientPrivilege);

    const own = await stored(a);
    const record = `INSERT INTO play_record
       (org_id, display_id, batch, publication_id, item_index, zone, media_id, ended_at,
        duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type`;
    const recordValues = `VALUES (app_org_id(), $1, $2, $3, 0, 0, $4, now(), 1000, 1, 'completed',
        'none', 'server', false, 'logged'`;
    const values = [a.displayId, own, a.publicationId, a.mediaId];
    expect(
      await pgCode(
        asApp(a, `${record}, received_at) ${recordValues}, now() - interval '1 day')`, values),
      ),
    ).toBe(PG.insufficientPrivilege);
    expect(
      await pgCode(asApp(a, `${record}, id) OVERRIDING SYSTEM VALUE ${recordValues}, 1)`, values)),
    ).toBe(PG.insufficientPrivilege);
  });

  it('cannot edit or remove a batch or a record: that is part of what "logged" may claim', async () => {
    const batchId = randomUUID();
    await sendBatch(a, batchId, 1);
    for (const change of [
      'UPDATE play_record SET plays = 300000',
      'UPDATE play_record SET duration_ms = 300000',
      "UPDATE play_record SET ended_at = now() - interval '1 day'",
      "UPDATE play_record SET obscured = 'none'",
      "UPDATE play_record SET evidence_type = 'sampled'",
      'UPDATE play_record SET media_id = media_id',
      'UPDATE play_record SET received_at = now()',
      'UPDATE play_batch SET records = 100',
      'UPDATE play_batch SET lost = 0',
      'UPDATE play_batch SET over_limit = false',
      "UPDATE play_batch SET received_at = now() - interval '1 year'",
      'UPDATE play_batch SET batch_id = gen_random_uuid()',
      'DELETE FROM play_record',
      'DELETE FROM play_batch',
      'TRUNCATE play_record',
      'TRUNCATE play_batch',
      'TRUNCATE play_batch CASCADE',
      // A row lock needs UPDATE too.
      'SELECT 1 FROM play_batch FOR UPDATE',
    ]) {
      expect(await pgCode(asApp(a, change)), change).toBe(PG.insufficientPrivilege);
    }
    expect(
      await asAdministrator(
        `SELECT b.records, count(r.id)::integer AS rows
         FROM play_batch b JOIN play_record r ON r.batch = b.id WHERE b.batch_id = $1 GROUP BY b.id`,
        [batchId],
      ),
    ).toEqual([{ records: 1, rows: 1 }]);
  });

  it('reads its batches and records back, for the daily limit and the report', async () => {
    const batchId = randomUUID();
    await sendBatch(a, batchId, 4);
    // The daily limit of section 3.3: counted from the batch rows of the last 24 hours.
    const day = await asApp<{ records: number }>(
      a,
      `SELECT coalesce(sum(records), 0)::integer AS records FROM play_batch
       WHERE display_id = $1 AND received_at > now() - interval '24 hours'`,
      [a.displayId],
    );
    expect(day.rows[0]?.records).toBeGreaterThanOrEqual(4);
    // The report's read of section 7.3: one display's records in a range, paged by key.
    const page = await asApp<{ id: string; ended_at: Date }>(
      a,
      `SELECT r.id, r.ended_at FROM play_record r JOIN play_batch b ON b.id = r.batch
       WHERE r.org_id = app_org_id() AND r.display_id = $1 AND b.batch_id = $2
         AND r.ended_at >= now() - interval '1 day' AND r.ended_at < now()
       ORDER BY r.ended_at, r.id LIMIT 5000`,
      [a.displayId, batchId],
    );
    expect(page.rows).toHaveLength(4);
  });
});

describe('an organisation reaches only its own play records', () => {
  let mine: string;
  let theirs: string;

  beforeAll(async () => {
    mine = await stored(a);
    theirs = await stored(b);
    await storeRecord(a, mine);
    await storeRecord(b, theirs);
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
          `INSERT INTO play_batch
             (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost)
           VALUES ($1, $2, $3, gen_random_uuid(), now(), 0, 0, 0)`,
          [a.orgId, a.displayId, a.registrationId],
        ),
      ),
    ).toBe(PG.rlsViolation);
    expect(
      await pgCode(
        noOrg.query(
          `INSERT INTO play_record
             (org_id, display_id, batch, publication_id, item_index, zone, media_id, ended_at,
              duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type)
           VALUES ($1, $2, $3, $4, 0, 0, $5, now(), 1000, 1, 'completed', 'none', 'server', false, 'logged')`,
          [a.orgId, a.displayId, mine, a.publicationId, a.mediaId],
        ),
      ),
    ).toBe(PG.rlsViolation);
  });

  it('reads its own rows in both tables, and none of the other organisation', async () => {
    for (const [org, own, other] of [
      [a, mine, theirs],
      [b, theirs, mine],
    ] as const) {
      const batches = await asApp<{ id: string; org_id: string }>(
        org,
        'SELECT id, org_id FROM play_batch',
      );
      expect(batches.rows.map((r) => r.id)).toContain(own);
      expect(batches.rows.map((r) => r.id)).not.toContain(other);
      expect(batches.rows.every((r) => r.org_id === org.orgId)).toBe(true);
      const records = await asApp<{ batch: string; org_id: string }>(
        org,
        'SELECT batch, org_id FROM play_record',
      );
      expect(records.rows.map((r) => r.batch)).toContain(own);
      expect(records.rows.map((r) => r.batch)).not.toContain(other);
      expect(records.rows.every((r) => r.org_id === org.orgId)).toBe(true);
      for (const [table, column] of [
        ['play_batch', 'id'],
        ['play_record', 'batch'],
      ] as const) {
        expect(
          (await asApp(org, `SELECT 1 FROM ${table} WHERE ${column} = $1`, [other])).rowCount,
          table,
        ).toBe(0);
      }
    }
  });

  it('cannot write a row into the other organisation', async () => {
    expect(
      await pgCode(
        storeBatch(a, { orgId: b.orgId, displayId: b.displayId, registrationId: b.registrationId }),
      ),
    ).toBe(PG.rlsViolation);
    expect(
      await pgCode(
        storeRecord(a, theirs, {
          orgId: b.orgId,
          displayId: b.displayId,
          publicationId: b.publicationId,
          mediaId: b.mediaId,
        }),
      ),
    ).toBe(PG.rlsViolation);
  });

  it('cannot tie its own rows to a display, player, batch or publication of the other organisation', async () => {
    expect(await pgViolation(storeBatch(a, { displayId: b.displayId }))).toEqual(
      refused('play_batch_display_fk', PG.foreignKey),
    );
    expect(await pgViolation(storeBatch(a, { registrationId: b.registrationId }))).toEqual(
      refused('play_batch_registration_fk', PG.foreignKey),
    );
    // Its own batch, with a record that names what belongs to the other organisation.
    expect(await pgViolation(storeRecord(a, theirs))).toEqual(
      refused('play_record_batch_fk', PG.foreignKey),
    );
    expect(await pgViolation(storeRecord(a, mine, { publicationId: b.publicationId }))).toEqual(
      refused('play_record_publication_fk', PG.foreignKey),
    );
    const onTheirDisplay = await pgViolation(storeRecord(a, mine, { displayId: b.displayId }));
    expect(onTheirDisplay?.code).toBe(PG.foreignKey);
  });

  it('gives an id that was never issued the answer the other organisation gets', async () => {
    // Section 6.2: probing with another organisation's ids learns nothing an unknown id does not.
    const other = await pgViolation(storeRecord(a, mine, { publicationId: b.publicationId }));
    const never = await pgViolation(storeRecord(a, mine, { publicationId: randomUUID() }));
    expect(other).toEqual(refused('play_record_publication_fk', PG.foreignKey));
    expect(never).toEqual(other);
    // media_id has no key (the id is the server's, read from the stored manifest), so neither
    // is refused, and neither tells the other apart.
    expect(await pgViolation(storeRecord(a, mine, { mediaId: b.mediaId }))).toBeNull();
    expect(await pgViolation(storeRecord(a, mine, { mediaId: randomUUID() }))).toBeNull();
  });

  it("names nothing through a media id of the other organisation: the report's read of media is its own", async () => {
    const id = (await storeRecord(a, mine, { mediaId: b.mediaId })).rows[0]?.id;
    const named = await asApp<{ media_id: string; name: string | null }>(
      a,
      `SELECT r.media_id, m.original_name AS name
       FROM play_record r LEFT JOIN media m ON m.id = r.media_id WHERE r.id = $1`,
      [id],
    );
    expect(named.rows).toEqual([{ media_id: b.mediaId, name: null }]);
  });

  it("cannot name a publication of another display, or put a record in another display's batch", async () => {
    const batchOfSecond = await stored(a, { displayId: secondDisplayOfA });
    // The first display's publication, claimed by the second display.
    expect(
      await pgViolation(storeRecord(a, batchOfSecond, { displayId: secondDisplayOfA })),
    ).toEqual(refused('play_record_publication_fk', PG.foreignKey));
    // A record of the first display in the second display's batch.
    expect(await pgViolation(storeRecord(a, batchOfSecond))).toEqual(
      refused('play_record_batch_fk', PG.foreignKey),
    );
  });
});

describe('the rules of a play record', () => {
  let batch: string;
  const violation = (r: PlayRecord) => pgViolation(storeRecord(a, batch, r));

  beforeAll(async () => {
    batch = await stored(a);
  });

  it("holds the time on screen to the contract's 1 to 300 000 ms", async () => {
    const range = refused('play_record_duration_range');
    for (const durationMs of [0, -1, PLAY_RECORD_MAX_DURATION_MS + 1, 2_147_483_647]) {
      expect(await violation({ durationMs }), String(durationMs)).toEqual(range);
    }
    for (const durationMs of [1, PLAY_RECORD_MAX_DURATION_MS]) {
      expect(await violation({ durationMs }), String(durationMs)).toBeNull();
    }
    expect(await pgCode(storeRecord(a, batch, { durationMs: null }))).toBe(PG.notNull);
  });

  it("holds the plays to the contract's 0 to 300 000", async () => {
    const range = refused('play_record_plays_range');
    for (const plays of [-1, PLAY_RECORD_MAX_PLAYS + 1, 2_147_483_647]) {
      expect(await violation({ plays }), String(plays)).toEqual(range);
    }
    // A record that ended running, cut or failed often counts no completed pass.
    for (const plays of [0, 1, PLAY_RECORD_MAX_PLAYS]) {
      expect(await violation({ plays }), String(plays)).toBeNull();
    }
    expect(await pgCode(storeRecord(a, batch, { plays: null }))).toBe(PG.notNull);
  });

  it('holds the zone to 0 to 3 and the item index to the longest manifest', async () => {
    for (const zone of [-1, MAX_LAYOUT_ZONES, 100]) {
      expect(await violation({ zone }), String(zone)).toEqual(refused('play_record_zone_range'));
    }
    for (const zone of [0, MAX_LAYOUT_ZONES - 1]) {
      expect(await violation({ zone }), String(zone)).toBeNull();
    }
    for (const itemIndex of [-1, MAX_PLAYLIST_ITEMS, 100_000]) {
      expect(await violation({ itemIndex }), String(itemIndex)).toEqual(
        refused('play_record_item_index_range'),
      );
    }
    for (const itemIndex of [0, MAX_PLAYLIST_ITEMS - 1]) {
      expect(await violation({ itemIndex }), String(itemIndex)).toBeNull();
    }
    expect(await pgCode(storeRecord(a, batch, { zone: null }))).toBe(PG.notNull);
    expect(await pgCode(storeRecord(a, batch, { itemIndex: null }))).toBe(PG.notNull);
  });

  it("knows the contract's ends, obscured values, clocks and evidence types, and no other", async () => {
    for (const endReason of PLAY_RECORD_ENDS) {
      expect(await violation({ endReason }), endReason).toBeNull();
    }
    for (const obscured of PLAY_RECORD_OBSCURED) {
      expect(await violation({ obscured }), obscured).toBeNull();
    }
    for (const clock of PLAY_RECORD_CLOCKS) {
      expect(await violation({ clock }), clock).toBeNull();
    }
    for (const evidenceType of PLAYBACK_EVIDENCE_TYPES) {
      expect(await violation({ evidenceType }), evidenceType).toBeNull();
    }
    for (const endReason of ['ended', 'Completed', '']) {
      expect(await violation({ endReason }), endReason).toEqual(
        refused('play_record_end_reason_known'),
      );
    }
    for (const obscured of ['overlay', 'None', '']) {
      expect(await violation({ obscured }), obscured).toEqual(
        refused('play_record_obscured_known'),
      );
    }
    for (const clock of ['ntp', 'Server', '']) {
      expect(await violation({ clock }), clock).toEqual(refused('play_record_clock_known'));
    }
    // Section 6.1: no record is ever more than the player's or a sampler's word.
    for (const evidenceType of ['audited', 'verified', 'certified', 'guaranteed', 'proof', '']) {
      expect(await violation({ evidenceType }), evidenceType).toEqual(
        refused('play_record_evidence_type_known'),
      );
    }
    for (const missing of [
      { endReason: null },
      { obscured: null },
      { clock: null },
      { evidenceType: null },
    ]) {
      expect(await pgCode(storeRecord(a, batch, missing)), JSON.stringify(missing)).toBe(
        PG.notNull,
      );
    }
  });

  it("stores the time mark with the record, and never calls a clock that was not the server's certain", async () => {
    // Section 3.6, isPlayTimeUncertain: the clock half is held here; the half that reads the
    // batch's sent_at is step 3's.
    const mark = refused('play_record_time_uncertain_clock');
    for (const clock of ['floor', 'device']) {
      expect(await violation({ clock, timeUncertain: false }), clock).toEqual(mark);
      expect(await violation({ clock, timeUncertain: true }), clock).toBeNull();
    }
    // A server clock in a batch whose sentAt was skewed is uncertain too.
    expect(await violation({ clock: 'server', timeUncertain: true })).toBeNull();
    expect(await violation({ clock: 'server', timeUncertain: false })).toBeNull();
    expect(await pgCode(storeRecord(a, batch, { timeUncertain: null }))).toBe(PG.notNull);
  });

  it('answers the summary from the report index alone', async () => {
    // The columns the summary of step 4 reads of a record, with no table row fetched.
    // On a table this small the planner would read it whole: the two SETs leave it the index.
    const { rows } = await withOrg(clients().pool, a.orgId, async (tx) => {
      await tx.query('SET LOCAL enable_seqscan = off');
      await tx.query('SET LOCAL enable_bitmapscan = off');
      return tx.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN (COSTS OFF)
       SELECT r.display_id, r.media_id, r.app_id,
              sum(r.plays) FILTER (WHERE r.obscured = 'none'),
              sum(r.duration_ms) FILTER (WHERE r.obscured <> 'none'),
              min(r.ended_at), max(r.ended_at),
              count(*) FILTER (WHERE r.time_uncertain), count(*) FILTER (WHERE r.clock <> 'server')
       FROM play_record r
       WHERE r.org_id = app_org_id() AND r.display_id = $1
         AND r.ended_at >= now() - interval '1 day' AND r.ended_at < now()
       GROUP BY r.display_id, r.media_id, r.app_id`,
        [a.displayId],
      );
    });
    const plan = rows.map((row) => row['QUERY PLAN']).join('\n');
    expect(plan).toMatch(/Index Only Scan using play_record_report_idx/);
  });

  it('names exactly one item: a media item or an app', async () => {
    const one = refused('play_record_one_item');
    expect(await violation({ mediaId: null, appId: null })).toEqual(one);
    expect(await violation({ mediaId: a.mediaId, appId: a.appId })).toEqual(one);
    expect(await violation({ mediaId: a.mediaId })).toBeNull();
    expect(await violation({ appId: a.appId })).toBeNull();
    // An app has no soft delete, so its id is kept with no key: a deleted app's records stay.
    expect(await violation({ appId: randomUUID() })).toBeNull();
  });

  it('does not stand in the way of deleting a media item, and keeps the record', async () => {
    // A never-published item is deleted for good (routes/media.ts). No key from play_record
    // points at media, so the delete searches no play record.
    const mediaId = randomUUID();
    await asOwnerIn(
      a,
      `INSERT INTO media (id, org_id, kind, status, original_name)
       VALUES ($1, $2, 'image', 'processing', 'unpublished.png')`,
      [mediaId, a.orgId],
    );
    const id = (await storeRecord(a, batch, { mediaId })).rows[0]?.id;
    expect((await asApp(a, 'DELETE FROM media WHERE id = $1', [mediaId])).rowCount).toBe(1);
    expect(
      (await asApp(a, 'SELECT 1 FROM play_record WHERE id = $1 AND media_id = $2', [id, mediaId]))
        .rowCount,
    ).toBe(1);
    const { rows } = await clients().migrator.query(
      `SELECT conname FROM pg_constraint
       WHERE contype = 'f' AND conrelid = 'public.play_record'::regclass ORDER BY 1`,
    );
    expect(rows.map((r: { conname: string }) => r.conname)).toEqual([
      'play_record_batch_fk',
      'play_record_display_fk',
      'play_record_org_id_fkey',
      'play_record_publication_fk',
    ]);
  });

  it('requires its batch, its publication and its end time', async () => {
    expect(await pgCode(storeRecord(a, null))).toBe(PG.notNull);
    expect(await pgCode(storeRecord(a, batch, { publicationId: null }))).toBe(PG.notNull);
    expect(await pgCode(storeRecord(a, batch, { endedAt: 'NULL' }))).toBe(PG.notNull);
    expect(await pgViolation(storeRecord(a, '9223372036854775807'))).toEqual(
      refused('play_record_batch_fk', PG.foreignKey),
    );
    expect(await violation({ publicationId: randomUUID() })).toEqual(
      refused('play_record_publication_fk', PG.foreignKey),
    );
  });

  it('keeps the records of a screen that has since been deleted', async () => {
    // Section 7.2: a deleted screen keeps its row (0017), so its records stay in the report.
    const displayId = randomUUID();
    await asOwnerIn(
      a,
      `INSERT INTO display (id, org_id, site_id, name, canvas_width, canvas_height)
       VALUES ($1, $2, $3, 'Deleted display of 0021', 1920, 1080)`,
      [displayId, a.orgId, a.siteId],
    );
    await stored(a, { displayId, records: 0 });
    await asOwnerIn(a, 'UPDATE display SET deleted_at = now() WHERE id = $1', [displayId]);
    expect(
      (await asApp(a, 'SELECT 1 FROM play_batch WHERE display_id = $1', [displayId])).rowCount,
    ).toBe(1);
  });
});

describe('the rules of a batch', () => {
  const violation = (m: Batch) => pgViolation(storeBatch(a, m));

  it("holds the stored and dropped counts to the contract's 100 records a batch", async () => {
    expect(await violation({ records: -1 })).toEqual(refused('play_batch_records_range'));
    expect(await violation({ dropped: -1 })).toEqual(refused('play_batch_dropped_range'));
    const size = refused('play_batch_size');
    for (const [records, dropped] of [
      [PLAY_BATCH_MAX_RECORDS + 1, 0],
      [0, PLAY_BATCH_MAX_RECORDS + 1],
      [PLAY_BATCH_MAX_RECORDS, 1],
      [51, 50],
    ] as const) {
      expect(await violation({ records, dropped }), `${records} + ${dropped}`).toEqual(size);
    }
    for (const [records, dropped] of [
      [PLAY_BATCH_MAX_RECORDS, 0],
      [0, PLAY_BATCH_MAX_RECORDS],
      [98, 2],
      [0, 0],
    ] as const) {
      expect(await violation({ records, dropped }), `${records} + ${dropped}`).toBeNull();
    }
  });

  it('holds the lost count from zero to the largest the contract sends', async () => {
    expect(await violation({ lost: -1 })).toEqual(refused('play_batch_lost_range'));
    expect(await violation({ lost: 0 })).toBeNull();
    expect(await violation({ lost: PLAY_BATCH_MAX_LOST })).toBeNull();
  });

  it('stores nothing of a batch that arrived over the daily limit', async () => {
    expect(await violation({ overLimit: true, records: 1, dropped: 0 })).toEqual(
      refused('play_batch_over_limit_stores_nothing'),
    );
    expect(await violation({ overLimit: true, records: 0, dropped: 100 })).toBeNull();
    // Told apart from a batch whose records were all invalid.
    expect(await violation({ overLimit: false, records: 0, dropped: 100 })).toBeNull();
  });

  it('requires every field', async () => {
    for (const missing of [
      { registrationId: null },
      { batchId: null },
      { sentAt: 'NULL' },
      { records: null },
      { dropped: null },
      { lost: null },
      { overLimit: null },
    ] satisfies Batch[]) {
      expect(await pgCode(storeBatch(a, missing)), JSON.stringify(missing)).toBe(PG.notNull);
    }
    expect(await violation({ registrationId: randomUUID() })).toEqual(
      refused('play_batch_registration_fk', PG.foreignKey),
    );
    expect(await violation({ displayId: randomUUID() })).toEqual(
      refused('play_batch_display_fk', PG.foreignKey),
    );
  });

  it('keeps the time the player says it sent the batch, whatever it is', async () => {
    // Kept, never trusted (section 3.6): the server's own received_at is beside it.
    for (const sentAt of ["'0001-01-01T00:00:00Z'", "now() + interval '10 years'"]) {
      expect(await violation({ sentAt }), sentAt).toBeNull();
    }
  });
});

describe('the indexes the limit, the report and the purge are written for', () => {
  it('are the three of the batches and the two of the records, besides their keys', async () => {
    const { rows } = await clients().migrator.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = ANY ($1) ORDER BY indexname`,
      [[...TABLES]],
    );
    const defs = rows.map((r) => r.indexdef).join('\n');
    // `records` rides in the index, so the daily-limit sum reads no table row.
    expect(defs).toMatch(
      /play_batch_display_received_idx .*\(display_id, received_at\) INCLUDE \(records\)/,
    );
    expect(defs).toMatch(/play_batch_display_registration_idx .*\(display_id, registration_id\)/);
    expect(defs).toMatch(/play_batch_received_idx .*\(received_at\)/);
    expect(defs).toMatch(/UNIQUE INDEX play_batch_once .*\(display_id, batch_id\)/);
    // One index for the report, with what the summary reads carried in it.
    expect(defs).toMatch(
      /play_record_report_idx .*\(org_id, display_id, ended_at, id\) INCLUDE \(media_id, app_id, duration_ms, plays, obscured, clock, time_uncertain\)/,
    );
    expect(defs).toMatch(/play_record_batch_idx .*\(batch\)/);
    expect(rows).toHaveLength(9);
  });
});

describe('sec.play_record_purge', () => {
  /** A batch received `days` ago with `records` records, written as the owner; returns its id. */
  async function old(org: Org, days: number, records: number, r: PlayRecord = {}): Promise<string> {
    const { rows } = await asOwnerIn(
      org,
      `WITH batch AS (
         INSERT INTO play_batch
           (org_id, display_id, registration_id, batch_id, sent_at, received_at, records, dropped,
            lost)
         VALUES ($1, $2, $3, gen_random_uuid(), ${r.endedAt ?? 'now() - make_interval(days => $4)'},
                 now() - make_interval(days => $4), $5, 3, 0)
         RETURNING id, received_at
       ), stored AS (
         INSERT INTO play_record
           (org_id, display_id, batch, publication_id, item_index, zone, media_id, ended_at,
            received_at, duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type)
         SELECT $1, $2, batch.id, $6, 0, 0, $7, ${r.endedAt ?? 'batch.received_at'},
                batch.received_at, 10000, 1, 'completed', 'none', 'server', false, 'logged'
         FROM batch, generate_series(1, $5::integer)
       )
       SELECT id FROM batch`,
      [org.orgId, org.displayId, org.registrationId, days, records, org.publicationId, org.mediaId],
    );
    return (rows[0] as { id: string }).id;
  }

  /** The call as housekeeping makes it: the runtime role, with no organisation. */
  async function purge(
    olderThanSeconds: number | null,
    maxBatches: number | null,
  ): Promise<{ batches: number; records: number }> {
    const noOrg = poolAsTx(databaseOn(clients().pool));
    const { rows } = await noOrg.query<{ batches: number; records: number }>(
      'SELECT batches, records FROM sec.play_record_purge($1, $2)',
      [olderThanSeconds, maxBatches],
    );
    if (rows.length !== 1 || rows[0] === undefined) throw new Error('the purge returns one row');
    return rows[0];
  }

  const left = async (ids: readonly string[]) =>
    (
      await asAdministrator<{ id: string }>(
        'SELECT id FROM play_batch WHERE id = ANY ($1::bigint[]) ORDER BY received_at',
        [ids],
      )
    ).map((r) => r.id);
  const total = async () =>
    (
      await asAdministrator<{ batches: number; records: number }>(
        `SELECT (SELECT count(*) FROM play_batch)::integer AS batches,
                (SELECT count(*) FROM play_record)::integer AS records`,
      )
    )[0];

  it('refuses an age under nine days, and a call for no batch or for more than 10 000', async () => {
    const before = await total();
    for (const [seconds, batches] of [
      [MIN_RETENTION_SECONDS - 1, 100],
      [3600, 100],
      [0, 100],
      [-1, 100],
      [null, 100],
      [RETENTION_SECONDS, 0],
      [RETENTION_SECONDS, -1],
      [RETENTION_SECONDS, 10_001],
      [RETENTION_SECONDS, null],
    ] as const) {
      expect(await pgCode(purge(seconds, batches)), `${seconds}, ${batches}`).toBe(
        INVALID_PARAMETER,
      );
    }
    expect(await total()).toEqual(before);
  });

  it('removes nothing while every batch is inside the retention', async () => {
    const before = await total();
    expect(before?.batches).toBeGreaterThan(0);
    expect(await purge(RETENTION_SECONDS, 10_000)).toEqual({ batches: 0, records: 0 });
    expect(await purge(MIN_RETENTION_SECONDS, 1)).toEqual({ batches: 0, records: 0 });
    expect(await total()).toEqual(before);
  });

  it('removes the oldest batches of every organisation with their records, at most as many as asked, and returns both counts', async () => {
    const before = await total();
    const a120 = await old(a, 120, 2);
    const a110 = await old(a, 110, 2);
    const b105 = await old(b, 105, 1);
    // A batch of which nothing was stored still goes, and counts as a batch.
    const a100 = await old(a, 100, 0);
    const a92 = await old(a, 92, 5);
    const b10 = await old(b, 10, 1);
    const all = [a120, a110, b105, a100, a92, b10];

    expect(await purge(RETENTION_SECONDS, 2)).toEqual({ batches: 2, records: 4 });
    expect(await left(all)).toEqual([b105, a100, a92, b10]);
    // Fewer than asked for: nothing that old is left.
    expect(await purge(RETENTION_SECONDS, 10)).toEqual({ batches: 2, records: 1 });
    expect(await left(all)).toEqual([a92, b10]);
    expect(await purge(RETENTION_SECONDS, 10)).toEqual({ batches: 0, records: 0 });

    // Inside the retention, in either organisation: kept with every record.
    expect(await total()).toEqual({
      batches: (before?.batches ?? 0) + 2,
      records: (before?.records ?? 0) + 6,
    });
    expect(
      await asAdministrator('SELECT count(*)::integer AS n FROM play_record WHERE batch = $1', [
        a92,
      ]),
    ).toEqual([{ n: 5 }]);
    // A shorter retention takes the 92 day old batch and leaves the 10 day old one.
    expect(await purge(90 * 86_400, 10)).toEqual({ batches: 1, records: 5 });
    expect(await left(all)).toEqual([b10]);
    // The floor: nine days exactly is accepted, and takes the 10 day old batch.
    expect(await purge(MIN_RETENTION_SECONDS, 10)).toEqual({ batches: 1, records: 1 });
    expect(await left(all)).toEqual([]);
    expect(await total()).toEqual(before);
  });

  it("goes by the server's receive time, never by a time the player sent", async () => {
    const before = await total();
    // Received long ago, with times the player set in the future: removed.
    const oldWithNewTimes = await old(a, 100, 2, { endedAt: "now() + interval '1 minute'" });
    // Received now, with times the player set years back: kept.
    const fresh = await stored(a, { sentAt: "now() - interval '3 years'", records: 1 });
    await storeRecord(a, fresh, { endedAt: "now() - interval '3 years'" });

    expect(await purge(RETENTION_SECONDS, 10)).toEqual({ batches: 1, records: 2 });
    expect(await left([oldWithNewTimes, fresh])).toEqual([fresh]);
    expect(await total()).toEqual({
      batches: (before?.batches ?? 0) + 1,
      records: (before?.records ?? 0) + 1,
    });
  });

  it('is the only way the runtime role removes a record, in or out of an organisation', async () => {
    const expired = await old(a, 200, 1);
    expect(await pgCode(asApp(a, 'DELETE FROM play_record WHERE batch = $1', [expired]))).toBe(
      PG.insufficientPrivilege,
    );
    expect(await pgCode(asApp(a, 'DELETE FROM play_batch WHERE id = $1', [expired]))).toBe(
      PG.insufficientPrivilege,
    );
    // Called from inside the other organisation, it still goes by age alone.
    const inB = await asApp<{ batches: number; records: number }>(
      b,
      'SELECT batches, records FROM sec.play_record_purge($1, $2)',
      [RETENTION_SECONDS, 10],
    );
    expect(inB.rows).toEqual([{ batches: 1, records: 1 }]);
    expect(await left([expired])).toEqual([]);
  });
});
