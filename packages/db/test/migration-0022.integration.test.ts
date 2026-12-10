/**
 * Migration 0022: PDF documents and their pages in the library (CMS-17, DEC-43; step 3 of
 * docs/portal-v2/stage-c-documents.md section 9). media gets document_id, page_number,
 * page_count and is_page, with the checks of section 3.1 and a composite foreign key from a page
 * to its document; playlist_item gets media_is_page, page_exceptions, and its key into media
 * replaced under its own name so that it can never name a page.
 *
 * Builds a database at migration 0021 with the seeders of the migrate-forward chain (levels.ts,
 * atLevel), then applies 0022 with the real migration runner and checks that no media row or
 * playlist item changed, the definitions, that the grants and row-level security are as they
 * were, and, as the runtime role, what the new rules let in and what they refuse.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrgTx } from '../src/index.ts';
import { withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, type LevelDatabase } from './levels.ts';
import { A, B, manifestOf } from './levels/seed-0004.ts';
import { A as A5 } from './levels/seed-0005.ts';
import { A as A7 } from './levels/seed-0007.ts';
import { PG, appPool, pgViolation, testOrgId } from './support.ts';

const TARGET = '0022_documents.sql';

/** ABSOLUTE.maxDocumentPages, restated: packages/db takes only types from @tinnox/contracts (D19). */
const MAX_PAGES = 200;
/** ABSOLUTE.maxItemDurationMs, restated, for the widest exception the contract takes. */
const MAX_ITEM_MS = 86_400_000;

let level: LevelDatabase | undefined;
let migrator: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let mediaBefore: unknown[];
let itemsBefore: unknown[];

const orgA = testOrgId(A.org);
const orgB = testOrgId(B.org);

const MEDIA = 'SELECT * FROM media ORDER BY id';
const ITEMS = 'SELECT * FROM playlist_item ORDER BY id';

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  expect(names.filter((n) => n < TARGET)).toHaveLength(21);
  level = await atLevel('0021', { seed: true });
  mediaBefore = await asAdministrator(MEDIA);
  itemsBefore = await asAdministrator(ITEMS);
  migrator = await level.migrator();
  upgrade = await level.upgrade();
  pool = appPool('writes documents, pages and items as the runtime role', 4, level.appUrl);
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

async function asAdministrator(sql: string, values: unknown[] = []): Promise<unknown[]> {
  if (level === undefined) throw new Error('no level database');
  const admin = await level.administrator();
  try {
    return (await admin.query<Record<string, unknown>>(sql, values)).rows;
  } finally {
    await admin.end();
  }
}

/** A storage key of the organisation, as the API builds one. */
const keyOf = (org: string) => `${org}/${randomUUID()}`;
const sha = () => randomUUID().replaceAll('-', '').repeat(2);

interface Row {
  readonly [column: string]: unknown;
}

/** Inserts one media row as the runtime role; the columns of `row` are added to a ready image. */
function insertMedia(tx: OrgTx, org: string, row: Row = {}): Promise<unknown> {
  const full: Row = {
    id: randomUUID(),
    org_id: org,
    kind: 'image',
    status: 'ready',
    mime_type: 'image/jpeg',
    bytes: 1000,
    sha256: sha(),
    width: 2716,
    height: 3840,
    storage_key: keyOf(org),
    original_name: 'Level 0022 test',
    ...row,
  };
  const columns = Object.keys(full);
  return tx.query(
    `INSERT INTO media (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
    columns.map((c) => full[c]),
  );
}

/** A ready document of `pages` pages and its page rows, as step 4 will store them; returns their ids. */
async function newDocument(
  org: string = orgA,
  pages = 2,
): Promise<{ id: string; pages: string[] }> {
  const id = randomUUID();
  const pageIds = Array.from({ length: pages }, () => randomUUID());
  await withOrg(clients().pool, testOrgId(org), async (tx) => {
    await insertMedia(tx, org, {
      id,
      kind: 'document',
      mime_type: 'application/pdf',
      page_count: pages,
      original_name: 'Level 0022 document.pdf',
    });
    for (const [i, pageId] of pageIds.entries()) {
      await insertMedia(tx, org, {
        id: pageId,
        document_id: id,
        page_number: i + 1,
        is_page: true,
        original_name: `Level 0022 document.pdf, page ${i + 1}`,
      });
    }
  });
  return { id, pages: pageIds };
}

async function newPlaylist(): Promise<string> {
  const id = randomUUID();
  await withOrg(clients().pool, orgA, (tx) =>
    tx.query("INSERT INTO playlist (id, org_id, name) VALUES ($1, $2, 'Level 0022 playlist')", [
      id,
      orgA,
    ]),
  );
  return id;
}

/** Inserts one playlist item as the runtime role; the columns of `row` are added to an image item. */
function insertItem(tx: OrgTx, playlistId: string, row: Row): Promise<unknown> {
  const full: Row = {
    org_id: orgA,
    playlist_id: playlistId,
    position: 0,
    duration_ms: 10000,
    ...row,
  };
  const columns = Object.keys(full);
  return tx.query(
    `INSERT INTO playlist_item (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
    columns.map((c) => full[c]),
  );
}

const media = (row: Row, org: string = orgA) =>
  pgViolation(withOrg(clients().pool, testOrgId(org), (tx) => insertMedia(tx, org, row)));

const item = async (row: Row) => {
  const playlistId = await newPlaylist();
  return pgViolation(withOrg(clients().pool, orgA, (tx) => insertItem(tx, playlistId, row)));
};

const check = (constraint: string) => ({ code: PG.check, constraint });

describe('migration 0022 on a database that already holds media and playlists', () => {
  it('is applied on top of 0021, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied).toHaveLength(21);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    const again = await clients().level.upgrade();
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toContain(TARGET);
  });

  it('leaves every media row and playlist item as it was, none of them a document or a page', async () => {
    expect(mediaBefore.length).toBeGreaterThanOrEqual(1);
    expect(itemsBefore.length).toBeGreaterThanOrEqual(2);
    const strip = (rows: unknown[], added: readonly string[]) =>
      (rows as Row[]).map((row) =>
        Object.fromEntries(Object.entries(row).filter(([c]) => !added.includes(c))),
      );
    const mediaNow = (await asAdministrator(MEDIA)) as Row[];
    expect(strip(mediaNow, ['document_id', 'page_number', 'page_count', 'is_page'])).toEqual(
      mediaBefore,
    );
    for (const row of mediaNow) {
      expect(row).toMatchObject({
        document_id: null,
        page_number: null,
        page_count: null,
        is_page: false,
      });
    }
    const itemsNow = (await asAdministrator(ITEMS)) as Row[];
    expect(strip(itemsNow, ['media_is_page', 'page_exceptions'])).toEqual(itemsBefore);
    for (const row of itemsNow) {
      expect(row).toMatchObject({ media_is_page: false, page_exceptions: null });
    }
  });

  it('adds the checks and keys of section 3.1, every one validated', async () => {
    const { rows } = await clients().migrator.query<{
      table: string;
      name: string;
      validated: boolean;
    }>(
      `SELECT conrelid::regclass::text AS table, conname AS name, convalidated AS validated
       FROM pg_constraint
       WHERE conrelid IN ('public.media'::regclass, 'public.playlist_item'::regclass)
         AND conname = ANY($1)
       ORDER BY 1, 2`,
      [
        [
          'media_document_fk',
          'media_document_page_key',
          'media_document_pages',
          'media_document_type',
          'media_id_org_id_is_page_key',
          'media_kind_check',
          'media_mime_type_check',
          'media_page_shape',
          'playlist_item_media_id_org_id_fkey',
          'playlist_item_not_a_page',
          'playlist_item_page_exceptions_shape',
        ],
      ],
    );
    expect(rows.map((r) => `${r.table}.${r.name}`)).toEqual([
      'media.media_document_fk',
      'media.media_document_page_key',
      'media.media_document_pages',
      'media.media_document_type',
      'media.media_id_org_id_is_page_key',
      'media.media_kind_check',
      'media.media_mime_type_check',
      'media.media_page_shape',
      'playlist_item.playlist_item_media_id_org_id_fkey',
      'playlist_item.playlist_item_not_a_page',
      'playlist_item.playlist_item_page_exceptions_shape',
    ]);
    expect(rows.every((r) => r.validated)).toBe(true);
  });

  it('leaves playlist_item one key into media, over the item, its organisation and media_is_page', async () => {
    const { rows } = await clients().migrator.query<{ name: string; def: string }>(
      `SELECT conname AS name, pg_get_constraintdef(oid) AS def FROM pg_constraint
       WHERE conrelid = 'public.playlist_item'::regclass AND contype = 'f'
         AND confrelid = 'public.media'::regclass`,
    );
    expect(rows).toEqual([
      {
        name: 'playlist_item_media_id_org_id_fkey',
        def: 'FOREIGN KEY (media_id, org_id, media_is_page) REFERENCES media(id, org_id, is_page)',
      },
    ]);
  });

  it("keeps the runtime role's table-wide rights on both tables, and row-level security forced", async () => {
    const { rows } = await clients().migrator.query<{ table: string; privilege: string }>(
      `SELECT table_name AS table, privilege_type AS privilege FROM information_schema.table_privileges
       WHERE table_schema = 'public' AND table_name IN ('media', 'playlist_item')
         AND grantee = 'tinnox_app'
       ORDER BY 1, 2`,
    );
    expect(rows).toEqual(
      ['media', 'playlist_item'].flatMap((table) =>
        ['DELETE', 'INSERT', 'SELECT', 'UPDATE'].map((privilege) => ({ table, privilege })),
      ),
    );
    const { rows: rls } = await clients().migrator.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE oid IN ('public.media'::regclass, 'public.playlist_item'::regclass) ORDER BY 1`,
    );
    expect(rls).toEqual([
      { relname: 'media', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'playlist_item', relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });
});

describe('a document and its pages, as the runtime role', () => {
  it('stores a ready document of the most pages with its page rows, and an item of it with exceptions', async () => {
    const doc = await newDocument(orgA, MAX_PAGES);
    // The widest list the contract takes: every page, each at the longest time.
    const exceptions = Array.from({ length: MAX_PAGES }, (_, i) => ({
      page: i + 1,
      durationMs: MAX_ITEM_MS,
    }));
    expect(
      await item({
        media_id: doc.id,
        fit: 'contain',
        page_exceptions: JSON.stringify(exceptions),
      }),
    ).toBeNull();
    const [count] = (await asAdministrator(
      'SELECT count(*)::int AS n FROM media WHERE document_id = $1',
      [doc.id],
    )) as { n: number }[];
    expect(count?.n).toBe(MAX_PAGES);
  });

  it('stores a document still processing, and a failed one, with no page_count', async () => {
    expect(
      await media({
        kind: 'document',
        status: 'processing',
        mime_type: null,
        bytes: null,
        sha256: null,
        width: null,
        height: null,
        storage_key: null,
      }),
    ).toBeNull();
    expect(
      await media({
        kind: 'document',
        status: 'failed',
        error_code: 'document_encrypted',
        mime_type: 'application/pdf',
        width: null,
        height: null,
      }),
    ).toBeNull();
  });

  it('refuses page_count where it does not belong, and a ready document without one', async () => {
    const pdf = { kind: 'document', mime_type: 'application/pdf' };
    expect(await media(pdf)).toEqual(check('media_document_pages'));
    expect(await media({ ...pdf, page_count: 0 })).toEqual(check('media_document_pages'));
    expect(await media({ ...pdf, page_count: MAX_PAGES + 1 })).toEqual(
      check('media_document_pages'),
    );
    expect(await media({ page_count: 1 })).toEqual(check('media_document_pages'));
    expect(await media({ ...pdf, status: 'processing', page_count: 1, storage_key: null })).toEqual(
      check('media_document_pages'),
    );
  });

  it('refuses a PDF that is not a document and a document that is not a PDF', async () => {
    expect(await media({ mime_type: 'application/pdf' })).toEqual(check('media_document_type'));
    expect(await media({ kind: 'document', mime_type: 'image/jpeg', page_count: 1 })).toEqual(
      check('media_document_type'),
    );
    expect(await media({ mime_type: 'application/msword' })).toEqual(
      check('media_mime_type_check'),
    );
    expect(await media({ kind: 'audio' })).toEqual(check('media_kind_check'));
  });

  it('refuses a page that is not a ready JPEG image, has something of its own, or is half a page', async () => {
    const doc = await newDocument();
    const page = { document_id: doc.id, page_number: 5, is_page: true };
    const self = randomUUID();
    for (const [why, row] of [
      ['no page number', { document_id: doc.id, is_page: true }],
      ['no document', { page_number: 5, is_page: true }],
      ['not marked a page', { document_id: doc.id, page_number: 5 }],
      ['marked a page with no document', { is_page: true }],
      ['its own document', { id: self, document_id: self, page_number: 1, is_page: true }],
      ['page 0', { ...page, page_number: 0 }],
      ['past the absolute limit', { ...page, page_number: MAX_PAGES + 1 }],
      ['a PNG', { ...page, mime_type: 'image/png' }],
      [
        'a video',
        { ...page, kind: 'video', mime_type: 'video/mp4', duration_ms: 1, codec: 'h264' },
      ],
      ['processing', { ...page, status: 'processing', storage_key: null }],
      ['in a folder', { ...page, folder_id: randomUUID() }],
      ['with a default duration', { ...page, default_duration_ms: 1000 }],
      ['with a window', { ...page, available_from: '2026-12-01 09:00:00' }],
      ['with a name', { ...page, name: 'Own name' }],
      ['with a description', { ...page, description: 'Own description' }],
    ] as const) {
      expect(await media(row), why).toEqual(check('media_page_shape'));
    }
  });

  it('refuses a second page with the same number', async () => {
    const doc = await newDocument();
    expect(await media({ document_id: doc.id, page_number: 1, is_page: true })).toEqual({
      code: PG.unique,
      constraint: 'media_document_page_key',
    });
  });

  it("refuses a page of another organisation's document, which it cannot see either", async () => {
    const doc = await newDocument(orgA);
    expect(await media({ document_id: doc.id, page_number: 3, is_page: true }, orgB)).toEqual({
      code: PG.foreignKey,
      constraint: 'media_document_fk',
    });
  });
});

describe('a page is never a playlist item', () => {
  it('refuses a page as an item under the name an unknown media id gets', async () => {
    const doc = await newDocument();
    const unknown = await item({ media_id: randomUUID() });
    expect(unknown).toEqual({
      code: PG.foreignKey,
      constraint: 'playlist_item_media_id_org_id_fkey',
    });
    expect(await item({ media_id: doc.pages[0] })).toEqual(unknown);
  });

  it('refuses an item that says it names a page', async () => {
    const doc = await newDocument();
    expect(await item({ media_id: doc.pages[0], media_is_page: true })).toEqual(
      check('playlist_item_not_a_page'),
    );
  });

  it('still takes an image item and an app item, which the key does not check', async () => {
    const [image] = (await asAdministrator(
      "SELECT id FROM media WHERE org_id = $1 AND kind = 'image' AND document_id IS NULL LIMIT 1",
      [A.org],
    )) as { id: string }[];
    expect(await item({ media_id: image?.id })).toBeNull();
    expect(await item({ app_id: A7.clock })).toBeNull();
  });

  it('refuses page exceptions that are not a short array, and any on an app item', async () => {
    const doc = await newDocument();
    const tooMany = Array.from({ length: MAX_PAGES + 1 }, (_, i) => ({
      page: i + 1,
      durationMs: 0,
    }));
    for (const [why, exceptions] of [
      ['JSON null', null],
      ['an object', { page: 1, durationMs: 0 }],
      ['a number', 3],
      ['too many entries', tooMany],
      // Random, so that no compression could bring it under the cap.
      ['too large', [{ page: 1, durationMs: 0, padding: randomBytes(30_000).toString('base64') }]],
    ] as const) {
      expect(
        await item({ media_id: doc.id, page_exceptions: JSON.stringify(exceptions) }),
        why,
      ).toEqual(check('playlist_item_page_exceptions_shape'));
    }
    expect(await item({ app_id: A7.clock, page_exceptions: '[]' })).toEqual(
      check('playlist_item_page_exceptions_shape'),
    );
  });
});

describe('the same rules on an update', () => {
  const update = (sql: string, values: unknown[]) =>
    pgViolation(withOrg(clients().pool, orgA, (tx) => tx.query(sql, values)));

  it('refuses to turn an image that a playlist uses into a page, under the key an item is refused by', async () => {
    const doc = await newDocument();
    const image = randomUUID();
    await withOrg(clients().pool, orgA, (tx) => insertMedia(tx, orgA, { id: image }));
    expect(await item({ media_id: image })).toBeNull();
    expect(
      await update(
        'UPDATE media SET document_id = $2, page_number = 9, is_page = true WHERE id = $1',
        [image, doc.id],
      ),
    ).toEqual({ code: PG.foreignKey, constraint: 'playlist_item_media_id_org_id_fkey' });
  });

  it('refuses a ready document losing its page count, and a page that fails or moves into a folder', async () => {
    const doc = await newDocument();
    expect(await update('UPDATE media SET page_count = NULL WHERE id = $1', [doc.id])).toEqual(
      check('media_document_pages'),
    );
    expect(
      await update(
        "UPDATE media SET status = 'failed', error_code = 'inspection_failed' WHERE id = $1",
        [doc.pages[0]],
      ),
    ).toEqual(check('media_page_shape'));
    expect(
      await update('UPDATE media SET folder_id = $2 WHERE id = $1', [doc.pages[0], A5.folder]),
    ).toEqual(check('media_page_shape'));
  });
});

// What only the API keeps out (the header of 0022 and step 4). Pinned, so that a later migration
// that closes either changes this test on purpose, and one that loosens more is seen.
describe('accepted by the database, kept out by the API', () => {
  it('a page whose document_id names a page, not a document', async () => {
    const doc = await newDocument();
    expect(await media({ document_id: doc.pages[0], page_number: 1, is_page: true })).toBeNull();
  });

  it('a tag on a page', async () => {
    const doc = await newDocument();
    expect(
      await pgViolation(
        withOrg(clients().pool, orgA, (tx) =>
          tx.query('INSERT INTO media_tag (media_id, tag_id, org_id) VALUES ($1, $2, $3)', [
            doc.pages[0],
            A5.mediaTag,
            orgA,
          ]),
        ),
      ),
    ).toBeNull();
  });
});

describe('deleting a document', () => {
  it('removes its pages with its row', async () => {
    const doc = await newDocument();
    await withOrg(clients().pool, orgA, (tx) =>
      tx.query('DELETE FROM media WHERE id = $1 AND org_id = app_org_id()', [doc.id]),
    );
    expect(
      await asAdministrator('SELECT id FROM media WHERE id = ANY($1)', [[doc.id, ...doc.pages]]),
    ).toEqual([]);
  });

  it('is refused while a publication holds one of its pages, and keeps every row', async () => {
    const doc = await newDocument();
    // An asset is added only with its publication (0004's guard), so both go in one transaction.
    const publicationId = randomUUID();
    // 0004's manifest, with the page as its one asset: the guard checks the asset against it.
    const manifest = JSON.parse(manifestOf(publicationId, A.published)) as {
      assets: Record<string, unknown>[];
    };
    manifest.assets = manifest.assets.map((asset) => ({
      ...asset,
      assetId: doc.pages[1],
      mediaType: 'image/jpeg',
    }));
    await withOrg(clients().pool, orgA, async (tx) => {
      await tx.query(
        `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          publicationId,
          orgA,
          A.published,
          A.playlist1,
          manifest,
          'level-0022-publish-page',
          A.owner,
        ],
      );
      await tx.query(
        'INSERT INTO publication_asset (publication_id, position, org_id, media_id) VALUES ($1, 0, $2, $3)',
        [publicationId, orgA, doc.pages[1]],
      );
    });
    expect(
      await pgViolation(
        withOrg(clients().pool, orgA, (tx) =>
          tx.query('DELETE FROM media WHERE id = $1 AND org_id = app_org_id()', [doc.id]),
        ),
      ),
    ).toEqual({ code: PG.foreignKey, constraint: 'publication_asset_media_id_org_id_fkey' });
    expect(
      await asAdministrator('SELECT count(*)::int AS n FROM media WHERE id = ANY($1)', [
        [doc.id, ...doc.pages],
      ]),
    ).toEqual([{ n: 3 }]);
  });
});
