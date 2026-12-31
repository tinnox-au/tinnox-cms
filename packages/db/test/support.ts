import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { violatedConstraint, type OrgId } from '../src/index.ts';
import { testOrgId, unjudgedSql, createPool, type Pool } from '../src/testing.ts';

// The helper that opens a real transaction for the wrappers and the audit writer that take a
// `PreOrgTx` (D2), the one that names a test's organisation, and the one that lets a test send
// its own statements where no organisation is set. They live in the package's testing entry, so
// tests outside this package use the same ones.
export { inTx, testOrgId, withNoOrgSet } from '../src/testing.ts';
// Two connections in open transactions, the wait of one side on the other's lock as the server
// shows it, and the end of a backend: the pattern of a two-connection test (SCX-05, step 33).
export { backendPid, killBackend, twoTransactions, waitForLockWaiters } from '../src/testing.ts';

const envFile = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

function need(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '')
    throw new Error(`${name} is not set; run "npm run setup" and "npm run infra:up"`);
  return value;
}

/**
 * Pool connected as the runtime role tinnox_app to the integration-test database, for the SQL
 * these tests write themselves: they try what the role may and may not do (row-level security,
 * grants, constraints, the sec.* functions), so most of their writes carry no audit row. The
 * name tells the audit-debt guard that this is not product code (../src/audit-debt-guard.ts),
 * and `why` says what the SQL is. `connectionString` names another database, such as one
 * `atLevel` built (./levels.ts).
 */
export function appPool(why: string, max = 4, connectionString = need('TEST_DATABASE_URL')): Pool {
  return createPool({
    connectionString,
    applicationName: unjudgedSql(why),
    max,
  });
}

/** Connection string of the integration-test database for role tinnox_migrator. */
export function migratorUrl(): string {
  return need('TEST_DATABASE_MIGRATOR_URL');
}

/** Single connection as tinnox_migrator, for arranging test data. */
export async function migratorClient(): Promise<pg.Client> {
  const client = new pg.Client({
    connectionString: migratorUrl(),
    application_name: 'tinnox-test-arrange',
  });
  await client.connect();
  return client;
}

export interface TestOrg {
  orgId: OrgId;
  siteId: string;
  membershipId: string;
  oidcSub: string;
  displayId: string;
  mediaId: string;
  playlistId: string;
  publicationId: string;
  folderId: string;
  /** A tag of scope `media`, put on the media item. */
  mediaTagId: string;
  /** A tag of scope `display`, put on the display. */
  displayTagId: string;
  /** A Clock app, used by no playlist. */
  appId: string;
  /** A schedule on the playlist, with one event for the same playlist; no display has it assigned. */
  scheduleId: string;
  /** A layout with the playlist in both zones (a main zone and a 15 % band); no display has it assigned. */
  layoutId: string;
}

export const hash = (): Buffer => randomBytes(32);

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export function pairingCode(): string {
  return Array.from(randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/**
 * A random licence number in the shape licence_grant takes (0026): TNX-XXXX-XXXX in Crockford
 * Base32. Forty random bits, so two of a run do not meet at the table's unique key.
 */
export function licenceNumber(): string {
  const eight = Array.from(randomBytes(8), (b) => CROCKFORD[b % CROCKFORD.length]).join('');
  return `TNX-${eight.slice(0, 4)}-${eight.slice(4)}`;
}

/**
 * Creates a complete organisation as the migrator: site, member, display, ready media in a
 * folder, playlist (assigned to the display), publication, audit row, one tag of each
 * scope put on the media item and on the display, one app, one schedule with one event, and
 * one layout with two zones. Every tenant table that the runtime role writes directly gets
 * exactly one row, except `tag` and `layout_zone`, which get two, and `member_invite`, which
 * gets none (it also runs at migration 0011, before the table exists).
 *
 * The member is an Owner unless `role` says otherwise. `'operator'` is the only role that
 * migrations 0001 to 0012 accept (migration-0012.integration.test.ts arranges data there);
 * 0013 maps it to `'owner'`.
 */
export async function createOrg(
  migrator: pg.Client,
  name: string,
  options: { role?: 'owner' | 'admin' | 'editor' | 'viewer' | 'operator' } = {},
): Promise<TestOrg> {
  const o: TestOrg = {
    orgId: testOrgId(randomUUID()),
    siteId: randomUUID(),
    membershipId: randomUUID(),
    oidcSub: `test-sub-${randomUUID()}`,
    displayId: randomUUID(),
    mediaId: randomUUID(),
    playlistId: randomUUID(),
    publicationId: randomUUID(),
    folderId: randomUUID(),
    mediaTagId: randomUUID(),
    displayTagId: randomUUID(),
    appId: randomUUID(),
    scheduleId: randomUUID(),
    layoutId: randomUUID(),
  };
  const manifest = {
    schemaVersion: 1,
    publicationId: o.publicationId,
    displayId: o.displayId,
    createdAt: new Date().toISOString(),
    canvas: { width: 640, height: 1344 },
    contentRect: null,
    muted: true,
    assets: [
      {
        assetId: o.mediaId,
        mediaType: 'image/png',
        kind: 'image',
        bytes: 10,
        sha256: 'ab'.repeat(32),
        durationMs: 5000,
        fit: 'contain',
        width: 4,
        height: 4,
      },
    ],
  };
  await migrator.query('BEGIN');
  try {
    await migrator.query("SELECT set_config('app.org_id', $1, true)", [o.orgId]);
    await migrator.query('INSERT INTO organization (id, name) VALUES ($1, $2)', [o.orgId, name]);
    await migrator.query('INSERT INTO site (id, org_id, name, timezone) VALUES ($1, $2, $3, $4)', [
      o.siteId,
      o.orgId,
      `${name} site`,
      'Australia/Melbourne',
    ]);
    await migrator.query(
      'INSERT INTO membership (id, org_id, oidc_sub, role) VALUES ($1, $2, $3, $4)',
      [o.membershipId, o.orgId, o.oidcSub, options.role ?? 'owner'],
    );
    await migrator.query(
      'INSERT INTO display (id, org_id, site_id, name, canvas_width, canvas_height) VALUES ($1, $2, $3, $4, 640, 1344)',
      [o.displayId, o.orgId, o.siteId, `${name} display`],
    );
    await migrator.query('INSERT INTO folder (id, org_id, name) VALUES ($1, $2, $3)', [
      o.folderId,
      o.orgId,
      `${name} folder`,
    ]);
    await migrator.query(
      `INSERT INTO tag (id, org_id, scope, name) VALUES ($1, $3, 'media', $4), ($2, $3, 'display', $5)`,
      [o.mediaTagId, o.displayTagId, o.orgId, `${name} media tag`, `${name} display tag`],
    );
    await migrator.query(
      `INSERT INTO media (id, org_id, kind, status, mime_type, bytes, sha256, width, height, storage_key, original_name, folder_id)
       VALUES ($1, $2, 'image', 'ready', 'image/png', 10, $3, 4, 4, $4, 'pixel.png', $5)`,
      [o.mediaId, o.orgId, 'ab'.repeat(32), `${o.orgId}/${randomUUID()}`, o.folderId],
    );
    await migrator.query('INSERT INTO media_tag (media_id, tag_id, org_id) VALUES ($1, $2, $3)', [
      o.mediaId,
      o.mediaTagId,
      o.orgId,
    ]);
    await migrator.query(
      'INSERT INTO display_tag (display_id, tag_id, org_id) VALUES ($1, $2, $3)',
      [o.displayId, o.displayTagId, o.orgId],
    );
    await migrator.query(
      "INSERT INTO app (id, org_id, type, name, settings) VALUES ($1, $2, 'clock', $3, $4)",
      [
        o.appId,
        o.orgId,
        `${name} clock`,
        JSON.stringify({
          hourCycle: '12',
          showSeconds: false,
          textColour: '#ffffff',
          backgroundColour: '#000000',
        }),
      ],
    );
    await migrator.query('INSERT INTO playlist (id, org_id, name) VALUES ($1, $2, $3)', [
      o.playlistId,
      o.orgId,
      `${name} playlist`,
    ]);
    await migrator.query('UPDATE display SET assigned_playlist_id = $2 WHERE id = $1', [
      o.displayId,
      o.playlistId,
    ]);
    await migrator.query(
      'INSERT INTO playlist_item (org_id, playlist_id, position, media_id, duration_ms) VALUES ($1, $2, 0, $3, 5000)',
      [o.orgId, o.playlistId, o.mediaId],
    );
    await migrator.query(
      'INSERT INTO schedule (id, org_id, name, default_playlist_id) VALUES ($1, $2, $3, $4)',
      [o.scheduleId, o.orgId, `${name} schedule`, o.playlistId],
    );
    await migrator.query(
      `INSERT INTO schedule_event (schedule_id, position, org_id, playlist_id, days, start_time, end_time)
       VALUES ($1, 0, $2, $3, $4, '09:00', '17:00')`,
      [o.scheduleId, o.orgId, o.playlistId, [true, true, true, true, true, false, false]],
    );
    await migrator.query('INSERT INTO layout (id, org_id, name) VALUES ($1, $2, $3)', [
      o.layoutId,
      o.orgId,
      `${name} layout`,
    ]);
    await migrator.query(
      `INSERT INTO layout_zone (layout_id, position, org_id, playlist_id, x_bp, y_bp, width_bp, height_bp)
       VALUES ($1, 0, $2, $3, 0, 0, 10000, 8500), ($1, 1, $2, $3, 0, 8500, 10000, 1500)`,
      [o.layoutId, o.orgId, o.playlistId],
    );
    await migrator.query(
      'INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [
        o.publicationId,
        o.orgId,
        o.displayId,
        o.playlistId,
        JSON.stringify(manifest),
        `seed-${randomUUID()}`,
        o.membershipId,
      ],
    );
    await migrator.query(
      'INSERT INTO publication_asset (publication_id, position, org_id, media_id) VALUES ($1, 0, $2, $3)',
      [o.publicationId, o.orgId, o.mediaId],
    );
    await migrator.query(
      'INSERT INTO display_delivery (display_id, org_id, desired_publication_id, desired_at) VALUES ($1, $2, $3, now())',
      [o.displayId, o.orgId, o.publicationId],
    );
    await migrator.query(
      `INSERT INTO audit_event (org_id, actor_type, actor_id, action, object_type, object_id, result)
       VALUES ($1, 'operator', $2, 'publication.create', 'publication', $3, 'success')`,
      [o.orgId, o.membershipId, o.publicationId],
    );
    await migrator.query('COMMIT');
  } catch (error) {
    await migrator.query('ROLLBACK');
    throw error;
  }
  return o;
}

/** Resolves to the PostgreSQL error code of a rejected promise, or 'no error'. */
export async function pgCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'no error';
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string'
      ? code
      : `non-pg error: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** Resolves to the error code and the constraint name of a rejected promise, or null when it resolved. */
export async function pgViolation(
  promise: Promise<unknown>,
): Promise<{ code: string | null; constraint: string | null } | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return { code: typeof code === 'string' ? code : null, constraint: violatedConstraint(error) };
  }
}

/**
 * Runs one statement as the owner of the security functions (BYPASSRLS; non-tenant tables),
 * through the migrator's `SET LOCAL ROLE tinnox_definer`, in its own transaction.
 */
export async function asDefiner<R extends pg.QueryResultRow>(
  migrator: pg.Client,
  text: string,
  values: readonly unknown[] = [],
): Promise<R[]> {
  await migrator.query('BEGIN');
  try {
    await migrator.query('SET LOCAL ROLE tinnox_definer');
    const { rows } = await migrator.query<R>(text, [...values]);
    await migrator.query('COMMIT');
    return rows;
  } catch (error) {
    await migrator.query('ROLLBACK');
    throw error;
  }
}

/** Connection string of the integration-test database (or `database`) for the superuser. */
export function superuserUrl(database?: string): string {
  const url = new URL(migratorUrl());
  url.username = 'postgres';
  url.password = encodeURIComponent(need('POSTGRES_SUPERUSER_PASSWORD'));
  if (database !== undefined) url.pathname = `/${database}`;
  return url.toString();
}

/** `url` with a role set at connection start, as `SET ROLE` would. */
export function actingAs(url: string, role: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set('options', `-c role=${role}`);
  return parsed.toString();
}

/** The database administrator (superuser), as in the runbook. Bypasses row-level security. */
export async function asSuperuser<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: superuserUrl() });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/**
 * The columns 0044 adds to organization (migration-0044.integration.test.ts holds them). The test
 * of an earlier migration leaves them out of its comparison: its upgrade applies 0044 too.
 */
export const DELETION_COLUMNS = [
  'deletion_notice_ref',
  'deletion_notice_at',
  'deletion_notice_lock_at',
  'deletion_ref',
  'deletion_basis',
  'deletion_started_at',
  'deletion_files_at',
  'deletion_done_at',
] as const;
/** The same as the text of a text[], for `to_jsonb(t) - '...'::text[]`. */
export const WITHOUT_DELETION = `'{${DELETION_COLUMNS.join(',')}}'::text[]`;

export const PG = {
  insufficientPrivilege: '42501',
  rlsViolation: '42501',
  foreignKey: '23503',
  unique: '23505',
  check: '23514',
  restrict: '23001',
  notNull: '23502',
  invalidText: '22P02',
} as const;
