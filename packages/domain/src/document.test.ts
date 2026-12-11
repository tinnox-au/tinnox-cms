/**
 * CMS-17 step 5: a document item in a playlist, expanded at publish into one image asset per
 * page it plays (docs/portal-v2/stage-c-documents.md section 6).
 */
import { describe, expect, it } from 'vitest';
import { ManifestV1Schema, ManifestV2Schema, type DocumentPageException } from '@tinnox/contracts';
import { checkCapabilities } from './capability.ts';
import { buildManifest, planPublication } from './manifest.ts';
import {
  ID,
  apps,
  bandZones,
  display,
  library,
  limits,
  planLayout,
  planSchedule,
  playback,
  route,
} from './fixtures.test-support.ts';
import { buildPublicationDraft, expandedItemCount, validatePlaylist } from './playlist.ts';
import type { DocumentPageRecord, DraftItem, MediaRecord, ResolvedMediaItem } from './types.ts';

const DOC = '77777777-7777-4777-8777-000000000001';
const BIG_DOC = '77777777-7777-4777-8777-000000000002';
const CONVERTING = '77777777-7777-4777-8777-000000000003';
const BROKEN = '77777777-7777-4777-8777-000000000004';
const pageId = (doc: string, n: number): string =>
  `${doc.slice(0, 24)}${String(n).padStart(12, '0')}`.replace(/^7777/, '8888');

function pagesOf(doc: string, count: number): DocumentPageRecord[] {
  return Array.from({ length: count }, (_, i) => ({
    id: pageId(doc, i + 1),
    pageNumber: i + 1,
    mimeType: 'image/jpeg',
    bytes: 1_000_000 + i,
    sha256: `${String(i + 1).padStart(2, '0')}`.padEnd(64, 'f'),
    width: 2715,
    height: 3840,
  }));
}

function documentRecord(id: string, count: number, overrides: Partial<MediaRecord> = {}) {
  const record: MediaRecord = {
    id,
    kind: 'document',
    status: 'ready',
    mimeType: 'application/pdf',
    bytes: 900_000,
    sha256: 'd'.repeat(64),
    width: 2715,
    height: 3840,
    durationMs: null,
    codec: null,
    availableFrom: null,
    availableUntil: null,
    pageCount: count,
    pages: pagesOf(id, count),
    ...overrides,
  };
  return record;
}

function withDocuments(...records: MediaRecord[]): Map<string, MediaRecord> {
  const all = library();
  for (const record of records) all.set(record.id, record);
  return all;
}

const records = () =>
  withDocuments(
    documentRecord(DOC, 4),
    documentRecord(BIG_DOC, 150),
    documentRecord(CONVERTING, 0, {
      status: 'processing',
      mimeType: null,
      bytes: 1,
      sha256: null,
      width: null,
      height: null,
      pageCount: null,
      pages: [],
    }),
    documentRecord(BROKEN, 3, { pages: pagesOf(BROKEN, 2) }),
  );

const docItem = (
  documentId: string,
  pageExceptions: DocumentPageException[] = [],
  pageDurationMs = 10_000,
): DraftItem => ({ documentId, pageDurationMs, fit: 'contain', pageExceptions });
const image = (mediaId: string, durationMs = 5000): DraftItem => ({
  mediaId,
  durationMs,
  fit: null,
});

function draftOf(items: readonly DraftItem[], mediaById = records(), shuffle = false) {
  const built = buildPublicationDraft(display(), items, mediaById, apps(), limits, {
    ...playback,
    shuffle,
  });
  if (!built.ok) throw new Error(JSON.stringify(built.issues));
  return built.draft;
}

describe('a document item at publish', () => {
  it('becomes one image asset per page it plays, in page order, with its times and fit', () => {
    const draft = draftOf([
      image(ID.jpeg),
      docItem(DOC, [
        { page: 2, durationMs: 0 },
        { page: 3, durationMs: 4000 },
      ]),
      image(ID.png),
    ]);
    const items = draft.items as ResolvedMediaItem[];
    expect(items.map((i) => i.assetId)).toEqual([
      ID.jpeg,
      pageId(DOC, 1),
      pageId(DOC, 3),
      pageId(DOC, 4),
      ID.png,
    ]);
    expect(items.slice(1, 4)).toEqual(
      [1, 3, 4].map((n, k) => ({
        assetId: pageId(DOC, n),
        kind: 'image',
        mediaType: 'image/jpeg',
        codec: null,
        bytes: 1_000_000 + n - 1,
        sha256: `${String(n).padStart(2, '0')}`.padEnd(64, 'f'),
        durationMs: [10_000, 4000, 10_000][k],
        fit: 'contain',
        width: 2715,
        height: 3840,
        availableFrom: null,
        availableUntil: null,
      })),
    );
    // A route's issue names the playlist item: each page keeps its item's position.
    expect(draft.positions).toEqual([0, 1, 1, 1, 2]);
  });

  it('builds a manifest the players already read: version 1, images only', () => {
    const draft = draftOf([docItem(DOC, [], 7000)]);
    const manifest = buildManifest(draft, {
      publicationId: ID.pubA,
      createdAt: new Date('2026-12-11T00:00:00Z'),
    });
    expect(manifest.schemaVersion).toBe(1);
    expect(ManifestV1Schema.parse(manifest).assets.map((a) => a.assetId)).toEqual(
      [1, 2, 3, 4].map((n) => pageId(DOC, n)),
    );
  });

  it("gives every page its document's availability window", () => {
    const mediaById = withDocuments(
      documentRecord(DOC, 2, {
        availableFrom: '2026-12-20T09:00',
        availableUntil: '2027-01-31T17:00',
      }),
    );
    const draft = draftOf([docItem(DOC)], mediaById);
    expect(draft.items).toHaveLength(2);
    for (const item of draft.items as ResolvedMediaItem[]) {
      expect(item.availableFrom).toBe('2026-12-20T09:00');
      expect(item.availableUntil).toBe('2027-01-31T17:00');
    }
    const manifest = buildManifest(draft, {
      publicationId: ID.pubA,
      createdAt: new Date('2026-12-11T00:00:00Z'),
    });
    expect(ManifestV2Schema.parse(manifest).assets[1]).toMatchObject({
      assetId: pageId(DOC, 2),
      availableFrom: '2026-12-20T09:00',
      availableUntil: '2027-01-31T17:00',
    });
  });

  it('refuses an item that skips every page, and one with a page past the last', () => {
    const all = [1, 2, 3, 4].map((page) => ({ page, durationMs: 0 }));
    const skipped = buildPublicationDraft(
      display(),
      [docItem(DOC, all)],
      records(),
      apps(),
      limits,
      playback,
    );
    expect(skipped).toEqual({
      ok: false,
      issues: [
        {
          index: 0,
          code: 'document_all_pages_skipped',
          message:
            'Item 1 skips every page of its document. Play at least one page, or remove the document.',
        },
      ],
    });
    const past = validatePlaylist(
      [docItem(DOC, [{ page: 5, durationMs: 3000 }])],
      records(),
      apps(),
      limits,
      { mode: 'draft' },
    );
    expect(past.map((i) => i.code)).toEqual(['document_page_out_of_range']);
  });

  it("checks the time per page and each page's own time against the image limits", () => {
    const issues = validatePlaylist(
      [docItem(DOC, [{ page: 2, durationMs: limits.maxImageItemDurationMs + 1 }], 500)],
      records(),
      apps(),
      limits,
      { mode: 'draft' },
    );
    expect(issues.map((i) => [i.code, i.message.slice(0, 16)])).toEqual([
      ['duration_out_of_range', 'Item 1 shows eac'],
      ['duration_out_of_range', 'Page 2 of item 1'],
    ]);
  });

  it('saves a converting document, judges its pages once ready, and refuses it at publish', () => {
    const item = docItem(CONVERTING, [{ page: 9, durationMs: 0 }]);
    expect(validatePlaylist([item], records(), apps(), limits, { mode: 'draft' })).toEqual([]);
    expect(
      validatePlaylist([item], records(), apps(), limits, { mode: 'publish' }).map((i) => i.code),
    ).toEqual(['media_not_ready']);
  });

  it('refuses an image named as a document, a document named as an image, and a missing one', () => {
    const issues = validatePlaylist(
      [docItem(ID.jpeg), image(DOC), docItem('77777777-7777-4777-8777-0000000000ff')],
      records(),
      apps(),
      limits,
      { mode: 'draft' },
    );
    expect(issues.map((i) => [i.index, i.code])).toEqual([
      [0, 'unsupported_media_type'],
      [1, 'unsupported_media_type'],
      [2, 'media_missing'],
    ]);
  });

  it('refuses a ready document whose page rows are incomplete', () => {
    const built = buildPublicationDraft(
      display(),
      [docItem(BROKEN)],
      records(),
      apps(),
      limits,
      playback,
    );
    expect(built.ok).toBe(false);
    expect(!built.ok && built.issues.map((i) => i.code)).toEqual(['media_not_ready']);
  });
});

describe('shuffle and documents', () => {
  it('refuses a document added to a shuffled playlist, at its item', () => {
    const issues = validatePlaylist([image(ID.jpeg), docItem(DOC)], records(), apps(), limits, {
      mode: 'draft',
      shuffle: true,
    });
    expect(issues).toEqual([
      {
        index: 1,
        code: 'document_in_shuffled_playlist',
        message:
          'Item 2 is a document, and a document cannot be added to a playlist that plays in random order: it would scatter the pages. Turn off Shuffle first.',
      },
    ]);
  });

  it('refuses turning shuffle on for a playlist that holds a document, as a whole', () => {
    const issues = validatePlaylist([docItem(DOC)], records(), apps(), limits, {
      mode: 'draft',
      shuffle: true,
      shuffleTurnedOn: true,
    });
    expect(issues.map((i) => [i.index, i.code])).toEqual([[null, 'document_in_shuffled_playlist']]);
  });

  it('refuses a stored shuffled playlist with a document at publish, and allows shuffle without one', () => {
    const built = buildPublicationDraft(display(), [docItem(DOC)], records(), apps(), limits, {
      ...playback,
      shuffle: true,
    });
    expect(!built.ok && built.issues.map((i) => i.code)).toEqual(['document_in_shuffled_playlist']);
    expect(draftOf([image(ID.jpeg)], records(), true).shuffle).toBe(true);
  });
});

describe('the route item limit counts pages', () => {
  it('counts a document once per page it plays, and once while its pages are unknown', () => {
    expect(
      expandedItemCount(
        [image(ID.jpeg), docItem(DOC, [{ page: 1, durationMs: 0 }]), docItem(CONVERTING)],
        records(),
      ),
    ).toBe(1 + 3 + 1);
  });

  it('refuses one playlist whose pages pass the limit, naming documents', () => {
    const plan = planPublication({
      display: display(),
      items: [docItem(BIG_DOC), docItem(BIG_DOC)],
      mediaById: records(),
      appsById: apps(),
      limits,
      playback,
      route: route(200),
    });
    expect(plan).toEqual({
      ok: false,
      issues: [
        {
          index: null,
          code: 'too_many_items',
          message:
            'The playlist has 300 items; The browser player supports up to 200 (a document counts once per page).',
        },
      ],
    });
  });

  it('numbers a route issue after a document by its playlist item, not its page', () => {
    const plan = planPublication({
      display: display(),
      items: [docItem(DOC), image(ID.png)],
      mediaById: records(),
      appsById: apps(),
      limits,
      playback,
      route: route(200),
    });
    expect(plan.ok).toBe(true);
    const tight = planPublication({
      display: display(),
      items: [docItem(DOC), { mediaId: ID.hevc, durationMs: null, fit: null }],
      mediaById: records(),
      appsById: apps(),
      limits,
      playback,
      route: route(200),
    });
    expect(!tight.ok && tight.issues.map((i) => [i.index, i.message.slice(0, 7)])).toEqual([
      [1, 'Item 2 '],
    ]);
  });

  it("says a route's refusal of a document's pages once, for its item", () => {
    const plan = planPublication({
      display: display(),
      items: [image(ID.jpeg), docItem(DOC)],
      mediaById: records(),
      appsById: apps(),
      limits,
      playback,
      // A route that takes no file over 1 000 000 bytes: pages 2 to 4 of DOC are just over.
      route: {
        capabilities: () => route(200).capabilities(),
        validate: (draft) =>
          checkCapabilities(draft, { ...route(200).capabilities(), maxAssetBytes: 1_000_000 }),
      },
    });
    expect(!plan.ok && plan.issues.map((i) => [i.index, i.code])).toEqual([[1, 'asset_too_large']]);
  });

  it('refuses a schedule whose playlists together pass the limit once pages are counted', () => {
    const plan = planSchedule(
      {
        [ID.listDefault]: { name: 'Brochure', items: [docItem(BIG_DOC)] },
        [ID.listLunch]: { name: 'Menu', items: [docItem(BIG_DOC, [{ page: 1, durationMs: 0 }])] },
      },
      {
        defaultPlaylistId: ID.listDefault,
        events: [
          {
            playlistId: ID.listLunch,
            days: [true, true, true, true, true, true, true],
            start: '12:00',
            end: '13:00',
          },
        ],
      },
      { mediaById: records() },
    );
    expect(plan).toEqual({
      ok: false,
      issues: [
        {
          index: null,
          code: 'too_many_items',
          path: 'schedule',
          message:
            'The playlists of this schedule hold 299 items in total; The browser player supports up to 200 (a document counts once per page).',
        },
      ],
    });
  });

  it('refuses a layout whose zones together pass the limit once pages are counted', () => {
    const plan = planLayout(
      {
        [ID.listDefault]: { name: 'Brochure', items: [docItem(BIG_DOC)] },
        [ID.listBand]: { name: 'Band', items: [docItem(BIG_DOC)] },
      },
      bandZones(20, ID.listDefault, ID.listBand),
      { mediaById: records() },
    );
    expect(!plan.ok && plan.issues.map((i) => [i.code, i.path])).toEqual([
      ['too_many_items', 'layout'],
    ]);
  });

  it('plans a layout with a document in a zone, its pages in the zone run', () => {
    const plan = planLayout(
      {
        [ID.listDefault]: { name: 'Brochure', items: [docItem(DOC)] },
        [ID.listBand]: { name: 'Band', items: [image(ID.jpeg)] },
      },
      bandZones(20, ID.listDefault, ID.listBand),
      { mediaById: records() },
    );
    if (!plan.ok) throw new Error(JSON.stringify(plan.issues));
    expect(plan.draft.zones?.map((z) => z.count)).toEqual([4, 1]);
    expect(plan.draft.positions).toBeUndefined();
  });
});
