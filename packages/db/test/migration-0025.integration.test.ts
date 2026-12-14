/**
 * Migration 0025: a web page's fallback image is a published file (CMS-18; step 6 of
 * docs/portal-v2/stage-c-web-pages.md, section 9.6). It replaces public.publication_asset_guard()
 * so that, at the position of a manifest item whose kind is 'web', the guard also takes that
 * item's fallback.assetId, and changes nothing else.
 *
 * Builds a database at the level before 0025 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), shows that the level before refuses a web item's fallback row, applies
 * 0025 with the real runner, and checks that no publication or asset row changed, that the
 * function keeps its owner, settings and grants, and, as the runtime role, every row the new guard
 * takes and every row it still refuses.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { A, B, LONG_AGO } from './levels/seed-0004.ts';
import { WEB_PAGE } from './levels/seed-0024.ts';
import { PG, appPool, pgViolation, testOrgId } from './support.ts';

const TARGET = '0025_publication_asset_web_fallback.sql';
const FUNCTION = 'public.publication_asset_guard()';

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let rowsBefore: Record<string, unknown[]>;
let functionBefore: FunctionFacts;
let fallbackBefore: Awaited<ReturnType<typeof pgViolation>>;
/** A second ready image of 0004's first organisation, planted by this test. */
let other: string;

const orgA = testOrgId(A.org);
const SHA = 'cd'.repeat(32);
const refused = { code: PG.restrict, constraint: null };

function clients(): { level: LevelDatabase; admin: pg.Client; pool: Pool } {
  if (level === undefined || admin === undefined || pool === undefined) {
    throw new Error('beforeAll did not finish');
  }
  return { level, admin, pool };
}

async function rows(client: pg.Client): Promise<Record<string, unknown[]>> {
  return {
    publication: (await client.query('SELECT * FROM publication ORDER BY id')).rows,
    publication_asset: (
      await client.query('SELECT * FROM publication_asset ORDER BY publication_id, position')
    ).rows,
  };
}

interface FunctionFacts {
  readonly owner: string;
  readonly definer: boolean;
  readonly config: string[] | null;
  readonly acl: string[] | null;
  readonly triggers: string[];
}

async function functionFacts(client: pg.Client): Promise<FunctionFacts> {
  const result = await client.query<FunctionFacts>(
    `SELECT pg_get_userbyid(p.proowner)::text AS owner, p.prosecdef AS definer,
            p.proconfig AS config, p.proacl::text[] AS acl,
            ARRAY(SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t
                  WHERE t.tgfoid = p.oid AND NOT t.tgisinternal ORDER BY t.tgname) AS triggers
     FROM pg_proc p WHERE p.oid = $1::regprocedure`,
    [FUNCTION],
  );
  const facts = result.rows[0];
  if (facts === undefined) throw new Error(`${FUNCTION} is missing`);
  return facts;
}

const image = (assetId: string) => ({
  assetId,
  mediaType: 'image/png',
  kind: 'image',
  bytes: 10,
  sha256: SHA,
  durationMs: 5000,
  fit: 'contain',
  width: 4,
  height: 4,
  availableFrom: null,
  availableUntil: null,
});

const fallbackOf = (assetId: string) => ({
  assetId,
  mediaType: 'image/png',
  bytes: 10,
  sha256: SHA,
  fit: 'contain',
  width: 4,
  height: 4,
});

const web = (fallback: string | null) => ({
  kind: 'web',
  appId: WEB_PAGE.app,
  url: 'https://dashboard.example.com/level-0024',
  pageWidthPx: 1920,
  durationMs: 60000,
  fallback: fallback === null ? null : fallbackOf(fallback),
  availableFrom: null,
  availableUntil: null,
});

/** A version 6 manifest of 0004's published display with `assets`, as the API writes one. */
function manifest(id: string, assets: readonly unknown[]): string {
  return JSON.stringify({
    schemaVersion: 6,
    publicationId: id,
    displayId: A.published,
    createdAt: LONG_AGO,
    canvas: { width: 640, height: 360 },
    contentRect: null,
    muted: true,
    timeZone: 'Australia/Melbourne',
    transition: 'cut',
    shuffle: false,
    rotation: 0,
    workingHours: null,
    assets,
  });
}

/**
 * A publication holding `assets` and, in the same transaction as the runtime role, the asset rows
 * `rows` ([position, media id]); null when stored, else the violation. Returns the id as well.
 */
async function publish(
  app: Pool,
  assets: readonly unknown[],
  /** [position, media id, the row's org_id when not A's]. */
  assetRows: readonly (readonly [number, string, string?])[],
): Promise<{ id: string; violation: Awaited<ReturnType<typeof pgViolation>> }> {
  const id = randomUUID();
  const violation = await pgViolation(
    withOrg(app, orgA, async (tx) => {
      await tx.query(
        `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          orgA,
          A.published,
          WEB_PAGE.playlist,
          manifest(id, assets),
          `level-0025-${id}`,
          A.owner,
        ],
      );
      for (const [position, mediaId, rowOrg] of assetRows) {
        await tx.query(
          'INSERT INTO publication_asset (publication_id, position, org_id, media_id) VALUES ($1, $2, $3, $4)',
          [id, position, rowOrg ?? orgA, mediaId],
        );
      }
    }),
  );
  return { id, violation };
}

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });
  admin = await level.administrator();
  pool = appPool('publishes web items as the runtime role around 0025', 2, level.appUrl);

  other = randomUUID();
  await withOrg(pool, orgA, (tx) =>
    tx.query(
      `INSERT INTO media (id, org_id, kind, status, mime_type, bytes, sha256, width, height, storage_key, original_name, created_by)
       VALUES ($1, $2, 'image', 'ready', 'image/png', 10, $3, 4, 4, $4, 'level-0025.png', $5)`,
      [other, orgA, SHA, `${A.org}/${randomUUID()}`, A.owner],
    ),
  );

  // Refused and rolled back, so nothing of it is left to compare.
  fallbackBefore = (await publish(pool, [web(A.media)], [[0, A.media]])).violation;
  rowsBefore = await rows(admin);
  functionBefore = await functionFacts(admin);
  upgrade = await level.upgrade();
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

describe('migration 0025 on a database that already holds publications', () => {
  it('is applied on top of the level before it, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    const again = await clients().level.upgrade();
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toContain(TARGET);
  });

  it('was needed: the level before refused the asset row of a web item’s fallback image', () => {
    expect(fallbackBefore).toEqual(refused);
  });

  it('changes no publication and no asset row', async () => {
    expect(rowsBefore.publication?.length).toBeGreaterThanOrEqual(3);
    expect(rowsBefore.publication_asset?.length).toBeGreaterThanOrEqual(3);
    expect(await rows(clients().admin)).toEqual(rowsBefore);
  });

  it('keeps the function’s owner, settings, grants and trigger', async () => {
    const after = await functionFacts(clients().admin);
    expect(after).toEqual(functionBefore);
    expect(after.definer).toBe(false);
    expect(after.config).toEqual(['search_path=pg_catalog, pg_temp']);
    // No grant to PUBLIC (an entry that starts with '=').
    expect((after.acl ?? []).some((entry) => entry.startsWith('='))).toBe(false);
    expect(after.triggers).toHaveLength(1);
    expect(after.triggers[0]).toContain('BEFORE INSERT ON public.publication_asset');
  });
});

describe('the guard after 0025, as the runtime role', () => {
  it('[B25] takes a web item’s fallback image at the item’s position', async () => {
    const { id, violation } = await publish(
      clients().pool,
      [image(A.media), web(other)],
      [
        [0, A.media],
        [1, other],
      ],
    );
    expect(violation).toBeNull();
    const stored = await clients().admin.query(
      'SELECT position, media_id FROM publication_asset WHERE publication_id = $1 ORDER BY position',
      [id],
    );
    expect(stored.rows).toEqual([
      { position: 0, media_id: A.media },
      { position: 1, media_id: other },
    ]);
  });

  it('[B25] refuses any other media id at a web item’s position', async () => {
    expect((await publish(clients().pool, [web(other)], [[0, A.media]])).violation).toEqual(
      refused,
    );
  });

  it('[B25] refuses a row for a web item whose fallback is null', async () => {
    expect((await publish(clients().pool, [web(null)], [[0, A.media]])).violation).toEqual(refused);
    // The publication itself, with no row, is stored as before.
    expect((await publish(clients().pool, [web(null)], [])).violation).toBeNull();
  });

  it('[B25] refuses a fallback id at the position of an item that is not a web item', async () => {
    // An image item that carries a fallback object: its own assetId is the only file it names.
    const imageWithFallback = { ...image(A.media), fallback: fallbackOf(other) };
    expect((await publish(clients().pool, [imageWithFallback], [[0, other]])).violation).toEqual(
      refused,
    );
    // An app item has no file at all, a fallback object or not.
    const appItem = {
      kind: 'app',
      appId: WEB_PAGE.app,
      durationMs: 5000,
      content: { type: 'clock', settings: {} },
      fallback: fallbackOf(other),
    };
    expect((await publish(clients().pool, [appItem], [[0, other]])).violation).toEqual(refused);
    // A kind spelled otherwise is not 'web'.
    expect(
      (await publish(clients().pool, [{ ...web(other), kind: 'Web' }], [[0, other]])).violation,
    ).toEqual(refused);
  });

  it('still takes an image item’s own asset and refuses another id there', async () => {
    expect((await publish(clients().pool, [image(A.media)], [[0, A.media]])).violation).toBeNull();
    expect((await publish(clients().pool, [image(A.media)], [[0, other]])).violation).toEqual(
      refused,
    );
  });

  it('still refuses a row at a position the manifest does not have', async () => {
    expect((await publish(clients().pool, [web(other)], [[1, other]])).violation).toEqual(refused);
  });

  it('still refuses a fallback row added after its publication’s transaction', async () => {
    const { id, violation } = await publish(clients().pool, [web(other)], []);
    expect(violation).toBeNull();
    expect(
      await pgViolation(
        withOrg(clients().pool, orgA, (tx) =>
          tx.query(
            'INSERT INTO publication_asset (publication_id, position, org_id, media_id) VALUES ($1, 0, $2, $3)',
            [id, orgA, other],
          ),
        ),
      ),
    ).toEqual(refused);
  });

  it('still refuses another organisation’s image as a web item’s fallback, and a row in its name', async () => {
    // An image of 0004's second organisation, planted as the administrator.
    const theirs = randomUUID();
    await clients().admin.query(
      `INSERT INTO media (id, org_id, kind, status, mime_type, bytes, sha256, width, height, storage_key, original_name, created_by)
       VALUES ($1, $2, 'image', 'ready', 'image/png', 10, $3, 4, 4, $4, 'level-0025-b.png', $5)`,
      [theirs, B.org, SHA, `${B.org}/${randomUUID()}`, B.owner],
    );
    // In the publication's own transaction: B's image as A's row, refused by the table's key.
    expect((await publish(clients().pool, [web(theirs)], [[0, theirs]])).violation).toEqual({
      code: PG.foreignKey,
      constraint: 'publication_asset_media_id_org_id_fkey',
    });
    // A row in B's name for A's publication, in the same transaction: refused (row-level
    // security, or the guard, which finds no publication of B).
    const inB = (await publish(clients().pool, [web(theirs)], [[0, theirs, B.org]])).violation;
    expect(inB).not.toBeNull();
    expect([PG.rlsViolation, PG.restrict, PG.foreignKey]).toContain(inB?.code);
    // And a later transaction under B's organisation finds nothing to add to.
    const { id, violation } = await publish(clients().pool, [web(other)], []);
    expect(violation).toBeNull();
    const later = await pgViolation(
      withOrg(clients().pool, testOrgId(B.org), (tx) =>
        tx.query(
          'INSERT INTO publication_asset (publication_id, position, org_id, media_id) VALUES ($1, 0, $2, $3)',
          [id, B.org, theirs],
        ),
      ),
    );
    expect(later).not.toBeNull();
  });
});
