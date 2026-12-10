-- 0022: PDF documents and their pages in the library (CMS-17, DEC-43;
-- docs/portal-v2/stage-c-documents.md sections 3.1, 3.3 and 6; step 3 of its build plan).
-- Every earlier file is unchanged.
--
--   1. media: a document is a row of kind 'document' and type application/pdf, with page_count
--      once it is ready. Each page is a row of kind 'image', a JPEG, pointing at its document by
--      document_id and page_number, inserted already ready with the document's verdict (3.2).
--      A page carries no folder, window, name, description or default duration of its own (the
--      CHECK below), and no tags, which media_tag cannot tell apart and the API keeps off pages
--      (step 4: the tag routes answer 404 for a page id): all are read from its document. A page
--      belongs to its document's organisation (the
--      composite foreign key) and goes when its document row goes (ON DELETE CASCADE): a
--      document is soft-deleted with its pages in one change, and the hard delete of a document
--      that no publication needs removes its pages with it. A document whose page is still in a
--      publication is refused by publication_asset's foreign key, as an image is today.
--   2. playlist_item: an item cannot name a page. media.is_page is stored, equal to
--      "document_id IS NOT NULL", and playlist_item's foreign key into media, replaced under its
--      own name, carries a column that is always false into it, so no route can store a page as
--      an item, and a page id is refused as an unknown id is (3.3). A document item
--      names its document's id in media_id, its time per page in duration_ms and its fit in fit,
--      as an image item does, and its page exceptions in page_exceptions: the JSON array of
--      DocumentPageExceptionsSchema (packages/contracts/src/playlist.ts), checked by the API.
--      The database bounds its size and keeps it off app items.
--
-- No route reads or writes any of this yet. Step 4 (the API) stores pages with a verdict, keeps
-- page rows out of every library path, and writes page_exceptions; until then the API refuses
-- application/pdf with unsupported_type, as it does today, so no document or page row exists.
--
-- Where the design note left the choice to this step:
--   - The page limit in the CHECKs is 200, ABSOLUTE.maxDocumentPages, not the configured 50
--     (maxDocumentPages): the configured limit can be raised up to the absolute one without a
--     migration, as the other configured limits can (playlist_item.duration_ms is checked
--     against 24 hours, not the configured image limits).
--   - Nothing in the database says that document_id names a row of kind 'document' rather than
--     an image or another page: that would need the kind in the key, a column on every page row
--     for it. media_page_shape refuses a page of itself; the API inserts page rows only with the
--     verdict of the document it has just read, and step 4 pins that with a test that the insert
--     reads the document row with kind = 'document'. page_number <= page_count and "as many
--     page rows as page_count" are rules across rows, also the API's (step 4).
--   - page_exceptions is not tied to the kind of the media it is stored with, for the same
--     reason: the API writes it for a document item only, as it writes duration_ms by kind today
--     (0001: "Enforced by the domain rules").
--   - No index changes. media_org_idx (org_id, created_at DESC WHERE deleted_at IS NULL) will
--     also hold page rows; the library queries of step 4 add document_id IS NULL. Up to 50 page
--     rows per document, at most a few hundred documents per organisation, stays well within
--     what the index scan reads today.
--
-- Grants: none. tinnox_app holds table-wide SELECT, INSERT, UPDATE and DELETE on media and on
-- playlist_item (0001, 0005), which covers the new columns; tinnox_definer's
-- sec.media_processing_jobs reads id, org_id, status and created_at only, and a page is never
-- processing. Row-level security: the tenant policies of both tables cover every column.
--
-- Locks: ACCESS EXCLUSIVE on media and on playlist_item until commit (ADD COLUMN, DROP and ADD
-- CONSTRAINT). No table is rewritten: the new columns are nullable with no default, or NOT NULL
-- with the constant default false, which PostgreSQL stores in the catalogue. media is read once
-- per ALTER TABLE statement that adds CHECKs (all of one statement's CHECKs are validated in one
-- pass), once to build each of its two unique indexes and once to validate media_document_fk,
-- which finds no document_id to look up; playlist_item once for its CHECKs and once to validate
-- its replaced foreign key against media's new index. Both grow with the library and the playlists (thousands of rows per organisation at most), and every existing
-- row passes: no row has a document_id, a page_count or page_exceptions. An API from before 0022
-- never names the new columns, so migrate, then start the new API; run it while the API is idle.

-- ------------------------------------------------------------------------ 1. media

ALTER TABLE public.media
  -- Pages only: the document this page belongs to, and its number from 1.
  ADD COLUMN document_id uuid,
  ADD COLUMN page_number integer,
  -- Documents only, once ready: how many page rows it has.
  ADD COLUMN page_count  integer,
  -- Stored "document_id IS NOT NULL" (media_page_shape), the target of playlist_item's key.
  ADD COLUMN is_page     boolean NOT NULL DEFAULT false;

-- 0001's inline checks, widened under their own names (twins: CLOSED_LIST and SERVER_VALUE).
ALTER TABLE public.media DROP CONSTRAINT media_kind_check,
  ADD CONSTRAINT media_kind_check CHECK (kind IN ('image', 'video', 'document')),
  DROP CONSTRAINT media_mime_type_check,
  ADD CONSTRAINT media_mime_type_check
    CHECK (mime_type IN ('image/jpeg', 'image/png', 'video/mp4', 'application/pdf'));

ALTER TABLE public.media
  -- A document is application/pdf and nothing else is, once the worker has named the type.
  ADD CONSTRAINT media_document_type CHECK (
    mime_type IS NULL OR (kind = 'document') = (mime_type = 'application/pdf')
  ),
  -- page_count is set exactly on a ready document, from 1 to ABSOLUTE.maxDocumentPages. A
  -- failed or processing document has none, as DocumentDto's pageCount (contracts media.ts).
  ADD CONSTRAINT media_document_pages CHECK (
    (kind = 'document' AND status = 'ready') = (page_count IS NOT NULL)
    AND (page_count IS NULL OR page_count BETWEEN 1 AND 200)
  ),
  -- A page has both document_id and page_number, from 1 to ABSOLUTE.maxDocumentPages, is_page
  -- says so, it is not its own document, and it is a ready JPEG image with nothing of its own a
  -- library row has (tags apart: see the header).
  ADD CONSTRAINT media_page_shape CHECK (
    (document_id IS NULL) = (page_number IS NULL)
    AND is_page = (document_id IS NOT NULL)
    AND (page_number IS NULL OR page_number BETWEEN 1 AND 200)
    AND (
      document_id IS NULL OR (
        document_id <> id
        AND kind = 'image' AND mime_type IS NOT NULL AND mime_type = 'image/jpeg' AND status = 'ready'
        AND num_nonnulls(folder_id, default_duration_ms, available_from, available_until, name,
                         description) = 0
      )
    )
  ),
  -- Each page of a document once. Also the index the foreign key below is checked with when a
  -- document row is deleted.
  ADD CONSTRAINT media_document_page_key UNIQUE (document_id, page_number),
  -- A page belongs to its document's organisation, and goes with its document's row.
  ADD CONSTRAINT media_document_fk FOREIGN KEY (document_id, org_id)
    REFERENCES public.media (id, org_id) ON DELETE CASCADE,
  -- Target of playlist_item_media_id_org_id_fkey, replaced below.
  ADD CONSTRAINT media_id_org_id_is_page_key UNIQUE (id, org_id, is_page);

-- -------------------------------------------------------------------- 2. playlist_item

ALTER TABLE public.playlist_item
  -- Always false: carried into the key below, so a media_id can only name a row that is not a page.
  ADD COLUMN media_is_page   boolean NOT NULL DEFAULT false,
  -- Document items only: DocumentPageExceptionsSchema, checked by the API.
  ADD COLUMN page_exceptions jsonb,
  ADD CONSTRAINT playlist_item_not_a_page CHECK (NOT media_is_page),
  -- Replaces 0001's key on (media_id, org_id) under the same name, so a page id is refused
  -- exactly as an unknown media id is, and the routes that answer this name (routes/playlists.ts,
  -- routes/media.ts; packages/db/src/constraints.ts) keep their meaning. Two keys from
  -- playlist_item into media would leave which name a violation reports to trigger order.
  -- MATCH SIMPLE: an app item (media_id NULL) is not checked, as by the key of 0001.
  DROP CONSTRAINT playlist_item_media_id_org_id_fkey,
  ADD CONSTRAINT playlist_item_media_id_org_id_fkey FOREIGN KEY (media_id, org_id, media_is_page)
    REFERENCES public.media (id, org_id, is_page),
  -- An array of at most ABSOLUTE.maxDocumentPages entries, each a small object, never on an app
  -- item. CASE, not AND: jsonb_array_length raises an error on anything but an array. The size
  -- is of the value's text, which no storage form changes (the widest the contract takes is
  -- about 7 KB).
  ADD CONSTRAINT playlist_item_page_exceptions_shape CHECK (
    CASE
      WHEN page_exceptions IS NULL THEN true
      WHEN app_id IS NOT NULL THEN false
      WHEN jsonb_typeof(page_exceptions) <> 'array' THEN false
      ELSE jsonb_array_length(page_exceptions) <= 200 AND octet_length(page_exceptions::text) <= 32768
    END
  );
