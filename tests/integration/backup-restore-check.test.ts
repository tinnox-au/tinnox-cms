/**
 * The backup and restore exercise (`npm run backup:verify`, scripts/backup-restore-check.sh)
 * run for real: pg_dump, pg_restore and tar inside and next to the compose PostgreSQL.
 *
 * Each case builds a database in its own `_test` database (never the development one and
 * never the shared integration-test database), with media files under a temporary media
 * root, and runs the unchanged script against it through its BACKUP_* overrides. Manifests
 * are built by the domain's `buildManifest`, so each publication has the version the API
 * would write. It covers the valid shapes that used to fail (backend review round 1, CU-01:
 * no ready media; and no publications yet), backups that must still fail (a changed or
 * missing file, a missing thumbnail, an empty database) and restored controls that must
 * still be checked (the publication triggers, forced row-level security, tenant isolation).
 *
 * The script reads manifest JSON in SQL, without the contracts, so each manifest
 * `schemaVersion` the contracts define gets a consistent restore that must pass and a broken
 * one that must fail (CU-01, adoption plan step 33). The versions are read from ManifestSchema,
 * so a new version without a case in MANIFEST_CASES fails here.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isMediaItem,
  isWebItem,
  manifestItemFiles,
  ManifestSchema,
  type AppContent,
  type Manifest,
} from '@tinnox/contracts';
import { resetTestDatabase, runMigrations } from '@tinnox/db/migrate';
import {
  buildManifest,
  type PublicationDraft,
  type ResolvedItem,
  type ResolvedMediaItem,
} from '@tinnox/domain';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { scratchDatabase } from '../support/scratch-database.ts';
import { fixturesDir, repoRoot } from './support.ts';

const SOURCE_DB = scratchDatabase('tinnox_backupcheck_test');
const RESTORE_DB = scratchDatabase('tinnox_backupcheck_restore_test');
const SCRIPT = join(repoRoot, 'scripts', 'backup-restore-check.sh');
const RUN_TIMEOUT_MS = 180_000;

const COMPOSE = [
  'compose',
  '--env-file',
  join(repoRoot, '.env'),
  '-f',
  join(repoRoot, 'infra', 'docker-compose.yml'),
];

/** Runs a PostgreSQL client tool inside the compose container as the superuser. */
function inPostgres(...args: string[]): void {
  execFileSync('docker', [...COMPOSE, 'exec', '-T', 'postgres', ...args], { stdio: 'pipe' });
}

function dropTestDatabases(): void {
  for (const db of [RESTORE_DB, SOURCE_DB]) {
    inPostgres('dropdb', '-U', 'postgres', '--if-exists', '--force', db);
  }
}

function sourceUrl(): string {
  const value = process.env['TEST_DATABASE_MIGRATOR_URL'];
  if (value === undefined || value === '') throw new Error('TEST_DATABASE_MIGRATOR_URL is not set');
  const url = new URL(value);
  url.pathname = `/${SOURCE_DB}`;
  return url.toString();
}

let work: string;
let mediaRoot: string;

interface Run {
  readonly status: number | null;
  readonly output: string;
}

function runCheck(env: Record<string, string> = {}): Run {
  const result = spawnSync('bash', [SCRIPT], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: RUN_TIMEOUT_MS,
    env: {
      ...process.env,
      BACKUP_SOURCE_DB: SOURCE_DB,
      BACKUP_RESTORE_DB: RESTORE_DB,
      BACKUP_MEDIA_ROOT: mediaRoot,
      BACKUP_ROOT: join(work, 'backups'),
      ...env,
    },
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/** Runs `build` in one transaction as tinnox_migrator, the owner of every table. */
async function arrange<T>(build: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({
    connectionString: sourceUrl(),
    application_name: 'tinnox-test-backup',
  });
  await client.connect();
  try {
    await client.query('BEGIN');
    const result = await build(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

interface Org {
  readonly orgId: string;
  readonly membershipId: string;
  readonly displayId: string;
  readonly playlistId: string;
  readonly canvas: { readonly width: number; readonly height: number };
  readonly timeZone: string;
}

/** An organisation with a site, an operator, one screen and one playlist (as the API makes them). */
async function createOrg(
  c: pg.Client,
  input: {
    name: string;
    site: string;
    timeZone: string;
    display: string;
    width: number;
    height: number;
  },
): Promise<Org> {
  const org = {
    orgId: randomUUID(),
    membershipId: randomUUID(),
    displayId: randomUUID(),
    playlistId: randomUUID(),
    canvas: { width: input.width, height: input.height },
    timeZone: input.timeZone,
  };
  const siteId = randomUUID();
  // Every tenant table forces row-level security, the owner included.
  await c.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
  await c.query('INSERT INTO organization (id, name) VALUES ($1, $2)', [org.orgId, input.name]);
  await c.query('INSERT INTO site (id, org_id, name, timezone) VALUES ($1, $2, $3, $4)', [
    siteId,
    org.orgId,
    input.site,
    input.timeZone,
  ]);
  await c.query('INSERT INTO membership (id, org_id, oidc_sub, role) VALUES ($1, $2, $3, $4)', [
    org.membershipId,
    org.orgId,
    `test-sub-${randomUUID()}`,
    'owner',
  ]);
  await c.query(
    'INSERT INTO display (id, org_id, site_id, name, canvas_width, canvas_height) VALUES ($1, $2, $3, $4, $5, $6)',
    [org.displayId, org.orgId, siteId, input.display, input.width, input.height],
  );
  await c.query('INSERT INTO playlist (id, org_id, name) VALUES ($1, $2, $3)', [
    org.playlistId,
    org.orgId,
    `${input.display} loop`,
  ]);
  await c.query('UPDATE display SET assigned_playlist_id = $2 WHERE id = $1', [
    org.displayId,
    org.playlistId,
  ]);
  return org;
}

async function addApp(
  c: pg.Client,
  org: Org,
  name: string,
  content: AppContent,
  durationMs: number,
): Promise<ResolvedItem> {
  const appId = randomUUID();
  await c.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
  await c.query('INSERT INTO app (id, org_id, type, name, settings) VALUES ($1, $2, $3, $4, $5)', [
    appId,
    org.orgId,
    content.type,
    name,
    JSON.stringify(content.settings),
  ]);
  return { kind: 'app', appId, content, durationMs };
}

interface StoredImage {
  readonly item: ResolvedMediaItem;
  /** Absolute paths of the stored object and its thumbnail under the media root. */
  readonly file: string;
  readonly thumbnail: string;
}

/** A validated image as the worker leaves it: the object, a JPEG thumbnail and a ready row. */
async function addReadyImage(c: pg.Client, org: Org, originalName: string): Promise<StoredImage> {
  const data = readFileSync(join(fixturesDir, 'landscape.jpg'));
  const mediaId = randomUUID();
  const key = `${org.orgId}/${randomUUID()}`;
  const thumbKey = `${org.orgId}/${randomUUID()}`;
  mkdirSync(join(mediaRoot, 'objects', org.orgId), { recursive: true });
  const file = join(mediaRoot, 'objects', key);
  const thumbnail = join(mediaRoot, 'objects', thumbKey);
  writeFileSync(file, data);
  // The row stores no thumbnail hash; the check only needs a non-empty file.
  writeFileSync(thumbnail, data);
  const sha256 = createHash('sha256').update(data).digest('hex');
  await c.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
  await c.query(
    `INSERT INTO media (id, org_id, kind, status, mime_type, bytes, sha256, width, height,
                        storage_key, thumb_storage_key, original_name, created_by)
     VALUES ($1, $2, 'image', 'ready', 'image/jpeg', $3, $4, 640, 360, $5, $6, $7, $8)`,
    [mediaId, org.orgId, data.byteLength, sha256, key, thumbKey, originalName, org.membershipId],
  );
  return {
    file,
    thumbnail,
    item: {
      assetId: mediaId,
      kind: 'image',
      mediaType: 'image/jpeg',
      codec: null,
      bytes: data.byteLength,
      sha256,
      durationMs: 10_000,
      fit: 'contain',
      width: 640,
      height: 360,
      availableFrom: null,
      availableUntil: null,
    },
  };
}

/** What a draft carries beyond its items: playback options, a schedule or a layout's zones. */
type DraftShape = Partial<
  Pick<PublicationDraft, 'transition' | 'shuffle' | 'rotation' | 'schedule' | 'zones'>
>;

/**
 * Puts `items` in the screen's playlist and publishes it, with the manifest the API would build
 * for that draft (`shape`), and returns that manifest. `edit` changes the stored copy only, for
 * a backup that must fail.
 */
async function publish(
  c: pg.Client,
  org: Org,
  items: readonly ResolvedItem[],
  shape: DraftShape = {},
  edit: (manifest: Manifest) => unknown = (manifest) => manifest,
): Promise<Manifest> {
  const publicationId = randomUUID();
  await c.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
  for (const [position, item] of items.entries()) {
    // No playlist row for a web item here: the check reads the publication's manifest, which
    // names the web page by id only. publishedWebPage writes a web page's rows as the API does.
    // The same for a map.
    if (item.kind === 'web' || item.kind === 'wayfinding') continue;
    const media = item.kind !== 'app';
    await c.query(
      'INSERT INTO playlist_item (org_id, playlist_id, position, media_id, app_id, duration_ms, fit) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [
        org.orgId,
        org.playlistId,
        position,
        media ? item.assetId : null,
        media ? null : item.appId,
        item.durationMs,
        media ? item.fit : null,
      ],
    );
  }
  const manifest = buildManifest(
    {
      displayId: org.displayId,
      canvas: org.canvas,
      contentRect: null,
      audio: false,
      items,
      transition: 'cut',
      shuffle: false,
      rotation: 0,
      workingHours: null,
      timeZone: org.timeZone,
      schedule: null,
      zones: null,
      ...shape,
    },
    { publicationId, createdAt: new Date() },
  );
  await c.query(
    'INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [
      publicationId,
      org.orgId,
      org.displayId,
      org.playlistId,
      JSON.stringify(edit(manifest)),
      randomBytes(16).toString('hex'),
      org.membershipId,
    ],
  );
  for (const [position, item] of items.entries()) {
    if (item.kind === 'wayfinding') {
      // The map's row, as the push writes it (migration 0030). Its guard takes it only while the
      // stored manifest still names the version with the document's own size and hash, so a
      // copy edited there gets none.
      const stored = (edit(manifest) as Manifest).assets[position];
      const same =
        stored?.kind === 'wayfinding' &&
        stored.map.assetId === item.map.assetId &&
        stored.map.bytes === item.map.bytes &&
        stored.map.sha256 === item.map.sha256;
      if (same) {
        await c.query(
          'INSERT INTO publication_map_asset (publication_id, position, org_id, map_version_id) VALUES ($1, $2, $3, $4)',
          [publicationId, position, org.orgId, item.map.assetId],
        );
      }
      continue;
    }
    if (item.kind === 'app' || item.kind === 'web') continue;
    await c.query(
      'INSERT INTO publication_asset (publication_id, position, org_id, media_id) VALUES ($1, $2, $3, $4)',
      [publicationId, position, org.orgId, item.assetId],
    );
  }
  await c.query(
    'INSERT INTO display_delivery (display_id, org_id, desired_publication_id, desired_at) VALUES ($1, $2, $3, now())',
    [org.displayId, org.orgId, publicationId],
  );
  return manifest;
}

const NAVY = { textColour: '#ffffff', backgroundColour: '#0b1f3a' };

function melbourne(c: pg.Client): Promise<Org> {
  return createOrg(c, {
    name: 'TINNOX Internal',
    site: 'Melbourne Workshop',
    timeZone: 'Australia/Melbourne',
    display: 'Reception welcome screen',
    width: 1920,
    height: 1080,
  });
}

function sydney(c: pg.Client): Promise<Org> {
  return createOrg(c, {
    name: 'Harbour Dental',
    site: 'Sydney clinic',
    timeZone: 'Australia/Sydney',
    display: 'Waiting room screen',
    width: 1080,
    height: 1920,
  });
}

async function welcomeApps(c: pg.Client, org: Org): Promise<ResolvedItem[]> {
  return [
    await addApp(
      c,
      org,
      'Reception welcome message',
      {
        type: 'text',
        settings: { heading: 'Welcome', body: 'Please sign in at the front desk.', ...NAVY },
      },
      12_000,
    ),
    await addApp(
      c,
      org,
      'Local time',
      { type: 'clock', settings: { hourCycle: '12', showSeconds: false, ...NAVY } },
      8_000,
    ),
  ];
}

/** One organisation with a published image and two published apps. */
async function publishedImage(): Promise<StoredImage> {
  return arrange(async (c) => {
    const a = await melbourne(c);
    const image = await addReadyImage(c, a, 'showroom-banner.jpg');
    await publish(c, a, [...(await welcomeApps(c, a)), image.item]);
    return image;
  });
}

/** Changes the source database's schema as its owner, after the data is in place. */
async function alterSource(statement: string): Promise<void> {
  await arrange(async (c) => {
    await c.query(statement);
  });
}

/** A media root as the API leaves it on start: `objects` exists even before the first upload. */
function freshMediaRoot(): string {
  const root = join(work, `media-${randomUUID()}`);
  mkdirSync(join(root, 'objects'), { recursive: true });
  return root;
}

const ISOLATION_LINE =
  /rows visible to tinnox_app with no organisation context: 0 of [1-9]\d* in the [1-9]\d* tables it may read/;

beforeAll(() => {
  if (!existsSync(join(fixturesDir, 'landscape.jpg'))) {
    throw new Error('sample media are missing; run "npm run fixtures" first');
  }
  work = mkdtempSync(join(tmpdir(), 'tinnox-backup-check-'));
  dropTestDatabases();
  inPostgres('createdb', '-U', 'postgres', '-O', 'tinnox_migrator', SOURCE_DB);
});

afterAll(() => {
  try {
    dropTestDatabases();
  } finally {
    if (work !== undefined) rmSync(work, { recursive: true, force: true });
  }
});

beforeEach(async () => {
  await resetTestDatabase(sourceUrl());
  await runMigrations({
    connectionString: sourceUrl(),
    directory: join(repoRoot, 'db', 'migrations'),
  });
  mediaRoot = freshMediaRoot();
});

describe('[B13] backup and restore check: valid databases pass', () => {
  it(
    'passes when no organisation has ready media and every publication is apps only (CU-01)',
    async () => {
      await arrange(async (c) => {
        const a = await melbourne(c);
        await publish(c, a, await welcomeApps(c, a));
        const b = await sydney(c);
        await publish(c, b, await welcomeApps(c, b));
      });
      const run = runCheck();
      expect(run.output).toContain('media (status ready)|0');
      expect(run.output).toContain('counts match');
      expect(run.output).toContain('media rows: none ready, nothing to check');
      expect(run.output).toContain(
        'publication assets: no media items to check (every item is an app)',
      );
      expect(run.output).toContain('publications: 2; media items: 0; app items (no file): 4');
      expect(run.output).toContain(
        'note: no ready media and no published media item, so no file was compared',
      );
      expect(run.output).toMatch(ISOLATION_LINE);
      expect(run.output).toContain('publication update refused by trigger: yes');
      expect(run.output).toContain('publication truncate refused by trigger: yes');
      expect(run.output).toContain('RESULT: restore verified');
      expect(run.status, run.output).toBe(0);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'passes when media is uploaded but nothing is published yet',
    async () => {
      await arrange(async (c) => {
        const a = await melbourne(c);
        await addReadyImage(c, a, 'showroom-banner.jpg');
        await welcomeApps(c, a);
      });
      const run = runCheck();
      expect(run.output).toContain('media (status ready)|1');
      expect(run.output).toContain(
        'media rows: checked 1; missing 0; hash mismatches 0; size mismatches 0',
      );
      expect(run.output).toContain('thumbnails: checked 1; missing or empty 0');
      expect(run.output).toContain('publication assets: no publications to check');
      expect(run.output).toContain(
        'publication update: not tried (no publications); its trigger is present and enabled',
      );
      expect(run.output).toContain('publication truncate refused by trigger: yes');
      expect(run.output).toContain('RESULT: restore verified');
      expect(run.status, run.output).toBe(0);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'passes an organisation that has apps but has published nothing and uploaded nothing',
    async () => {
      await arrange(async (c) => {
        const a = await melbourne(c);
        await welcomeApps(c, a);
      });
      const run = runCheck();
      expect(run.output).toContain('counts match');
      expect(run.output).toContain('publication assets: no publications to check');
      expect(run.output).toContain(
        'note: no ready media and no published media item, so no file was compared',
      );
      expect(run.output).toMatch(ISOLATION_LINE);
      expect(run.output).toContain('RESULT: restore verified');
      expect(run.status, run.output).toBe(0);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'checks every file of a database with media, apps and two organisations',
    async () => {
      await arrange(async (c) => {
        const a = await melbourne(c);
        const banner = await addReadyImage(c, a, 'showroom-banner.jpg');
        // Media only: the API writes this as a version 1 manifest.
        await publish(c, a, [banner.item]);
        const b = await sydney(c);
        const poster = await addReadyImage(c, b, 'opening-hours.jpg');
        await publish(c, b, [...(await welcomeApps(c, b)), poster.item]);
      });
      const run = runCheck();
      expect(run.output).toContain('media (status ready)|2');
      expect(run.output).toContain(
        'media rows: checked 2; missing 0; hash mismatches 0; size mismatches 0',
      );
      expect(run.output).toContain('thumbnails: checked 2; missing or empty 0');
      expect(run.output).toContain(
        'publication assets: checked 2; missing 0; hash mismatches 0; size mismatches 0',
      );
      expect(run.output).toContain('publications: 2; media items: 2; app items (no file): 2');
      expect(run.output).not.toContain(
        'note: no ready media and no published media item, so no file was compared',
      );
      expect(run.output).toMatch(ISOLATION_LINE);
      expect(run.output).toContain('RESULT: restore verified');
      expect(run.status, run.output).toBe(0);
    },
    RUN_TIMEOUT_MS,
  );
});

/** A draft that buildManifest writes in one manifest schemaVersion, holding one ready image. */
interface ManifestCase {
  readonly what: string;
  /**
   * Set while the database's `publication_manifest_shape` check still refuses the version: the
   * case then proves that refusal, and fails as soon as a migration lifts it, so that migration
   * switches the full case on by removing this field.
   */
  readonly refusedByDatabase?: string;
  draft(
    c: pg.Client,
    org: Org,
    image: ResolvedMediaItem,
  ): Promise<{ readonly items: ResolvedItem[]; readonly shape: DraftShape }>;
}

const EVERY_DAY = [true, true, true, true, true, true, true];
const CUT = { transition: 'cut', shuffle: false } as const;
const clock = (c: pg.Client, org: Org): Promise<ResolvedItem> =>
  addApp(
    c,
    org,
    'Local time',
    { type: 'clock', settings: { hourCycle: '12', showSeconds: false, ...NAVY } },
    8_000,
  );

/** A published map version of `org`, as a resolved item of a draft. */
async function publishedMap(c: pg.Client, org: Org): Promise<ResolvedItem> {
  await c.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
  const map = await c.query<{ id: string }>(
    `INSERT INTO wayfinding_map (org_id, name, public_title)
     VALUES ($1, 'Showroom map', 'Showroom') RETURNING id`,
    [org.orgId],
  );
  const version = await c.query<{ id: string; bytes: number; sha256: string }>(
    `INSERT INTO wayfinding_map_version
       (org_id, map_id, document, checker_version, warning_codes, imported_by,
        public_document, published_by, published_at, publish_confirmation)
     VALUES ($1, $2, convert_to('{"format":2,"hidden":true}', 'UTF8'), 1, '{}', $3,
             convert_to('{"format":2}', 'UTF8'), $3, now(), 'public_and_safe_1')
     RETURNING id, public_bytes AS bytes, encode(public_sha256, 'hex') AS sha256`,
    [org.orgId, map.rows[0]?.id, org.membershipId],
  );
  const stored = version.rows[0];
  if (stored === undefined) throw new Error('the map version was not stored');
  return {
    kind: 'wayfinding',
    appId: randomUUID(),
    durationMs: 60_000,
    map: { assetId: stored.id, bytes: stored.bytes, sha256: stored.sha256 },
    hereRef: 'front-door',
    facingDegrees: 0,
    categories: [],
    code: null,
  };
}

/**
 * One case per manifest schemaVersion of the contracts (CU-01). The image sits after an app and,
 * in versions 4, 5, 8 and 9, in the second playlist or zone, so the script must read the whole flat
 * list of `assets` and tell apps from media there. In version 6 it is also a web item's fallback,
 * which the script must check as a file of its own. In version 7 a map sits between them: it has
 * no file, and the script holds its size and hash to the restored map document.
 */
const MANIFEST_CASES: Readonly<Record<number, ManifestCase>> = {
  1: {
    what: 'an image and nothing else',
    draft: (_c, _org, image) => Promise.resolve({ items: [image], shape: {} }),
  },
  2: {
    what: 'an image with a fade, an option only version 2 carries',
    draft: (_c, _org, image) => Promise.resolve({ items: [image], shape: { transition: 'fade' } }),
  },
  3: {
    what: 'an app before an image',
    draft: async (c, org, image) => ({ items: [await clock(c, org), image], shape: {} }),
  },
  4: {
    what: 'a schedule whose second playlist holds the image',
    draft: async (c, org, image) => ({
      items: [await clock(c, org), image],
      shape: {
        schedule: {
          playlists: [
            { count: 1, ...CUT },
            { count: 1, ...CUT },
          ],
          events: [
            {
              playlist: 1,
              days: EVERY_DAY,
              start: '09:00',
              end: '17:00',
              startDate: null,
              endDate: null,
            },
          ],
        },
      },
    }),
  },
  5: {
    what: 'a layout whose band zone holds the image',
    draft: async (c, org, image) => ({
      items: [await clock(c, org), image],
      shape: {
        zones: [
          { rect: { x: 0, y: 0, width: org.canvas.width, height: 918 }, count: 1, ...CUT },
          { rect: { x: 0, y: 918, width: org.canvas.width, height: 162 }, count: 1, ...CUT },
        ],
      },
    }),
  },
  6: {
    what: 'a web page whose fallback is the image, before the image itself',
    draft: async (c, org, image) => ({
      items: [
        await clock(c, org),
        {
          kind: 'web',
          appId: randomUUID(),
          url: 'https://dashboard.example.com/board',
          pageWidthPx: 1920,
          durationMs: 60_000,
          fallback: {
            assetId: image.assetId,
            mediaType: 'image/jpeg',
            bytes: image.bytes,
            sha256: image.sha256,
            fit: 'contain',
            width: image.width,
            height: image.height,
          },
          availableFrom: null,
          availableUntil: null,
        },
        image,
      ],
      shape: {},
    }),
  },
  7: {
    what: 'a map between an app and the image',
    draft: async (c, org, image) => ({
      items: [await clock(c, org), await publishedMap(c, org), image],
      shape: {},
    }),
  },
  8: {
    what: 'a schedule whose dated event plays the second playlist, which holds the image',
    draft: async (c, org, image) => ({
      items: [await clock(c, org), image],
      shape: {
        schedule: {
          playlists: [
            { count: 1, ...CUT },
            { count: 1, ...CUT },
          ],
          events: [
            {
              playlist: 1,
              days: EVERY_DAY,
              start: '09:00',
              end: '17:00',
              startDate: '2026-12-01',
              endDate: '2026-12-24',
            },
          ],
        },
      },
    }),
  },
  9: {
    what: 'a schedule whose event shows a layout, whose band zone plays the image',
    draft: async (c, org, image) => ({
      items: [await clock(c, org), image],
      shape: {
        schedule: {
          playlists: [
            { count: 1, ...CUT },
            { count: 1, ...CUT },
          ],
          layouts: [
            {
              zones: [
                { rect: { x: 0, y: 0, width: org.canvas.width, height: 918 }, playlist: 0 },
                { rect: { x: 0, y: 918, width: org.canvas.width, height: 162 }, playlist: 1 },
              ],
            },
          ],
          events: [
            {
              layout: 0,
              days: EVERY_DAY,
              start: '09:00',
              end: '17:00',
              startDate: null,
              endDate: null,
            },
          ],
        },
      },
    }),
  },
};

const HERE = 'MANIFEST_CASES in tests/integration/backup-restore-check.test.ts';
/** Every manifest schemaVersion the contracts define, read from the schema itself. */
const CONTRACT_VERSIONS: readonly number[] = ManifestSchema.options.map(
  (option) => option.shape.schemaVersion.value,
);

function caseOf(version: number): ManifestCase {
  const found = Object.hasOwn(MANIFEST_CASES, version) ? MANIFEST_CASES[version] : undefined;
  if (found === undefined) {
    throw new Error(
      `manifest schemaVersion ${String(version)} has no backup case: add one to ${HERE}, a draft that buildManifest writes as version ${String(version)} with a ready image in it, and check that scripts/backup-restore-check.sh still finds every media item of that version's assets (it reads the manifest JSON in SQL, not through the contracts; CU-01)`,
    );
  }
  return found;
}

/** One organisation with a ready image, published in a manifest of `version`. */
async function publishedVersion(
  version: number,
  edit?: (manifest: Manifest) => unknown,
): Promise<Manifest> {
  const manifest = await arrange(async (c) => {
    const a = await melbourne(c);
    const image = await addReadyImage(c, a, 'showroom-banner.jpg');
    const { items, shape } = await caseOf(version).draft(c, a, image.item);
    return publish(c, a, items, shape, edit);
  });
  expect(
    manifest.schemaVersion,
    `the case of schemaVersion ${String(version)} in ${HERE} builds another version: change its draft`,
  ).toBe(version);
  return manifest;
}

/** The manifest with a frozen hash that no stored file has, on every media item and fallback. */
const wrongHashes = (manifest: Manifest): unknown => ({
  ...manifest,
  assets: manifest.assets.map((item) => {
    if (isMediaItem(item)) return { ...item, sha256: '0'.repeat(64) };
    if (isWebItem(item) && item.fallback !== null) {
      return { ...item, fallback: { ...item.fallback, sha256: '0'.repeat(64) } };
    }
    return item;
  }),
});

/** The files a manifest names (media items and fallback images), as the script counts them. */
const filesOf = (manifest: Manifest): number => manifest.assets.flatMap(manifestItemFiles).length;

describe('[B13] backup and restore check: every manifest schemaVersion of the contracts (CU-01)', () => {
  it('has a case for every manifest schemaVersion the contracts define, and for no other', () => {
    expect(CONTRACT_VERSIONS).toContain(1);
    const missing = CONTRACT_VERSIONS.filter((version) => !Object.hasOwn(MANIFEST_CASES, version));
    expect(
      missing.map((version) => `schemaVersion ${String(version)} has no case in ${HERE}`),
    ).toEqual([]);
    const unknown = Object.keys(MANIFEST_CASES)
      .map(Number)
      .filter((version) => !CONTRACT_VERSIONS.includes(version));
    expect(
      unknown.map(
        (version) =>
          `${HERE} has a case for schemaVersion ${String(version)}, which ManifestSchema does not define: remove it`,
      ),
    ).toEqual([]);
  });

  for (const version of CONTRACT_VERSIONS) {
    const what = Object.hasOwn(MANIFEST_CASES, version) ? `: ${caseOf(version).what}` : '';
    const refused = Object.hasOwn(MANIFEST_CASES, version)
      ? caseOf(version).refusedByDatabase
      : undefined;
    if (refused !== undefined) {
      it(`cannot yet store a schemaVersion ${String(version)} manifest (${refused})`, async () => {
        await expect(publishedVersion(version)).rejects.toThrow('publication_manifest_shape');
      });
      continue;
    }
    it(
      `passes a consistent restore of a schemaVersion ${String(version)} manifest${what}`,
      async () => {
        const manifest = await publishedVersion(version);
        const media = filesOf(manifest);
        const apps = manifest.assets.length - manifest.assets.filter(isMediaItem).length;
        const run = runCheck();
        expect(run.output).toContain(
          `publications: 1; media items: ${String(media)}; app items (no file): ${String(apps)}`,
        );
        expect(run.output).toContain(
          `publication assets: checked ${String(media)}; missing 0; hash mismatches 0; size mismatches 0`,
        );
        expect(run.output).toContain('RESULT: restore verified');
        expect(run.status, run.output).toBe(0);
      },
      RUN_TIMEOUT_MS,
    );

    it(
      `fails when the bytes a schemaVersion ${String(version)} manifest froze are not the restored bytes`,
      async () => {
        // The media row and its file agree, so only the reading of this manifest can fail.
        const files = filesOf(await publishedVersion(version, wrongHashes));
        const run = runCheck();
        expect(run.output).toContain(
          'media rows: checked 1; missing 0; hash mismatches 0; size mismatches 0',
        );
        expect(run.output).toContain(
          `publication assets: checked ${String(files)}; missing 0; hash mismatches ${String(files)}; size mismatches 0`,
        );
        expect(run.output).toContain('RESULT: FAILED');
        expect(run.status, run.output).toBe(1);
      },
      RUN_TIMEOUT_MS,
    );
  }
});

describe('[B13] backup and restore check: a map on a screen (manifest version 7)', () => {
  it(
    'counts a published map and passes when the restored document is the bytes its manifest froze',
    async () => {
      await publishedVersion(7);
      const run = runCheck();
      expect(run.output).toContain(
        'map items: 1; maps whose restored document is not the bytes its manifest froze: 0; publication_map_asset rows without a map version: 0',
      );
      expect(run.output).toContain('RESULT: restore verified');
      expect(run.status, run.output).toBe(0);
    },
    RUN_TIMEOUT_MS,
  );

  it.each([
    ['hash', (map: { sha256: string }) => ({ ...map, sha256: '0'.repeat(64) })],
    ['size', (map: { bytes: number }) => ({ ...map, bytes: map.bytes + 1 })],
    ['version', (map: object) => ({ ...map, assetId: randomUUID() })],
  ] as const)(
    'fails when the %s a manifest froze for a map is not the restored document’s',
    async (_what, change) => {
      await publishedVersion(7, (manifest) => ({
        ...manifest,
        assets: manifest.assets.map((item) =>
          item.kind === 'wayfinding' ? { ...item, map: change(item.map) } : item,
        ),
      }));
      const run = runCheck();
      expect(run.output).toContain(
        'map items: 1; maps whose restored document is not the bytes its manifest froze: 1;',
      );
      expect(run.output).toContain('RESULT: FAILED');
      expect(run.status, run.output).toBe(1);
    },
    RUN_TIMEOUT_MS,
  );
});

/**
 * A published web page whose fallback image is the publication's only file, as the API stores it
 * since CMS-18 step 6: an app row of the type `web` with its `fallback_media_id`, its playlist
 * item, and the fallback's `publication_asset` row at the web item's position (migration 0025),
 * written in the publication's own transaction. Returns the stored image.
 */
async function publishedWebPage(): Promise<StoredImage> {
  return arrange(async (c) => {
    const a = await melbourne(c);
    const image = await addReadyImage(c, a, 'board-closed.jpg');
    const appId = randomUUID();
    const url = 'https://dashboard.example.com/board';
    await c.query("SELECT set_config('app.org_id', $1, true)", [a.orgId]);
    await c.query(
      "INSERT INTO app (id, org_id, type, name, settings, fallback_media_id) VALUES ($1, $2, 'web', $3, $4, $5)",
      [
        appId,
        a.orgId,
        'Sales board',
        JSON.stringify({ url, pageWidthPx: 1920 }),
        image.item.assetId,
      ],
    );
    const web: ResolvedItem = {
      kind: 'web',
      appId,
      url,
      pageWidthPx: 1920,
      durationMs: 60_000,
      fallback: {
        assetId: image.item.assetId,
        mediaType: 'image/jpeg',
        bytes: image.item.bytes,
        sha256: image.item.sha256,
        fit: 'contain',
        width: image.item.width,
        height: image.item.height,
      },
      availableFrom: null,
      availableUntil: null,
    };
    const manifest = await publish(c, a, [await clock(c, a), web]);
    // `publish` leaves a web item's rows out; they are written here as the API writes them.
    await c.query(
      'INSERT INTO playlist_item (org_id, playlist_id, position, app_id, duration_ms) VALUES ($1, $2, 1, $3, 60000)',
      [a.orgId, a.playlistId, appId],
    );
    await c.query(
      'INSERT INTO publication_asset (publication_id, position, org_id, media_id) VALUES ($1, 1, $2, $3)',
      [manifest.publicationId, a.orgId, image.item.assetId],
    );
    return image;
  });
}

describe('[B13] backup and restore check: a web page’s fallback image (CMS-18)', () => {
  it(
    'checks the fallback image of a published web page as a file, with its publication_asset row',
    async () => {
      await publishedWebPage();
      const run = runCheck();
      expect(run.output).toContain('publication_asset|1');
      expect(run.output).toContain('counts match');
      expect(run.output).toContain(
        'media rows: checked 1; missing 0; hash mismatches 0; size mismatches 0',
      );
      // The fallback is the publication's only file: the clock and the web page have none.
      expect(run.output).toContain(
        'publication assets: checked 1; missing 0; hash mismatches 0; size mismatches 0',
      );
      expect(run.output).toContain(
        'publications: 1; media items: 1; app items (no file): 2; media items without a stored object: 0; publication_asset rows without media: 0',
      );
      expect(run.output).toContain('RESULT: restore verified');
      expect(run.status, run.output).toBe(0);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'fails when the fallback image of a published web page is missing from the restored files',
    async () => {
      const image = await publishedWebPage();
      rmSync(image.file);
      const run = runCheck();
      expect(run.output).toContain('publication_asset|1');
      expect(run.output).toContain(
        'publication assets: checked 1; missing 1; hash mismatches 0; size mismatches 0',
      );
      expect(run.output).toContain('RESULT: FAILED');
      expect(run.status, run.output).toBe(1);
    },
    RUN_TIMEOUT_MS,
  );
});

describe('[B13] backup and restore check: broken backups fail', () => {
  it(
    'fails when a stored file no longer has its recorded hash',
    async () => {
      const banner = await publishedImage();
      // Same length, different content: only the hash can tell.
      const data = readFileSync(banner.file);
      data[data.length - 1] = (data.at(-1) ?? 0) ^ 0xff;
      writeFileSync(banner.file, data);
      const run = runCheck();
      expect(run.output).toContain(
        'media rows: checked 1; missing 0; hash mismatches 1; size mismatches 0',
      );
      expect(run.output).toContain(
        'publication assets: checked 1; missing 0; hash mismatches 1; size mismatches 0',
      );
      expect(run.output).toContain('RESULT: FAILED');
      expect(run.status, run.output).toBe(1);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'fails when a published file is missing from the media backup',
    async () => {
      const banner = await publishedImage();
      rmSync(banner.file);
      const run = runCheck();
      expect(run.output).toContain('media rows: checked 1; missing 1');
      expect(run.output).toContain('publication assets: checked 1; missing 1');
      expect(run.output).toContain('RESULT: FAILED');
      expect(run.status, run.output).toBe(1);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'fails when a thumbnail is missing',
    async () => {
      const banner = await publishedImage();
      rmSync(banner.thumbnail);
      const run = runCheck();
      expect(run.output).toContain('thumbnails: checked 1; missing or empty 1');
      expect(run.output).toContain('RESULT: FAILED');
      expect(run.status, run.output).toBe(1);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'fails an empty database: there is no organisation, so nothing was verified',
    async () => {
      const run = runCheck();
      expect(run.output).toContain('counts match');
      expect(run.output).toContain(
        'NOTHING TO VERIFY: the database has no organisation (empty database?)',
      );
      expect(run.output).toContain('RESULT: FAILED');
      expect(run.status, run.output).toBe(1);
    },
    RUN_TIMEOUT_MS,
  );
});

describe('[B13] backup and restore check: restored controls are verified', () => {
  it(
    'fails when publications can be updated',
    async () => {
      await publishedImage();
      await alterSource('DROP TRIGGER publication_immutable ON publication');
      const run = runCheck();
      expect(run.output).toContain('PUBLICATION update WAS ALLOWED');
      expect(run.output).toContain('RESULT: FAILED');
      expect(run.status, run.output).toBe(1);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'fails when the publication update trigger is gone and there are no publications to try',
    async () => {
      await arrange(async (c) => {
        const a = await melbourne(c);
        await addReadyImage(c, a, 'showroom-banner.jpg');
      });
      await alterSource('DROP TRIGGER publication_immutable ON publication');
      const run = runCheck();
      expect(run.output).toContain('PUBLICATION UPDATE TRIGGER MISSING OR DISABLED');
      expect(run.output).toContain('RESULT: FAILED');
      expect(run.status, run.output).toBe(1);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    "fails when only publication_asset's trigger refuses the truncate",
    async () => {
      await publishedImage();
      await alterSource('DROP TRIGGER publication_no_truncate ON publication');
      const run = runCheck();
      expect(run.output).toContain('publication update refused by trigger: yes');
      expect(run.output).toContain('PUBLICATION truncate NOT REFUSED BY ITS TRIGGER');
      expect(run.output).toContain('RESULT: FAILED');
      expect(run.status, run.output).toBe(1);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'fails when a table no longer forces row-level security',
    async () => {
      await publishedImage();
      await alterSource('ALTER TABLE media NO FORCE ROW LEVEL SECURITY');
      const run = runCheck();
      expect(run.output).toMatch(
        /data tables in public: (\d+); with forced row-level security: (?!\1;)\d+;/,
      );
      expect(run.output).toContain('RESULT: FAILED');
      expect(run.status, run.output).toBe(1);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'fails when the runtime role can read rows without an organisation context',
    async () => {
      // An app-only database: media is empty, so only the wider probe can see the leak.
      await arrange(async (c) => {
        const a = await melbourne(c);
        await publish(c, a, await welcomeApps(c, a));
      });
      await alterSource('CREATE POLICY leak ON app FOR SELECT TO tinnox_app USING (true)');
      const run = runCheck();
      expect(run.output).toMatch(
        /rows visible to tinnox_app with no organisation context: [1-9]\d* of/,
      );
      expect(run.output).toContain('RESULT: FAILED');
      expect(run.status, run.output).toBe(1);
    },
    RUN_TIMEOUT_MS,
  );
});

describe('[B13] backup and restore check: overrides cannot point the restore at the source', () => {
  it('refuses a restore database name that is not a scratch name', () => {
    const run = runCheck({ BACKUP_RESTORE_DB: SOURCE_DB });
    expect(run.output).toContain('BACKUP_RESTORE_DB must end in _restore or _restore_test');
    expect(run.status).toBe(2);
  });

  it('refuses a restore database that is the source', () => {
    const run = runCheck({
      BACKUP_SOURCE_DB: 'tinnox_restore',
      BACKUP_RESTORE_DB: 'tinnox_restore',
    });
    expect(run.output).toContain('the restore database must differ from the source');
    expect(run.status).toBe(2);
  });

  it('refuses a database name that is not a plain identifier', () => {
    const run = runCheck({ BACKUP_SOURCE_DB: 'tinnox; DROP DATABASE tinnox' });
    expect(run.output).toContain('invalid database name');
    expect(run.status).toBe(2);
  });

  it('refuses a name PostgreSQL would truncate onto another database', () => {
    // 63 bytes is the limit; a longer restore name could resolve to the 63-byte source.
    const source = 'a'.repeat(63);
    const run = runCheck({ BACKUP_SOURCE_DB: source, BACKUP_RESTORE_DB: `${source}_restore` });
    // The 63-byte source itself is valid; only the longer restore name is refused.
    expect(run.output).toContain(`invalid database name: ${source}_restore`);
    expect(run.output).not.toContain(`invalid database name: ${source}\n`);
    expect(run.status).toBe(2);
  });
});
