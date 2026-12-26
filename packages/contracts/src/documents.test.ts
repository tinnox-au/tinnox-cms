/**
 * The contracts of PDF documents (CMS-17, DEC-43; docs/portal-v2/stage-c-documents.md): the
 * library's kind and type, the frozen manifest, the page fields and route, the worker's verdict,
 * the error messages, the page limit, the document playlist item and its audit detail.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ABSOLUTE,
  CapabilityProfileSchema,
  DEFAULT_LIMITS,
  DOCUMENT_PAGE,
  LIMIT_ENV_VARS,
  MANIFEST_ASSET_KINDS,
  MANIFEST_MEDIA_TYPES,
  MEDIA_ERROR_MESSAGES,
  MEDIA_KINDS,
  MEDIA_KIND_BY_MIME,
  MEDIA_MIME_TYPES,
  ManifestSchema,
  MediaDtoSchema,
  MediaJobResultSchema,
  MediaJobSpecSchema,
  MediaPageParamsSchema,
  PLAYLIST_ITEM_KINDS,
  PlaylistDocumentItemDtoSchema,
  PlaylistInputSchema,
  PlaylistItemDtoSchema,
  PlaylistItemInputSchema,
  ROUTES,
  documentPageFileName,
  documentPageThumbFileName,
  documentPagePlan,
  limitsFromEnv,
  parseManifest,
  type AuditEventShapes,
} from './index.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = '2026-12-09T00:00:00.000Z';
const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe('the library kind and type', () => {
  it('adds document and application/pdf to the library lists', () => {
    expect(MEDIA_KINDS).toEqual(['image', 'video', 'document']);
    expect(MEDIA_MIME_TYPES).toEqual(['image/jpeg', 'image/png', 'video/mp4', 'application/pdf']);
    expect(MEDIA_KIND_BY_MIME['application/pdf']).toBe('document');
  });
});

describe('the manifest stays frozen at images and videos (section 3.1)', () => {
  it('keeps its own lists, apart from the library', () => {
    expect(MANIFEST_ASSET_KINDS).toEqual(['image', 'video']);
    expect(MANIFEST_MEDIA_TYPES).toEqual(['image/jpeg', 'image/png', 'video/mp4']);
  });

  const asset = (o: Record<string, unknown> = {}) => ({
    assetId: U(1),
    mediaType: 'image/png',
    kind: 'image',
    bytes: 10,
    sha256: 'ab'.repeat(32),
    durationMs: 5000,
    fit: 'contain',
    width: 4,
    height: 4,
    ...o,
  });
  const v1 = (a: Record<string, unknown>) => ({
    schemaVersion: 1,
    publicationId: U(2),
    displayId: U(3),
    createdAt: NOW,
    canvas: { width: 640, height: 1344 },
    contentRect: null,
    muted: true,
    assets: [a],
  });
  const v2 = (a: Record<string, unknown>, schemaVersion = 2) => ({
    ...v1({ ...a, availableFrom: null, availableUntil: null }),
    schemaVersion,
    timeZone: 'Australia/Melbourne',
    transition: 'fade',
    shuffle: false,
    rotation: 0,
    workingHours: null,
  });
  const v4 = (a: Record<string, unknown>) => ({
    ...v2(a, 4),
    schedule: {
      playlists: [{ count: 1, transition: 'fade', shuffle: false }],
      events: [
        {
          playlist: 0,
          days: [true, true, true, true, true, false, false],
          start: '09:00',
          end: '17:00',
        },
      ],
    },
  });
  const v5 = (a: Record<string, unknown>) => {
    const body = v2(a, 5);
    const [first] = body.assets;
    return {
      ...body,
      assets: [first, { ...first, assetId: U(4) }],
      zones: [
        {
          rect: { x: 0, y: 0, width: 640, height: 1142 },
          count: 1,
          transition: 'fade',
          shuffle: false,
        },
        {
          rect: { x: 0, y: 1142, width: 640, height: 202 },
          count: 1,
          transition: 'cut',
          shuffle: false,
        },
      ],
    };
  };
  const versions: [string, (a: Record<string, unknown>) => unknown][] = [
    ['v1', v1],
    ['v2', (a) => v2(a)],
    ['v3', (a) => v2(a, 3)],
    ['v4', v4],
    ['v5', v5],
  ];

  it.each(versions)('%s refuses a document asset and a PDF type', (_name, build) => {
    expect(ok(ManifestSchema, build(asset()))).toBe(true);
    for (const widened of [
      asset({ kind: 'document' }),
      asset({ mediaType: 'application/pdf' }),
      asset({ kind: 'document', mediaType: 'application/pdf' }),
    ]) {
      expect(ok(ManifestSchema, build(widened))).toBe(false);
      expect(parseManifest(build(widened)).ok).toBe(false);
    }
  });

  it('gives no delivery route a PDF type', () => {
    const profile = {
      routeId: 'browser',
      profileVersion: 1,
      label: 'Browser player',
      mediaTypes: ['image/png'],
      videoCodecs: [],
      fitModes: ['contain'],
      maxRegions: 1,
      audio: false,
      supportsContentRect: true,
      maxCanvas: { width: 3840, height: 3840 },
      maxVideoWidthPx: 3840,
      maxVideoHeightPx: 2160,
      maxAssetBytes: 1,
      maxItems: 200,
      webPages: true,
      wayfinding: true,
    };
    expect(ok(CapabilityProfileSchema, profile)).toBe(true);
    expect(ok(CapabilityProfileSchema, { ...profile, mediaTypes: ['application/pdf'] })).toBe(
      false,
    );
  });
});

const mediaDto = (o: Record<string, unknown> = {}) => ({
  id: U(1),
  kind: 'document',
  status: 'ready',
  name: 'Brochure',
  originalName: 'brochure.pdf',
  description: null,
  defaultDurationMs: null,
  availableFrom: null,
  availableUntil: null,
  folderId: null,
  tagIds: [],
  usageCount: 0,
  mimeType: 'application/pdf',
  bytes: 1_000_000,
  sha256: 'ab'.repeat(32),
  width: 2716,
  height: 3840,
  durationMs: null,
  codec: null,
  pageCount: 12,
  errorCode: null,
  errorDetail: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...o,
});

describe('the page count of a media item', () => {
  it('is set for a ready document and for nothing else', () => {
    expect(ok(MediaDtoSchema, mediaDto())).toBe(true);
    expect(ok(MediaDtoSchema, mediaDto({ pageCount: ABSOLUTE.maxDocumentPages }))).toBe(true);
    expect(ok(MediaDtoSchema, mediaDto({ status: 'processing', pageCount: null }))).toBe(true);
    expect(
      ok(
        MediaDtoSchema,
        mediaDto({ status: 'failed', pageCount: null, errorCode: 'document_encrypted' }),
      ),
    ).toBe(true);
    expect(
      ok(MediaDtoSchema, mediaDto({ kind: 'image', mimeType: 'image/png', pageCount: null })),
    ).toBe(true);

    expect(ok(MediaDtoSchema, mediaDto({ pageCount: null }))).toBe(false);
    expect(ok(MediaDtoSchema, mediaDto({ status: 'processing' }))).toBe(false);
    expect(ok(MediaDtoSchema, mediaDto({ kind: 'image', mimeType: 'image/png' }))).toBe(false);
    expect(ok(MediaDtoSchema, mediaDto({ pageCount: 0 }))).toBe(false);
    expect(ok(MediaDtoSchema, mediaDto({ pageCount: ABSOLUTE.maxDocumentPages + 1 }))).toBe(false);
    expect(ok(MediaDtoSchema, mediaDto({ pageCount: 1.5 }))).toBe(false);
    const { pageCount: _removed, ...missing } = mediaDto();
    expect(ok(MediaDtoSchema, missing)).toBe(false);
  });
});

describe('the page route', () => {
  it('builds the address of a page', () => {
    expect(ROUTES.mediaPagePattern).toBe('/api/media/:id/pages/:n');
    expect(ROUTES.mediaPage(U(1), 3)).toBe(`/api/media/${U(1)}/pages/3`);
    expect(ROUTES.mediaPageThumbnailPattern).toBe('/api/media/:id/pages/:n/thumbnail');
    expect(ROUTES.mediaPageThumbnail(U(1), 3)).toBe(`/api/media/${U(1)}/pages/3/thumbnail`);
  });

  it('takes a lower-cased id and a page number from 1 to the ceiling', () => {
    expect(MediaPageParamsSchema.parse({ id: U(1).toUpperCase(), n: '1' })).toEqual({
      id: U(1),
      n: 1,
    });
    expect(MediaPageParamsSchema.parse({ id: U(1), n: '200' }).n).toBe(200);
    for (const n of ['0', '201', '01', '1.5', '-1', '1e2', 'abc', '', ' 1', '1000']) {
      expect(ok(MediaPageParamsSchema, { id: U(1), n }), n).toBe(false);
    }
    expect(ok(MediaPageParamsSchema, { id: 'not-a-uuid', n: '1' })).toBe(false);
    expect(ok(MediaPageParamsSchema, { id: U(1), n: '1', extra: 'x' })).toBe(false);
  });
});

describe("the worker's verdict for a document", () => {
  const page = (n: number, o: Record<string, unknown> = {}) => ({
    fileName: documentPageFileName(n),
    width: 2716,
    height: 3840,
    bytes: 1_200_000,
    thumbFileName: documentPageThumbFileName(n),
    thumbBytes: 40_000,
    ...o,
  });
  const verdict = (o: Record<string, unknown> = {}) => ({
    schemaVersion: 1,
    jobId: U(6),
    outcome: 'accepted',
    kind: 'document',
    mimeType: 'application/pdf',
    width: 2716,
    height: 3840,
    pageCount: 3,
    pages: [page(1), page(2), page(3, { width: 3840, height: 2160 })],
    ...o,
  });

  it('names page files by number', () => {
    expect(documentPageFileName(1)).toBe('page-001.jpg');
    expect(documentPageFileName(50)).toBe('page-050.jpg');
    expect(documentPageFileName(ABSOLUTE.maxDocumentPages)).toBe('page-200.jpg');
    expect(documentPageThumbFileName(1)).toBe('page-001.thumb.jpg');
    expect(documentPageThumbFileName(ABSOLUTE.maxDocumentPages)).toBe('page-200.thumb.jpg');
  });

  it("pins each page's thumbnail by its index, within the thumbnail cap", () => {
    const first = (o: Record<string, unknown>) =>
      verdict({ pages: [page(1, o), page(2), page(3)] });
    expect(ok(MediaJobResultSchema, first({ thumbFileName: documentPageThumbFileName(2) }))).toBe(
      false,
    );
    for (const thumbFileName of ['page-001.jpg', '../page-001.thumb.jpg', 'page-1.thumb.jpg']) {
      expect(ok(MediaJobResultSchema, first({ thumbFileName })), thumbFileName).toBe(false);
    }
    expect(ok(MediaJobResultSchema, first({ thumbBytes: DOCUMENT_PAGE.maxThumbBytes }))).toBe(true);
    expect(ok(MediaJobResultSchema, first({ thumbBytes: DOCUMENT_PAGE.maxThumbBytes + 1 }))).toBe(
      false,
    );
    expect(ok(MediaJobResultSchema, first({ thumbBytes: 0 }))).toBe(false);
    const { thumbFileName: _name, ...noThumbnail } = page(1);
    expect(ok(MediaJobResultSchema, verdict({ pages: [noThumbnail, page(2), page(3)] }))).toBe(
      false,
    );
  });

  it('accepts the page count and each page in order', () => {
    expect(ok(MediaJobResultSchema, verdict())).toBe(true);
    const parsed = MediaJobResultSchema.parse(verdict());
    expect(
      parsed.outcome === 'accepted' && parsed.kind === 'document' && parsed.pages,
    ).toHaveLength(3);
  });

  it('refuses a page list that does not match the count, the order or the names', () => {
    expect(ok(MediaJobResultSchema, verdict({ pageCount: 4 }))).toBe(false);
    expect(ok(MediaJobResultSchema, verdict({ pageCount: 2 }))).toBe(false);
    expect(ok(MediaJobResultSchema, verdict({ pages: [page(1), page(3), page(2)] }))).toBe(false);
    expect(ok(MediaJobResultSchema, verdict({ pages: [page(1), page(1), page(3)] }))).toBe(false);
    expect(ok(MediaJobResultSchema, verdict({ pageCount: 0, pages: [] }))).toBe(false);
    for (const fileName of ['../page-001.jpg', 'page-1.jpg', 'page-001.png', 'page-001.jpg/']) {
      expect(
        ok(MediaJobResultSchema, verdict({ pages: [page(1, { fileName }), page(2), page(3)] })),
      ).toBe(false);
    }
    const many = Array.from({ length: ABSOLUTE.maxDocumentPages + 1 }, (_, i) => page(i + 1));
    expect(ok(MediaJobResultSchema, verdict({ pageCount: many.length, pages: many }))).toBe(false);
  });

  it('refuses a page outside the render size or the file cap', () => {
    const first = (o: Record<string, unknown>) =>
      verdict({ pages: [page(1, o), page(2), page(3)] });
    expect(ok(MediaJobResultSchema, first({ height: 3839 }))).toBe(false);
    expect(ok(MediaJobResultSchema, first({ height: 3841 }))).toBe(false);
    expect(ok(MediaJobResultSchema, first({ width: DOCUMENT_PAGE.minSidePx - 1 }))).toBe(false);
    expect(ok(MediaJobResultSchema, first({ bytes: DOCUMENT_PAGE.maxBytes + 1 }))).toBe(false);
    expect(ok(MediaJobResultSchema, first({ bytes: 0 }))).toBe(false);
    expect(ok(MediaJobResultSchema, first({ width: 2716.5 }))).toBe(false);
    expect(ok(MediaJobResultSchema, first({ extra: 1 }))).toBe(false);
    expect(
      ok(
        MediaJobResultSchema,
        verdict({ pages: [page(1, { width: 16 }), page(2), page(3)], width: 16 }),
      ),
    ).toBe(true);
  });

  it("gives the document page 1's size", () => {
    expect(ok(MediaJobResultSchema, verdict({ width: 3840, height: 2160 }))).toBe(false);
  });

  it('keeps a document verdict and an image or video verdict apart', () => {
    expect(ok(MediaJobResultSchema, verdict({ mimeType: 'image/png' }))).toBe(false);
    expect(ok(MediaJobResultSchema, verdict({ durationMs: null, codec: null }))).toBe(false);
    const image = {
      schemaVersion: 1,
      jobId: U(6),
      outcome: 'accepted',
      kind: 'image',
      mimeType: 'image/png',
      width: 4,
      height: 4,
      durationMs: null,
      codec: null,
    };
    expect(ok(MediaJobResultSchema, image)).toBe(true);
    expect(ok(MediaJobResultSchema, { ...image, kind: 'document' })).toBe(false);
    expect(ok(MediaJobResultSchema, { ...image, mimeType: 'application/pdf' })).toBe(false);
    expect(ok(MediaJobResultSchema, { ...image, pageCount: 1, pages: [page(1)] })).toBe(false);
  });

  it('refuses a document error from a rejected verdict only when the code is unknown', () => {
    const rejected = (errorCode: string) => ({
      schemaVersion: 1,
      jobId: U(6),
      outcome: 'rejected',
      errorCode,
      errorDetail: null,
    });
    for (const code of ['document_encrypted', 'document_too_many_pages', 'document_render_failed'])
      expect(ok(MediaJobResultSchema, rejected(code)), code).toBe(true);
    expect(ok(MediaJobResultSchema, rejected('document_unknown'))).toBe(false);
  });

  it("puts the page limit in the job's limits", () => {
    const spec = (maxDocumentPages: unknown) => ({
      schemaVersion: 1,
      jobId: U(6),
      limits: {
        maxBytes: 1,
        maxImageSidePx: 1,
        maxImagePixels: 1,
        maxVideoWidthPx: 1,
        maxVideoHeightPx: 1,
        maxVideoDurationMs: 1,
        maxDocumentPages,
        timeoutMs: 1,
      },
    });
    expect(ok(MediaJobSpecSchema, spec(50))).toBe(true);
    expect(ok(MediaJobSpecSchema, spec(ABSOLUTE.maxDocumentPages + 1))).toBe(false);
    expect(ok(MediaJobSpecSchema, spec(0))).toBe(false);
    expect(ok(MediaJobSpecSchema, spec(undefined))).toBe(false);
  });
});

describe('the error messages (section 7)', () => {
  it('says what went wrong and what to do', () => {
    expect(MEDIA_ERROR_MESSAGES.document_encrypted).toBe(
      'This PDF is protected with a password. Save it without a password and upload it again.',
    );
    expect(MEDIA_ERROR_MESSAGES.document_too_many_pages).toBe(
      'This PDF has too many pages. Split it into shorter documents.',
    );
    expect(MEDIA_ERROR_MESSAGES.document_render_failed).toBe(
      'A page of this PDF could not be converted. Export the PDF again and upload it.',
    );
    expect(MEDIA_ERROR_MESSAGES.document_too_large_for_quota).toBe(
      'The pages of this PDF would take the organisation over its storage limit. Delete unused media first.',
    );
  });
});

describe('the page limit (decision C)', () => {
  it('is 50 by default, set by LIMIT_MAX_DOCUMENT_PAGES, at most the ceiling', () => {
    expect(DEFAULT_LIMITS.maxDocumentPages).toBe(50);
    expect(LIMIT_ENV_VARS.maxDocumentPages).toBe('LIMIT_MAX_DOCUMENT_PAGES');
    expect(limitsFromEnv({ LIMIT_MAX_DOCUMENT_PAGES: '20' }).maxDocumentPages).toBe(20);
    expect(limitsFromEnv({ LIMIT_MAX_DOCUMENT_PAGES: '200' }).maxDocumentPages).toBe(200);
    expect(() => limitsFromEnv({ LIMIT_MAX_DOCUMENT_PAGES: '201' })).toThrow(
      /LIMIT_MAX_DOCUMENT_PAGES must not exceed 200/,
    );
    expect(() => limitsFromEnv({ LIMIT_MAX_DOCUMENT_PAGES: '0' })).toThrow();
  });

  it('keeps the ceiling within what the browser route can publish', () => {
    expect(ABSOLUTE.maxDocumentPages).toBe(200);
    expect(ABSOLUTE.maxDocumentPages).toBeLessThanOrEqual(ABSOLUTE.maxPlaylistItems);
  });
});

describe('the document playlist item (section 6)', () => {
  const input = (o: Record<string, unknown> = {}) => ({
    documentId: U(1),
    pageDurationMs: 10_000,
    fit: 'contain',
    pageExceptions: [],
    ...o,
  });

  it('is a playlist item kind, after the media kinds and before apps', () => {
    // `web` (CMS-18) and then `wayfinding` (CMS-117) come last, after apps.
    expect(PLAYLIST_ITEM_KINDS).toEqual(['image', 'video', 'document', 'app', 'web', 'wayfinding']);
  });

  it('takes a time per page, a fit and per-page exceptions', () => {
    expect(ok(PlaylistItemInputSchema, input())).toBe(true);
    expect(
      ok(
        PlaylistItemInputSchema,
        input({
          pageExceptions: [
            { page: 2, durationMs: 0 },
            { page: 5, durationMs: 30_000 },
          ],
        }),
      ),
    ).toBe(true);
    expect(
      ok(PlaylistInputSchema, {
        name: 'Lobby',
        items: [input(), { mediaId: U(2), durationMs: 5000, fit: null }],
      }),
    ).toBe(true);
  });

  it('refuses a malformed item', () => {
    const bad = [
      input({ pageDurationMs: 0 }),
      input({ pageDurationMs: ABSOLUTE.maxItemDurationMs + 1 }),
      input({ fit: null }),
      input({ fit: 'stretch' }),
      input({ pageExceptions: undefined }),
      input({ pageExceptions: [{ page: 0, durationMs: 0 }] }),
      input({ pageExceptions: [{ page: ABSOLUTE.maxDocumentPages + 1, durationMs: 0 }] }),
      input({ pageExceptions: [{ page: 1, durationMs: -1 }] }),
      input({ pageExceptions: [{ page: 1, durationMs: 1.5 }] }),
      input({ pageExceptions: [{ page: 1, durationMs: ABSOLUTE.maxItemDurationMs + 1 }] }),
      input({ pageExceptions: [{ page: 1 }] }),
      input({ pageExceptions: [{ page: 1, durationMs: 0, note: 'x' }] }),
      input({
        pageExceptions: [
          { page: 3, durationMs: 0 },
          { page: 2, durationMs: 0 },
        ],
      }),
      input({
        pageExceptions: [
          { page: 2, durationMs: 0 },
          { page: 2, durationMs: 5000 },
        ],
      }),
      input({ documentId: 'brochure.pdf' }),
      input({ mediaId: U(1) }),
      input({ durationMs: 10_000 }),
      { ...input(), documentId: undefined, mediaId: U(1) },
    ];
    bad.forEach((b, i) => expect(ok(PlaylistItemInputSchema, b), `case ${i}`).toBe(false));
  });

  it('is returned with the current document record', () => {
    const dto = {
      id: U(9),
      position: 0,
      documentId: U(1),
      pageDurationMs: 10_000,
      fit: 'contain',
      pageExceptions: [{ page: 2, durationMs: 0 }],
      media: mediaDto(),
    };
    expect(ok(PlaylistDocumentItemDtoSchema, dto)).toBe(true);
    expect(ok(PlaylistItemDtoSchema, dto)).toBe(true);
    expect(ok(PlaylistItemDtoSchema, { ...dto, mediaId: U(1) })).toBe(false);
  });
});

describe('documentPagePlan', () => {
  const item = (pageExceptions: { page: number; durationMs: number }[] = []) => ({
    pageDurationMs: 10_000,
    pageExceptions,
  });

  it('plays every page at the time per page', () => {
    const plan = documentPagePlan(3, item());
    expect(plan).toEqual({
      ok: true,
      pages: [
        { page: 1, durationMs: 10_000 },
        { page: 2, durationMs: 10_000 },
        { page: 3, durationMs: 10_000 },
      ],
    });
  });

  it('gives a page its own time and leaves a skipped page out', () => {
    expect(
      documentPagePlan(
        4,
        item([
          { page: 1, durationMs: 0 },
          { page: 3, durationMs: 30_000 },
        ]),
      ),
    ).toEqual({
      ok: true,
      pages: [
        { page: 2, durationMs: 10_000 },
        { page: 3, durationMs: 30_000 },
        { page: 4, durationMs: 10_000 },
      ],
    });
  });

  it('refuses an item that skips every page', () => {
    expect(
      documentPagePlan(
        2,
        item([
          { page: 1, durationMs: 0 },
          { page: 2, durationMs: 0 },
        ]),
      ),
    ).toEqual({ ok: false, reason: 'all_pages_skipped' });
  });

  it('refuses an exception past the last page', () => {
    expect(documentPagePlan(2, item([{ page: 3, durationMs: 5000 }]))).toEqual({
      ok: false,
      reason: 'page_out_of_range',
    });
  });
});

describe('the audit details', () => {
  it('may name how many pages a document validated or deleted', () => {
    expectTypeOf({
      mimeType: 'application/pdf',
      bytes: 1,
      width: 2716,
      height: 3840,
      durationMs: null,
      codec: null,
      pageCount: 12,
    }).toExtend<AuditEventShapes['media.validate']['detail']>();
    expectTypeOf({
      bytesRetainedForPublications: false,
      pageCount: 12,
    }).toExtend<AuditEventShapes['media.delete']['detail']>();
    expectTypeOf({ pageCount: 'twelve' }).not.toExtend<
      AuditEventShapes['media.delete']['detail']
    >();
  });
});
