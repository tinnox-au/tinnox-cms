/**
 * A manifest over the database's cap (CMS-142, docs/portal-v2/directory-app-plan.md Q11 a):
 * `publication_manifest_shape` refuses a stored manifest over `pg_column_size(manifest) <=
 * 1048576` (migration 0024). Publish and push measure the built manifest before the insert and
 * refuse it as any other publish refusal: 422 `publication_rejected` (a push: `rejected`) with
 * the code `manifest_too_large`, no publication, and the failed `publication.create` row.
 *
 * Over the cap today: 500 copies of one web page with a 2,037-character address, each item a
 * full copy of the page (about 2.2 KB in jsonb), so about 1.1 MB.
 */
import { randomUUID } from 'node:crypto';
import { PushResponseSchema } from '@tinnox/contracts';
import { withOrg } from '@tinnox/db/testing';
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
});
