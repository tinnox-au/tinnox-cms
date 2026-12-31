/**
 * What the tests of org-delete share (docs/customer-deletion-design.md): an invented organisation
 * with a row in every table that can hold one, a snapshot of an organisation's rows in every
 * table the database has, and a person at the terminal whose answers are written down.
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { filesResultLine, parseFilesResultLine, type FilesResult } from '@tinnox/contracts';
import type { MigratorPool } from '@tinnox/db/migrate';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { expect } from 'vitest';
import { parseInvocation } from '../../scripts/lib/org-delete-args.ts';
import { DELETED } from '../../scripts/lib/org-delete-tables.ts';
import { runInvocation, type Desk } from '../../scripts/lib/org-delete.ts';
import {
  apiEnvironment,
  asMigratorIn,
  createOrg,
  developmentEnv,
  fixtureLicenceNumber,
  migratorUrl,
  runApiEntryPoint,
  type TestOrg,
} from './support.ts';

export const DAY = 24 * 60 * 60 * 1000;
export const HOST = 'invented-database.example';

/** The administrator, who sees every organisation's rows. */
export async function administrator(): Promise<pg.Client> {
  const url = new URL(migratorUrl());
  url.username = 'postgres';
  url.password = encodeURIComponent(process.env['POSTGRES_SUPERUSER_PASSWORD'] ?? '');
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  return client;
}

/** The ids of the customer's own rows a test asks for afterwards. */
export interface FullOrg extends TestOrg {
  readonly name: string;
  readonly displayId: string;
  readonly mediaId: string;
  readonly storageKey: string;
  readonly playlistId: string;
  readonly publicationId: string;
  readonly mapId: string;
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
  const name = `${label} ${randomUUID().slice(0, 8)}`;
  const org = await createOrg(name, { tryOut: true });
  const { orgId, membershipId, siteId } = org;
  const id = {
    displayId: randomUUID(),
    mediaId: randomUUID(),
    playlistId: randomUUID(),
    publicationId: randomUUID(),
    registrationId: randomUUID(),
    offerId: randomUUID(),
    mapId: randomUUID(),
  };
  const { displayId, mediaId, playlistId, publicationId, registrationId, offerId, mapId } = id;
  const storageKey = `${orgId}/${randomUUID()}`;
  const deviceTokenHash = bytes();
  const mapToken = randomBytes(32).toString('base64url');
  await asMigratorIn(orgId, async (migrator) => {
    const q = (text: string, values: unknown[] = []) => migrator.query(text, values);
    await content(migrator, { orgId, siteId, membershipId, storageKey, ...id });
    const removed = randomUUID();
    const messageId = randomUUID();
    const versionId = randomUUID();
    const linkId = randomUUID();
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
    await q('INSERT INTO emergency_target (emergency_id, display_id, org_id) VALUES ($1, $2, $3)', [
      messageId,
      displayId,
      orgId,
    ]);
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
      [versionId, orgId, mapId, MAP_DOCUMENT, membershipId, MAP_DOCUMENT],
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
    await mapPublication(migrator, { orgId, membershipId, displayId, playlistId, versionId });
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
           VALUES ($1, $2, 'custom', 5, now() - ($3::float8 + 30) * interval '1 day',
                   now() - $3::float8 * interval '1 day', 'staff_exception', $4, 'sam.staff')`,
        [orgId, fixtureLicenceNumber(), lockedDays, `Q-${fixtureLicenceNumber()}`],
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
    [
      String(randomInt(1e7, 1e8)).replace(/[01]/g, '9'),
      bytes(),
      membershipId,
      orgId,
      displayId,
      registrationId,
    ],
  );
  return { ...org, ...id, name, storageKey, mapToken, deviceTokenHash };
}

const MAP_DOCUMENT = JSON.stringify({ format: 2, name: 'Test map', places: [] });

/** One screen with content of every kind: two playlists, a schedule, a layout, a document. */
async function content(
  migrator: pg.Client,
  o: {
    readonly orgId: string;
    readonly siteId: string;
    readonly membershipId: string;
    readonly displayId: string;
    readonly mediaId: string;
    readonly playlistId: string;
    readonly publicationId: string;
    readonly storageKey: string;
  },
): Promise<void> {
  const q = (text: string, values: unknown[] = []) => migrator.query(text, values);
  const [folder, mediaTag, displayTag, schedule, layout] = Array.from({ length: 5 }, () =>
    randomUUID(),
  );
  await q("INSERT INTO folder (id, org_id, name) VALUES ($1, $2, 'Test folder')", [
    folder,
    o.orgId,
  ]);
  await q(
    `INSERT INTO tag (id, org_id, scope, name) VALUES ($1, $3, 'media', 'Test'), ($2, $3, 'display', 'Test')`,
    [mediaTag, displayTag, o.orgId],
  );
  await q(
    `INSERT INTO media
       (id, org_id, kind, status, mime_type, bytes, sha256, width, height, storage_key,
        original_name, folder_id)
     VALUES ($1, $2, 'image', 'ready', 'image/png', 10, $3, 4, 4, $4, 'pixel.png', $5)`,
    [o.mediaId, o.orgId, 'ab'.repeat(32), o.storageKey, folder],
  );
  // A document of one page: the page points at it.
  await q(
    `WITH document AS (
       INSERT INTO media
         (org_id, kind, status, mime_type, bytes, sha256, width, height, storage_key, original_name,
          page_count)
       VALUES ($1, 'document', 'ready', 'application/pdf', 10, $2, 4, 4, $3, 'menu.pdf', 1)
       RETURNING id)
     INSERT INTO media
       (org_id, kind, status, mime_type, bytes, sha256, width, height, storage_key, original_name,
        document_id, page_number, is_page)
     SELECT $1, 'image', 'ready', 'image/jpeg', 10, $2, 4, 4, $4, 'menu.pdf', id, 1, true FROM document`,
    [o.orgId, 'cd'.repeat(32), `${o.orgId}/${randomUUID()}`, `${o.orgId}/${randomUUID()}`],
  );
  await q('INSERT INTO media_tag (media_id, tag_id, org_id) VALUES ($1, $2, $3)', [
    o.mediaId,
    mediaTag,
    o.orgId,
  ]);
  await q("INSERT INTO playlist (id, org_id, name) VALUES ($1, $2, 'Test playlist')", [
    o.playlistId,
    o.orgId,
  ]);
  await q(
    `INSERT INTO playlist_item (org_id, playlist_id, position, media_id, duration_ms)
     VALUES ($1, $2, 0, $3, 5000)`,
    [o.orgId, o.playlistId, o.mediaId],
  );
  await q(
    `INSERT INTO display (id, org_id, site_id, name, canvas_width, canvas_height, assigned_playlist_id)
     VALUES ($1, $2, $3, 'Test screen', 640, 1344, $4)`,
    [o.displayId, o.orgId, o.siteId, o.playlistId],
  );
  await q('INSERT INTO display_tag (display_id, tag_id, org_id) VALUES ($1, $2, $3)', [
    o.displayId,
    displayTag,
    o.orgId,
  ]);
  await q(
    `INSERT INTO app (org_id, type, name, settings)
     VALUES ($1, 'clock', 'Test clock', '{"hourCycle":"12","showSeconds":false,"textColour":"#ffffff","backgroundColour":"#000000"}')`,
    [o.orgId],
  );
  await q(
    "INSERT INTO schedule (id, org_id, name, default_playlist_id) VALUES ($1, $2, 'Test', $3)",
    [schedule, o.orgId, o.playlistId],
  );
  await q(
    `INSERT INTO schedule_event (schedule_id, position, org_id, playlist_id, days, start_time, end_time)
     VALUES ($1, 0, $2, $3, '{t,t,t,t,t,f,f}', '09:00', '17:00')`,
    [schedule, o.orgId, o.playlistId],
  );
  await q("INSERT INTO layout (id, org_id, name) VALUES ($1, $2, 'Test')", [layout, o.orgId]);
  await q(
    `INSERT INTO layout_zone (layout_id, position, org_id, playlist_id, x_bp, y_bp, width_bp, height_bp)
     VALUES ($1, 0, $2, $3, 0, 0, 10000, 8500), ($1, 1, $2, $3, 0, 8500, 10000, 1500)`,
    [layout, o.orgId, o.playlistId],
  );
  await q(
    `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      o.publicationId,
      o.orgId,
      o.displayId,
      o.playlistId,
      JSON.stringify({
        schemaVersion: 1,
        publicationId: o.publicationId,
        displayId: o.displayId,
        createdAt: '2026-12-21T00:00:00.000Z',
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
      }),
      `key-${o.publicationId}`,
      o.membershipId,
    ],
  );
  await q(
    'INSERT INTO publication_asset (publication_id, position, org_id, media_id) VALUES ($1, 0, $2, $3)',
    [o.publicationId, o.orgId, o.mediaId],
  );
  await q(
    `INSERT INTO display_delivery (display_id, org_id, desired_publication_id, desired_at)
     VALUES ($1, $2, $3, now())`,
    [o.displayId, o.orgId, o.publicationId],
  );
  await q(
    `INSERT INTO audit_event (org_id, actor_type, actor_id, action, object_type, object_id, result)
     VALUES ($1, 'operator', $2, 'publication.create', 'publication', $3, 'success')`,
    [o.orgId, o.membershipId, o.publicationId],
  );
}

/** A publication of a map on the display, with the map asset its manifest names. */
async function mapPublication(
  migrator: pg.Client,
  o: {
    readonly orgId: string;
    readonly membershipId: string;
    readonly displayId: string;
    readonly playlistId: string;
    readonly versionId: string;
  },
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
    [
      id,
      o.orgId,
      o.displayId,
      o.playlistId,
      randomUUID(),
      `key-${id}`,
      o.membershipId,
      o.versionId,
    ],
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

/** One server's disk: the media volume and the job exchange. */
export interface Disk {
  readonly mediaRoot: string;
  readonly jobsDir: string;
}

/** A new disk with each organisation's folder: the object of its media row, and one no row names. */
export async function newDisk(...orgs: readonly FullOrg[]): Promise<Disk> {
  const root = await mkdtemp(join(tmpdir(), 'org-files-'));
  const disk = { mediaRoot: join(root, 'media'), jobsDir: join(root, 'jobs') };
  for (const folder of [
    join(disk.mediaRoot, 'objects'),
    join(disk.mediaRoot, '.tmp'),
    join(disk.jobsDir, 'inbox'),
    join(disk.jobsDir, 'outbox'),
  ]) {
    await mkdir(folder, { recursive: true });
  }
  for (const org of orgs) await putFiles(disk, org);
  return disk;
}

export async function putFiles(disk: Disk, org: FullOrg): Promise<void> {
  const objects = join(disk.mediaRoot, 'objects');
  await mkdir(join(objects, org.orgId), { recursive: true });
  await writeFile(join(objects, org.storageKey), org.name);
  await writeFile(join(objects, org.orgId, randomUUID()), 'an object no row names (RES-46)');
}

/** Runs the file command as a person on the server does: its exit code, its output and its line. */
export async function filesCommand(
  disk: Disk,
  org: { readonly orgId: string },
  mode = 'delete',
  ref = REF,
): Promise<{ code: number | null; output: string; line: FilesResult | null }> {
  const { code, output } = await runApiEntryPoint(
    'src/org-files-delete.ts',
    {
      ...apiEnvironment(developmentEnv()),
      NODE_ENV: 'development',
      DATABASE_URL: process.env['TEST_DATABASE_URL'] ?? '',
      MEDIA_ROOT: disk.mediaRoot,
      MEDIA_JOBS_DIR: disk.jobsDir,
    },
    [org.orgId, ref, mode],
  );
  return { code, output: output.trim(), line: parseFilesResultLine(output.trim()) };
}

/** The file command's line as `run` takes it: the tool compares the host with a stand-in here. */
export const lineFrom = async (disk: Disk, org: { readonly orgId: string }): Promise<string> =>
  (await filesCommand(disk, org)).output.replace(/host=\S+/, `host=${HOST}`);

/** Carries a started deletion to its end with the real file command, and looks for anything left. */
export async function runToTheEnd(
  admin: pg.Client,
  pool: MigratorPool,
  org: { readonly orgId: string; readonly name: string },
  disk: Disk,
): Promise<void> {
  const run = (...more: string[]) => orgDelete(pool, person(org), 'run', ...caseOf(org), ...more);
  await run('--files-result', await lineFrom(disk, org));
  const members = countsOf(await snapshot(admin, org.orgId))['membership'];
  await run('--accounts-handled', String(members));
  expect((await run('--files-result', await lineFrom(disk, org)))[0]).toMatch(/^DATABASE DONE/);
  const counts = countsOf(await snapshot(admin, org.orgId));
  expect(DELETED.filter((table) => (counts[table] ?? 0) > 0)).toEqual([]);
  expect(await readdir(join(disk.mediaRoot, 'objects'))).not.toContain(org.orgId);
}

/** Ends the licence that createOrg gives, as licence-end does. */
export async function endLicences(
  admin: pg.Client,
  org: { readonly orgId: string },
): Promise<void> {
  await admin.query('UPDATE licence_grant SET ends_at = clock_timestamp() WHERE org_id = $1', [
    org.orgId,
  ]);
}

/** The start on the owner's written request, which needs no notice and no 90 days. */
export const startNow = (
  pool: MigratorPool,
  org: { readonly orgId: string; readonly name: string },
): Promise<readonly string[]> =>
  orgDelete(
    pool,
    person(org),
    'start',
    ...caseOf(org),
    '--basis',
    'written_request',
    '--approved-by',
    'kim',
  );

/** Writes a notice as `notice` would have, `days` ago, for the clock that runs now. */
export async function noticedDaysAgo(
  admin: pg.Client,
  org: { readonly orgId: string },
  days: number,
  ref = REF,
): Promise<void> {
  await admin.query(
    `UPDATE organization o
     SET deletion_notice_ref = $2, deletion_notice_at = now() - $3::float8 * interval '1 day',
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

/** One statement of the tool, as it was about to be sent. */
export type Around = (text: string, send: () => Promise<unknown>) => Promise<unknown>;

/**
 * Runs `work` with `around` between the pool and each statement of its transactions. The pool is
 * changed in place and put back: changeOrgAsMigrator takes only the one connectMigrator returned.
 */
export async function intercepted<T>(
  pool: MigratorPool,
  around: Around,
  work: () => Promise<T>,
): Promise<T> {
  const connect = pool.connect.bind(pool) as (...args: unknown[]) => Promise<pg.PoolClient>;
  const target = pool as unknown as { connect: unknown };
  target.connect = async (...args: unknown[]) => {
    // pool.query (VACUUM) connects with a callback: no transaction, so nothing to stand between.
    if (args.length > 0) return connect(...args);
    return new Proxy(await connect(), {
      get(client, key) {
        const value: unknown = Reflect.get(client, key);
        if (typeof value !== 'function') return value;
        const call = value.bind(client) as (...args: unknown[]) => Promise<unknown>;
        return key === 'query'
          ? (text: string, values?: unknown[]) => around(text, () => call(text, values))
          : call;
      },
    });
  };
  try {
    return await work();
  } finally {
    target.connect = connect;
  }
}
