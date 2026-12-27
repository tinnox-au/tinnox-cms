-- 0038: a publication may be manifest version 9 (CMS-203; section 4.1 of
-- docs/portal-v2/schedule-layouts.md). Michael approved this file's outline on 27 December 2026
-- ("Yes, go ahead"); its number is assigned at merge. Every earlier file is unchanged.
--
--   1. publication: the manifest may be schema version 9 (ManifestV9Schema of
--      packages/contracts/src/manifest.ts: version 8 whose schedule may show a layout, in an event
--      or as its default). Nothing else of the check changes.
--
-- No route writes version 9 yet. A push writes it once a schedule names a layout, whose columns are
-- a migration of their own, and only while the API runs with MANIFEST_V9_ENABLED.
--
-- Grants: none new. tinnox_app's table-wide SELECT and INSERT on publication (0001) cover it.
--
-- Locks: ACCESS EXCLUSIVE on publication until commit (DROP and ADD CONSTRAINT), while the new
-- check reads each manifest's top-level fields once, as in 0036 (one row per publish). No rewrite
-- and no index. Pushes, players' requests and pages that read a publication wait for that moment.
-- Every existing row passes. An API from before 0038 never writes version 9, so migrate, then
-- start the new API; run it while the API is idle.

-- 0036's NULL-safe form, with 9 added.
ALTER TABLE public.publication DROP CONSTRAINT publication_manifest_shape,
  ADD CONSTRAINT publication_manifest_shape CHECK (
    (
      jsonb_typeof(manifest) = 'object'
      AND manifest ->> 'schemaVersion' IN ('1', '2', '3', '4', '5', '6', '7', '8', '9')
      AND manifest ->> 'publicationId' = id::text
      AND manifest ->> 'displayId' = display_id::text
      AND jsonb_typeof(manifest -> 'assets') = 'array'
      AND jsonb_array_length(manifest -> 'assets') BETWEEN 1 AND 500
      AND pg_column_size(manifest) <= 1048576
    ) IS TRUE
  );
