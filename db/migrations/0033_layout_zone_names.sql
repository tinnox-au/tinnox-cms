-- 0033: a zone of a layout may have a name (CMS-172; question 7 of
-- docs/portal-v2/layout-canvas-editor-plan.md, section 11). Michael approved this file's outline
-- on 24 December 2026 ("Yes, zone names only"). Every earlier file is unchanged.
--
--   1. layout_zone.name: a short label the team gives a zone ("Menu board"), or NULL.
--
-- The portal shows it beside the zone's number. It is a note for the people who edit the layout:
-- no manifest carries it and no audit row holds it. It is not an identity: position stays the
-- key, and two zones may have the same name.
--
-- Grants: none new. tinnox_app holds SELECT, INSERT and DELETE on the whole table (0011) and
-- still no UPDATE: zone rows are replaced as a set. The policy of 0011 is per row, so it covers
-- the column.
--
-- Migrate first, then start the API that names the column. An API from before 0033 keeps
-- working: it names its columns, so it stores zones with no name, and a layout it saves loses
-- the names it had.
--
-- Every bound has its twin in packages/contracts (LayoutZoneInputSchema, ABSOLUTE.maxZoneNameLength).
--
-- Locks: ACCESS EXCLUSIVE on layout_zone until commit, while the new checks read its rows: at
-- most four for each layout. No rewrite (a nullable column with no default) and no index. Reads
-- and saves of layouts, and a push of a screen that has one, wait for that moment.

ALTER TABLE public.layout_zone
  ADD COLUMN name text,
  ADD CONSTRAINT layout_zone_name_length CHECK (char_length(name) BETWEEN 1 AND 40),
  ADD CONSTRAINT layout_zone_name_trimmed CHECK (name = btrim(name));
