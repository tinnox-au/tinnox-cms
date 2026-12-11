/**
 * PDF documents in the API (CMS-17 step 4, docs/portal-v2/stage-c-documents.md sections 3 and
 * 4.2): the worker's pages checked and stored with the document's verdict, page rows kept out
 * of every library path, the page routes, and delete with pages. The worker is played by the
 * test, which writes the files the real one writes (tests/integration/media-worker-documents
 * runs the real one).
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { link, mkdir, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { documentPageFileName, documentPageThumbFileName, type MediaDto } from '@tinnox/contracts';
import { withOrg } from '@tinnox/db/testing';
import { LocalObjectStorage } from '@tinnox/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MediaPipeline } from '../src/media/pipeline.ts';
import {
  actAsWorker,
  auditEvents,
  createDisplay,
  createOrg,
  documentPageFiles,
  documentVerdict,
  expectError,
  listDir,
  pngBytes,
  publishImages,
  readyDocument,
  readyImage,
  signIn,
  startTestApp,
  uploadBytes,
  uploadPdf,
  versionOf,
  writeDocumentPages,
  type DocumentPageFiles,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

/** Every stored object of the organisation (LocalObjectStorage keeps them under objects/<org>/). */
async function storedObjects(t: TestApp, org: TestOrg): Promise<string[]> {
  try {
    return (await readdir(join(t.mediaRoot, 'objects', org.orgId))).sort();
  } catch {
    return [];
  }
}

interface PageRow {
  id: string;
  kind: string;
  status: string;
  mime_type: string;
  bytes: string;
  sha256: string;
  width: number;
  height: number;
  page_number: number;
  is_page: boolean;
  original_name: string;
  name: string | null;
  folder_id: string | null;
  deleted_at: Date | null;
  storage_key: string;
  thumb_storage_key: string | null;
}

describe('PDF documents (CMS-17 step 4)', () => {
  let t: TestApp;
  let org: TestOrg;
  let operator: Operator;

  beforeAll(async () => {
    t = await startTestApp({ MEDIA_DOCUMENTS_ENABLED: 'true', LIMIT_MAX_DOCUMENT_PAGES: '150' });
    org = await createOrg('Documents A');
    operator = await signIn(t, org);
  });
  afterAll(async () => {
    await t.close();
  });

  const get = async (id: string): Promise<MediaDto> =>
    (await (await operator.fetch(`/api/media/${id}`)).json()) as MediaDto;
  const pageRows = async (documentId: string): Promise<PageRow[]> =>
    withOrg(t.pool, org.orgId, async (tx) => {
      const { rows } = await tx.query<PageRow>(
        `SELECT id, kind, status, mime_type, bytes, sha256, width, height, page_number, is_page,
                original_name, name, folder_id, deleted_at, storage_key, thumb_storage_key
         FROM media WHERE document_id = $1 ORDER BY page_number`,
        [documentId],
      );
      return rows;
    });
  const outbox = (): string => join(t.jobsDir, 'outbox');

  it('stores every page with the verdict, in one change with its audit row', async () => {
    const before = await storedObjects(t, org);
    const usedBefore = (
      (await (await operator.fetch('/api/media')).json()) as { storage: { usedBytes: number } }
    ).storage.usedBytes;
    const upload = await uploadBytes(
      operator,
      Buffer.from('%PDF-1.7\n% brochure\n1 0 obj\n<<>>\nendobj\n'),
      'Annual brochure.pdf',
    );
    expect(upload.status).toBe(201);
    const uploaded = ((await upload.json()) as { media: MediaDto }).media;
    expect(uploaded).toMatchObject({
      kind: 'document',
      status: 'processing',
      mimeType: 'application/pdf',
      pageCount: null,
    });

    const files = await documentPageFiles(3);
    await writeDocumentPages(t, uploaded.id, files);
    await actAsWorker(t, documentVerdict(uploaded.id, files));
    await t.ctx.media.tick();

    const ready = await get(uploaded.id);
    expect(ready).toMatchObject({
      kind: 'document',
      status: 'ready',
      mimeType: 'application/pdf',
      pageCount: 3,
      width: 3840,
      height: 2716,
      durationMs: null,
      codec: null,
      errorCode: null,
    });
    const pages = await pageRows(uploaded.id);
    expect(pages.map((page) => page.page_number)).toEqual([1, 2, 3]);
    for (const [index, page] of pages.entries()) {
      const file = files[index];
      if (file === undefined) throw new Error('arranging failed');
      expect(page).toMatchObject({
        kind: 'image',
        status: 'ready',
        mime_type: 'image/jpeg',
        bytes: String(file.page.length),
        width: 3840,
        height: 2716,
        is_page: true,
        original_name: `Annual brochure.pdf, page ${String(index + 1)}`,
        name: null,
        folder_id: null,
        deleted_at: null,
      });
      expect(page.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(page.storage_key.startsWith(`${org.orgId}/`)).toBe(true);
      expect(page.thumb_storage_key).not.toBeNull();
    }
    // The original, its thumbnail (a copy of page 1's) and two objects a page.
    expect((await storedObjects(t, org)).length - before.length).toBe(2 + 2 * 3);
    // The quota counts the original and every page.
    const list = (await (await operator.fetch('/api/media')).json()) as {
      items: MediaDto[];
      storage: { usedBytes: number };
    };
    const pageBytes = files.reduce((sum, file) => sum + file.page.length, 0);
    expect(list.storage.usedBytes - usedBefore).toBe((uploaded.bytes ?? 0) + pageBytes);
    // The library lists the document and never its pages.
    const listed = list.items.map((item) => item.id);
    expect(listed).toContain(uploaded.id);
    for (const page of pages) expect(listed).not.toContain(page.id);
    // The worker's files are gone.
    expect((await listDir(outbox())).filter((name) => name.startsWith(uploaded.id))).toEqual([]);

    const audit = (await auditEvents(operator, '&category=media')).filter(
      (event) => event.objectId === uploaded.id && event.action === 'media.validate',
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      result: 'success',
      detail: {
        mimeType: 'application/pdf',
        bytes: uploaded.bytes,
        width: 3840,
        height: 2716,
        durationMs: null,
        codec: null,
        pageCount: 3,
      },
    });
  });

  it('serves each page and its thumbnail through the document, and the original as a download', async () => {
    const doc = await readyDocument(t, operator, org, 2);
    for (const [index, file] of doc.files.entries()) {
      const n = index + 1;
      const page = await operator.fetch(`/api/media/${doc.id}/pages/${String(n)}`);
      expect(page.status).toBe(200);
      expect(page.headers.get('content-type')).toBe('image/jpeg');
      expect(page.headers.get('cache-control')).toBe('private, max-age=300');
      expect(Buffer.from(await page.arrayBuffer())).toEqual(file.page);
      const thumb = await operator.fetch(`/api/media/${doc.id}/pages/${String(n)}/thumbnail`);
      expect(thumb.status).toBe(200);
      expect(thumb.headers.get('content-type')).toBe('image/jpeg');
      expect(Buffer.from(await thumb.arrayBuffer())).toEqual(file.thumb);
    }
    // The document's own thumbnail is page 1's.
    const thumb = await operator.fetch(`/api/media/${doc.id}/thumbnail`);
    expect(Buffer.from(await thumb.arrayBuffer())).toEqual(doc.files[0]?.thumb);
    // The original PDF is downloaded, never opened in the browser at the API's origin.
    const original = await operator.fetch(`/api/media/${doc.id}/preview`);
    expect(original.status).toBe(200);
    expect(original.headers.get('content-type')).toBe('application/pdf');
    expect(original.headers.get('content-disposition')).toMatch(/^attachment; /);
    expect(
      Buffer.from(await original.arrayBuffer())
        .subarray(0, 5)
        .toString('latin1'),
    ).toBe('%PDF-');
  });

  it('answers a page id on every library route, and the page routes of anything but a ready document, exactly like an unknown id', async () => {
    const doc = await readyDocument(t, operator, org, 2);
    const pageId = doc.pageIds[0] ?? '';
    const image = await readyImage(t, operator);
    const processing = await uploadPdf(operator);
    const tagged = await operator.fetch('/api/tags', {
      method: 'POST',
      json: { scope: 'media', name: `Doc tag ${randomUUID().slice(0, 8)}` },
    });
    const tagId = ((await tagged.json()) as { id: string }).id;
    const unknown = randomUUID();

    const requests: readonly [string, string, unknown?][] = [
      ['GET', '/api/media/:id'],
      ['PATCH', '/api/media/:id', { name: 'renamed page' }],
      ['PATCH', '/api/media/:id', { tagIds: [tagId] }],
      ['PATCH', '/api/media/:id', { tagChanges: { add: [tagId], remove: [] } }],
      ['DELETE', '/api/media/:id'],
      ['GET', '/api/media/:id/preview'],
      ['GET', '/api/media/:id/thumbnail'],
      ['GET', '/api/media/:id/usage'],
      ['GET', '/api/media/:id/pages/1'],
      ['GET', '/api/media/:id/pages/1/thumbnail'],
    ];
    const answer = async (method: string, path: string, json?: unknown) => {
      const response = await operator.fetch(path, {
        method,
        ...(json === undefined ? {} : { json }),
      });
      const { requestId: _requestId, ...error } = await expectError(response, 'not_found');
      return error;
    };
    for (const [method, pattern, json] of requests) {
      const none = await answer(method, pattern.replace(':id', unknown), json);
      expect(await answer(method, pattern.replace(':id', pageId), json), pattern).toEqual(none);
    }
    for (const id of [image.id, processing, unknown]) {
      const none = await answer('GET', `/api/media/${unknown}/pages/1`);
      expect(await answer('GET', `/api/media/${id}/pages/1`)).toEqual(none);
      expect(await answer('GET', `/api/media/${id}/pages/1/thumbnail`)).toEqual(none);
    }
    // Past the last page, as an unknown page.
    expect(await answer('GET', `/api/media/${doc.id}/pages/3`)).toEqual(
      await answer('GET', `/api/media/${unknown}/pages/3`),
    );
    // Not a page number at all: refused by the address's schema before any lookup.
    for (const n of ['0', '01', '201', 'x']) {
      await expectError(
        await operator.fetch(`/api/media/${doc.id}/pages/${n}`),
        'validation_failed',
      );
    }
    // Nothing changed on the page: no tag, no name.
    const [page] = await pageRows(doc.id);
    expect(page?.name).toBeNull();
    const tags = await withOrg(t.pool, org.orgId, async (tx) =>
      tx.query('SELECT 1 FROM media_tag WHERE media_id = $1', [pageId]),
    );
    expect(tags.rowCount).toBe(0);

    // A playlist item naming a page is refused as one naming an unknown id.
    const created = await operator.fetch('/api/playlists', {
      method: 'POST',
      json: { name: 'Pages are not items' },
    });
    const playlistId = ((await created.json()) as { id: string }).id;
    const save = async (mediaId: string) => {
      const response = await operator.fetch(`/api/playlists/${playlistId}`, {
        method: 'PUT',
        json: {
          name: 'Pages are not items',
          items: [{ mediaId, durationMs: 5000, fit: null }],
          expectedUpdatedAt: await versionOf(operator, `/api/playlists/${playlistId}`),
        },
      });
      const { requestId: _requestId, ...error } = await expectError(response, 'validation_failed');
      return error;
    };
    expect(await save(pageId)).toEqual(await save(unknown));
  });

  it('keeps every page named after its document when the document is renamed', async () => {
    const doc = await readyDocument(t, operator, org, 2, 'Menu.pdf');
    const renamed = await operator.fetch(`/api/media/${doc.id}`, {
      method: 'PATCH',
      json: { name: 'Winter menu' },
    });
    expect(renamed.status).toBe(200);
    expect((await pageRows(doc.id)).map((page) => page.original_name)).toEqual([
      'Winter menu, page 1',
      'Winter menu, page 2',
    ]);
    // Back to the file name; a long name is cut so the page's name still fits.
    await operator.fetch(`/api/media/${doc.id}`, { method: 'PATCH', json: { name: null } });
    expect((await pageRows(doc.id)).map((page) => page.original_name)).toEqual([
      'Menu.pdf, page 1',
      'Menu.pdf, page 2',
    ]);
    const long = 'L'.repeat(120);
    await operator.fetch(`/api/media/${doc.id}`, { method: 'PATCH', json: { name: long } });
    expect((await pageRows(doc.id)).map((page) => page.original_name)).toEqual([
      `${long}, page 1`,
      `${long}, page 2`,
    ]);
    // A document has no default duration: its time per page is the playlist item's.
    await expectError(
      await operator.fetch(`/api/media/${doc.id}`, {
        method: 'PATCH',
        json: { defaultDurationMs: 10_000 },
      }),
      'validation_failed',
    );
  });

  it('deletes a document with its pages and their stored objects, in one audited change', async () => {
    const before = await storedObjects(t, org);
    const doc = await readyDocument(t, operator, org, 3);
    expect((await storedObjects(t, org)).length).toBe(before.length + 2 + 2 * 3);
    const deleted = await operator.fetch(`/api/media/${doc.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    const left = await withOrg(t.pool, org.orgId, async (tx) =>
      tx.query('SELECT id FROM media WHERE id = $1 OR document_id = $1', [doc.id]),
    );
    expect(left.rowCount).toBe(0);
    expect(await storedObjects(t, org)).toEqual(before);
    const audit = (await auditEvents(operator, '&category=media')).filter(
      (event) => event.objectId === doc.id && event.action === 'media.delete',
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      result: 'success',
      detail: { bytesRetainedForPublications: false, pageCount: 3 },
    });
  });

  it('keeps a document and its pages hidden, with their bytes, while a publication holds a page', async () => {
    const display = await createDisplay(operator, org, 'Document screen');
    const image = await readyImage(t, operator);
    const published = await publishImages(operator, display.id, [image.id]);
    const doc = await readyDocument(t, operator, org, 2);
    // Publishing a document is step 5: here a publication whose one asset is a page is made by
    // hand, from the display's own, and made the display's current one, as step 5 will.
    const withPage = randomUUID();
    await withOrg(
      t.testSql('arranges a publication of one page, as CMS-17 step 5 will publish one'),
      org.orgId,
      async (tx) => {
        await tx.query(
          `INSERT INTO publication
             (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
           SELECT $2::uuid, org_id, display_id, playlist_id,
                  jsonb_set(jsonb_set(manifest, '{publicationId}', to_jsonb($2::text)),
                            '{assets,0,assetId}', to_jsonb($3::text)),
                  $4, created_by
           FROM publication WHERE id = $1`,
          [published.publicationId, withPage, doc.pageIds[1], randomUUID().replaceAll('-', '')],
        );
        await tx.query(
          `INSERT INTO publication_asset (publication_id, position, org_id, media_id)
           VALUES ($1, 0, app_org_id(), $2)`,
          [withPage, doc.pageIds[1]],
        );
        await tx.query(
          'UPDATE display_delivery SET desired_publication_id = $1 WHERE display_id = $2',
          [withPage, display.id],
        );
      },
    );
    const usage = (await (await operator.fetch(`/api/media/${doc.id}/usage`)).json()) as {
      displays: { id: string }[];
    };
    expect(usage.displays.map((d) => d.id)).toEqual([display.id]);

    const objects = await storedObjects(t, org);
    const deleted = await operator.fetch(`/api/media/${doc.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    const rows = await withOrg(t.pool, org.orgId, async (tx) =>
      tx.query<{ deleted: boolean }>(
        'SELECT deleted_at IS NOT NULL AS deleted FROM media WHERE id = $1 OR document_id = $1',
        [doc.id],
      ),
    );
    expect(rows.rows.map((row) => row.deleted)).toEqual([true, true, true]);
    expect(await storedObjects(t, org)).toEqual(objects);
    expect((await operator.fetch(`/api/media/${doc.id}`)).status).toBe(404);
    expect((await operator.fetch(`/api/media/${doc.id}/pages/1`)).status).toBe(404);
    const audit = (await auditEvents(operator, '&category=media')).filter(
      (event) => event.objectId === doc.id && event.action === 'media.delete',
    );
    expect(audit[0]?.detail).toEqual({ bytesRetainedForPublications: true, pageCount: 2 });
  });

  it('reads a verdict of many pages, larger than the old 16 KiB cap, and holds the configured page limit', async () => {
    const doc = await readyDocument(t, operator, org, 150);
    expect((await get(doc.id)).pageCount).toBe(150);
    expect(Buffer.byteLength(JSON.stringify(documentVerdict(doc.id, doc.files)))).toBeGreaterThan(
      16 * 1024,
    );

    // One page over the configured limit (150 here; the schema allows up to 200).
    const over = await uploadPdf(operator);
    const one = (await documentPageFiles(1))[0] as DocumentPageFiles;
    const files = Array.from({ length: 151 }, () => one);
    await writeDocumentPages(t, over, files);
    await actAsWorker(t, documentVerdict(over, files));
    await t.ctx.media.tick();
    expect(await get(over)).toMatchObject({
      status: 'failed',
      errorCode: 'document_too_many_pages',
      errorDetail: '151 pages; at most 150',
      pageCount: null,
    });
    expect(await pageRows(over)).toEqual([]);
    expect((await listDir(outbox())).filter((name) => name.startsWith(over))).toEqual([]);
  });

  it('fails the whole document and stores nothing when a page file does not pass its checks', async () => {
    const elsewhere = join(t.jobsDir, `elsewhere-${randomUUID()}.jpg`);
    const [sample] = await documentPageFiles(1);
    if (sample === undefined) throw new Error('arranging failed');
    await writeFile(elsewhere, sample.page);
    const page2 = (dir: string): string => join(dir, documentPageFileName(2));
    const cases: readonly [string, (dir: string, files: DocumentPageFiles[]) => Promise<void>][] = [
      ['a page is missing', (dir) => rm(page2(dir))],
      ['a thumbnail is missing', (dir) => rm(join(dir, documentPageThumbFileName(1)))],
      [
        'the folder holds a file the verdict does not list',
        (dir) => writeFile(join(dir, 'page-004.jpg'), sample.page),
      ],
      [
        'a page is not a JPEG',
        async (dir, files) => {
          const png = await pngBytes(24, 16);
          // The verdict names the size of the file it is given (below).
          files[1] = { page: png, thumb: files[1]?.thumb ?? sample.thumb };
          await writeFile(page2(dir), png);
        },
      ],
      [
        'a thumbnail is not a JPEG',
        async (dir, files) => {
          const png = await pngBytes(6, 4);
          files[0] = { page: files[0]?.page ?? sample.page, thumb: png };
          await writeFile(join(dir, documentPageThumbFileName(1)), png);
        },
      ],
      [
        'a page is not the size listed',
        (dir) => writeFile(page2(dir), Buffer.concat([sample.page, Buffer.alloc(10)])),
      ],
      [
        'a page is a symbolic link',
        async (dir) => {
          await rm(page2(dir));
          await symlink(elsewhere, page2(dir));
        },
      ],
      [
        'a page is a hard link to another file',
        async (dir, files) => {
          await rm(page2(dir));
          await link(elsewhere, page2(dir));
          files[1] = { page: sample.page, thumb: files[1]?.thumb ?? sample.thumb };
        },
      ],
      [
        'a page is a FIFO',
        async (dir) => {
          await rm(page2(dir));
          execFileSync('mkfifo', [page2(dir)]);
        },
      ],
      [
        'a page is a directory',
        async (dir) => {
          await rm(page2(dir));
          await mkdir(page2(dir));
        },
      ],
      ['the folder is missing', (dir) => rm(dir, { recursive: true })],
      [
        'the folder is a link to a folder with the right files',
        async (dir) => {
          const real = `${dir}-real`;
          await rename(dir, real);
          await symlink(real, dir);
        },
      ],
    ];
    for (const [what, spoil] of cases) {
      const before = await storedObjects(t, org);
      const id = await uploadPdf(operator);
      const files = await documentPageFiles(3);
      const dir = await writeDocumentPages(t, id, files);
      await spoil(dir, files);
      await actAsWorker(t, documentVerdict(id, files));
      await t.ctx.media.tick();
      expect(await get(id), what).toMatchObject({
        status: 'failed',
        errorCode: 'document_render_failed',
        pageCount: null,
      });
      expect(await pageRows(id), what).toEqual([]);
      expect(await storedObjects(t, org), what).toEqual(before);
      expect(
        (await listDir(outbox())).filter(
          (name) => name.startsWith(id) && name !== `${id}.pages-real`,
        ),
        what,
      ).toEqual([]);
      // Clean-up removed the link, never what it pointed at (review L1).
      const real = join(outbox(), `${id}.pages-real`);
      if (what.startsWith('the folder is a link')) {
        expect((await readdir(real)).length, what).toBe(6);
      }
      await rm(real, { recursive: true, force: true });
    }
    // Something no worker writes is never walked into: the folder is left and said so.
    const id = await uploadPdf(operator);
    const files = await documentPageFiles(1);
    const dir = await writeDocumentPages(t, id, files);
    await writeFile(join(dir, 'notes.txt'), 'not a page');
    await actAsWorker(t, documentVerdict(id, files));
    await t.ctx.media.tick();
    expect(await get(id)).toMatchObject({ errorCode: 'document_render_failed' });
    expect(await readdir(dir)).toEqual(['notes.txt']);
    await rm(dir, { recursive: true });
    await rm(elsewhere);
  });

  it('refuses a verdict that does not fit the job, and maps codes the worker may not send', async () => {
    const image = await uploadBytes(operator, await pngBytes());
    const imageId = ((await image.json()) as { media: MediaDto }).media.id;
    const pdf = await uploadPdf(operator);
    const files = await documentPageFiles(1);

    // A document's verdict for an image job, and an image's for a PDF job.
    await writeDocumentPages(t, imageId, files);
    await actAsWorker(t, documentVerdict(imageId, files));
    await actAsWorker(t, {
      schemaVersion: 1,
      jobId: pdf,
      outcome: 'accepted',
      kind: 'image',
      mimeType: 'image/jpeg',
      width: 32,
      height: 16,
      durationMs: null,
      codec: null,
    });
    await t.ctx.media.tick();
    for (const id of [imageId, pdf]) {
      expect(await get(id)).toMatchObject({ status: 'failed', errorCode: 'type_mismatch' });
      expect(await pageRows(id)).toEqual([]);
    }

    const rejected = async (code: string, onImage: boolean) => {
      const id = onImage
        ? ((await (await uploadBytes(operator, await pngBytes())).json()) as { media: MediaDto })
            .media.id
        : await uploadPdf(operator);
      // A dead attempt's folder is removed with the job's other files.
      await mkdir(join(outbox(), `${id}.pages.tmp`));
      await writeFile(join(outbox(), `${id}.pages.tmp`, 'page-001.jpg'), 'partial');
      await actAsWorker(t, {
        schemaVersion: 1,
        jobId: id,
        outcome: 'rejected',
        errorCode: code as 'corrupt',
        errorDetail: 'from the worker',
      });
      await t.ctx.media.tick();
      expect((await listDir(outbox())).filter((name) => name.startsWith(id))).toEqual([]);
      return get(id);
    };
    expect(await rejected('document_encrypted', false)).toMatchObject({
      errorCode: 'document_encrypted',
      errorDetail: 'from the worker',
    });
    expect(await rejected('document_encrypted', true)).toMatchObject({
      errorCode: 'inspection_failed',
    });
    expect(await rejected('document_too_large_for_quota', false)).toMatchObject({
      errorCode: 'inspection_failed',
    });
  });

  it('fails a document verdict with unsupported_type where documents are switched off', async () => {
    const id = await uploadPdf(operator);
    const files = await documentPageFiles(1);
    await writeDocumentPages(t, id, files);
    await actAsWorker(t, documentVerdict(id, files));
    const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };
    const off = new MediaPipeline({
      jobsDir: t.jobsDir,
      db: t.ctx.db,
      storage: await LocalObjectStorage.create({ root: t.mediaRoot }),
      limits: t.config.limits,
      logger: silent,
      now: () => new Date(),
    });
    await off.prepare();
    await off.tick();
    expect(await get(id)).toMatchObject({ status: 'failed', errorCode: 'unsupported_type' });
    expect(await pageRows(id)).toEqual([]);
  });
});

describe('a document whose pages would pass the storage quota (CMS-17 section 8)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp({
      MEDIA_DOCUMENTS_ENABLED: 'true',
      LIMIT_MAX_ORG_STORAGE_BYTES: '1500',
    });
  });
  afterAll(async () => {
    await t.close();
  });

  it('fails it document_too_large_for_quota and keeps none of its pages', async () => {
    const org = await createOrg('Documents quota');
    const operator = await signIn(t, org);
    const id = await uploadPdf(operator);
    // Each page well under the quota alone, all of them together over it.
    const files = await documentPageFiles(8);
    expect(files.reduce((sum, file) => sum + file.page.length, 0)).toBeGreaterThan(1500);
    await writeDocumentPages(t, id, files);
    await actAsWorker(t, documentVerdict(id, files));
    await t.ctx.media.tick();
    const media = (await (await operator.fetch(`/api/media/${id}`)).json()) as MediaDto;
    expect(media).toMatchObject({ status: 'failed', errorCode: 'document_too_large_for_quota' });
    expect(await storedObjects(t, org)).toEqual([]);
    const audit = (await auditEvents(operator, '&category=media')).filter(
      (event) => event.objectId === id && event.action === 'media.validate',
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      result: 'failure',
      detail: { errorCode: 'document_too_large_for_quota' },
    });
  });
});
