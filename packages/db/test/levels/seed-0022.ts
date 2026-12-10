// Level 0022, PDF documents: in 0004's first organisation, a ready two-page document with its two
// page rows, and a playlist of its own whose one item is the document, at 8 seconds a page, with
// page 2 skipped.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { A } from './seed-0004.ts';

const L = '0022';

export const DOCUMENT = {
  id: id(L, 1),
  pages: [id(L, 2), id(L, 3)],
  playlist: id(L, 4),
  item: id(L, 5),
} as const;

/** A storage key of the organisation, as the API builds one. */
const key = (n: number) => `${A.org}/${id(L, 100 + n)}`;

async function seed(client: SqlClient): Promise<void> {
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  await inOrg(client, A.org, async () => {
    await q(
      `INSERT INTO media (id, org_id, kind, status, mime_type, bytes, sha256, width, height,
                          storage_key, thumb_storage_key, original_name, page_count)
       VALUES ($1, $2, 'document', 'ready', 'application/pdf', 120000, $3, 2716, 3840, $4, $5,
               'Level 0022 brochure.pdf', 2)`,
      [DOCUMENT.id, A.org, 'cd'.repeat(32), key(1), key(2)],
    );
    for (const [i, pageId] of DOCUMENT.pages.entries()) {
      const n = i + 1;
      await q(
        `INSERT INTO media (id, org_id, kind, status, mime_type, bytes, sha256, width, height,
                            storage_key, thumb_storage_key, original_name, document_id,
                            page_number, is_page)
         VALUES ($1, $2, 'image', 'ready', 'image/jpeg', 900000, $3, 2716, 3840, $4, $5,
                 $6, $7, $8, true)`,
        [
          pageId,
          A.org,
          String(n).repeat(64),
          key(10 + n),
          key(20 + n),
          `Level 0022 brochure.pdf, page ${n}`,
          DOCUMENT.id,
          n,
        ],
      );
    }
    await q(`INSERT INTO playlist (id, org_id, name) VALUES ($1, $2, 'Level 0022 documents')`, [
      DOCUMENT.playlist,
      A.org,
    ]);
    await q(
      `INSERT INTO playlist_item (id, org_id, playlist_id, position, media_id, duration_ms, fit,
                                  page_exceptions)
       VALUES ($1, $2, $3, 0, $4, 8000, 'contain', $5)`,
      [
        DOCUMENT.item,
        A.org,
        DOCUMENT.playlist,
        DOCUMENT.id,
        JSON.stringify([{ page: 2, durationMs: 0 }]),
      ],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0004's first organisation: a ready two-page PDF document with its two page rows, and a playlist whose one item is the document at 8 s a page with page 2 skipped",
  seed,
};
