/**
 * A manifest over the database's cap (CMS-142, docs/portal-v2/directory-app-plan.md Q11 a):
 * `publication_manifest_shape` refuses a stored manifest over `pg_column_size(manifest) <=
 * 1048576` (migration 0024). Publish and push measure the built manifest before the insert and
 * refuse it as any other publish refusal: 422 `publication_rejected` (a push: `rejected`) with
 * the code `manifest_too_large`, no publication, and the failed `publication.create` row. The
 * push plan measures it the same way and shows such a screen `blocked` with that issue.
 *
 * Over the cap today: 500 copies of one web page with a 2,037-character address, each item a
 * full copy of the page (about 2.2 KB in jsonb), so about 1.1 MB.
 */
import { randomUUID } from 'node:crypto';
import { PushPlanResponseSchema, PushResponseSchema } from '@tinnox/contracts';
import { withOrg } from '@tinnox/db/testing';
import { MAX_MANIFEST_BYTES } from '@tinnox/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appItem,
  assignPlaylist,
  auditEvents,
  createDisplay,
  createOrg,
  createPlaylist,
  createWebPage,
  desiredPublicationId,
  expectError,
  push,
  signIn,
  startTestApp,
  switchWebPages,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const ORIGIN = 'https://dashboards.customer-site.com/';
/**
 * Path length of the boundary case's base address: 499 copies and one last item whose address is
 * anything from ORIGIN to 2,048 characters bracket the cap (about 1.8 KB below to 0.3 KB above).
 */
const BASE_PATH_LENGTH = 1866;

const TOO_LARGE = {
  path: 'playlist',
  code: 'manifest_too_large',
  message: expect.stringMatching(
    /^The playlist is too large to send to a screen: it makes a screen document of 1\d{3} KB, and the most is 1024 KB\./,
  ) as unknown,
};

describe('a manifest over the database cap (CMS-142)', () => {
  let t: TestApp;
  let org: TestOrg;
  let alice: Operator;
  let playlistId: string;

  beforeAll(async () => {
    t = await startTestApp({ WEB_PAGES_ENABLED: 'true', LIMIT_MAX_PLAYLIST_ITEMS: '500' });
    org = await createOrg('Manifest size');
    await switchWebPages(org, true);
    alice = await signIn(t, org);
    const page = await createWebPage(alice, {
      url: `https://dashboards.customer-site.com/${'a'.repeat(2000)}`,
    });
    playlistId = await createPlaylist(
      alice,
      'Too large to send',
      Array.from({ length: 500 }, () => appItem(page.id, 10)),
    );
  });
  afterAll(async () => {
    await t.close();
  });

  const publications = (displayId: string) =>
    withOrg(t.pool, org.orgId, async (tx) => {
      const { rows } = await tx.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM publication WHERE org_id = app_org_id() AND display_id = $1',
        [displayId],
      );
      return rows[0]?.n;
    });

  const failures = async (displayId: string) =>
    (await auditEvents(alice, '&category=publication'))
      .filter(
        (e) =>
          e.action === 'publication.create' &&
          e.result === 'failure' &&
          e.detail?.['displayId'] === displayId,
      )
      .map((e) => ({ objectType: e.objectType, objectId: e.objectId, detail: e.detail }));

  it('publish answers 422 publication_rejected with manifest_too_large, stores nothing and writes the failed audit row', async () => {
    const display = await createDisplay(alice, org, 'Publish screen');
    const response = await alice.fetch(`/api/playlists/${playlistId}/publish`, {
      method: 'POST',
      headers: { 'idempotency-key': randomUUID() },
      json: { displayId: display.id },
    });
    const error = await expectError(response, 'publication_rejected');
    expect(error.details).toEqual([TOO_LARGE]);

    expect(await publications(display.id)).toBe(0);
    expect(await desiredPublicationId(alice, display.id)).toBeNull();
    expect(await failures(display.id)).toEqual([
      {
        objectType: 'playlist',
        objectId: playlistId,
        detail: { displayId: display.id, reasons: ['manifest_too_large'], via: 'publish' },
      },
    ]);
  });

  it('push answers rejected with manifest_too_large, stores nothing and writes the failed audit row', async () => {
    const display = await createDisplay(alice, org, 'Push screen');
    await assignPlaylist(alice, display.id, playlistId);
    const response = await push(alice, [display.id]);
    expect(response.status).toBe(200);
    expect(PushResponseSchema.parse(await response.json()).results).toEqual([
      { displayId: display.id, outcome: 'rejected', publicationId: null, issues: [TOO_LARGE] },
    ]);

    expect(await publications(display.id)).toBe(0);
    expect(await desiredPublicationId(alice, display.id)).toBeNull();
    expect(await failures(display.id)).toEqual([
      {
        objectType: 'playlist',
        objectId: playlistId,
        detail: { displayId: display.id, reasons: ['manifest_too_large'], via: 'push' },
      },
    ]);
  });

  it('MAX_MANIFEST_BYTES is the cap of publication_manifest_shape as the database holds it', async () => {
    const definition = await withOrg(t.pool, org.orgId, async (tx) => {
      const { rows } = await tx.query<{ def: string }>(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conname = 'publication_manifest_shape' AND conrelid = 'public.publication'::regclass`,
      );
      return rows[0]?.def ?? '';
    });
    expect(/pg_column_size\(manifest\) <= (\d+)/.exec(definition)?.[1]).toBe(
      String(MAX_MANIFEST_BYTES),
    );
  });

  it('stores a manifest at the cap, measured as the check measures it, and refuses the next byte', async () => {
    const page = await createWebPage(alice, { url: `${ORIGIN}${'b'.repeat(BASE_PATH_LENGTH)}` });
    const withLast = async (extra: number) => {
      const last = await createWebPage(alice, { url: `${ORIGIN}${'a'.repeat(extra)}` });
      const playlist = await createPlaylist(alice, `Last address +${extra}`, [
        ...Array.from({ length: 499 }, () => appItem(page.id, 10)),
        appItem(last.id, 10),
      ]);
      const display = await createDisplay(alice, org, `Screen +${extra}`);
      const response = await alice.fetch(`/api/playlists/${playlist}/publish`, {
        method: 'POST',
        headers: { 'idempotency-key': randomUUID() },
        json: { displayId: display.id },
      });
      return { response, display };
    };

    // A base under the cap, published: its last item's address is the origin alone.
    const first = await withLast(0);
    expect(first.response.status).toBe(201);
    const { manifest } = (await first.response.json()) as { manifest: unknown };

    // The longest address for the last item that keeps the manifest at or under the cap, as the
    // database measures the same document with only that address longer. Every other value
    // that differs between publications (ids, the time) has a fixed length.
    const fit = await withOrg(t.pool, org.orgId, async (tx) => {
      const { rows } = await tx.query<{ extra: number; bytes: number }>(
        `SELECT k AS extra,
                pg_column_size(jsonb_set($1::jsonb, '{assets,499,url}', to_jsonb($2 || repeat('a', k)))) AS bytes
         FROM generate_series(0, $3::int) AS k ORDER BY k`,
        [JSON.stringify(manifest), ORIGIN, 2048 - ORIGIN.length],
      );
      return rows;
    });
    const under = fit.filter((row) => row.bytes <= MAX_MANIFEST_BYTES).at(-1);
    if (under === undefined || under.extra === fit.length - 1) {
      throw new Error(
        `BASE_PATH_LENGTH no longer brackets the cap: ${JSON.stringify([fit[0], fit.at(-1)])}`,
      );
    }
    // jsonb aligns its numbers, so a string one byte longer can add up to four bytes.
    expect(MAX_MANIFEST_BYTES - under.bytes).toBeLessThanOrEqual(3);

    const atCap = await withLast(under.extra);
    expect(atCap.response.status).toBe(201);
    const stored = await withOrg(t.pool, org.orgId, async (tx) => {
      // Re-read through text: the stored value may be compressed, which the check never sees.
      const { rows } = await tx.query<{ bytes: number }>(
        `SELECT pg_column_size(manifest::text::jsonb) AS bytes FROM publication
         WHERE org_id = app_org_id() AND display_id = $1`,
        [atCap.display.id],
      );
      return rows[0]?.bytes;
    });
    expect(stored).toBe(under.bytes);

    const over = await withLast(under.extra + 1);
    const error = await expectError(over.response, 'publication_rejected');
    expect(error.details).toEqual([TOO_LARGE]);
    expect(await publications(over.display.id)).toBe(0);
  });

  it('the push plan shows an oversized screen blocked with the refusal a push gives, and a normal one as before', async () => {
    // An organisation of its own, so the plan holds only these screens.
    const own = await createOrg('Manifest size plan');
    await switchWebPages(own, true);
    const bob = await signIn(t, own);
    const large = await createWebPage(bob, { url: `${ORIGIN}${'a'.repeat(2000)}` });
    const tooLarge = await createPlaylist(
      bob,
      'Too large to send',
      Array.from({ length: 500 }, () => appItem(large.id, 10)),
    );
    const normal = await createPlaylist(bob, 'Small enough', [appItem(large.id, 10)]);

    const fresh = await createDisplay(bob, own, 'Never pushed, normal');
    await assignPlaylist(bob, fresh.id, normal);
    const never = await createDisplay(bob, own, 'Never pushed, too large');
    await assignPlaylist(bob, never.id, tooLarge);
    // Pushed while it was small, then given the large playlist: it had changes waiting.
    const grown = await createDisplay(bob, own, 'Pushed, then too large');
    await assignPlaylist(bob, grown.id, normal);
    expect((await push(bob, [grown.id])).status).toBe(200);
    await assignPlaylist(bob, grown.id, tooLarge);

    const planResponse = await bob.fetch('/api/push');
    expect(planResponse.status).toBe(200);
    const plan = PushPlanResponseSchema.parse(await planResponse.json());
    const row = (displayId: string) => {
      const found = plan.items.find((item) => item.display.id === displayId);
      if (found === undefined) throw new Error('the display is not in the push plan');
      return { state: found.state, issues: found.issues };
    };
    expect(row(fresh.id)).toEqual({ state: 'never_pushed', issues: [] });
    expect(row(never.id)).toEqual({ state: 'blocked', issues: [TOO_LARGE] });
    expect(row(grown.id)).toEqual({ state: 'blocked', issues: [TOO_LARGE] });
    expect(plan.pendingCount).toBe(1);

    // The same path and sentence, size included, as the push it predicts.
    const pushed = PushResponseSchema.parse(
      await (await push(bob, [never.id, grown.id])).json(),
    ).results;
    expect(pushed).toEqual([
      {
        displayId: never.id,
        outcome: 'rejected',
        publicationId: null,
        issues: row(never.id).issues,
      },
      {
        displayId: grown.id,
        outcome: 'rejected',
        publicationId: null,
        issues: row(grown.id).issues,
      },
    ]);
  });
});
