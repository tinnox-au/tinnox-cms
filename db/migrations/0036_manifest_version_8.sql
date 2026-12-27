-- 0036: a publication may be manifest version 8 (CMS-199; section 5 of
-- docs/portal-v2/schedule-event-dates.md). Michael approved this file's outline on
-- 26 December 2026. Every earlier file is unchanged.
--
--   1. publication: the manifest may be schema version 8 (ManifestV8Schema of
--      packages/contracts/src/manifest.ts: version 7 with a first and a last day on each event of a
--      schedule, and the place for the text app's new settings). Nothing else of the check changes.
--
-- No route writes version 8 yet. A push writes it once a schedule event has dates, whose columns are
-- a migration of their own, and only while the API runs with MANIFEST_V8_ENABLED.
--
-- Grants: none new. tinnox_app's table-wide SELECT and INSERT on publication (0001) cover it.
--
-- Locks: ACCESS EXCLUSIVE on publication until commit (DROP and ADD CONSTRAINT), while the new
-- check reads each manifest's top-level fields once, as in 0024 and 0030 (one row per publish). No
-- rewrite and no index. Pushes, players' requests and pages that read a publication wait for that
-- moment. Every existing row passes. An API from before 0036 never writes version 8, so migrate,
-- then start the new API; run it while the API is idle.

-- 0030's NULL-safe form, with 8 added.
ALTER TABLE public.publication DROP CONSTRAINT publication_manifest_shape,
  ADD CONSTRAINT publication_manifest_shape CHECK (
    (
      jsonb_typeof(manifest) = 'object'
      AND manifest ->> 'schemaVersion' IN ('1', '2', '3', '4', '5', '6', '7', '8')
      AND manifest ->> 'publicationId' = id::text
      AND manifest ->> 'displayId' = display_id::text
      AND jsonb_typeof(manifest -> 'assets') = 'array'
      AND jsonb_array_length(manifest -> 'assets') BETWEEN 1 AND 500
      AND pg_column_size(manifest) <= 1048576
    ) IS TRUE
  );
