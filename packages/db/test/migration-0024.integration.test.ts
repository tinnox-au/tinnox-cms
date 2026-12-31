/**
 * Migration 0024: web pages on screens (CMS-18, DEC-49; step 2 of
 * docs/portal-v2/stage-c-web-pages.md section 9). organization gets web_pages_enabled; app takes
 * the type 'web' and gets fallback_media_id and fallback_media_is_page, with a composite foreign
 * key into media that can name neither another organisation's row nor a document's page;
 * publication_manifest_shape takes schemaVersion 6.
 *
 * Builds a database at the level before 0024 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), shows what that level refuses, applies 0024 with the real migration runner
 * and checks that no organisation, app or publication row changed but for the new columns'
 * defaults, the definitions and grants, and, as the runtime role, what the new rules let in and
 * what they refuse, across organisations too.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrgTx } from '../src/index.ts';
import { withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { A, B, manifestOf } from './levels/seed-0004.ts';
import { A as A7 } from './levels/seed-0007.ts';
import { DOCUMENT } from './levels/seed-0022.ts';
import { DELETION_COLUMNS, PG, appPool, pgViolation, testOrgId } from './support.ts';

const TARGET = '0024_web_pages.sql';

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let before: Record<string, unknown[]>;
let webBefore: Awaited<ReturnType<typeof pgViolation>>;
let version6Before: Awaited<ReturnType<typeof pgViolation>>;

const orgA = testOrgId(A.org);
const orgB = testOrgId(B.org);

/** Every row of the three tables 0024 alters, read as the administrator. */
const TABLES = {
  organization: 'SELECT * FROM organization ORDER BY id',
  app: 'SELECT * FROM app ORDER BY id',
  publication: 'SELECT * FROM publication ORDER BY id',
} as const;
/** The columns 0024 adds, and after them those of the later files the upgrade also applies. */
const ADDED: Record<keyof typeof TABLES, readonly string[]> = {
  // wayfinding_enabled is 0027's (migration-0027.integration.test.ts holds it).
  organization: ['web_pages_enabled', 'wayfinding_enabled', ...DELETION_COLUMNS],
  app: ['fallback_media_id', 'fallback_media_is_page'],
  publication: [],
};

const NEW_CONSTRAINTS = [
  'app_fallback_media_fk',
  'app_fallback_not_a_page',
  'app_fallback_web_only',
  'app_type_known',
  'app_web_url_https',
] as const;

function clients(): { level: LevelDatabase; admin: pg.Client; pool: Pool } {
  if (level === undefined || admin === undefined || pool === undefined) {
    throw new Error('beforeAll did not finish');
  }
  return { level, admin, pool };
}

async function read(client: pg.Client): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const [table, sql] of Object.entries(TABLES)) {
    out[table] = (await client.query<Record<string, unknown>>(sql)).rows;
  }
  return out;
}

interface Row {
  readonly [column: string]: unknown;
}

function insert(tx: OrgTx, table: string, full: Row): Promise<unknown> {
  const columns = Object.keys(full);
  return tx.query(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
    columns.map((c) => full[c]),
  );
}

const WEB_SETTINGS = { url: 'https://dashboard.example.com/board', pageWidthPx: 1920 };

/** Inserts an app as the runtime role in `org`; the columns of `row` are added to a web page. */
const app = (org: string, row: Row = {}) =>
  pgViolation(
    withOrg(clients().pool, testOrgId(org), (tx) =>
      insert(tx, 'app', {
        id: randomUUID(),
        org_id: org,
        type: 'web',
        name: 'Level 0024 web page',
        settings: JSON.stringify(WEB_SETTINGS),
        ...row,
      }),
    ),
  );

/** A ready media row of `org`, inserted as the runtime role; returns its id. */
async function newMedia(org: string, row: Row = {}): Promise<string> {
  const id = randomUUID();
  await withOrg(clients().pool, testOrgId(org), (tx) =>
    insert(tx, 'media', {
      id,
      org_id: org,
      kind: 'image',
      status: 'ready',
      mime_type: 'image/jpeg',
      bytes: 1000,
      sha256: randomUUID().replaceAll('-', '').repeat(2),
      width: 1920,
      height: 1080,
      storage_key: `${org}/${randomUUID()}`,
      original_name: 'Level 0024 fallback.jpg',
      ...row,
    }),
  );
  return id;
}

/** A web page of `org` with `fallback`, inserted as the runtime role; returns its id. */
async function newWebPage(org: string, fallback: string | null): Promise<string> {
  const id = randomUUID();
  expect(await app(org, { id, fallback_media_id: fallback })).toBeNull();
  return id;
}

const asApp = (org: string, sql: string, values: unknown[]) =>
  pgViolation(withOrg(clients().pool, testOrgId(org), (tx) => tx.query(sql, values)));

const check = (constraint: string) => ({ code: PG.check, constraint });
const fallbackKey = { code: PG.foreignKey, constraint: 'app_fallback_media_fk' };
const denied = { code: PG.insufficientPrivilege, constraint: null };

/** A publication of 0004's published display holding 0004's image, with `schemaVersion`. */
const publish = (app: Pool, schemaVersion: number) => {
  const id = randomUUID();
  const manifest = { ...(JSON.parse(manifestOf(id, A.published)) as Row), schemaVersion };
  // An asset is added only with its publication (0004's guard), so both go in one transaction.
  return pgViolation(
    withOrg(app, orgA, async (tx) => {
      await insert(tx, 'publication', {
        id,
        org_id: orgA,
        display_id: A.published,
        playlist_id: A.playlist1,
        manifest: JSON.stringify(manifest),
        idempotency_key: `level-0024-${id}`,
        created_by: A.owner,
      });
      await tx.query(
        'INSERT INTO publication_asset (publication_id, position, org_id, media_id) VALUES ($1, 0, $2, $3)',
        [id, orgA, A.media],
      );
    }),
  );
};

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });
  admin = await level.administrator();
  pool = appPool(
    'writes web pages and publications as the runtime role around 0024',
    4,
    level.appUrl,
  );

  // Refused at the level before, each in a transaction that rolls back.
  webBefore = await pgViolation(
    withOrg(pool, orgA, (tx) =>
      insert(tx, 'app', {
        org_id: orgA,
        type: 'web',
        name: 'Before 0024',
        settings: JSON.stringify(WEB_SETTINGS),
      }),
    ),
  );
  version6Before = await publish(pool, 6);

  before = await read(admin);
  upgrade = await level.upgrade();
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

describe('migration 0024 on a database that already holds organisations, apps and publications', () => {
  it('is applied on top of the level before it, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    const again = await clients().level.upgrade();
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toContain(TARGET);
  });

  it('was needed: the level before refused a web page and a version 6 manifest', () => {
    expect(webBefore).toEqual(check('app_type_known'));
    expect(version6Before).toEqual(check('publication_manifest_shape'));
  });

  it('leaves every organisation, app and publication as it was, the new columns at their defaults', async () => {
    expect(before.organization?.length).toBeGreaterThanOrEqual(2);
    expect(before.app?.length).toBeGreaterThanOrEqual(1);
    expect(before.publication?.length).toBeGreaterThanOrEqual(1);
    const after = await read(clients().admin);
    for (const table of Object.keys(TABLES) as (keyof typeof TABLES)[]) {
      const strip = (rows: unknown[] | undefined) =>
        ((rows ?? []) as Row[]).map((row) =>
          Object.fromEntries(Object.entries(row).filter(([c]) => !ADDED[table].includes(c))),
        );
      expect(strip(after[table]), table).toEqual(before[table]);
    }
    for (const row of after.organization as Row[]) {
      expect(row).toMatchObject({ web_pages_enabled: false });
    }
    for (const row of after.app as Row[]) {
      expect(row).toMatchObject({ fallback_media_id: null, fallback_media_is_page: false });
    }
  });

  it('adds the checks and the key, every one validated, and the key over the fallback, its organisation and is_page', async () => {
    const { rows } = await clients().admin.query<{
      name: string;
      def: string;
      validated: boolean;
    }>(
      `SELECT conname AS name, pg_get_constraintdef(oid) AS def, convalidated AS validated
       FROM pg_constraint WHERE conrelid = 'public.app'::regclass AND conname = ANY($1)
       ORDER BY conname`,
      [[...NEW_CONSTRAINTS]],
    );
    expect(rows.map((r) => r.name)).toEqual([...NEW_CONSTRAINTS]);
    expect(rows.every((r) => r.validated)).toBe(true);
    expect(rows.find((r) => r.name === 'app_fallback_media_fk')?.def).toBe(
      'FOREIGN KEY (fallback_media_id, org_id, fallback_media_is_page) REFERENCES media(id, org_id, is_page)',
    );
    const { rows: shape } = await clients().admin.query<{ def: string; validated: boolean }>(
      `SELECT pg_get_constraintdef(oid) AS def, convalidated AS validated FROM pg_constraint
       WHERE conrelid = 'public.publication'::regclass AND conname = 'publication_manifest_shape'`,
    );
    expect(shape).toHaveLength(1);
    expect(shape[0]?.validated).toBe(true);
    expect(shape[0]?.def).toContain("'6'::text");
    expect(shape[0]?.def).toContain('IS TRUE');
  });

  it('indexes the fallback for the key checked on every media delete', async () => {
    const { rows } = await clients().admin.query<{ def: string }>(
      `SELECT pg_get_indexdef(indexrelid) AS def FROM pg_index
       WHERE indexrelid = 'public.app_fallback_media_idx'::regclass`,
    );
    expect(rows).toEqual([
      {
        def: 'CREATE INDEX app_fallback_media_idx ON public.app USING btree (fallback_media_id) WHERE (fallback_media_id IS NOT NULL)',
      },
    ]);
  });

  it('grants the runtime role UPDATE on the fallback only, nothing on the flag, and keeps row-level security forced', async () => {
    const { rows: columns } = await clients().admin.query<{
      table: string;
      column: string;
      privilege: string;
    }>(
      `SELECT table_name AS table, column_name AS column, privilege_type AS privilege
       FROM information_schema.column_privileges
       WHERE table_schema = 'public' AND grantee = 'tinnox_app'
         AND privilege_type IN ('UPDATE', 'INSERT', 'SELECT')
         AND (table_name, column_name) IN (('organization', 'web_pages_enabled'),
                                           ('app', 'fallback_media_id'),
                                           ('app', 'fallback_media_is_page'))
       ORDER BY 1, 2, 3`,
    );
    expect(columns).toEqual([
      { table: 'app', column: 'fallback_media_id', privilege: 'INSERT' },
      { table: 'app', column: 'fallback_media_id', privilege: 'SELECT' },
      { table: 'app', column: 'fallback_media_id', privilege: 'UPDATE' },
      { table: 'app', column: 'fallback_media_is_page', privilege: 'INSERT' },
      { table: 'app', column: 'fallback_media_is_page', privilege: 'SELECT' },
      { table: 'organization', column: 'web_pages_enabled', privilege: 'SELECT' },
    ]);
    const { rows: rls } = await clients().admin.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE oid IN ('public.organization'::regclass, 'public.app'::regclass) ORDER BY 1`,
    );
    expect(rls).toEqual([
      { relname: 'app', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'organization', relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });
});

describe('the per-organisation switch', () => {
  it('is read by the runtime role for its own organisation only', async () => {
    const read = (org: string) =>
      withOrg(clients().pool, testOrgId(org), (tx) =>
        tx.query<{ id: string; web_pages_enabled: boolean }>(
          'SELECT id, web_pages_enabled FROM organization ORDER BY id',
        ),
      );
    expect((await read(A.org)).rows).toEqual([{ id: A.org, web_pages_enabled: false }]);
    expect((await read(B.org)).rows).toEqual([{ id: B.org, web_pages_enabled: false }]);
  });

  it('cannot be written by the runtime role, for its own organisation or another', async () => {
    for (const [org, target] of [
      [A.org, A.org],
      [A.org, B.org],
    ] as const) {
      expect(
        await asApp(org, 'UPDATE organization SET web_pages_enabled = true WHERE id = $1', [
          target,
        ]),
      ).toEqual(denied);
    }
    expect(await asApp(A.org, 'UPDATE organization SET web_pages_enabled = true', [])).toEqual(
      denied,
    );
    const { rows } = await clients().admin.query(
      'SELECT count(*)::int AS n FROM organization WHERE web_pages_enabled',
    );
    expect(rows).toEqual([{ n: 0 }]);
  });

  it('is set by tinnox_migrator inside the organisation, as the offline tool of step 3 will', async () => {
    const migrator = await clients().level.migrator();
    try {
      await migrator.query('BEGIN');
      await migrator.query("SELECT set_config('app.org_id', $1, true)", [B.org]);
      const { rowCount } = await migrator.query(
        'UPDATE organization SET web_pages_enabled = true WHERE id = $1',
        [B.org],
      );
      await migrator.query('ROLLBACK');
      expect(rowCount).toBe(1);
    } finally {
      await migrator.end();
    }
  });

  it('is never null', async () => {
    const migrator = await clients().level.migrator();
    try {
      await migrator.query('BEGIN');
      await migrator.query("SELECT set_config('app.org_id', $1, true)", [B.org]);
      const refused = await pgViolation(
        migrator.query('UPDATE organization SET web_pages_enabled = NULL WHERE id = $1', [B.org]),
      );
      await migrator.query('ROLLBACK');
      expect(refused).toEqual({ code: PG.notNull, constraint: null });
    } finally {
      await migrator.end();
    }
  });
});

describe('a web page, as the runtime role', () => {
  it('stores a web page with no fallback, and one whose fallback is an image of its organisation', async () => {
    expect(await app(A.org)).toBeNull();
    expect(await app(A.org, { fallback_media_id: A.media })).toBeNull();
    expect(await app(B.org, { fallback_media_id: await newMedia(B.org) })).toBeNull();
  });

  it('refuses a type it does not know, and a fallback on a built-in app', async () => {
    expect(await app(A.org, { type: 'iframe' })).toEqual(check('app_type_known'));
    expect(
      await app(A.org, {
        type: 'clock',
        settings: JSON.stringify({ hourCycle: '24' }),
        fallback_media_id: A.media,
      }),
    ).toEqual(check('app_fallback_web_only'));
    expect(
      await asApp(A.org, 'UPDATE app SET fallback_media_id = $2 WHERE id = $1', [
        A7.clock,
        A.media,
      ]),
    ).toEqual(check('app_fallback_web_only'));
  });

  it('refuses a fallback that names a page of a document under the name an unknown id gets', async () => {
    const unknown = await app(A.org, { fallback_media_id: randomUUID() });
    expect(unknown).toEqual(fallbackKey);
    expect(await app(A.org, { fallback_media_id: DOCUMENT.pages[0] })).toEqual(unknown);
    expect(
      await app(A.org, { fallback_media_id: DOCUMENT.pages[0], fallback_media_is_page: true }),
    ).toEqual(check('app_fallback_not_a_page'));
  });

  it('lets the runtime role change the fallback, and neither the type nor fallback_media_is_page', async () => {
    const page = await newWebPage(A.org, null);
    expect(
      await asApp(A.org, 'UPDATE app SET fallback_media_id = $2 WHERE id = $1', [page, A.media]),
    ).toBeNull();
    expect(
      await asApp(A.org, 'UPDATE app SET fallback_media_id = NULL WHERE id = $1', [page]),
    ).toBeNull();
    expect(await asApp(A.org, "UPDATE app SET type = 'clock' WHERE id = $1", [page])).toEqual(
      denied,
    );
    expect(
      await asApp(A.org, 'UPDATE app SET fallback_media_is_page = true WHERE id = $1', [page]),
    ).toEqual(denied);
  });
});

describe("another organisation's media is never a fallback", () => {
  it("refuses another organisation's image on insert, exactly as an unknown id", async () => {
    const unknown = await app(B.org, { fallback_media_id: randomUUID() });
    expect(unknown).toEqual(fallbackKey);
    expect(await app(B.org, { fallback_media_id: A.media })).toEqual(unknown);
    expect(await app(A.org, { fallback_media_id: await newMedia(B.org) })).toEqual(unknown);
  });

  it("refuses another organisation's image on update, exactly as an unknown id", async () => {
    const page = await newWebPage(B.org, null);
    const set = (media: string) =>
      asApp(B.org, 'UPDATE app SET fallback_media_id = $2 WHERE id = $1', [page, media]);
    const unknown = await set(randomUUID());
    expect(unknown).toEqual(fallbackKey);
    expect(await set(A.media)).toEqual(unknown);
  });

  it('refuses a row that claims another organisation, which row-level security refuses first', async () => {
    expect(
      await pgViolation(
        withOrg(clients().pool, orgB, (tx) =>
          insert(tx, 'app', {
            org_id: orgA,
            type: 'web',
            name: 'Claims A',
            settings: JSON.stringify(WEB_SETTINGS),
            fallback_media_id: A.media,
          }),
        ),
      ),
    ).toEqual({ code: PG.rlsViolation, constraint: null });
  });
});

describe('deleting an image a web page falls back to', () => {
  const remove = (org: string, media: string) =>
    asApp(org, 'DELETE FROM media WHERE id = $1 AND org_id = app_org_id()', [media]);

  it('is refused by the key while the page names it, and allowed once it no longer does', async () => {
    const image = await newMedia(A.org);
    const page = await newWebPage(A.org, image);
    expect(await remove(A.org, image)).toEqual(fallbackKey);
    expect(
      await asApp(A.org, 'UPDATE app SET fallback_media_id = NULL WHERE id = $1', [page]),
    ).toBeNull();
    expect(await remove(A.org, image)).toBeNull();
  });

  it('removes a web page with its fallback set, leaving the image', async () => {
    const image = await newMedia(A.org);
    const page = await newWebPage(A.org, image);
    expect(await asApp(A.org, 'DELETE FROM app WHERE id = $1', [page])).toBeNull();
    const { rows } = await clients().admin.query('SELECT id FROM media WHERE id = $1', [image]);
    expect(rows).toEqual([{ id: image }]);
  });
});

describe('a version 6 manifest', () => {
  it('is stored, and a version the contracts do not define is still refused', async () => {
    expect(await publish(clients().pool, 6)).toBeNull();
    // 7, 8 and 9 are versions since 0030, 0036 and 0038, which this database is upgraded through.
    expect(await publish(clients().pool, 10)).toEqual(check('publication_manifest_shape'));
    expect(await publish(clients().pool, 0)).toEqual(check('publication_manifest_shape'));
  });
});

// What only the API keeps out (the header of 0024 and step 3). Pinned, so that a later migration
// that closes either changes this test on purpose, and one that loosens more is seen.
describe('accepted by the database, kept out by the API', () => {
  it('a fallback that is a video, a document or a soft-deleted image', async () => {
    const video = await newMedia(A.org, {
      kind: 'video',
      mime_type: 'video/mp4',
      duration_ms: 1000,
      codec: 'h264',
    });
    expect(await app(A.org, { fallback_media_id: video })).toBeNull();
    expect(await app(A.org, { fallback_media_id: DOCUMENT.id })).toBeNull();
    const gone = await newMedia(A.org, { deleted_at: new Date().toISOString() });
    expect(await app(A.org, { fallback_media_id: gone })).toBeNull();
  });

  it('an https address the validator refuses, any width, and settings beyond url', async () => {
    for (const url of [
      'https://10.0.0.1/',
      'https://localhost/',
      'https://printer/',
      'https://user:secret@example.com/',
      'https://',
    ]) {
      expect(
        await app(A.org, { settings: JSON.stringify({ url, pageWidthPx: 1 }) }),
        url,
      ).toBeNull();
    }
    expect(
      await app(A.org, { settings: JSON.stringify({ url: WEB_SETTINGS.url, extra: true }) }),
    ).toBeNull();
  });
});

describe('the scheme of a web page address (app_web_url_https)', () => {
  const web = (settings: unknown) => app(A.org, { settings: JSON.stringify(settings) });

  it('refuses a web row whose url is not https, is missing or is not a string', async () => {
    for (const [why, settings] of [
      ['http', { url: 'http://dashboard.example.com/', pageWidthPx: 1920 }],
      [
        'upper-case scheme, not canonical',
        { url: 'HTTPS://dashboard.example.com/', pageWidthPx: 1920 },
      ],
      ['no scheme', { url: 'dashboard.example.com', pageWidthPx: 1920 }],
      ['javascript', { url: 'javascript:alert(1)', pageWidthPx: 1920 }],
      ['scheme later in the text', { url: ' https://dashboard.example.com/', pageWidthPx: 1920 }],
      ['no url', { pageWidthPx: 1920 }],
      ['an empty object', {}],
      ['url null', { url: null, pageWidthPx: 1920 }],
      ['url a number', { url: 443, pageWidthPx: 1920 }],
      ['url an array', { url: ['https://dashboard.example.com/'], pageWidthPx: 1920 }],
      ['url an object', { url: { href: 'https://dashboard.example.com/' }, pageWidthPx: 1920 }],
    ] as const) {
      expect(await web(settings), why).toEqual(check('app_web_url_https'));
    }
  });

  it('refuses an update that takes a web row off https', async () => {
    const page = await newWebPage(A.org, null);
    expect(
      await asApp(A.org, 'UPDATE app SET settings = $2 WHERE id = $1', [
        page,
        JSON.stringify({ url: 'http://dashboard.example.com/', pageWidthPx: 1920 }),
      ]),
    ).toEqual(check('app_web_url_https'));
  });

  it('leaves a row of any other type alone, with or without a url', async () => {
    const clock = (settings: unknown) =>
      app(A.org, { type: 'clock', name: 'Level 0024 clock', settings: JSON.stringify(settings) });
    expect(await clock({ hourCycle: '24' })).toBeNull();
    expect(await clock({ url: 'http://dashboard.example.com/' })).toBeNull();
    expect(await clock({ url: 7 })).toBeNull();
    expect(await clock([])).toEqual(check('app_settings_shape'));
  });
});
