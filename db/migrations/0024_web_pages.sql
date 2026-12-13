-- 0024: web pages on screens (CMS-18, DEC-49; docs/portal-v2/stage-c-web-pages.md sections 2.1,
-- 4.1 and 4.2; step 2 of its build plan, section 9). Every earlier file is unchanged.
--
--   1. organization: web_pages_enabled, the per-organisation switch of section 4.2, false for
--      every organisation. tinnox_app reads it through its table-wide SELECT (0001) and can never
--      write it: it holds no UPDATE on organization. Only TINNOX's offline tool (step 3,
--      scripts/org-feature.ts) sets it, as tinnox_migrator, with its audit row in the same
--      transaction.
--   2. app: a row of the seventh type, 'web' (LIBRARY_APP_TYPES of packages/contracts/src/app.ts),
--      with its optional fallback image as a real column, fallback_media_id. The image belongs to
--      the app's organisation (the composite foreign key into media) and is never a page of a
--      document: fallback_media_is_page is always false and is carried into the key, as
--      playlist_item.media_is_page is (0022), so a page id is refused exactly as an unknown id is.
--      Only a web row has a fallback. The key is NO ACTION, as playlist_item's is: a media item
--      that a web page falls back to cannot be deleted, and the delete answers by the key's name.
--      The settings of a web row ({ url, pageWidthPx }, WebPageSettingsSchema) are an object of at
--      most 4 KB, as every type's (app_settings_shape, 0007), and app_web_url_https adds a second
--      line under the address: a web row's url is present, a string, and begins with https://.
--      The database checks the scheme only; the rest of the address (section 2.2's validator) and
--      the width stay the API's. A row of any other type is unaffected.
--   3. publication: the manifest may be schema version 6 (section 4.1). Nothing else of the check
--      changes; the version 6 body is the contract's (ManifestV6Schema), as versions 1 to 5 are.
--
-- No route reads or writes any of this yet: step 3 (the API) creates and edits web pages, reads
-- the flag and adds the offline tool; step 6 publishes version 6. Until then the API never names
-- the new columns and never writes the type 'web' or a version 6 manifest.
--
-- Where the design note left the choice to this step:
--   - play_record is unchanged (section 4.1): a web item's record names its app row in app_id,
--     which play_record_one_item already takes, at most 300 s a record as for every item; a turn
--     that showed the fallback writes no record.
--   - Nothing in the database says that the fallback is an image rather than a video or a
--     document, ready, or not soft-deleted: that would need the kind and the state in the key.
--     The API checks them when it writes the column (step 3), as it checks a playlist item's
--     media today; the migration test pins what the database accepts.
--   - The flag has no index: it is read on one organisation row found by its primary key.
--
-- Grants: one, UPDATE (fallback_media_id) on app to tinnox_app, so that step 3's edit route can
-- change a web page's fallback image as it changes its name and settings (0007). Its table-wide
-- INSERT and SELECT on app cover both new columns; fallback_media_is_page gets no UPDATE, and its
-- CHECK refuses true on insert. tinnox_definer gets nothing: its table-wide SELECT on
-- organization (0001, grants.json) now also covers the flag, which no sec.* function reads and
-- which is not a secret. Row-level security: the tenant policies of organization, app and media
-- cover every column, and stay forced.
--
-- Locks: ACCESS EXCLUSIVE on organization, app and publication until commit (ADD COLUMN, DROP and
-- ADD CONSTRAINT), and SHARE ROW EXCLUSIVE on media, also until commit, for the new key (it
-- blocks writes to media, not reads). No table is rewritten: the new columns are nullable with no
-- default, or NOT NULL with a constant default, which PostgreSQL stores in the catalogue. app is read once for its CHECKs, once to build its new index and once
-- to validate the key, which finds no fallback to look up (a few dozen rows per organisation);
-- publication is read once to validate publication_manifest_shape, which reads each manifest's
-- top-level fields, as 0009 and 0011 did (one row per publish, kept by retention). Every existing
-- row passes. An API from before 0024 never names the new columns, so migrate, then start the new
-- API; run it while the API is idle.

-- ------------------------------------------------------------------ 1. organization

ALTER TABLE public.organization
  -- Section 4.2: TINNOX staff switch web pages on per organisation; off until they do.
  ADD COLUMN web_pages_enabled boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------- 2. app

ALTER TABLE public.app
  -- Web pages only: the image shown when the page cannot be (section 2.1).
  ADD COLUMN fallback_media_id      uuid,
  -- Always false: carried into the key below, so a fallback can only name a row that is not a page.
  ADD COLUMN fallback_media_is_page boolean NOT NULL DEFAULT false,
  -- 0007's check, widened under its own name (twin: LIBRARY_APP_TYPES, CLOSED_LIST).
  DROP CONSTRAINT app_type_known,
  ADD CONSTRAINT app_type_known
    CHECK (type IN ('clock', 'date', 'countdown', 'ticker', 'qr', 'text', 'web')),
  -- Only a web page has a fallback image. type is fixed for life (no UPDATE grant on it).
  ADD CONSTRAINT app_fallback_web_only CHECK (fallback_media_id IS NULL OR type = 'web'),
  ADD CONSTRAINT app_fallback_not_a_page CHECK (NOT fallback_media_is_page),
  -- The scheme of a web page's address, a second line under the API's validator (section 2.2):
  -- present, a string, https. starts_with on a lowercase prefix, as the validator's canonical
  -- address is (StoredWebAddressSchema). IS TRUE: a missing url makes the expression NULL, and
  -- NULL must refuse, not pass.
  ADD CONSTRAINT app_web_url_https CHECK (
    (
      type <> 'web'
      OR (jsonb_typeof(settings -> 'url') = 'string' AND starts_with(settings ->> 'url', 'https://'))
    ) IS TRUE
  ),
  -- The fallback is a media row of the app's own organisation that is not a document's page.
  -- MATCH SIMPLE: an app with no fallback (fallback_media_id NULL) is not checked.
  ADD CONSTRAINT app_fallback_media_fk
    FOREIGN KEY (fallback_media_id, org_id, fallback_media_is_page)
    REFERENCES public.media (id, org_id, is_page);

-- The key is checked from media on every media delete: without this index, each delete would
-- scan app. Partial, since most apps have no fallback.
CREATE INDEX app_fallback_media_idx ON public.app (fallback_media_id)
  WHERE fallback_media_id IS NOT NULL;

GRANT UPDATE (fallback_media_id) ON public.app TO tinnox_app;

-- --------------------------------------------------------------------- 3. publication

-- 0011's NULL-safe form, with 6 added.
ALTER TABLE public.publication DROP CONSTRAINT publication_manifest_shape,
  ADD CONSTRAINT publication_manifest_shape CHECK (
    (
      jsonb_typeof(manifest) = 'object'
      AND manifest ->> 'schemaVersion' IN ('1', '2', '3', '4', '5', '6')
      AND manifest ->> 'publicationId' = id::text
      AND manifest ->> 'displayId' = display_id::text
      AND jsonb_typeof(manifest -> 'assets') = 'array'
      AND jsonb_array_length(manifest -> 'assets') BETWEEN 1 AND 500
      AND pg_column_size(manifest) <= 1048576
    ) IS TRUE
  );
