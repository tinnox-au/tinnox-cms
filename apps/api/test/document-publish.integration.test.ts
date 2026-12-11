/**
 * Publishing documents and reporting their plays (CMS-17 step 5,
 * docs/portal-v2/stage-c-documents.md sections 6 and 6.1): a playlist stores a document item;
 * publishing expands it into one image asset per page it plays; the route's item limit counts
 * pages over a whole schedule or layout; a document and shuffle never meet; a document's window
 * is its pages'; and the playback summary adds a document's pages together under the document.
 */
import { randomUUID } from 'node:crypto';
import {
  ManifestSchema,
  PLAYBACK_DETAIL_CSV_COLUMNS,
  PLAYBACK_SUMMARY_CSV_COLUMNS,
  PlaybackReportResponseSchema,
  PlaylistDtoSchema,
  PlaylistListResponseSchema,
  PushPlanResponseSchema,
  PushResponseSchema,
  ROUTES,
  type Manifest,
  type PlaylistDocumentItemInput,
  type PlaylistItemInput,
} from '@tinnox/contracts';
import { withOrg } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asMigratorIn,
  assignLayout,
  assignPlaylist,
  assignSchedule,
  auditEvents,
  createDisplay,
  createLayout,
  createOrg,
  createPlaylist,
  createSchedule,
  expectError,
  layoutZones,
  pairPlayer,
  push,
  readyDocument,
  readyImage,
  replaceDocument,
  scheduleEvent,
  signIn,
  startTestApp,
  versionOf,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const docItem = (
  documentId: string,
  pageExceptions: PlaylistDocumentItemInput['pageExceptions'] = [],
  pageDurationMs = 10_000,
): PlaylistDocumentItemInput => ({ documentId, pageDurationMs, fit: 'contain', pageExceptions });
const imageItem = (mediaId: string, durationMs = 5000): PlaylistItemInput => ({
  mediaId,
  durationMs,
  fit: null,
});

/** `POST /api/playlists/:id/publish` to one display, with a fresh key. */
function publish(operator: Operator, playlistId: string, displayId: string): Promise<Response> {
  return operator.fetch(`/api/playlists/${playlistId}/publish`, {
    method: 'POST',
    json: { displayId },
    headers: { 'idempotency-key': randomUUID() },
  });
}

/** The `media` assets of a manifest: id, time, fit and window. */
function assetsOf(manifest: Manifest) {
  return manifest.assets.map((asset) =>
    'assetId' in asset
      ? {
          assetId: asset.assetId,
          durationMs: asset.durationMs,
          fit: asset.fit,
          mediaType: asset.mediaType,
          ...('availableFrom' in asset
            ? { availableFrom: asset.availableFrom, availableUntil: asset.availableUntil }
            : {}),
        }
      : { app: true },
  );
}

describe('publishing documents (CMS-17 step 5)', () => {
  let t: TestApp;
  let org: TestOrg;
  let operator: Operator;

  beforeAll(async () => {
    t = await startTestApp({ MEDIA_DOCUMENTS_ENABLED: 'true' });
    org = await createOrg('Document publishing');
    operator = await signIn(t, org);
  });
  afterAll(async () => {
    await t.close();
  });

  it('stores a document item, reads it back, lists the playlist with it and copies it', async () => {
    const doc = await readyDocument(t, operator, org, 3);
    const image = await readyImage(t, operator);
    const exceptions = [
      { page: 2, durationMs: 0 },
      { page: 3, durationMs: 4000 },
    ];
    const id = await createPlaylist(operator, 'Brochure loop', [
      imageItem(image.id),
      docItem(doc.id, exceptions, 8000),
    ]);
    const dto = PlaylistDtoSchema.parse(
      await (await operator.fetch(`/api/playlists/${id}`)).json(),
    );
    expect(dto.items[1]).toMatchObject({
      position: 1,
      documentId: doc.id,
      pageDurationMs: 8000,
      fit: 'contain',
      pageExceptions: exceptions,
      media: { id: doc.id, kind: 'document', pageCount: 3 },
    });
    const row = await withOrg(t.pool, org.orgId, async (tx) =>
      tx.query<{ duration_ms: number; fit: string; page_exceptions: unknown }>(
        'SELECT duration_ms, fit, page_exceptions FROM playlist_item WHERE playlist_id = $1 AND position = 1',
        [id],
      ),
    );
    expect(row.rows).toEqual([{ duration_ms: 8000, fit: 'contain', page_exceptions: exceptions }]);

    const listed = PlaylistListResponseSchema.parse(
      await (await operator.fetch('/api/playlists')).json(),
    ).items.find((p) => p.id === id);
    // The image's 5 s, then page 1 at 8 s and page 3 at 4 s; page 2 is skipped.
    expect(listed).toMatchObject({
      itemCount: 2,
      totalDurationMs: 17_000,
      kinds: ['image', 'document'],
    });

    const copied = await operator.fetch(`/api/playlists/${id}/duplicate`, { method: 'POST' });
    expect(copied.status).toBe(201);
    const copy = PlaylistDtoSchema.parse(await copied.json());
    expect(copy.items[1]).toMatchObject({ documentId: doc.id, pageExceptions: exceptions });
  });

  it('expands a document into one image asset per page it plays, in page order, in one audited publication', async () => {
    const doc = await readyDocument(t, operator, org, 4);
    const image = await readyImage(t, operator);
    const display = await createDisplay(operator, org, 'Brochure screen');
    const id = await createPlaylist(operator, 'Expanded', [
      imageItem(image.id),
      docItem(
        doc.id,
        [
          { page: 2, durationMs: 0 },
          { page: 4, durationMs: 3000 },
        ],
        6000,
      ),
    ]);
    const response = await publish(operator, id, display.id);
    expect(response.status, await response.clone().text()).toBe(201);
    const body = (await response.json()) as { publicationId: string; manifest: unknown };
    const manifest = ManifestSchema.parse(body.manifest);
    // A manifest the current players read: version 1, images only.
    expect(manifest.schemaVersion).toBe(1);
    expect(assetsOf(manifest)).toEqual([
      { assetId: image.id, durationMs: 5000, fit: 'contain', mediaType: 'image/png' },
      { assetId: doc.pageIds[0], durationMs: 6000, fit: 'contain', mediaType: 'image/jpeg' },
      { assetId: doc.pageIds[2], durationMs: 6000, fit: 'contain', mediaType: 'image/jpeg' },
      { assetId: doc.pageIds[3], durationMs: 3000, fit: 'contain', mediaType: 'image/jpeg' },
    ]);
    // Each page asset is its page row's bytes and hash.
    const pages = await withOrg(t.pool, org.orgId, async (tx) =>
      tx.query<{ id: string; bytes: string; sha256: string }>(
        'SELECT id, bytes, sha256 FROM media WHERE document_id = $1 ORDER BY page_number',
        [doc.id],
      ),
    );
    const byId = new Map(pages.rows.map((p) => [p.id, p]));
    for (const asset of manifest.assets.slice(1)) {
      if (!('assetId' in asset)) throw new Error('a page is a media asset');
      expect({ bytes: asset.bytes, sha256: asset.sha256 }).toEqual({
        bytes: Number(byId.get(asset.assetId)?.bytes),
        sha256: byId.get(asset.assetId)?.sha256,
      });
    }
    const held = await withOrg(t.pool, org.orgId, async (tx) =>
      tx.query<{ media_id: string }>(
        'SELECT media_id FROM publication_asset WHERE publication_id = $1 ORDER BY position',
        [body.publicationId],
      ),
    );
    expect(held.rows.map((r) => r.media_id)).toEqual([
      image.id,
      doc.pageIds[0],
      doc.pageIds[2],
      doc.pageIds[3],
    ]);
    const audit = (await auditEvents(operator, '&category=publication')).find(
      (event) => event.objectId === body.publicationId,
    );
    expect(audit).toMatchObject({
      action: 'publication.create',
      result: 'success',
      detail: { displayId: display.id, playlistId: id, items: 4, route: 'browser', via: 'publish' },
    });

    // The push plan compares the expanded draft with what the screen has: nothing to push.
    const plan = PushPlanResponseSchema.parse(await (await operator.fetch('/api/push')).json());
    expect(plan.items.find((row) => row.display.id === display.id)?.state).toBe('up_to_date');
    // Usage and delete see the published pages (step 4).
    const usage = (await (await operator.fetch(`/api/media/${doc.id}/usage`)).json()) as {
      displays: { id: string }[];
    };
    expect(usage.displays.map((d) => d.id)).toEqual([display.id]);
  });

  it("gives every page its document's availability window", async () => {
    const doc = await readyDocument(t, operator, org, 2);
    const patched = await operator.fetch(`/api/media/${doc.id}`, {
      method: 'PATCH',
      json: { availableFrom: '2027-01-04T09:00', availableUntil: '2027-02-01T17:30' },
    });
    expect(patched.status).toBe(200);
    const display = await createDisplay(operator, org, 'Windowed screen');
    const id = await createPlaylist(operator, 'Windowed', [docItem(doc.id)]);
    const response = await publish(operator, id, display.id);
    expect(response.status).toBe(201);
    const manifest = ManifestSchema.parse(
      ((await response.json()) as { manifest: unknown }).manifest,
    );
    expect(manifest.schemaVersion).toBe(2);
    expect(assetsOf(manifest)).toEqual(
      doc.pageIds.map((assetId) => ({
        assetId,
        durationMs: 10_000,
        fit: 'contain',
        mediaType: 'image/jpeg',
        availableFrom: '2027-01-04T09:00',
        availableUntil: '2027-02-01T17:30',
      })),
    );
  });

  it('lists a playlist whose stored exceptions are not the contract shape, and refuses that item at publish', async () => {
    const doc = await readyDocument(t, operator, org, 2);
    const display = await createDisplay(operator, org, 'Malformed screen');
    const id = await createPlaylist(operator, 'Malformed', [docItem(doc.id)]);
    // Only a write outside the API can store this; the database bounds the array only (0022).
    await withOrg(t.testSql('arranges page exceptions no route writes'), org.orgId, (tx) =>
      tx.query(
        `UPDATE playlist_item SET page_exceptions = '[{"page": "two", "durationMs": 1}]'::jsonb
         WHERE playlist_id = $1`,
        [id],
      ),
    );
    const list = await operator.fetch('/api/playlists');
    expect(list.status).toBe(200);
    expect(
      PlaylistListResponseSchema.parse(await list.json()).items.find((p) => p.id === id),
    ).toMatchObject({ itemCount: 1, totalDurationMs: 0, kinds: ['document'] });
    expect((await operator.fetch(`/api/playlists/${id}`)).status).toBe(200);
    const error = await expectError(
      await publish(operator, id, display.id),
      'publication_rejected',
    );
    expect(error.details?.map((d) => d.code)).toEqual(['unsupported_media_type']);
  });

  it('refuses an item that skips every page, or names a page past the last, and stores nothing', async () => {
    const doc = await readyDocument(t, operator, org, 2);
    const id = await createPlaylist(operator, 'Skipped');
    const before = await versionOf(operator, `/api/playlists/${id}`);
    const skipped = await replaceDocument(operator, `/api/playlists/${id}`, {
      name: 'Skipped',
      items: [
        docItem(doc.id, [
          { page: 1, durationMs: 0 },
          { page: 2, durationMs: 0 },
        ]),
      ],
    });
    const error = await expectError(skipped, 'validation_failed');
    expect(error.details).toEqual([
      {
        path: 'items[0]',
        code: 'document_all_pages_skipped',
        message:
          'Item 1 skips every page of its document. Play at least one page, or remove the document.',
      },
    ]);
    const past = await replaceDocument(operator, `/api/playlists/${id}`, {
      name: 'Skipped',
      items: [docItem(doc.id, [{ page: 3, durationMs: 4000 }])],
    });
    expect((await expectError(past, 'validation_failed')).details?.[0]?.code).toBe(
      'document_page_out_of_range',
    );
    expect(await versionOf(operator, `/api/playlists/${id}`)).toBe(before);
  });

  it('refuses a document added to a shuffled playlist, and shuffle turned on for one that holds a document', async () => {
    const doc = await readyDocument(t, operator, org, 2);
    const image = await readyImage(t, operator);
    const shuffled = await createPlaylist(operator, 'Shuffled', [imageItem(image.id)]);
    const on = await replaceDocument(operator, `/api/playlists/${shuffled}`, {
      name: 'Shuffled',
      shuffle: true,
      items: [imageItem(image.id)],
    });
    expect(on.status).toBe(200);
    const added = await replaceDocument(operator, `/api/playlists/${shuffled}`, {
      name: 'Shuffled',
      items: [imageItem(image.id), docItem(doc.id)],
    });
    expect((await expectError(added, 'validation_failed')).details).toEqual([
      {
        path: 'items[1]',
        code: 'document_in_shuffled_playlist',
        message:
          'Item 2 is a document, and a document cannot be added to a playlist that plays in random order: it would scatter the pages. Turn off Shuffle first.',
      },
    ]);
    // Turning shuffle off in the same save lets the document in.
    const off = await replaceDocument(operator, `/api/playlists/${shuffled}`, {
      name: 'Shuffled',
      shuffle: false,
      items: [imageItem(image.id), docItem(doc.id)],
    });
    expect(off.status).toBe(200);

    const turnedOn = await replaceDocument(operator, `/api/playlists/${shuffled}`, {
      name: 'Shuffled',
      shuffle: true,
      items: [imageItem(image.id), docItem(doc.id)],
    });
    expect((await expectError(turnedOn, 'validation_failed')).details).toEqual([
      {
        path: 'playlist',
        code: 'document_in_shuffled_playlist',
        message:
          'A playlist that holds a document cannot be shuffled: random order would scatter its pages. Leave Shuffle off, or remove the documents.',
      },
    ]);
    const dto = PlaylistDtoSchema.parse(
      await (await operator.fetch(`/api/playlists/${shuffled}`)).json(),
    );
    expect(dto.shuffle).toBe(false);
    // A refused edit is a business-rule refusal: no audit row (AGENTS.md section 3).
    const updates = (await auditEvents(operator, '&category=playlist')).filter(
      (event) => event.objectId === shuffled && event.action === 'playlist.update',
    );
    expect(updates.map((event) => event.detail)).toEqual([
      { itemCount: 2, shuffle: false },
      { itemCount: 1, shuffle: true },
      { itemCount: 1 },
    ]);
  });

  it('refuses a stored shuffled playlist that holds a document at publish, with an audited failure', async () => {
    const doc = await readyDocument(t, operator, org, 2);
    const display = await createDisplay(operator, org, 'Shuffled screen');
    const id = await createPlaylist(operator, 'Stored shuffled', [docItem(doc.id)]);
    // No route stores this; the publish rule refuses it all the same.
    await withOrg(
      t.testSql('arranges a shuffled playlist that holds a document'),
      org.orgId,
      (tx) => tx.query('UPDATE playlist SET shuffle = true WHERE id = $1', [id]),
    );
    const response = await publish(operator, id, display.id);
    const error = await expectError(response, 'publication_rejected');
    expect(error.details?.map((d) => d.code)).toEqual(['document_in_shuffled_playlist']);
    const audit = (await auditEvents(operator, '&category=publication')).find(
      (event) => event.objectId === id && event.result === 'failure',
    );
    expect(audit?.detail).toEqual({
      displayId: display.id,
      reasons: ['document_in_shuffled_playlist'],
      via: 'publish',
    });
  });

  it('refuses an image named as a document, a document named as an image, and a page id', async () => {
    const doc = await readyDocument(t, operator, org, 2);
    const image = await readyImage(t, operator);
    const id = await createPlaylist(operator, 'Mixed up');
    const response = await replaceDocument(operator, `/api/playlists/${id}`, {
      name: 'Mixed up',
      items: [docItem(image.id), imageItem(doc.id), docItem(doc.pageIds[0] ?? '')],
    });
    expect(
      (await expectError(response, 'validation_failed')).details?.map((d) => [d.path, d.code]),
    ).toEqual([
      ['items[0]', 'unsupported_media_type'],
      ['items[1]', 'unsupported_media_type'],
      ['items[2]', 'media_missing'],
    ]);
  });

  it("answers another organisation's document exactly like an id never issued", async () => {
    const other = await createOrg('Document publishing B');
    const otherOperator = await signIn(t, other);
    const theirs = await readyDocument(t, otherOperator, other, 2);
    const id = await createPlaylist(operator, 'Borrowed');
    const answer = async (documentId: string) => {
      const response = await replaceDocument(operator, `/api/playlists/${id}`, {
        name: 'Borrowed',
        items: [docItem(documentId)],
      });
      const body = (await response.json()) as { error: Record<string, unknown> };
      // Each answer has its own request id; everything else must match.
      const { requestId: _requestId, ...error } = body.error;
      return { status: response.status, error };
    };
    const foreign = await answer(theirs.id);
    const page = await answer(theirs.pageIds[0] ?? '');
    const never = await answer(randomUUID());
    expect(foreign.status).toBe(400);
    expect(foreign).toEqual(never);
    expect(page).toEqual(never);
  });
});

describe('the item limit counts pages (CMS-17 section 6)', () => {
  let t: TestApp;
  let org: TestOrg;
  let operator: Operator;

  beforeAll(async () => {
    // The browser route takes LIMIT_MAX_PLAYLIST_ITEMS entries: 5 here.
    t = await startTestApp({ MEDIA_DOCUMENTS_ENABLED: 'true', LIMIT_MAX_PLAYLIST_ITEMS: '5' });
    org = await createOrg('Document limits');
    operator = await signIn(t, org);
  });
  afterAll(async () => {
    await t.close();
  });

  it('refuses a playlist whose pages pass the limit, saying a document counts once per page', async () => {
    const doc = await readyDocument(t, operator, org, 4);
    const image = await readyImage(t, operator);
    const display = await createDisplay(operator, org, 'Limit screen');
    // Two items, six entries on the screen.
    const id = await createPlaylist(operator, 'Six pages', [
      imageItem(image.id),
      docItem(doc.id),
      imageItem(image.id),
    ]);
    const error = await expectError(
      await publish(operator, id, display.id),
      'publication_rejected',
    );
    expect(error.details).toEqual([
      {
        path: 'playlist',
        code: 'too_many_items',
        message:
          'The playlist has 6 items; The browser player supports up to 5 (a document counts once per page).',
      },
    ]);
    // Skipping a page brings it to five, which the route takes.
    const saved = await replaceDocument(operator, `/api/playlists/${id}`, {
      name: 'Six pages',
      items: [
        imageItem(image.id),
        docItem(doc.id, [{ page: 1, durationMs: 0 }]),
        imageItem(image.id),
      ],
    });
    expect(saved.status).toBe(200);
    expect((await publish(operator, id, display.id)).status).toBe(201);
  });

  it('refuses a schedule whose playlists together pass the limit once pages are counted', async () => {
    const doc = await readyDocument(t, operator, org, 3);
    const image = await readyImage(t, operator);
    const main = await createPlaylist(operator, 'Main', [docItem(doc.id)]);
    const lunch = await createPlaylist(operator, 'Lunch', [
      imageItem(image.id),
      imageItem(image.id),
    ]);
    const schedule = await createSchedule(operator, 'Day', main, [scheduleEvent(lunch)]);
    const display = await createDisplay(operator, org, 'Schedule screen');
    await assignSchedule(operator, display.id, schedule.id);
    const row = async () =>
      PushPlanResponseSchema.parse(await (await operator.fetch('/api/push')).json()).items.find(
        (item) => item.display.id === display.id,
      );
    // Three pages and two images: five.
    expect(await row()).toMatchObject({ state: 'never_pushed', issues: [] });
    const saved = await replaceDocument(operator, `/api/playlists/${lunch}`, {
      name: 'Lunch',
      items: [imageItem(image.id), docItem(doc.id, [{ page: 3, durationMs: 0 }])],
    });
    expect(saved.status).toBe(200);
    const blocked = await row();
    expect(blocked?.state).toBe('blocked');
    expect(blocked?.issues).toEqual([
      {
        path: 'schedule',
        code: 'too_many_items',
        message:
          'The playlists of this schedule hold 6 items in total; The browser player supports up to 5 (a document counts once per page).',
      },
    ]);
    const pushed = PushResponseSchema.parse(await (await push(operator, [display.id])).json());
    expect(pushed.results).toEqual([
      { displayId: display.id, outcome: 'rejected', publicationId: null, issues: blocked?.issues },
    ]);
    const audit = (await auditEvents(operator, '&category=publication')).find(
      (event) => event.objectId === schedule.id && event.result === 'failure',
    );
    expect(audit?.detail).toEqual({
      displayId: display.id,
      reasons: ['too_many_items'],
      via: 'push',
    });
  });

  it('refuses a layout whose zones together pass the limit, and pushes one that fits with its pages in the zone', async () => {
    const doc = await readyDocument(t, operator, org, 3);
    const image = await readyImage(t, operator);
    const main = await createPlaylist(operator, 'Zone main', [docItem(doc.id)]);
    const band = await createPlaylist(operator, 'Zone band', [docItem(doc.id)]);
    const layout = await createLayout(operator, 'Two zones', layoutZones(main, band));
    const display = await createDisplay(operator, org, 'Layout screen');
    await assignLayout(operator, display.id, layout.id);
    const row = async () =>
      PushPlanResponseSchema.parse(await (await operator.fetch('/api/push')).json()).items.find(
        (item) => item.display.id === display.id,
      );
    const blocked = await row();
    expect(blocked?.issues).toEqual([
      {
        path: 'layout',
        code: 'too_many_items',
        message:
          'The playlists of this layout hold 6 items in total; The browser player supports up to 5 (a document counts once per page).',
      },
    ]);
    const saved = await replaceDocument(operator, `/api/playlists/${band}`, {
      name: 'Zone band',
      items: [imageItem(image.id)],
    });
    expect(saved.status).toBe(200);
    const pushed = PushResponseSchema.parse(await (await push(operator, [display.id])).json());
    expect(pushed.results[0]?.outcome).toBe('published');
    const stored = await withOrg(t.pool, org.orgId, async (tx) =>
      tx.query<{ manifest: unknown }>('SELECT manifest FROM publication WHERE id = $1', [
        pushed.results[0]?.publicationId,
      ]),
    );
    const manifest = ManifestSchema.parse(stored.rows[0]?.manifest);
    if (manifest.schemaVersion !== 5) throw new Error('a layout publishes manifest version 5');
    expect(manifest.zones.map((zone) => zone.count)).toEqual([3, 1]);
    expect(assetsOf(manifest).map((a) => ('assetId' in a ? a.assetId : null))).toEqual([
      ...doc.pageIds,
      image.id,
    ]);
  });

  it('publishes a document to a playlist screen through the push as well', async () => {
    const doc = await readyDocument(t, operator, org, 2);
    const id = await createPlaylist(operator, 'Pushed', [docItem(doc.id)]);
    const display = await createDisplay(operator, org, 'Pushed screen');
    await assignPlaylist(operator, display.id, id);
    const pushed = PushResponseSchema.parse(await (await push(operator, [display.id])).json());
    expect(pushed.results[0]).toMatchObject({ outcome: 'published', issues: [] });
  });
});

describe('the playback summary of a document (CMS-17 section 6.1)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp({ MEDIA_DOCUMENTS_ENABLED: 'true' });
  });
  afterAll(async () => {
    await t.close();
  });

  /** Records of the screen's publication, one batch, as the device route stores them. */
  async function store(
    org: TestOrg,
    displayId: string,
    publicationId: string,
    registrationId: string,
    records: readonly { mediaId: string; durationMs: number; endedAt: string; obscured?: string }[],
  ): Promise<void> {
    await asMigratorIn(org.orgId, async (db) => {
      const batch = await db.query<{ id: string }>(
        `INSERT INTO play_batch (org_id, display_id, registration_id, batch_id, sent_at,
                                 received_at, records, dropped, lost, over_limit)
         VALUES ($1, $2, $3, gen_random_uuid(), now(), now(), $4, 0, 0, false) RETURNING id`,
        [org.orgId, displayId, registrationId, records.length],
      );
      for (const [index, record] of records.entries()) {
        await db.query(
          `INSERT INTO play_record (org_id, display_id, batch, publication_id, item_index, zone,
                                    media_id, ended_at, received_at, duration_ms, plays,
                                    end_reason, obscured, clock, time_uncertain, evidence_type)
           VALUES ($1, $2, $3, $4, $5, 0, $6, $7, now(), $8, 1, 'completed', $9, 'server',
                   false, 'logged')`,
          [
            org.orgId,
            displayId,
            batch.rows[0]?.id,
            publicationId,
            index % 3,
            record.mediaId,
            record.endedAt,
            record.durationMs,
            record.obscured ?? 'none',
          ],
        );
      }
    });
  }

  // Yesterday, so every record ended before it was received, on any site's clock.
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const at = (hour: number): string => `${day}T${String(hour).padStart(2, '0')}:00:00Z`;

  it("adds a document's pages together under the document, in the summary and its file, and narrows to it", async () => {
    const org = await createOrg('Document report');
    const operator = await signIn(t, org);
    const doc = await readyDocument(t, operator, org, 2, 'Price list.pdf');
    const image = await readyImage(t, operator);
    const display = await createDisplay(operator, org, 'Report screen');
    const id = await createPlaylist(operator, 'Reported', [imageItem(image.id), docItem(doc.id)]);
    const published = await publish(operator, id, display.id);
    expect(published.status).toBe(201);
    const { publicationId } = (await published.json()) as { publicationId: string };
    const player = await pairPlayer(t, operator, display.id);
    const [page1, page2] = doc.pageIds;
    if (page1 === undefined || page2 === undefined) throw new Error('two pages');
    await store(org, display.id, publicationId, player.registrationId, [
      { mediaId: page1, durationMs: 10_000, endedAt: at(1) },
      { mediaId: page2, durationMs: 9_000, endedAt: at(2) },
      { mediaId: page1, durationMs: 10_000, endedAt: at(3) },
      { mediaId: page2, durationMs: 4_000, endedAt: at(3), obscured: 'emergency' },
      { mediaId: image.id, durationMs: 5_000, endedAt: at(2) },
    ]);
    const query = `from=${day}&to=${day}&displayId=${display.id}`;
    const imageName = (
      (await (await operator.fetch(`/api/media/${image.id}`)).json()) as { originalName: string }
    ).originalName;
    const summary = PlaybackReportResponseSchema.parse(
      await (await operator.fetch(`${ROUTES.reportsPlayback}?${query}&groupBy=item`)).json(),
    );
    expect(
      summary.rows.map((row) => ({
        item: row.item,
        plays: row.plays,
        onScreenMs: row.onScreenMs,
        emergency: row.obscuredMs.emergency,
        first: row.firstEndedAt,
        last: row.lastEndedAt,
      })),
    ).toEqual([
      {
        item: { type: 'document', id: doc.id, name: 'Price list.pdf', deleted: false },
        plays: 3,
        onScreenMs: 29_000,
        emergency: 4_000,
        first: new Date(at(1)).toISOString(),
        last: new Date(at(3)).toISOString(),
      },
      {
        item: { type: 'image', id: image.id, name: imageName, deleted: false },
        plays: 1,
        onScreenMs: 5_000,
        emergency: 0,
        first: new Date(at(2)).toISOString(),
        last: new Date(at(2)).toISOString(),
      },
    ]);

    // Narrowed to the document: its pages' records, still one row.
    const narrowed = PlaybackReportResponseSchema.parse(
      await (
        await operator.fetch(`${ROUTES.reportsPlayback}?${query}&groupBy=item&mediaId=${doc.id}`)
      ).json(),
    );
    expect(narrowed.rows.map((row) => [row.item?.id, row.plays])).toEqual([[doc.id, 3]]);

    // Narrowed to one page by its own id (as the detail file names it): that page, as itself.
    const onePage = PlaybackReportResponseSchema.parse(
      await (
        await operator.fetch(`${ROUTES.reportsPlayback}?${query}&groupBy=item&mediaId=${page2}`)
      ).json(),
    );
    expect(
      onePage.rows.map((row) => [row.item?.type, row.item?.id, row.item?.name, row.plays]),
    ).toEqual([['image', page2, 'Price list.pdf, page 2', 1]]);

    // The summary file: one line for the document that day; the detail file names each page.
    const summaryFile = await (
      await operator.fetch(`${ROUTES.reportsPlaybackExport}?${query}&kind=summary`)
    ).text();
    const documentLines = summaryFile.split('\r\n').filter((line) => line.includes(doc.id));
    expect(documentLines).toHaveLength(1);
    expect(documentLines[0]).toContain('"document"');
    expect(documentLines[0]).toContain('"Price list.pdf"');
    const detailFile = await (
      await operator.fetch(`${ROUTES.reportsPlaybackExport}?${query}&kind=detail&mediaId=${doc.id}`)
    ).text();
    const detailLines = detailFile
      .split('\r\n')
      .slice(1)
      .filter((line) => line !== '');
    expect(detailLines).toHaveLength(4);
    expect(detailLines.filter((line) => line.includes('"Price list.pdf, page 1"'))).toHaveLength(2);
    expect(detailLines.filter((line) => line.includes('"Price list.pdf, page 2"'))).toHaveLength(2);
  });

  /** A document of `pages` pages published to a new screen of a new organisation, with a player. */
  async function publishedDocument(name: string, fileName: string, pages = 2) {
    const org = await createOrg(name);
    const operator = await signIn(t, org);
    const doc = await readyDocument(t, operator, org, pages, fileName);
    const display = await createDisplay(operator, org, `${name} screen`);
    const playlistId = await createPlaylist(operator, `${name} loop`, [docItem(doc.id)]);
    const published = await publish(operator, playlistId, display.id);
    expect(published.status).toBe(201);
    const { publicationId } = (await published.json()) as { publicationId: string };
    const player = await pairPlayer(t, operator, display.id);
    return { org, operator, doc, display, playlistId, publicationId, player };
  }

  /** The cells of a CSV body's data lines (after the header), unquoted. */
  const csvRows = (csv: string): string[][] =>
    csv
      .split('\r\n')
      .slice(1)
      .filter((line) => line !== '')
      .map((line) =>
        [...line.matchAll(/"((?:[^"]|"")*)"|([^,]+)/g)].map((m) => m[1] ?? m[2] ?? ''),
      );

  it("names a renamed document's pages by its file name everywhere: the summary, its file and the detail file", async () => {
    const { org, operator, doc, display, publicationId, player } = await publishedDocument(
      'Document rename',
      'Menu.pdf',
    );
    const [page1, page2] = doc.pageIds;
    if (page1 === undefined || page2 === undefined) throw new Error('two pages');
    await store(org, display.id, publicationId, player.registrationId, [
      { mediaId: page1, durationMs: 10_000, endedAt: at(1) },
      { mediaId: page2, durationMs: 10_000, endedAt: at(2) },
    ]);
    const renamed = await operator.fetch(`/api/media/${doc.id}`, {
      method: 'PATCH',
      json: { name: 'Winter menu' },
    });
    expect(renamed.status).toBe(200);
    // The page rows follow the new name (step 4); the report names a page from its document.
    const pageNames = await withOrg(t.pool, org.orgId, async (tx) =>
      tx.query<{ original_name: string }>(
        'SELECT original_name FROM media WHERE document_id = $1 ORDER BY page_number',
        [doc.id],
      ),
    );
    expect(pageNames.rows.map((r) => r.original_name)).toEqual([
      'Winter menu, page 1',
      'Winter menu, page 2',
    ]);

    const query = `from=${day}&to=${day}&displayId=${display.id}`;
    const summary = PlaybackReportResponseSchema.parse(
      await (await operator.fetch(`${ROUTES.reportsPlayback}?${query}&groupBy=item`)).json(),
    );
    expect(summary.rows.map((row) => row.item)).toEqual([
      { type: 'document', id: doc.id, name: 'Menu.pdf', deleted: false },
    ]);
    const nameColumn = PLAYBACK_SUMMARY_CSV_COLUMNS.indexOf('item_name');
    const summaryRows = csvRows(
      await (await operator.fetch(`${ROUTES.reportsPlaybackExport}?${query}&kind=summary`)).text(),
    );
    expect(summaryRows.map((row) => row[nameColumn])).toEqual(['Menu.pdf']);
    const detailName = PLAYBACK_DETAIL_CSV_COLUMNS.indexOf('item_name');
    const detailRows = csvRows(
      await (await operator.fetch(`${ROUTES.reportsPlaybackExport}?${query}&kind=detail`)).text(),
    );
    expect(detailRows.map((row) => row[detailName])).toEqual([
      'Menu.pdf, page 1',
      'Menu.pdf, page 2',
    ]);
    // Asked for by its own id, a page keeps the same name.
    const onePage = PlaybackReportResponseSchema.parse(
      await (
        await operator.fetch(`${ROUTES.reportsPlayback}?${query}&groupBy=item&mediaId=${page2}`)
      ).json(),
    );
    expect(onePage.rows.map((row) => row.item?.name)).toEqual(['Menu.pdf, page 2']);
  });

  it('groups a document by screen across two screens, in the summary and its file', async () => {
    const { org, operator, doc, display, playlistId, publicationId, player } =
      await publishedDocument('Document screens', 'Timetable.pdf');
    const second = await createDisplay(operator, org, 'Document screens second');
    const again = await publish(operator, playlistId, second.id);
    expect(again.status).toBe(201);
    const secondPublication = ((await again.json()) as { publicationId: string }).publicationId;
    const [page1, page2] = doc.pageIds;
    if (page1 === undefined || page2 === undefined) throw new Error('two pages');
    await store(org, display.id, publicationId, player.registrationId, [
      { mediaId: page1, durationMs: 10_000, endedAt: at(1) },
      { mediaId: page2, durationMs: 10_000, endedAt: at(2) },
    ]);
    await store(org, second.id, secondPublication, player.registrationId, [
      { mediaId: page1, durationMs: 30_000, endedAt: at(1) },
      { mediaId: page2, durationMs: 30_000, endedAt: at(2) },
      { mediaId: page1, durationMs: 30_000, endedAt: at(3) },
    ]);
    const summary = PlaybackReportResponseSchema.parse(
      await (await operator.fetch(`${ROUTES.reportsPlayback}?from=${day}&to=${day}`)).json(),
    );
    expect(summary.groupBy).toBe('screen_item');
    expect(
      summary.rows.map((row) => [
        row.display?.id,
        row.item?.type,
        row.item?.id,
        row.plays,
        row.onScreenMs,
      ]),
    ).toEqual([
      [second.id, 'document', doc.id, 3, 90_000],
      [display.id, 'document', doc.id, 2, 20_000],
    ]);
    // The summary file, screen by screen: one line for the document on each.
    const columns = PLAYBACK_SUMMARY_CSV_COLUMNS;
    const rows = csvRows(
      await (
        await operator.fetch(`${ROUTES.reportsPlaybackExport}?from=${day}&to=${day}&kind=summary`)
      ).text(),
    );
    expect(
      rows.map((row) => [
        row[columns.indexOf('screen_id')],
        row[columns.indexOf('item_type')],
        row[columns.indexOf('item_id')],
        row[columns.indexOf('plays')],
      ]),
    ).toEqual(
      expect.arrayContaining([
        [display.id, 'document', doc.id, '2'],
        [second.id, 'document', doc.id, '3'],
      ]),
    );
    expect(rows).toHaveLength(2);
  });

  it("adds a deleted document's pages together under it, marked deleted, as any deleted media", async () => {
    const { org, operator, doc, display, playlistId, publicationId, player } =
      await publishedDocument('Document deleted', 'Old prices.pdf');
    const [page1, page2] = doc.pageIds;
    if (page1 === undefined || page2 === undefined) throw new Error('two pages');
    await store(org, display.id, publicationId, player.registrationId, [
      { mediaId: page1, durationMs: 10_000, endedAt: at(1) },
      { mediaId: page2, durationMs: 10_000, endedAt: at(2) },
    ]);
    // Out of the playlist, then deleted: the publication keeps its pages, hidden (step 4).
    const emptied = await replaceDocument(operator, `/api/playlists/${playlistId}`, {
      name: 'Document deleted loop',
      items: [],
    });
    expect(emptied.status).toBe(200);
    expect((await operator.fetch(`/api/media/${doc.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await operator.fetch(`/api/media/${doc.id}`)).status).toBe(404);

    const query = `from=${day}&to=${day}&displayId=${display.id}`;
    const summary = PlaybackReportResponseSchema.parse(
      await (await operator.fetch(`${ROUTES.reportsPlayback}?${query}&groupBy=item`)).json(),
    );
    expect(summary.rows.map((row) => [row.item, row.plays, row.onScreenMs])).toEqual([
      [{ type: 'document', id: doc.id, name: 'Old prices.pdf', deleted: true }, 2, 20_000],
    ]);
    const detailName = PLAYBACK_DETAIL_CSV_COLUMNS.indexOf('item_name');
    const detailRows = csvRows(
      await (await operator.fetch(`${ROUTES.reportsPlaybackExport}?${query}&kind=detail`)).text(),
    );
    expect(detailRows.map((row) => row[detailName])).toEqual([
      'Old prices.pdf, page 1',
      'Old prices.pdf, page 2',
    ]);
  });

  it('never joins a page of another organisation: a record naming one is an unknown item', async () => {
    const org = await createOrg('Document report A');
    const operator = await signIn(t, org);
    const other = await createOrg('Document report B');
    const otherOperator = await signIn(t, other);
    const theirs = await readyDocument(t, otherOperator, other, 1, 'Secret.pdf');
    const image = await readyImage(t, operator);
    const display = await createDisplay(operator, org, 'Foreign screen');
    const id = await createPlaylist(operator, 'Mine', [imageItem(image.id)]);
    const published = await publish(operator, id, display.id);
    const { publicationId } = (await published.json()) as { publicationId: string };
    const player = await pairPlayer(t, operator, display.id);
    // play_record.media_id has no foreign key (0021): a player could name any id.
    await store(org, display.id, publicationId, player.registrationId, [
      { mediaId: theirs.pageIds[0] ?? '', durationMs: 7_000, endedAt: at(1) },
    ]);
    const summary = PlaybackReportResponseSchema.parse(
      await (
        await operator.fetch(
          `${ROUTES.reportsPlayback}?from=${day}&to=${day}&displayId=${display.id}&groupBy=item`,
        )
      ).json(),
    );
    expect(summary.rows.map((row) => row.item)).toEqual([
      { type: 'image', id: theirs.pageIds[0], name: null, deleted: true },
    ]);
    // Asking for their document finds nothing of theirs either.
    const narrowed = PlaybackReportResponseSchema.parse(
      await (
        await operator.fetch(
          `${ROUTES.reportsPlayback}?from=${day}&to=${day}&displayId=${display.id}&groupBy=item&mediaId=${theirs.id}`,
        )
      ).json(),
    );
    expect(narrowed.rows).toEqual([]);
  });
});
