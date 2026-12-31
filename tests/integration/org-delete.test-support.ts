/**
 * What the tests of org-delete share (docs/customer-deletion-design.md): an invented organisation
 * with a row in every table that can hold one, a snapshot of an organisation's rows in every
 * table the database has, and a person at the terminal whose answers are written down.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { filesResultLine } from '@tinnox/contracts';
import type { MigratorPool } from '@tinnox/db/migrate';
import pg from 'pg';
import { parseInvocation } from '../../scripts/lib/org-delete-args.ts';
import { runInvocation, type Desk } from '../../scripts/lib/org-delete.ts';
import {
  createOrg,
  licenceNumber,
  migratorUrl,
  pairingCode,
  superuserUrl,
  type TestOrg,
} from '../../packages/db/test/support.ts';
import { DOCUMENT, PUBLIC_DOCUMENT } from '../../packages/db/test/levels/seed-0027.ts';

export const DAY = 24 * 60 * 60 * 1000;
export const HOST = 'invented-database.example';

/** The administrator, who sees every organisation's rows. */
export async function administrator(): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: superuserUrl() });
  await client.connect();
  return client;
}

/** Statements as the migrator inside one organisation, in one transaction. */
export async function within<T>(
  client: pg.Client,
  orgId: string,
  work: () => Promise<T>,
): Promise<T> {
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
    const value = await work();
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

export interface FullOrg extends TestOrg {
  readonly name: string;
  readonly registrationId: string;
  readonly offerId: string;
  readonly mapToken: string;
  readonly deviceTokenHash: Buffer;
}

export interface FullOptions {
  /** Days since the one licence ended; null: it never had one. Default 200. */
  readonly lockedDays?: number | null;
}

const bytes = (): Buffer => randomBytes(32);

/** An organisation with at least one row in every table that can hold one of a customer. */
export async function fullOrg(
  admin: pg.Client,
  label: string,
  options: FullOptions = {},
): Promise<FullOrg> {
  const { lockedDays = 200 } = options;
  // Product rows, of no customer: display_update refers to a channel.
  await admin.query(
    `INSERT INTO player_release (product, sequence, manifest_sha256, keyset_version)
     VALUES ('org-delete-test', 1, $1, 1) ON CONFLICT DO NOTHING`,
    ['a'.repeat(64)],
  );
  await admin.query(
    `INSERT INTO player_channel (product, name, sequence) VALUES ('org-delete-test', 'stable', 1)
     ON CONFLICT DO NOTHING`,
  );
  const migrator = new pg.Client({ connectionString: migratorUrl() });
  await migrator.connect();
  try {
    const name = `${label} ${randomUUID().slice(0, 8)}`;
    const org = await createOrg(migrator, name);
    const { orgId, displayId, membershipId, mediaId, publicationId, playlistId, siteId } = org;
    const registrationId = randomUUID();
    const deviceTokenHash = bytes();
    const offerId = randomUUID();
    const removed = randomUUID();
    const messageId = randomUUID();
    const mapId = randomUUID();
    const versionId = randomUUID();
    const linkId = randomUUID();
    const mapToken = randomBytes(32).toString('base64url');
    const q = (text: string, values: unknown[] = []) => migrator.query(text, values);
    await within(migrator, orgId, async () => {
      await q(
        `INSERT INTO membership (id, org_id, oidc_sub, role, removed_at, removed_by)
         VALUES ($1, $2, $3, 'viewer', now(), $4)`,
        [removed, orgId, `test-sub-${removed}`, membershipId],
      );
      await q(
        `INSERT INTO member_invite (org_id, role, name, email, invited_by, expires_at)
         VALUES ($1, 'viewer', 'New Viewer', $2, $3, now() + interval '7 days')`,
        [orgId, `${randomUUID()}@example.test`, membershipId],
      );
      await q(
        'INSERT INTO player_registration (id, org_id, display_id, token_hash) VALUES ($1, $2, $3, $4)',
        [registrationId, orgId, displayId, deviceTokenHash],
      );
      await q(
        `INSERT INTO heartbeat_log (org_id, display_id, registration_id, seq, accepted, payload)
         VALUES ($1, $2, $3, 1, true, '{}')`,
        [orgId, displayId, registrationId],
      );
      await q(
        `UPDATE display_delivery SET last_heartbeat_at = now(), reporting_registration_id = $2
         WHERE display_id = $1`,
        [displayId, registrationId],
      );
      await q(
        'INSERT INTO display_alert (display_id, org_id, offline_since) VALUES ($1, $2, now())',
        [displayId, orgId],
      );
      await q(
        `INSERT INTO display_update (display_id, org_id, product, channel)
         VALUES ($1, $2, 'org-delete-test', 'stable')`,
        [displayId, orgId],
      );
      await q(
        `INSERT INTO alert_recipient (org_id, email, created_by, confirmed_at)
         VALUES ($1, $2, $3, now())`,
        [orgId, `${randomUUID()}@example.test`, membershipId],
      );
      await q(
        `INSERT INTO emergency_message
           (id, org_id, severity, heading, body, scope, created_at, created_by, expires_at,
            cleared_at, cleared_by, idempotency_key)
         VALUES ($1, $2, 'notice', 'Test', '', 'screens', now() - interval '2 hours', $3,
                 now() + interval '2 hours', now() - interval '1 hour', $3, $4)`,
        [messageId, orgId, membershipId, `key-${messageId}`],
      );
      await q(
        'INSERT INTO emergency_target (emergency_id, display_id, org_id) VALUES ($1, $2, $3)',
        [messageId, displayId, orgId],
      );
      await q(
        `INSERT INTO emergency_delivery (emergency_id, display_id, org_id, first_reported_at)
         VALUES ($1, $2, $3, now())`,
        [messageId, displayId, orgId],
      );
      await plays(migrator, { orgId, displayId, registrationId, publicationId, mediaId }, 1, 2);
      await q(
        `INSERT INTO media
           (org_id, kind, status, mime_type, bytes, sha256, width, height, storage_key,
            original_name, error_code)
         VALUES ($1, 'image', 'failed', NULL, NULL, NULL, NULL, NULL, NULL, 'broken.png',
                 'inspection_failed')`,
        [orgId],
      );
      await q(
        `INSERT INTO wayfinding_map (id, org_id, name, public_title, site_id)
         VALUES ($1, $2, 'Test map', 'Test map', $3)`,
        [mapId, orgId, siteId],
      );
      await q(
        `INSERT INTO wayfinding_map_version
           (id, org_id, map_id, document, checker_version, warning_codes, imported_by, imported_at,
            public_document, published_by, published_at, publish_confirmation)
         VALUES ($1, $2, $3, convert_to($4, 'UTF8'), 1, '{}', $5, now() - interval '1 hour',
                 convert_to($6, 'UTF8'), $5, now(), 'public_and_safe_1')`,
        [versionId, orgId, mapId, DOCUMENT, membershipId, PUBLIC_DOCUMENT],
      );
      await q('UPDATE wayfinding_map SET published_version_id = $2 WHERE id = $1', [
        mapId,
        versionId,
      ]);
      await q(
        `INSERT INTO wayfinding_link (id, org_id, map_id, label, token, created_by)
         VALUES ($1, $2, $3, 'Door', $4, $5)`,
        [linkId, orgId, mapId, mapToken, membershipId],
      );
      await q(
        'INSERT INTO wayfinding_link_day (link_id, day, org_id, opens) VALUES ($1, current_date, $2, 1)',
        [linkId, orgId],
      );
      await q(
        `INSERT INTO wayfinding_closure
           (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
         VALUES ($1, $2, '{p-1}', '{}', 'cleaning', now(), now() + interval '1 day', $3)`,
        [orgId, mapId, membershipId],
      );
      await mapPublication(migrator, { ...org, versionId });
      await q(
        `INSERT INTO licence_contact (org_id, email, confirmed_at, confirm_links)
         VALUES ($1, $2, now(), 1)`,
        [orgId, `${randomUUID()}@example.test`],
      );
      await q(
        `INSERT INTO licence_notice
           (org_id, kind, about, first_attempt_at, last_attempt_at, attempts, sent_at, recipients)
         VALUES ($1, 'ending_60', now(), now(), now(), 1, now(), 1)`,
        [orgId],
      );
      await q('INSERT INTO billing_account (org_id, stripe_customer_id) VALUES ($1, $2)', [
        orgId,
        `cus_${randomBytes(7).toString('hex')}`,
      ]);
      await q(
        `INSERT INTO licence_offer
           (id, org_id, plan, screens, interval, amount_cents, currency, bank_transfer, request_ref,
            created_by, withdrawn_at)
         VALUES ($1, $2, 'custom', 5, 'year', 1000, 'aud', false, 'Q-1', 'sam.staff', now())`,
        [offerId, orgId],
      );
      if (lockedDays !== null) {
        await q(
          `INSERT INTO licence_grant
             (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
           VALUES ($1, $2, 'custom', 5, now() - make_interval(days => $3::int + 30),
                   now() - make_interval(days => $3::int), 'staff_exception', $4, 'sam.staff')`,
          [orgId, licenceNumber(), lockedDays, `Q-${licenceNumber()}`],
        );
      }
      await q(
        'UPDATE organization SET web_pages_enabled = true, wayfinding_enabled = true WHERE id = $1',
        [orgId],
      );
    });
    await admin.query(
      `INSERT INTO session (id_hash, membership_id, org_id, oidc_sub, csrf_token, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + interval '8 hours')`,
      [bytes(), membershipId, orgId, org.oidcSub, 'c'.repeat(43)],
    );
    await admin.query('INSERT INTO pairing_claim_failure (membership_id) VALUES ($1)', [
      membershipId,
    ]);
    await admin.query(
      `INSERT INTO pairing_session
         (code, polling_token_hash, status, client_key, created_at, expires_at, claimed_at,
          claimed_by_membership, org_id, display_id, completed_at, registration_id)
       VALUES ($1, $2, 'completed', 'org-delete-test', now(), now() + interval '10 minutes', now(),
               $3, $4, $5, now(), $6)`,
      [pairingCode(), bytes(), membershipId, orgId, displayId, registrationId],
    );
    return { ...org, name, registrationId, offerId, mapToken, deviceTokenHash };
  } finally {
    await migrator.end();
  }
}

/** A publication of a map on the display, with the map asset its manifest names. */
async function mapPublication(
  migrator: pg.Client,
  o: TestOrg & { readonly versionId: string },
): Promise<void> {
  const id = randomUUID();
  await migrator.query(
    `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
     SELECT $1::uuid, $2, $3::uuid, $4,
            jsonb_build_object(
              'schemaVersion', 7, 'publicationId', $1::uuid::text, 'displayId', $3::uuid::text,
              'createdAt', '2026-12-21T00:00:00.000Z',
              'canvas', jsonb_build_object('width', 1920, 'height', 1080),
              'contentRect', NULL, 'muted', true, 'timeZone', 'Australia/Melbourne',
              'transition', 'cut', 'shuffle', false, 'rotation', 0, 'workingHours', NULL,
              'assets', jsonb_build_array(jsonb_build_object(
                'kind', 'wayfinding', 'appId', $5::uuid::text, 'durationMs', 60000,
                'map', jsonb_build_object('assetId', v.id::text, 'bytes', v.public_bytes,
                                          'sha256', encode(v.public_sha256, 'hex')),
                'hereRef', 'gate-3', 'facingDegrees', 90, 'categories', '[]'::jsonb, 'code', NULL))),
            $6, $7
     FROM wayfinding_map_version v WHERE v.id = $8`,
    [id, o.orgId, o.displayId, o.playlistId, o.appId, `key-${id}`, o.membershipId, o.versionId],
  );
  await migrator.query(
    `INSERT INTO publication_map_asset (publication_id, position, org_id, map_version_id)
     VALUES ($1, 0, $2, $3)`,
    [id, o.orgId, o.versionId],
  );
}

export interface PlayTarget {
  readonly orgId: string;
  readonly displayId: string;
  readonly registrationId: string;
  readonly publicationId: string;
  readonly mediaId: string;
}

/** `batches` stored batches of `each` plays, and one line of each total. */
export async function plays(
  client: pg.Client,
  at: PlayTarget,
  batches: number,
  each: number,
): Promise<void> {
  await client.query(
    `WITH stored AS (
       INSERT INTO play_batch
         (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost)
       SELECT $1, $2, $3, gen_random_uuid(), now(), $7, 0, 0 FROM generate_series(1, $6)
       RETURNING id)
     INSERT INTO play_record
       (org_id, display_id, batch, publication_id, item_index, zone, media_id, ended_at,
        duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type)
     SELECT $1, $2, stored.id, $4, 0, 0, $5, now(), 5000, 1, 'completed', 'none', 'server', false,
            'logged'
     FROM stored, generate_series(1, $7)`,
    [at.orgId, at.displayId, at.registrationId, at.publicationId, at.mediaId, batches, each],
  );
}

// ------------------------------------------------------------- snapshots

/** Every table of the database, as the database lists them. */
export async function tablesOf(admin: pg.Client): Promise<string[]> {
  const { rows } = await admin.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY 1`,
  );
  return rows.map(({ name }) => name);
}

/** The rows of one organisation in one table; null for a table that names no organisation. */
async function rowsIn(admin: pg.Client, table: string, orgId: string): Promise<string[] | null> {
  const { rows: columns } = await admin.query<{ name: string }>(
    `SELECT attname AS name FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0`,
    [`public.${table}`],
  );
  const where =
    table === 'organization'
      ? 'id = $1'
      : table === 'pairing_claim_failure'
        ? 'membership_id IN (SELECT id FROM membership WHERE org_id = $1)'
        : columns.some(({ name }) => name === 'org_id')
          ? 'org_id = $1'
          : null;
  if (where === null) return null;
  const { rows } = await admin.query<{ row: string }>(
    `SELECT to_jsonb(t)::text AS row FROM ${pg.escapeIdentifier(table)} t WHERE ${where} ORDER BY 1`,
    [orgId],
  );
  return rows.map(({ row }) => row);
}

export type Snapshot = Readonly<Record<string, readonly string[]>>;

/** Every row of one organisation, by table; tables that name no organisation are left out. */
export async function snapshot(admin: pg.Client, orgId: string): Promise<Snapshot> {
  const all: Record<string, readonly string[]> = {};
  for (const table of await tablesOf(admin)) {
    const rows = await rowsIn(admin, table, orgId);
    if (rows !== null) all[table] = rows;
  }
  return all;
}

export const countsOf = (all: Snapshot): Record<string, number> =>
  Object.fromEntries(Object.entries(all).map(([table, rows]) => [table, rows.length]));

/** The audit rows of a deletion, oldest first. */
export async function deletionRows(
  admin: pg.Client,
  orgId: string,
): Promise<{ action: string; detail: Record<string, unknown> }[]> {
  const { rows } = await admin.query<{ action: string; detail: Record<string, unknown> }>(
    "SELECT action, detail FROM audit_event WHERE org_id = $1 AND action LIKE 'org.delet%' ORDER BY id",
    [orgId],
  );
  return rows;
}

// ------------------------------------------------------------- the person

export interface TestDesk extends Desk {
  readonly printed: string[];
}

/**
 * A person who types `name`, says yes, and types the id again. `onLine` sees each printed line,
 * which follows a committed step: a test stops the tool there by throwing.
 */
export function person(
  org: { readonly orgId: string; readonly name: string },
  options: {
    readonly answer?: (question: string) => string | undefined;
    readonly onLine?: (line: string) => void | Promise<void>;
  } = {},
): TestDesk {
  const printed: string[] = [];
  return {
    printed,
    environment: 'invented',
    databaseHost: HOST,
    ask: (question) =>
      Promise.resolve(
        options.answer?.(question) ??
          (question.startsWith('Exact name')
            ? org.name
            : question.startsWith('Type the id')
              ? org.orgId
              : 'yes'),
      ),
    log: (line) => {
      printed.push(line);
      void options.onLine?.(line);
    },
  };
}

/** Runs a command line as staff type it. */
export async function orgDelete(
  pool: MigratorPool,
  desk: TestDesk,
  ...argv: readonly string[]
): Promise<readonly string[]> {
  await runInvocation(pool, parseInvocation(argv), desk);
  return desk.printed;
}

export const REF = 'DEL-195';
export const STAFF = 'sam.staff';

/** The arguments every changing mode takes. */
export const caseOf = (org: { readonly orgId: string }, ref = REF): string[] => [
  '--org',
  org.orgId,
  '--request-ref',
  ref,
  '--executed-by',
  STAFF,
];

/** The server's line, taken now by the database's clock, with the folder gone. */
export async function serverLine(
  admin: pg.Client,
  org: { readonly orgId: string },
  change: Partial<Parameters<typeof filesResultLine>[0]> = {},
): Promise<string> {
  const { rows } = await admin.query<{ now: Date }>('SELECT clock_timestamp() AS now');
  return filesResultLine({
    host: HOST,
    orgId: org.orgId,
    requestRef: REF,
    removed: 1,
    absent: true,
    oldSharedEntries: 0,
    at: (rows[0]?.now ?? new Date(0)).toISOString(),
    ...change,
  });
}

/** Writes a notice as `notice` would have, `days` ago, for the clock that runs now. */
export async function noticedDaysAgo(
  admin: pg.Client,
  org: { readonly orgId: string },
  days: number,
  ref = REF,
): Promise<void> {
  await admin.query(
    `UPDATE organization o
     SET deletion_notice_ref = $2, deletion_notice_at = now() - make_interval(days => $3::int),
         deletion_notice_lock_at = date_trunc('milliseconds', coalesce(
           (SELECT max(ends_at) FROM licence_grant g
            WHERE g.org_id = o.id AND g.ends_at > g.starts_at AND g.starts_at <= now()),
           (SELECT max(occurred_at) FROM audit_event a
            WHERE a.org_id = o.id AND a.action = 'auth.login' AND a.result = 'success'),
           o.created_at))
     WHERE id = $1`,
    [org.orgId, ref, days],
  );
}

/** Takes an organisation from its first notice to the last line. */
export async function deleteWhole(
  pool: MigratorPool,
  admin: pg.Client,
  org: FullOrg,
): Promise<readonly string[]> {
  await noticedDaysAgo(admin, org, 91);
  await orgDelete(
    pool,
    person(org),
    'start',
    ...caseOf(org),
    '--basis',
    'notice',
    '--approved-by',
    'kim',
  );
  await orgDelete(
    pool,
    person(org),
    'run',
    ...caseOf(org),
    '--files-result',
    await serverLine(admin, org),
  );
  await orgDelete(pool, person(org), 'run', ...caseOf(org), '--accounts-handled', '2');
  return orgDelete(
    pool,
    person(org),
    'run',
    ...caseOf(org),
    '--files-result',
    await serverLine(admin, org),
  );
}
