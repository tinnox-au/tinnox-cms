/**
 * Migrate-forward, as one chain (adoption plan section 4.3, decision D13).
 *
 * The levels are read from db/migrations: 0004 and every later file. In a database of its own
 * (levels.ts; never the development database or the shared integration-test database), the chain
 * applies each level with the real migration runner, which checks the schema invariants after
 * every file, and runs that level's seeder at it (levels/seed-NNNN.ts, plain SQL valid at its
 * level). So every migration meets the rows of every level before it, as on an installation that
 * has followed main since 0004. At the newest migration it asserts what each migration did to each
 * seeded row, that rows, audit rows and stored manifests are kept, and that the catalogue equals
 * a fresh build.
 *
 * A level without a seeder fails here with the file to add; a seeder that leaves a row a later
 * migration refuses fails at that later level, naming it.
 */
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  deviceByRegistrationId,
  deviceByTokenHash,
  poolAsTx,
  sessionByIdHash,
  sha256,
  wayfindingLinkByTokenHash,
} from '../src/index.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { databaseOn } from '../src/testing.ts';
import {
  MIGRATIONS,
  atLevel,
  createLevelDatabase,
  currentLevels,
  releasedLevels,
  schemaSnapshot,
  type Level,
  type LevelDatabase,
} from './levels.ts';
import { A as A4, B as B4, LONG_AGO, PENDING_PAIRING, manifestOf } from './levels/seed-0004.ts';
import { A as A5 } from './levels/seed-0005.ts';
import { AVAILABLE_FROM, WORKING_HOURS } from './levels/seed-0006.ts';
import { A as A7, CLOCK_SETTINGS } from './levels/seed-0007.ts';
import { A as A9, WEEKDAYS } from './levels/seed-0009.ts';
import {
  COMPLETED_REGISTRATION,
  LAYOUT,
  PAIRINGS,
  UPGRADE_A,
  UPGRADE_B,
  UPGRADE_C,
} from './levels/seed-0011.ts';
import { BEFORE_ALERTS_A, BEFORE_ALERTS_B, INVITE_EMAIL } from './levels/seed-0013.ts';
import { RECIPIENTS } from './levels/seed-0014.ts';
import { DELETED_DISPLAY } from './levels/seed-0017.ts';
import { BATCHES } from './levels/seed-0021.ts';
import { DOCUMENT } from './levels/seed-0022.ts';
import { WEB_PAGE } from './levels/seed-0024.ts';
import { CREATED_BY, LICENCES } from './levels/seed-0026.ts';
import { CREATED_BY as TRIAL_CREATED_BY, TRIAL } from './levels/seed-0029.ts';
import { WAYFINDING_SCREEN } from './levels/seed-0030.ts';
import { DIRECTORY } from './levels/seed-0031.ts';
import { PLAYS } from './levels/seed-0032.ts';
import { DATED_PUBLICATION, datedManifest } from './levels/seed-0036.ts';
import { LAYOUT_PUBLICATION, layoutManifest } from './levels/seed-0038.ts';
import { SOUND_DISPLAY } from './levels/seed-0039.ts';
import { COPIES } from './levels/seed-0040.ts';
import { ACCOUNT, OFFER, PAID } from './levels/seed-0043.ts';
import { NOTIFIED, STARTED } from './levels/seed-0044.ts';
import {
  DOCUMENT as MAP_DOCUMENT,
  LINKS,
  MAPS,
  OPENS,
  PUBLIC_DOCUMENT,
  VERSIONS,
} from './levels/seed-0027.ts';
import { appPool } from './support.ts';

/**
 * Rows a migration writes itself, by level and table; every other table keeps its row count
 * across every migration. 0012 audits the cancellation of 0011's claims once per screen. 0032
 * adds up the two records of 0021, 100 days apart, by quarter hour and by day.
 */
const ROWS_WRITTEN_BY: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  '0012': { audit_event: 2 },
  '0032': { play_quarter: 2, play_day: 2 },
};

type Counts = Record<string, number>;
type AuditRow = Record<string, unknown> & { id: string; action: string };

let levels: Level[];
let db: LevelDatabase | undefined;
let fresh: LevelDatabase | undefined;
let admin: pg.Client | undefined;
/** Row counts across each migration: [level, before it was applied, after]. */
const across: [string, Counts, Counts][] = [];
/** Every audit row, as it was right after each seeder ran. */
const auditAsWritten = new Map<string, AuditRow>();
let upgrade: MigrationResult;
let again: MigrationResult;

function reader(): pg.Client {
  if (admin === undefined) throw new Error('beforeAll did not finish');
  return admin;
}

async function rows<R extends pg.QueryResultRow>(
  sql: string,
  values: unknown[] = [],
): Promise<R[]> {
  return (await reader().query<R>(sql, values)).rows;
}

/** Row counts of every table, read as the administrator (row-level security does not apply). */
async function counts(client: pg.Client): Promise<Counts> {
  const tables = await client.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> 'schema_migrations' ORDER BY 1`,
  );
  const result: Counts = {};
  for (const { name } of tables.rows) {
    const counted = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.${name}`,
    );
    result[name] = counted.rows[0]?.n ?? -1;
  }
  return result;
}

const AUDIT_COLUMNS =
  'id::text AS id, occurred_at, org_id, actor_type, actor_id, action, object_type, object_id, result, detail';

beforeAll(async () => {
  levels = await currentLevels();
  db = await createLevelDatabase();
  for (const level of levels) {
    const client = await db.administrator();
    try {
      const before = await counts(client);
      await db.applyThrough(level);
      across.push([level.level, before, await counts(client)]);
      await db.seed(level);
      const audit = await client.query<AuditRow>(`SELECT ${AUDIT_COLUMNS} FROM audit_event`);
      for (const row of audit.rows) auditAsWritten.set(row.id, row);
    } finally {
      await client.end();
    }
  }
  upgrade = await db.upgrade();
  again = await db.upgrade();
  admin = await db.administrator();
});

afterAll(async () => {
  await admin?.end();
  await db?.drop();
  await fresh?.drop();
});

describe('the levels (D13)', () => {
  it('are 0004 and every later file of db/migrations, each with a seeder', async () => {
    const files = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
    expect(levels).toEqual(releasedLevels(files));
    expect(levels[0]?.level).toBe('0004');
    expect(levels.at(-1)?.file).toBe(files.at(-1));
    expect(files.filter((n) => n < '0004')).toEqual([
      '0001_schema.sql',
      '0002_security_functions.sql',
      '0003_api_lookups.sql',
    ]);
  });
});

describe('the chain from 0004 to the newest migration', () => {
  it('ends at the newest migration, and a second run applies nothing', async () => {
    const files = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
    // Every file is a level, so the chain applied them all; the upgrade to HEAD finds nothing
    // left, and checks the schema invariants once more, as a run with nothing pending does.
    expect(upgrade).toEqual({ applied: [], alreadyApplied: files });
    expect(again).toEqual({ applied: [], alreadyApplied: files });
  });

  it('keeps the row count of every table across each migration, but for the rows a migration writes itself', () => {
    expect(across.map(([level]) => level)).toEqual(levels.map((l) => l.level));
    for (const [level, before, after] of across.slice(1)) {
      const changed: Counts = {};
      for (const [table, n] of Object.entries(after)) {
        const delta = n - (before[table] ?? 0);
        if (delta !== 0) changed[table] = delta;
      }
      for (const table of Object.keys(before)) {
        if (!(table in after)) changed[table] = -(before[table] ?? 0);
      }
      expect(changed, `rows changed by ${level}`).toEqual(ROWS_WRITTEN_BY[level] ?? {});
    }
  });

  it('accounts for every row: what the seeders planted and what 0012 and 0032 wrote', async () => {
    expect(await counts(reader())).toEqual({
      alert_recipient: 2,
      app: 4,
      audit_event: 8,
      billing_account: 1,
      display: 11,
      display_alert: 1,
      display_delivery: 4,
      display_tag: 1,
      licence_contact: 2,
      licence_notice: 1,
      display_update: 2,
      emergency_delivery: 2,
      emergency_message: 2,
      emergency_target: 1,
      folder: 1,
      heartbeat_log: 1,
      layout: 2,
      layout_zone: 4,
      licence_grant: 6,
      licence_offer: 1,
      login_state: 0,
      media: 4,
      media_tag: 1,
      member_invite: 1,
      membership: 11,
      organization: 9,
      pairing_claim_failure: 0,
      pairing_session: 9,
      play_batch: 3,
      play_day: 4,
      play_quarter: 4,
      play_record: 4,
      player_channel: 1,
      player_registration: 2,
      player_release: 2,
      playlist: 5,
      playlist_item: 5,
      publication: 6,
      publication_asset: 7,
      publication_map_asset: 1,
      schedule: 1,
      schedule_event: 3,
      session: 3,
      site: 7,
      tag: 2,
      wayfinding_closure: 2,
      wayfinding_link: 4,
      wayfinding_link_day: 2,
      wayfinding_map: 3,
      wayfinding_map_version: 5,
    });
  });

  it('keeps every audit row as it was written, and adds a category to those from before 0005', async () => {
    const now = await rows<AuditRow & { category: string }>(
      `SELECT ${AUDIT_COLUMNS}, category FROM audit_event ORDER BY id`,
    );
    expect(now).toHaveLength(auditAsWritten.size);
    for (const row of now) {
      const { category, ...rest } = row;
      expect(rest, `audit row ${row.id}`).toEqual(auditAsWritten.get(row.id));
      expect(category).toBe(row.action.split('.')[0]);
    }
  });

  // Not parsed with the contracts' ManifestSchema, as the plan has it: packages/db takes only
  // types from @tinnox/contracts (D19), tests included. seed-0004 writes them in the shape the
  // M0 API built, which ManifestSchema still takes; what the chain holds is that no migration
  // touched them.
  it('keeps every stored manifest exactly as it was published', async () => {
    const stored = await rows<{ id: string; display_id: string; manifest: unknown }>(
      'SELECT id, display_id, manifest FROM publication ORDER BY id',
    );
    expect(stored.map((p) => p.id)).toEqual([
      A4.publication1,
      A4.publication2,
      A4.publication3,
      WAYFINDING_SCREEN.publication,
      DATED_PUBLICATION,
      LAYOUT_PUBLICATION,
    ]);
    for (const { id, display_id: displayId, manifest } of stored) {
      // seed-0030's is held by the next test, with its map row.
      if (id === WAYFINDING_SCREEN.publication) continue;
      const written: unknown =
        id === DATED_PUBLICATION
          ? datedManifest()
          : id === LAYOUT_PUBLICATION
            ? layoutManifest()
            : JSON.parse(manifestOf(id, displayId));
      expect(manifest, `publication ${id}`).toEqual(written);
    }
  });

  it('keeps the version 7 publication seed-0030 planted, tied to the map version it pins', async () => {
    expect(
      await rows(
        `SELECT p.manifest ->> 'schemaVersion' AS version,
                p.manifest -> 'assets' -> a.position ->> 'kind' AS kind,
                p.manifest -> 'assets' -> a.position -> 'map' ->> 'assetId' AS listed,
                a.map_version_id,
                (p.manifest -> 'assets' -> a.position -> 'map' -> 'bytes') = to_jsonb(v.public_bytes)
                  AND p.manifest -> 'assets' -> a.position -> 'map' ->> 'sha256'
                    = encode(v.public_sha256, 'hex') AS same_bytes
         FROM publication_map_asset a
         JOIN publication p ON p.id = a.publication_id
         JOIN wayfinding_map_version v ON v.id = a.map_version_id
         WHERE a.publication_id = $1`,
        [WAYFINDING_SCREEN.publication],
      ),
    ).toEqual([
      {
        version: '7',
        kind: 'wayfinding',
        listed: WAYFINDING_SCREEN.version,
        map_version_id: WAYFINDING_SCREEN.version,
        same_bytes: true,
      },
    ]);
  });

  it('leaves the catalogue of a fresh build of the newest migration', async () => {
    const newest = levels.at(-1);
    if (newest === undefined) throw new Error('no level');
    fresh = await atLevel(newest.level, { seed: false, database: 'tinnox_migrate_fresh_test' });
    const client = await fresh.administrator();
    try {
      const built = await schemaSnapshot(client);
      expect(await schemaSnapshot(reader())).toEqual(built);
      // Spot checks, so the comparison cannot pass on two equally empty snapshots.
      expect(built.migrations).toHaveLength(levels.length + 3);
      expect(String(built.constraints)).toContain('media_availability_year');
      expect(String(built.tableGrants)).toContain('tinnox_app DELETE');
      expect(String(built.triggerDefinitions)).toContain('CREATE TRIGGER');
    } finally {
      await client.end();
    }
  });
});

describe('what each migration did to the seeded rows', () => {
  it('0005 assigns each display of 0004 the playlist of its desired publication, and keeps updated_at', async () => {
    const displays = await rows<{
      id: string;
      assigned_playlist_id: string | null;
      assigned_schedule_id: string | null;
    }>(
      'SELECT id, assigned_playlist_id, assigned_schedule_id FROM display WHERE org_id = ANY($1) ORDER BY id',
      [[A4.org, B4.org]],
    );
    expect(displays).toEqual([
      { id: A4.published, assigned_playlist_id: A4.playlist1, assigned_schedule_id: null },
      { id: A4.republished, assigned_playlist_id: A4.playlist2, assigned_schedule_id: null },
      // Never published, so 0005 assigned nothing; seed-0009 gave it a schedule.
      { id: A4.neverPublished, assigned_playlist_id: null, assigned_schedule_id: A9.schedule },
      { id: B4.display, assigned_playlist_id: null, assigned_schedule_id: null },
    ]);
    // No seeder touched these two after 0004: an assignment by a migration is not an edit.
    const untouched = await rows<{ updated_at: Date }>(
      'SELECT updated_at FROM display WHERE id = ANY($1)',
      [[A4.published, B4.display]],
    );
    expect(untouched.map((r) => r.updated_at.toISOString())).toEqual([LONG_AGO, LONG_AGO]);
  });

  it('0006 gives the displays and playlists of 0004 its defaults, and keeps what seed-0006 set', async () => {
    const displays = await rows<{ id: string; rotation: number; working_hours: unknown }>(
      'SELECT id, rotation, working_hours FROM display WHERE org_id = $1 ORDER BY id',
      [A4.org],
    );
    expect(displays).toEqual([
      { id: A4.published, rotation: 0, working_hours: null },
      { id: A4.republished, rotation: 90, working_hours: WORKING_HOURS },
      { id: A4.neverPublished, rotation: 0, working_hours: null },
    ]);
    expect(
      await rows(
        'SELECT id, description, transition, shuffle, deleted_at FROM playlist WHERE id = ANY($1) ORDER BY id',
        [[A4.playlist1, A4.playlist2]],
      ),
    ).toEqual([
      {
        id: A4.playlist1,
        description: 'The first playlist',
        transition: 'cut',
        shuffle: false,
        deleted_at: null,
      },
      { id: A4.playlist2, description: null, transition: 'fade', shuffle: true, deleted_at: null },
    ]);
  });

  it('keeps the image of 0004 as 0005 and 0006 left it, inside the years 0016 takes', async () => {
    expect(
      await rows(
        `SELECT id, status, name, description, folder_id, default_duration_ms,
                to_char(available_from, 'YYYY-MM-DD HH24:MI:SS') AS available_from, available_until
         FROM media WHERE id = $1`,
        [A4.media],
      ),
    ).toEqual([
      {
        id: A4.media,
        status: 'ready',
        name: 'Pixel',
        description: 'One pixel, four times',
        folder_id: A5.folder,
        default_duration_ms: 8000,
        available_from: AVAILABLE_FROM,
        available_until: null,
      },
    ]);
    expect(await rows('SELECT media_id, tag_id FROM media_tag')).toEqual([
      { media_id: A4.media, tag_id: A5.mediaTag },
    ]);
    expect(await rows('SELECT display_id, tag_id FROM display_tag')).toEqual([
      { display_id: A4.published, tag_id: A5.displayTag },
    ]);
    expect(await rows('SELECT id, scope, colour FROM tag ORDER BY id')).toEqual([
      { id: A5.mediaTag, scope: 'media', colour: 'amber' },
      { id: A5.displayTag, scope: 'display', colour: 'teal' },
    ]);
  });

  it('keeps the playlist items of 0004 and 0007: one image, one app with a duration and no fit', async () => {
    expect(
      await rows(
        'SELECT playlist_id, position, media_id, app_id, duration_ms, fit FROM playlist_item WHERE playlist_id = ANY($1) ORDER BY playlist_id',
        [[A4.playlist1, A4.playlist2]],
      ),
    ).toEqual([
      {
        playlist_id: A4.playlist1,
        position: 0,
        media_id: A4.media,
        app_id: null,
        duration_ms: 5000,
        fit: null,
      },
      {
        playlist_id: A4.playlist2,
        position: 0,
        media_id: null,
        app_id: A7.clock,
        duration_ms: 10000,
        fit: null,
      },
    ]);
    expect(await rows('SELECT id, type, settings FROM app WHERE id = $1', [A7.clock])).toEqual([
      { id: A7.clock, type: 'clock', settings: CLOCK_SETTINGS },
    ]);
  });

  it('0011 assigns no layout to a display from before it', async () => {
    expect(
      await rows('SELECT id, assigned_layout_id FROM display WHERE id = ANY($1) ORDER BY id', [
        [A4.published, A4.republished, A4.neverPublished, B4.display],
      ]),
    ).toEqual(
      [A4.published, A4.republished, A4.neverPublished, B4.display]
        .sort()
        .map((id) => ({ id, assigned_layout_id: null })),
    );
  });

  it('keeps the schedule of 0009 and the layout of 0011', async () => {
    expect(await rows('SELECT id, default_playlist_id FROM schedule')).toEqual([
      { id: A9.schedule, default_playlist_id: A4.playlist1 },
    ]);
    expect(
      await rows(
        `SELECT schedule_id, playlist_id, layout_id, days, start_time, end_time, start_date::text, end_date::text
         FROM schedule_event ORDER BY position`,
      ),
    ).toEqual([
      {
        schedule_id: A9.schedule,
        playlist_id: A4.playlist2,
        layout_id: null,
        days: WEEKDAYS,
        start_time: '09:00',
        end_time: '17:00',
        start_date: null,
        end_date: null,
      },
      // 0037's own, below it.
      {
        schedule_id: A9.schedule,
        playlist_id: A4.playlist2,
        layout_id: null,
        days: WEEKDAYS,
        start_time: '18:00',
        end_time: '21:00',
        start_date: '2026-12-01',
        end_date: '2026-12-24',
      },
      // 0041's own, which shows the layout.
      {
        schedule_id: A9.schedule,
        playlist_id: null,
        layout_id: LAYOUT,
        days: WEEKDAYS,
        start_time: '21:00',
        end_time: '23:00',
        start_date: null,
        end_date: null,
      },
    ]);
    expect(
      await rows(
        'SELECT layout_id, position, playlist_id, name, x_bp, y_bp, width_bp, height_bp FROM layout_zone WHERE layout_id = $1 ORDER BY position',
        [LAYOUT],
      ),
    ).toEqual([
      {
        layout_id: LAYOUT,
        position: 0,
        playlist_id: A4.playlist1,
        name: null,
        x_bp: 0,
        y_bp: 0,
        width_bp: 10000,
        height_bp: 8500,
      },
      {
        layout_id: LAYOUT,
        position: 1,
        playlist_id: A4.playlist2,
        name: null,
        x_bp: 0,
        y_bp: 8500,
        width_bp: 10000,
        height_bp: 1500,
      },
    ]);
  });

  it('0012 cancels the claims of 0011 that could still complete, audits each screen once, and leaves the other sessions', async () => {
    const statuses = await rows<{ id: string; status: string }>(
      'SELECT id, status FROM pairing_session ORDER BY id',
    );
    expect(Object.fromEntries(statuses.map((s) => [s.id, s.status]))).toEqual({
      [A4.pairingCompleted]: 'completed',
      [PENDING_PAIRING.id]: 'pending',
      [PAIRINGS.firstOfTwo.id]: 'expired',
      [PAIRINGS.secondOfTwo.id]: 'expired',
      [PAIRINGS.otherOrg.id]: 'expired',
      // Past its expiry, so it could not complete anyway: not touched and not audited.
      [PAIRINGS.lapsed.id]: 'claimed',
      [PAIRINGS.pending.id]: 'pending',
      [PAIRINGS.locked.id]: 'locked',
      [PAIRINGS.completed.id]: 'completed',
    });
    expect(
      await rows(
        `SELECT org_id, actor_type, actor_id, object_type, object_id, result, detail
         FROM audit_event WHERE action = 'pairing.cancel' ORDER BY object_id`,
      ),
    ).toEqual(
      [
        {
          org_id: UPGRADE_A.org,
          object_id: UPGRADE_A.display,
          detail: {
            reason: 'upgrade',
            cancelledPairingIds: [PAIRINGS.firstOfTwo.id, PAIRINGS.secondOfTwo.id].sort(),
          },
        },
        {
          org_id: UPGRADE_B.org,
          object_id: UPGRADE_B.display,
          detail: { reason: 'upgrade', cancelledPairingIds: [PAIRINGS.otherOrg.id] },
        },
      ]
        .map((row) => ({
          ...row,
          actor_type: 'system',
          actor_id: null,
          object_type: 'display',
          result: 'success',
        }))
        .sort((x, y) => (x.object_id < y.object_id ? -1 : 1)),
    );
    expect(
      await rows('SELECT id, display_id, revoked_at FROM player_registration ORDER BY id'),
    ).toEqual([
      { id: A4.registration, display_id: A4.published, revoked_at: null },
      { id: COMPLETED_REGISTRATION.id, display_id: UPGRADE_C.display, revoked_at: null },
    ]);
  });

  it('0013 makes every member from before it an Owner, with the first sign-in of their earliest session', async () => {
    const members = await rows<{
      id: string;
      role: string;
      display_name: string | null;
      first_signed_in_at: Date | null;
      removed_at: Date | null;
      sessions_valid_after: Date | null;
    }>(
      `SELECT id, role, display_name, first_signed_in_at, removed_at, sessions_valid_after
       FROM membership ORDER BY id`,
    );
    const at = (iso: string) => new Date(iso);
    const owner = (id: string, first: Date | null) => ({
      id,
      role: 'owner',
      display_name: null,
      first_signed_in_at: first,
      removed_at: null,
      sessions_valid_after: null,
    });
    expect(members).toEqual(
      [
        owner(A4.owner, at(A4.ownerFirstSignIn)),
        owner(A4.second, null),
        owner(B4.owner, at(B4.ownerFirstSignIn)),
        owner(UPGRADE_A.member, null),
        owner(UPGRADE_B.member, null),
        owner(UPGRADE_C.member, null),
        // Created at 0013 as Owners and an Editor: the mapping had nothing to do with them.
        owner(BEFORE_ALERTS_A.owner, null),
        owner(BEFORE_ALERTS_B.owner, null),
        {
          ...owner(BEFORE_ALERTS_A.editor, null),
          role: 'editor',
          display_name: 'Level 0013 Editor',
        },
        // Created at 0044; the start of the deletion removed the second one.
        owner(NOTIFIED.owner, null),
        { ...owner(STARTED.owner, null), removed_at: expect.any(Date) as Date },
      ].sort((x, y) => (x.id < y.id ? -1 : 1)),
    );
    expect(await rows('SELECT id, status, role, email FROM member_invite')).toEqual([
      { id: BEFORE_ALERTS_A.invite, status: 'pending', role: 'viewer', email: INVITE_EMAIL },
    ]);
    expect(await rows('SELECT count(*)::int AS n FROM session WHERE revoked_at IS NULL')).toEqual([
      { n: 2 },
    ]);
  });

  it('0014 gives every display from before it the alert defaults, and keeps what seed-0014 set', async () => {
    const displays = await rows<{
      id: string;
      alert_offline_minutes: number | null;
      alert_back_online: boolean;
    }>(
      'SELECT id, alert_offline_minutes, alert_back_online FROM display WHERE id <> ALL($1) ORDER BY id',
      [[DELETED_DISPLAY, SOUND_DISPLAY]],
    );
    expect(displays).toHaveLength(9);
    for (const display of displays) {
      expect(display, display.id).toEqual({
        id: display.id,
        alert_offline_minutes: display.id === BEFORE_ALERTS_A.display ? 60 : 30,
        alert_back_online: true,
      });
    }
    expect(
      await rows<{ id: string; email: string; confirmed: boolean }>(
        'SELECT id, email, confirmed_at IS NOT NULL AS confirmed FROM alert_recipient ORDER BY id',
      ),
    ).toEqual([
      { id: RECIPIENTS.confirmed.id, email: RECIPIENTS.confirmed.email, confirmed: true },
      { id: RECIPIENTS.unconfirmed.id, email: RECIPIENTS.unconfirmed.email, confirmed: false },
    ]);
    expect(await rows('SELECT display_id, org_id FROM display_alert')).toEqual([
      { display_id: A4.published, org_id: A4.org },
    ]);
  });

  it('0017 deletes no display from before it, and keeps the one seed-0017 deleted', async () => {
    expect(await rows('SELECT id FROM display WHERE deleted_at IS NOT NULL')).toEqual([
      { id: DELETED_DISPLAY },
    ]);
  });

  it('0022 makes no row from before it a document or a page, and keeps the document seed-0022 planted', async () => {
    expect(
      await rows(
        `SELECT id, kind, document_id, page_number, page_count, is_page FROM media
         WHERE id <> ALL($1) ORDER BY id`,
        [[DOCUMENT.id, ...DOCUMENT.pages]],
      ),
    ).toEqual([
      {
        id: A4.media,
        kind: 'image',
        document_id: null,
        page_number: null,
        page_count: null,
        is_page: false,
      },
    ]);
    expect(
      await rows(
        'SELECT id, kind, document_id, page_number, page_count, is_page FROM media WHERE id = ANY($1) ORDER BY id',
        [[DOCUMENT.id, ...DOCUMENT.pages]],
      ),
    ).toEqual([
      {
        id: DOCUMENT.id,
        kind: 'document',
        document_id: null,
        page_number: null,
        page_count: 2,
        is_page: false,
      },
      ...DOCUMENT.pages.map((id, i) => ({
        id,
        kind: 'image',
        document_id: DOCUMENT.id,
        page_number: i + 1,
        page_count: null,
        is_page: true,
      })),
    ]);
    expect(
      await rows(
        'SELECT playlist_id, media_id, media_is_page, page_exceptions FROM playlist_item WHERE playlist_id <> ALL($1) ORDER BY playlist_id',
        [[WEB_PAGE.playlist, WAYFINDING_SCREEN.playlist]],
      ),
    ).toEqual([
      {
        playlist_id: A4.playlist1,
        media_id: A4.media,
        media_is_page: false,
        page_exceptions: null,
      },
      { playlist_id: A4.playlist2, media_id: null, media_is_page: false, page_exceptions: null },
      {
        playlist_id: DOCUMENT.playlist,
        media_id: DOCUMENT.id,
        media_is_page: false,
        page_exceptions: [{ page: 2, durationMs: 0 }],
      },
    ]);
  });

  it('0024 switches on no organisation and gives no app from before it a fallback, and keeps the web page seed-0024 planted', async () => {
    expect(await rows('SELECT id FROM organization WHERE web_pages_enabled ORDER BY id')).toEqual([
      { id: A4.org },
    ]);
    expect(
      await rows('SELECT id, type, fallback_media_id, fallback_media_is_page FROM app ORDER BY id'),
    ).toEqual(
      [
        { id: A7.clock, type: 'clock', fallback_media_id: null, fallback_media_is_page: false },
        {
          id: WEB_PAGE.app,
          type: 'web',
          fallback_media_id: A4.media,
          fallback_media_is_page: false,
        },
        // seed-0030's Wayfinding app: no fallback, as every app but a web page.
        {
          id: WAYFINDING_SCREEN.app,
          type: 'wayfinding',
          fallback_media_id: null,
          fallback_media_is_page: false,
        },
        // seed-0031's directory, likewise.
        {
          id: DIRECTORY.app,
          type: 'directory',
          fallback_media_id: null,
          fallback_media_is_page: false,
        },
      ].sort((a, b) => a.id.localeCompare(b.id)),
    );
  });

  it('keeps the directory seed-0031 planted, whose settings no other type could hold', async () => {
    expect(
      await rows(
        'SELECT org_id, type, settings, pg_column_size(settings::text::jsonb) > 4096 AS large FROM app WHERE id = $1',
        [DIRECTORY.app],
      ),
    ).toEqual([
      { org_id: DIRECTORY.org, type: 'directory', settings: DIRECTORY.settings, large: true },
    ]);
  });

  it('0026 gives no organisation from before it a licence, and keeps the four seed-0026 planted, the trial 0029 planted and the paid licence 0043 planted', async () => {
    expect(
      await rows(
        `SELECT id, org_id, licence_number, plan, screens, reason, request_ref, created_by,
                ends_at = starts_at AS void, starts_at <= now() AND now() < ends_at AS counts_now
         FROM licence_grant ORDER BY id`,
      ),
    ).toEqual(
      [
        ...Object.values(LICENCES).map((licence) => ({
          id: licence.id,
          org_id: licence.org,
          licence_number: licence.number,
          plan: licence.plan,
          screens: licence.screens,
          reason: licence.reason,
          request_ref: licence.requestRef,
          created_by: CREATED_BY,
          void: licence.id === LICENCES.void.id,
          counts_now: licence.id === LICENCES.current.id,
        })),
        // seed-0029's trial: granted two days ago for a week, so it counts now.
        {
          id: TRIAL.id,
          org_id: TRIAL.org,
          licence_number: TRIAL.number,
          plan: TRIAL.plan,
          screens: TRIAL.screens,
          reason: TRIAL.reason,
          request_ref: TRIAL.requestRef,
          created_by: TRIAL_CREATED_BY,
          void: false,
          counts_now: true,
        },
        // seed-0043's paid licence: paid three days ago for a month.
        {
          id: PAID.id,
          org_id: PAID.org,
          licence_number: PAID.number,
          plan: PAID.plan,
          screens: PAID.screens,
          reason: PAID.reason,
          request_ref: PAID.requestRef,
          created_by: PAID.createdBy,
          void: false,
          counts_now: true,
        },
      ].sort((x, y) => x.id.localeCompare(y.id)),
    );
  });

  it('0043 ties no licence from before it to an offer or an invoice, and keeps the offer, the customer and the paid licence seed-0043 planted', async () => {
    expect(
      await rows(
        `SELECT id, offer_id, stripe_invoice_id FROM licence_grant
         WHERE num_nulls(offer_id, stripe_invoice_id) < 2`,
      ),
    ).toEqual([{ id: PAID.id, offer_id: OFFER.id, stripe_invoice_id: PAID.invoice }]);
    expect(
      await rows(
        `SELECT id, org_id, plan, screens, interval, amount_cents, currency, bank_transfer,
                num_nonnulls(not_before, follows_offer_id, purchase_order, withdrawn_at) AS optional,
                request_ref, created_by
         FROM licence_offer`,
      ),
    ).toEqual([
      {
        id: OFFER.id,
        org_id: OFFER.org,
        plan: OFFER.plan,
        screens: OFFER.screens,
        interval: OFFER.interval,
        amount_cents: OFFER.amountCents,
        currency: 'aud',
        bank_transfer: false,
        optional: 0,
        request_ref: OFFER.requestRef,
        created_by: OFFER.createdBy,
      },
    ]);
    expect(await rows('SELECT org_id, stripe_customer_id FROM billing_account')).toEqual([
      { org_id: ACCOUNT.org, stripe_customer_id: ACCOUNT.customer },
    ]);
  });

  it('0027 switches wayfinding on for no organisation from before it, and keeps what seed-0027 planted', async () => {
    expect(await rows('SELECT id FROM organization WHERE wayfinding_enabled ORDER BY id')).toEqual([
      { id: BEFORE_ALERTS_A.org },
    ]);
    expect(
      await rows(
        `SELECT id, org_id, site_id, published_version_id, deleted_at IS NOT NULL AS deleted
         FROM wayfinding_map ORDER BY id`,
      ),
    ).toEqual([
      {
        id: MAPS.campus.id,
        org_id: MAPS.campus.org,
        site_id: MAPS.campus.site,
        published_version_id: VERSIONS.current.id,
        deleted: false,
      },
      {
        id: MAPS.deleted.id,
        org_id: MAPS.deleted.org,
        site_id: null,
        published_version_id: VERSIONS.ofDeleted.id,
        deleted: true,
      },
      {
        id: MAPS.switchedOff.id,
        org_id: MAPS.switchedOff.org,
        site_id: null,
        published_version_id: VERSIONS.ofSwitchedOff.id,
        deleted: false,
      },
    ]);
    // The rows keep the exact bytes the seeder wrote: the documents are bytea, not jsonb.
    expect(
      await rows(
        `SELECT id, org_id, map_id, published, document, public_document
         FROM wayfinding_map_version ORDER BY id`,
      ),
    ).toEqual(
      Object.values(VERSIONS).map((version) => ({
        id: version.id,
        org_id: version.org,
        map_id: version.map,
        published: version.published,
        document: Buffer.from(MAP_DOCUMENT),
        public_document: version.published ? Buffer.from(PUBLIC_DOCUMENT) : null,
      })),
    );
    expect(
      await rows(
        "SELECT link_id, to_char(day, 'YYYY-MM-DD') AS day, org_id, opens FROM wayfinding_link_day ORDER BY day",
      ),
    ).toEqual(
      OPENS.map(({ day, opens }) => ({
        link_id: LINKS.gate.id,
        day,
        org_id: BEFORE_ALERTS_A.org,
        opens,
      })),
    );
  });

  it('0040 gives no display from before it a run, and keeps the episode of copies seed-0040 planted', async () => {
    const stored = await rows<Record<string, unknown> & { display_id: string }>(
      `SELECT display_id, recent_runs, recent_runs_at, run_returns, run_returns_since,
              copies_first_seen_at, copies_last_seen_at, copies_recorded_for, copies_alerted_for
       FROM display_delivery ORDER BY display_id`,
    );
    const { display } = BEFORE_ALERTS_A;
    const { runs, runsAt, returns, since, firstSeenAt, lastSeenAt } = COPIES;
    for (const { display_id: id, ...row } of stored) {
      expect(row, id).toEqual({
        recent_runs: id === display ? runs : null,
        recent_runs_at: id === display ? runsAt.map((at) => new Date(at)) : null,
        run_returns: id === display ? returns : 0,
        run_returns_since: id === display ? new Date(since) : null,
        copies_first_seen_at: id === display ? new Date(firstSeenAt) : null,
        copies_last_seen_at: id === display ? new Date(lastSeenAt) : null,
        copies_recorded_for: id === display ? new Date(firstSeenAt) : null,
        copies_alerted_for: null,
      });
    }
    expect(stored.map((row) => row.display_id)).toContain(display);
  });

  it('0042 gives no display from before it a reported sound, and keeps the report seed-0042 planted', async () => {
    const { display } = BEFORE_ALERTS_A;
    const stored = await rows<{ display_id: string }>(
      `SELECT display_id, reported_schema_version, reported_sound FROM display_delivery
       WHERE reported_sound IS NOT NULL OR display_id = $1`,
      [display],
    );
    expect(stored).toEqual([
      { display_id: display, reported_schema_version: 4, reported_sound: 'on' },
    ]);
  });

  it('0032 adds up the records from before it, and its trigger those seed-0032 planted after it', async () => {
    for (const [table, block] of [
      ['play_quarter', '15 minutes'],
      ['play_day', '1 day'],
    ] as const) {
      const figures = `t.org_id, t.display_id, t.media_id, t.app_id, t.plays::int, t.on_screen_ms::int,
        t.emergency_ms::int, (t.slate_ms + t.hidden_ms)::int AS other_ms, t.uncertain_records::int`;
      const item = { org_id: A4.org, display_id: A4.published, media_id: A4.media, app_id: null };
      const counted = { plays: 1, on_screen_ms: 5000, emergency_ms: 0 };
      const rest = { other_ms: 0, uncertain_records: 0 };
      // Each record of 0021 is alone in its block, and is that block's first and last.
      expect(
        await rows(
          `SELECT b.batch_id, ${figures}
           FROM play_batch b JOIN play_record r ON r.batch = b.id
           JOIN ${table} t ON t.first_ended_at = r.ended_at AND t.last_ended_at = r.ended_at
            AND t.starts_at <= r.ended_at AND t.starts_at > r.ended_at - $2::interval
           WHERE b.batch_id = ANY ($1) ORDER BY b.batch_id`,
          [Object.values(BATCHES), block],
        ),
        table,
      ).toEqual(
        Object.values(BATCHES)
          .sort()
          .map((batch) => ({ batch_id: batch, ...item, ...counted, ...rest })),
      );
      const midnight = new Date('2026-09-01T00:00:00Z');
      expect(
        await rows(
          `SELECT t.starts_at, t.first_ended_at, t.last_ended_at, ${figures}
           FROM ${table} t WHERE t.starts_at BETWEEN $1 AND $2 ORDER BY t.starts_at`,
          ['2026-08-31T00:00:00Z', midnight],
        ),
        table,
      ).toEqual([
        {
          starts_at: new Date(`2026-08-31T${table === 'play_day' ? '00:00' : '23:45'}:00Z`),
          first_ended_at: new Date(PLAYS.before),
          last_ended_at: new Date(PLAYS.before),
          ...item,
          ...counted,
          ...rest,
        },
        // Under an emergency message: time apart, and no first or last.
        {
          starts_at: midnight,
          first_ended_at: null,
          last_ended_at: null,
          ...item,
          plays: 0,
          on_screen_ms: 0,
          emergency_ms: 7000,
          ...rest,
        },
      ]);
    }
  });
});

// The sec.* functions that look up a session and a device credential were replaced after 0004
// (0010, 0013, 0015), so a row written at 0004 must still be read by today's versions, through
// the wrappers the API calls, as tinnox_app. And the link lookup of 0027 must find, among the
// rows seed-0027 planted, the one link that answers and none of the others.
describe('seeded rows through the sec.* functions of the newest migration', () => {
  const lookups = async <T>(work: (db: ReturnType<typeof poolAsTx>) => Promise<T>): Promise<T> => {
    if (db === undefined) throw new Error('beforeAll did not finish');
    const pool = appPool('reads seeded rows through the newest sec.* functions', 1, db.appUrl);
    try {
      return await work(poolAsTx(databaseOn(pool)));
    } finally {
      await pool.end();
    }
  };
  const hash = (byte: number) => Buffer.alloc(32, byte);

  it("a live session of 0004 still resolves to its member, now an Owner, and the ended one doesn't", async () => {
    const [aLive, bLive, aEnded] = await lookups(async (app) => [
      await sessionByIdHash(app, hash(0x52), 1800),
      await sessionByIdHash(app, hash(0x53), 1800),
      await sessionByIdHash(app, hash(0x51), 1800),
    ]);
    expect(aLive).toMatchObject({ membershipId: A4.owner, orgId: A4.org, role: 'owner' });
    expect(bLive).toMatchObject({ membershipId: B4.owner, orgId: B4.org, role: 'owner' });
    expect(aEnded).toBeNull();
  });

  it("the credential of 0004's paired player still resolves to its display", async () => {
    const [byToken, byRegistration] = await lookups(async (app) => [
      await deviceByTokenHash(app, hash(0xa1)),
      await deviceByRegistrationId(app, A4.registration),
    ]);
    expect(byToken).toEqual({
      registrationId: A4.registration,
      orgId: A4.org,
      displayId: A4.published,
    });
    expect(byRegistration).toEqual({ orgId: A4.org, displayId: A4.published });
  });

  it('a link of seed-0027 resolves only while it is live, of a live published map, in an organisation switched on', async () => {
    const [gate, revoked, ofDeleted, ofSwitchedOff] = await lookups(async (app) => [
      await wayfindingLinkByTokenHash(app, sha256(LINKS.gate.token)),
      await wayfindingLinkByTokenHash(app, sha256(LINKS.revoked.token)),
      await wayfindingLinkByTokenHash(app, sha256(LINKS.ofDeleted.token)),
      await wayfindingLinkByTokenHash(app, sha256(LINKS.ofSwitchedOff.token)),
    ]);
    expect(gate).toEqual({
      orgId: BEFORE_ALERTS_A.org,
      linkId: LINKS.gate.id,
      mapId: MAPS.campus.id,
    });
    expect([revoked, ofDeleted, ofSwitchedOff]).toEqual([null, null, null]);
  });
});
